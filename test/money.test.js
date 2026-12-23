const test = require("node:test");
const assert = require("node:assert/strict");
const { startOwnServer } = require("./support");
const { visual } = require("../src/pdf");
let s, db, call;
test.before(async () => {
  s = await startOwnServer();
  ({ db, call } = s);
});
test.after(() => s.stop());

const invoice = async (body) => {
  const r = await call("accountant", "POST", "/invoices", { issue_date: "2026-12-01", ...body });
  return { status: r.status, body: await r.json() };
};

test("amounts keep every agora, also when they are large", async () => {
  const cases = [
    // subtotal, VAT 18%, total
    [1000, 180, 1180],
    [1234.5, 222.21, 1456.71],
    [0.05, 0.01, 0.06],
    [131072.33, 23593.02, 154665.35],
    [1234567.89, 222222.22, 1456790.11],
    [9999999.99, 1800000, 11799999.99],
  ];
  for (const [i, [subtotal, vat_amount, total]] of cases.entries()) {
    const { body } = await invoice({ number: `AG-${i}`, subtotal, vat_rate: 18, vat_amount, total });
    assert.deepEqual([body.subtotal, body.vat_amount, body.total], [subtotal, vat_amount, total]);
  }
});

test("a signed quote becomes an invoice with exactly the signed amounts", async () => {
  const q = await (
    await call("accountant", "POST", "/quotes", { number: "Q-EXACT", title: "Cleaning", status: "sent", subtotal: 1234567.89, vat_rate: 18, vat_amount: 222222.22, total: 1456790.11 })
  ).json();
  assert.equal((await s.send("POST", `/public/quotes/${q.public_token}/accept`, { signed_name: "Customer", version: q.updated_at })).status, 200);
  const inv = await (await call("accountant", "POST", `/quotes/${q.id}/convert`, { number: "INV-EXACT", due_date: "" })).json();
  assert.deepEqual([inv.subtotal, inv.vat_rate, inv.vat_amount, inv.total, inv.due_date], [1234567.89, 18, 222222.22, 1456790.11, null]);
});

test("the VAT rate for new documents is open to the people who write them", async () => {
  assert.deepEqual(await (await call("accountant", "GET", "/vat-rate")).json(), { vat_rate: 18 });
  await call("super_admin", "PUT", "/business-settings/vat_rate", { value: "19" });
  assert.deepEqual(await (await call("accountant", "GET", "/vat-rate")).json(), { vat_rate: 19 });
  for (const value of ["18%", "", "-1", "abc"]) assert.equal((await call("super_admin", "PUT", "/business-settings/vat_rate", { value })).status, 400, value);
  assert.equal((await s.send("GET", "/vat-rate")).status, 401);
});

test("an invoice without a due date is never overdue; a late one is, and says if no reminder went out", async () => {
  const { checkOverdueInvoices } = require("../src/business-os");
  await invoice({ number: "NO-DUE", due_date: "", status: "sent", subtotal: 1, vat_rate: 0, total: 1 });
  await invoice({ number: "LATE", due_date: "2026-01-01", status: "sent", subtotal: 1, vat_rate: 0, total: 1 });
  await invoice({ number: "LATE-DRAFT", due_date: "2026-01-01", status: "draft", subtotal: 1, vat_rate: 0, total: 1 });
  // Saved by the old version, before blank dates became empty values.
  await db.prepare("INSERT INTO invoices(id,number,issue_date,due_date,status,created_at,updated_at) VALUES('old','OLD-BLANK','2026-01-01','','sent','x','x')").run();
  await checkOverdueInvoices();
  const status = async (n) => (await db.prepare("SELECT status FROM invoices WHERE number=?").get(n)).status;
  assert.equal(await status("NO-DUE"), "sent");
  assert.equal(await status("OLD-BLANK"), "sent");
  assert.equal(await status("LATE-DRAFT"), "draft");
  assert.equal(await status("LATE"), "overdue");
  const note = await db.prepare("SELECT message FROM notifications WHERE title='Invoice overdue' AND user_id=?").get(s.users.super_admin.id);
  assert.match(note.message, /LATE.*did not get a reminder email/);
});

test("a customer signs only the quote that was on the screen", async () => {
  const q = await (await call("accountant", "POST", "/quotes", { number: "Q-SEEN", title: "Cleaning", status: "sent", subtotal: 100, vat_rate: 18, vat_amount: 18, total: 118 })).json(),
    url = `/public/quotes/${q.public_token}`,
    seen = (await (await s.send("GET", url)).json()).quote;
  await new Promise((r) => setTimeout(r, 5));
  await call("accountant", "PATCH", `/quotes/${q.id}`, { subtotal: 1000, vat_amount: 180, total: 1180 });
  const old = await s.send("POST", url + "/accept", { signed_name: "Customer", version: seen.version });
  assert.deepEqual([old.status, (await old.json()).error.code], [409, "QUOTE_CHANGED"]);
  assert.equal((await s.send("POST", url + "/accept", { signed_name: "Customer" })).status, 409, "an old tab sends no version");
  assert.equal((await s.send("POST", url + "/reject", { version: seen.version })).status, 409);
  assert.equal((await db.prepare("SELECT accepted_at FROM quotes WHERE id=?").get(q.id)).accepted_at, null);
  const now = (await (await s.send("GET", url)).json()).quote;
  assert.equal(now.total, 1180);
  assert.equal((await s.send("POST", url + "/accept", { signed_name: "x".repeat(5000), version: now.version })).status, 200);
  assert.equal((await db.prepare("SELECT signed_name FROM quotes WHERE id=?").get(q.id)).signed_name.length, 200);
});

test("an invoice paid while reminders go out stays paid", async () => {
  const mailer = require("../src/mailer"),
    real = mailer.sendOverdueReminder;
  const customer = (await db.prepare("SELECT customer_id id FROM invoices WHERE number='INV-1001'").get()).id;
  for (const number of ["RACE-1", "RACE-2"]) await invoice({ number, due_date: "2020-01-01", status: "sent", customer_id: customer });
  const reminded = [];
  mailer.sendOverdueReminder = async ({ invoiceNumber }) => {
    reminded.push(invoiceNumber);
    // The other one is paid while this email is on its way.
    await db.prepare("UPDATE invoices SET status='paid' WHERE number LIKE 'RACE-%' AND number<>?").run(invoiceNumber);
    return { sent: true };
  };
  await require("../src/business-os").checkOverdueInvoices().finally(() => (mailer.sendOverdueReminder = real));
  const rows = await db.prepare("SELECT status FROM invoices WHERE number LIKE 'RACE-%' ORDER BY status").all();
  assert.deepEqual([rows.map((r) => r.status), reminded.length], [["overdue", "paid"], 1]);
});

test("a VAT setting that is not a number is asked for, never taken as 0", async () => {
  const set = (v) => db.prepare("UPDATE business_settings SET value=? WHERE key='vat_rate'").run(v);
  for (const [stored, expected] of [["17%", null], ["", null], ["0", 0], ["18", 18]]) {
    await set(stored);
    assert.equal((await (await call("accountant", "GET", "/vat-rate")).json()).vat_rate, expected, stored);
  }
});

test("mistakes in a form come back as something the person can fix", async () => {
  const blank = await invoice({ number: "BLANK-LINKS", customer_id: "", due_date: "", total: "", status: "" });
  assert.deepEqual([blank.status, blank.body.customer_id, blank.body.total, blank.body.status], [201, null, 0, "draft"]);
  const answer = async (promise) => {
    const { status, body } = await promise;
    return [status, body.error.message, body.error.field];
  };
  assert.deepEqual(await answer(invoice({ number: "BLANK-LINKS" })), [409, "This number or value is already in use", "number"]);
  assert.deepEqual(await answer(invoice({ number: "NO-DATE", issue_date: "" })), [400, "A required field is missing", "issue_date"]);
  assert.deepEqual(await answer(invoice({ number: "BAD-LINK", customer_id: "nobody" })), [400, "A linked record was not found", undefined]);
  const customer = (await db.prepare("SELECT customer_id id FROM invoices WHERE number='INV-1001'").get()).id,
    refused = await call("manager", "DELETE", `/customers/${customer}`);
  assert.equal(refused.status, 409);
  assert.match((await refused.json()).error.message, /cannot be deleted/);
  const broken = await fetch(s.base + "/api/v1/auth/login", { method: "POST", headers: { "content-type": "application/json" }, body: "{" });
  assert.equal(broken.status, 400);
});

test("Hebrew in a PDF line is drawn in reading order, numbers and Latin names stay whole", () => {
  assert.equal(visual("Invoice 12"), "Invoice 12");
  assert.equal(visual("שלום"), "םולש");
  assert.equal(visual("הרצל 10, תל אביב"), "ביבא לת ,10 לצרה");
  assert.equal(visual("ניקיון (IT Support 24/7) 3 ימים"), "םימי 3 (IT Support 24/7) ןויקינ");
  assert.equal(visual('Bill to: לוי בע"מ'), 'Bill to: מ"עב יול');
});

test("payslips, invoices and quotes with Hebrew names download and carry a Hebrew font", async () => {
  const ts = new Date().toISOString();
  await db.prepare("INSERT INTO customers(id,company_name,created_at,updated_at) VALUES('he','חברת הניקיון בע\"מ',?,?)").run(ts, ts);
  await db.prepare("INSERT INTO employees(id,employee_number,full_name,created_at,updated_at) VALUES('he','HE','דנה כהן',?,?)").run(ts, ts);
  await db.prepare("INSERT INTO payroll(id,employee_id,month,created_at,updated_at) VALUES('he','he','2026-12',?,?)").run(ts, ts);
  const inv = (await invoice({ number: "חש-1", customer_id: "he", subtotal: 1, vat_rate: 0, total: 1 })).body,
    q = await (await call("accountant", "POST", "/quotes", { number: "הצ-1", title: "ניקיון", customer_id: "he" })).json();
  await db.prepare("UPDATE customers SET portal_token='portal-he' WHERE id='he'").run();
  for (const [role, url] of [
    ["accountant", `/invoices/${inv.id}/pdf`],
    ["accountant", `/quotes/${q.id}/pdf`],
    ["hr", "/payroll/he/pdf"],
    ["hr", "/payroll/batch/2026-12/pdf"],
    ["hr", `/public/portal/portal-he/invoices/${inv.id}/pdf`],
  ]) {
    const r = await call(role, "GET", url),
      body = Buffer.from(await r.arrayBuffer()).toString("latin1");
    assert.equal(r.status, 200, url);
    assert.match(body, /^%PDF/, url);
    assert.match(body, /Heebo/, url);
  }
  const name = (await call("hr", "GET", "/payroll/he/pdf")).headers.get("content-disposition");
  assert.equal(decodeURIComponent(name), "inline; filename*=UTF-8''payslip-2026-12-דנה-כהן.pdf");
});

test("a rejected quote that is corrected and emailed again can be signed", async () => {
  const mailer = require("../src/mailer"),
    real = mailer.sendQuoteEmail;
  await db.prepare("INSERT INTO customers(id,company_name,email,created_at,updated_at) VALUES('again','Again','again@example.com','x','x')").run();
  const q = await (await call("accountant", "POST", "/quotes", { number: "Q-AGAIN", title: "x", subtotal: 5000, vat_rate: 0, total: 5000, customer_id: "again" })).json(),
    url = `/public/quotes/${q.public_token}`,
    version = async () => (await (await s.send("GET", url)).json()).quote.version;
  assert.equal((await s.send("POST", url + "/reject", { version: await version() })).status, 200);
  await call("accountant", "PATCH", `/quotes/${q.id}`, { subtotal: 4500, vat_rate: 0, total: 4500 });
  mailer.sendQuoteEmail = async () => ({ sent: true });
  try {
    assert.equal((await call("accountant", "POST", `/quotes/${q.id}/email`)).status, 200);
    assert.equal((await db.prepare("SELECT status FROM quotes WHERE id=?").get(q.id)).status, "sent");
    assert.equal((await s.send("POST", url + "/accept", { signed_name: "Customer", version: await version() })).status, 200);
    await call("accountant", "POST", `/quotes/${q.id}/email`);
    assert.equal((await db.prepare("SELECT status FROM quotes WHERE id=?").get(q.id)).status, "accepted");
    const late = await (await call("accountant", "POST", "/quotes", { number: "Q-LATE", title: "x", subtotal: 1, vat_rate: 0, total: 1, customer_id: "again", status: "expired", valid_until: "2020-01-01" })).json();
    assert.equal((await call("accountant", "POST", `/quotes/${late.id}/email`)).status, 400, "nobody can sign it, so it is not sent");
    assert.equal((await db.prepare("SELECT status FROM quotes WHERE id=?").get(late.id)).status, "expired");
  } finally {
    mailer.sendQuoteEmail = real;
  }
});

test("an invoice made from a quote after midnight carries the date in Israel", async (t) => {
  const q = await (await call("accountant", "POST", "/quotes", { number: "Q-NIGHT", title: "x", subtotal: 1, vat_rate: 0, total: 1 })).json();
  t.mock.timers.enable({ apis: ["Date"], now: new Date("2026-12-31T23:00:00Z") });
  const { token } = await (await s.send("POST", "/auth/login", { email: s.users.accountant.email, password: require("./support").PASSWORD })).json();
  const r = await s.send("POST", `/quotes/${q.id}/convert`, { number: "INV-NIGHT" }, token);
  assert.equal((await r.json()).issue_date, "2027-01-01");
});

test("amounts that do not add up are refused, and an old odd record still takes a note and a payment", async () => {
  const ok = { subtotal: 1000, vat_rate: 18, vat_amount: 180, total: 1180 },
    odd = { subtotal: 1000, vat_rate: 18, vat_amount: 170, total: 1300 };
  let n = 0;
  for (const table of ["invoices", "quotes"]) {
    const make = (amounts) => call("accountant", "POST", `/${table}`, { number: `ADD-${++n}`, title: "x", issue_date: "2026-12-01", ...amounts }),
      row = (id) => db.prepare(`SELECT subtotal,vat_rate,vat_amount,total,notes,status FROM ${table} WHERE id=?`).get(id);
    for (const bad of [{ total: 5000 }, { subtotal: 1000 }, { ...ok, total: 1181 }, { ...ok, vat_amount: 170, total: 1170 }, { ...ok, vat_rate: 0 }, { ...ok, total: "abc" }, { ...ok, subtotal: -1000 }])
      assert.equal((await make(bad)).status, 400, `${table} ${JSON.stringify(bad)}`);
    // Nothing yet, a credit, no VAT, and one agora of rounding.
    for (const good of [{}, { subtotal: -100, vat_rate: 18, vat_amount: -18, total: -118 }, { subtotal: 100, vat_rate: 0, vat_amount: 0, total: 100 }, { subtotal: 2350.25, vat_rate: 18, vat_amount: 423.04, total: 2773.29 }])
      assert.equal((await make(good)).status, 201, `${table} ${JSON.stringify(good)}`);

    const { id } = await (await make(ok)).json(),
      patch = async (body) => (await call("accountant", "PATCH", `/${table}/${id}`, body)).status;
    for (const bad of [{ subtotal: 2000 }, { total: 1 }, { vat_rate: 0 }, { vat_amount: 0, notes: "x" }, { total: "" }]) assert.equal(await patch(bad), 400, `${table} ${JSON.stringify(bad)}`);
    assert.equal((await row(id)).total, 1180);
    assert.equal(await patch({ subtotal: 2000, vat_amount: 360, total: 2360 }), 200);

    await db.prepare(`UPDATE ${table} SET subtotal=?,vat_rate=?,vat_amount=?,total=? WHERE id=?`).run(...Object.values(odd), id);
    const done = table === "invoices" ? "paid" : "rejected";
    assert.equal(await patch({ notes: "Called the customer" }), 200);
    // A screen from before the release sends every field back.
    assert.equal(await patch({ ...odd, status: done }), 200);
    assert.deepEqual({ ...(await row(id)) }, { ...odd, notes: "Called the customer", status: done });
    assert.equal(await patch({ total: 1200 }), 400);
    assert.equal(await patch(ok), 200);
  }
});

test("every amount the screens can produce is accepted", () => {
  const { wrongAmounts } = require("../src/api");
  for (const rate of [0, 17, 17.5, 18])
    for (let agorot = 1; agorot < 400000; agorot += 7) {
      const vat = Math.round((agorot * rate) / 100),
        subtotal = agorot / 100,
        oldVat = Math.round(subtotal * (rate / 100) * 100) / 100;
      assert.ok(!wrongAmounts({ subtotal, vat_rate: rate, vat_amount: Number((vat / 100).toFixed(2)), total: Number(((agorot + vat) / 100).toFixed(2)) }), `${subtotal} at ${rate}`);
      assert.ok(!wrongAmounts({ subtotal, vat_rate: rate, vat_amount: Number(oldVat.toFixed(2)), total: Number((subtotal + oldVat).toFixed(2)) }), `old screen: ${subtotal} at ${rate}`);
    }
});
