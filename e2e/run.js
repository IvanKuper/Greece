// Names of the workspace page (public/crm.js), used inside page.evaluate.
/* global token:writable, current:writable, mailStatus:writable, cache, openModule, openForm, openEdit, removeRecord, goToSearchResult, customer360, promptForm, inputField */
const puppeteer = require("puppeteer-core");
const { AxePuppeteer } = require("@axe-core/puppeteer");
const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const { db } = require("../src/db");

const base = process.env.E2E_BASE_URL || "http://localhost:3000";

// The six digits an authenticator app shows for this secret (base32 of "Hello!" and four more bytes) right now.
const TOTP_SECRET = "JBSWY3DPEHPK3PXP";
function totpCode() {
  const step = Buffer.alloc(8);
  step.writeBigUInt64BE(BigInt(Math.floor(Date.now() / 30000)));
  const mac = crypto.createHmac("sha1", Buffer.from("48656c6c6f21deadbeef", "hex")).update(step).digest(),
    at = mac[mac.length - 1] & 15;
  return String((mac.readUInt32BE(at) & 0x7fffffff) % 1000000).padStart(6, "0");
}
const signIn = async (page) => {
  await page.waitForSelector('#loginForm button[type="submit"]');
  await page.type('#loginForm input[name="email"]', "admin@greece.co.il");
  await page.type('#loginForm input[name="password"]', "Admin123!");
  await page.click('#loginForm button[type="submit"]');
};

const clickSubmit = (page) =>
  page.click('#stable-contact-form button[type="submit"]');

(async () => {
  const browser = await puppeteer.launch({
    executablePath:
      process.env.CHROME_PATH ||
      "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
    headless: true,
    args: ["--no-sandbox"],
  });
  try {
    const page = await browser.newPage(),
      errors = [];
    await page.setViewport({ width: 1440, height: 900 });
    page.on("pageerror", (error) => errors.push(error.message));
    await page.goto(base + "/", { waitUntil: "networkidle0" });
    await page.waitForFunction(() =>
      document.body.textContent.includes("GREECE") ||
      document.body.textContent.includes("כוח אדם"),
    );
    await page.waitForSelector("#stable-contact-form");

    const crmLink = await page.$('a[href="/crm"]');
    assert.ok(crmLink, "Homepage navigation is missing the CRM link");
    assert.ok(await page.$(".skip-link"));
    assert.ok(await page.$('#main-content[role="main"], main#main-content'));
    assert.ok(
      await page.evaluate(() =>
        [...document.scripts].some((script) =>
          script.src.includes("/assets/index-B83c03c98.js"),
        ),
      ),
      "The original homepage bundle is not loaded",
    );

    const publicA11y = await new AxePuppeteer(page).analyze();
    assert.equal(
      publicA11y.violations.filter((violation) => violation.impact === "critical")
        .length,
      0,
      "Public page has critical accessibility violations",
    );

    await page.click("[data-service='staffing']");
    await clickSubmit(page);
    await page.type('[data-contact-field="location"]', "Tel Aviv");
    await page.type('[data-contact-field="workers"]', "4");
    await page.type(
      '[data-contact-field="message"]',
      "Automated contact flow test",
    );
    await clickSubmit(page);
    await page.type('[data-contact-field="full_name"]', "E2E Contact");
    await page.type('[data-contact-field="phone"]', "0500009999");
    await page.type('[data-contact-field="email"]', "e2e-contact@example.com");
    await page.type('[data-contact-field="company"]', "E2E Ltd");
    await clickSubmit(page);
    await clickSubmit(page);
    await page.waitForFunction(() =>
      document.body.textContent.includes("הפנייה נשלחה בהצלחה") ||
      document.body.textContent.includes("תודה! הפנייה נשלחה בהצלחה"),
    );
    assert.ok(
      db.prepare("SELECT 1 FROM leads WHERE email=?").get(
        "e2e-contact@example.com",
      ),
      "Contact was not saved",
    );
    assert.deepEqual(errors, [], "Public home emitted browser errors");
    console.log("✓ Original homepage frontend, CRM link, contact form, and accessibility");

    await page.goto(base + "/#jobs", { waitUntil: "networkidle0" });
    await page.waitForFunction(() =>
      [...document.querySelectorAll("button")].some((button) =>
        button.textContent.includes("הגש מועמדות"),
      ),
    );
    await page.evaluate(() =>
      [...document.querySelectorAll("button")]
        .find((button) => button.textContent.includes("הגש מועמדות"))
        .click(),
    );
    await page.type('input[placeholder="הכניסו את שמכם"]', "E2E Applicant");
    await page.type('input[placeholder="050-0000000"]', "0500008888");
    await page.type('input[placeholder="email@example.com"]', "e2e-applicant@example.com");
    await page.type(
      'textarea[placeholder="ספרו לנו קצת על עצמכם"]',
      "Automated application flow test",
    );
    await page.evaluate(() =>
      [...document.querySelectorAll("button")]
        .find((button) => button.textContent.includes("שלח מועמדות"))
        .click(),
    );
    await page.waitForFunction(() =>
      document.body.textContent.includes("המועמדות נשלחה בהצלחה"),
    );
    assert.ok(
      db.prepare("SELECT 1 FROM job_applications WHERE email=?").get(
        "e2e-applicant@example.com",
      ),
      "Application was not saved",
    );
    console.log("✓ Job application flow");

    for (const route of [
      "/about",
      "/contact",
      "/certifications",
      "/process",
    ]) {
      const routePage = await browser.newPage(),
        routeErrors = [];
      routePage.on("pageerror", (error) => routeErrors.push(error.message));
      await routePage.goto(base + route, { waitUntil: "networkidle0" });
      assert.ok(
        (await routePage.$eval("body", (element) => element.innerText.length)) >
          100,
        `${route} did not render`,
      );
      assert.ok(await routePage.$('a[href="/crm"]'));
      assert.ok(await routePage.$('footer a[href="/accessibility"]'), `${route} footer has no accessibility statement link`);
      assert.match(
        await routePage.$eval(".wa-float", (a) => a.href + " " + a.getAttribute("aria-label")),
        /^https:\/\/wa\.me\/972508816116\?text=\S+ \S/,
        `${route} has no labelled WhatsApp button`,
      );
      assert.deepEqual(routeErrors, [], `${route} emitted browser errors`);
      await routePage.close();
    }
    console.log("✓ Public routes render and link to CRM, accessibility statement and WhatsApp");

    const statementPage = await browser.newPage();
    await statementPage.setViewport({ width: 360, height: 740 });
    await statementPage.goto(base + "/accessibility", { waitUntil: "networkidle0" });
    assert.match(await statementPage.$eval("h1", (h) => h.textContent), /הצהרת נגישות/);
    const statementA11y = await new AxePuppeteer(statementPage).analyze();
    assert.deepEqual(
      statementA11y.violations.map((v) => v.id),
      [],
      "Accessibility statement page has accessibility violations",
    );
    await statementPage.close();
    console.log("✓ Accessibility statement page has no axe violations");

    const navigationPage = await browser.newPage();
    await navigationPage.goto(base + "/process#about", {
      waitUntil: "networkidle0",
    });
    await navigationPage.waitForFunction(
      () => location.pathname === "/about" && location.hash === "",
    );
    await navigationPage.close();
    console.log("✓ Legacy broken hash routes normalize correctly");

    const themePage = await browser.newPage();
    await themePage.setViewport({ width: 390, height: 844 });
    await themePage.goto(base + "/", { waitUntil: "networkidle0" });
    const dark = await themePage.$eval(
      "body",
      (element) => getComputedStyle(element).backgroundColor,
    );
    await themePage.evaluate(() => {
      const buttons = [...document.querySelectorAll("button")];
      const themeButton = buttons.find((button) => {
        const label = `${button.getAttribute("aria-label") || ""} ${button.title || ""}`;
        return /theme|dark|light|מצב|ערכת|צבע/i.test(label);
      });
      if (!themeButton) throw new Error("Theme button not found");
      themeButton.click();
    });
    await new Promise((resolve) => setTimeout(resolve, 450));
    const light = await themePage.$eval(
      "body",
      (element) => getComputedStyle(element).backgroundColor,
    );
    assert.notEqual(dark, light);
    assert.ok(await themePage.$('a[href="/crm"]'));
    await themePage.close();
    console.log("✓ Dark/light theme and mobile CRM access");

    const crmPage = await browser.newPage(),
      crmErrors = [];
    crmPage.on("pageerror", (error) => crmErrors.push(error.message));
    await crmPage.goto(base + "/crm", { waitUntil: "networkidle0" });
    await signIn(crmPage);
    await crmPage.waitForFunction(() =>
      document.body.textContent.includes("Executive overview"),
    );
    const crmA11y = await new AxePuppeteer(crmPage).analyze();
    assert.equal(
      crmA11y.violations.filter((violation) => violation.impact === "critical")
        .length,
      0,
      "CRM has critical accessibility violations",
    );
    console.log("✓ CRM login and authenticated dashboard");

    // The mail check can take 15 seconds when the mail host does not answer: the dashboard must not wait for it.
    const mailChecks = [];
    await crmPage.setRequestInterception(true);
    const holdMailCheck = (request) =>
      request.url().endsWith("/system/email-status") ? mailChecks.push(request) : request.continue();
    crmPage.on("request", holdMailCheck);
    const answerMailCheck = (body) =>
      mailChecks.shift().respond({ status: 200, contentType: "application/json", body: JSON.stringify(body) });
    const mailWarning = () => crmPage.$eval("#content", (c) => c.textContent.includes("Email delivery requires configuration"));
    await crmPage.evaluate(() => { mailStatus = null; openModule("dashboard"); });
    await crmPage.waitForSelector("#content .kpi", { timeout: 5000 });
    assert.equal(await mailWarning(), false, "no warning before the answer");
    await crmPage.evaluate(() => openModule("invoices"));
    await crmPage.waitForSelector("#content table");
    await crmPage.evaluate(() => openModule("dashboard"));
    await crmPage.waitForSelector("#content .kpi", { timeout: 5000 });
    assert.equal(mailChecks.length, 1, "one check at a time");
    await answerMailCheck({ configured: true, connected: false, recipient: "owner@example.com", error: "Connection timeout" });
    await crmPage.waitForFunction(() => document.querySelector("#mailStatus").textContent.includes("owner@example.com"), { timeout: 5000 });
    // Coming back shows the last known answer at once, and a working mail service clears it.
    await crmPage.evaluate(() => openModule("dashboard"));
    await crmPage.waitForSelector("#content .kpi", { timeout: 5000 });
    assert.equal(await mailWarning(), true, "the last known warning is there at once");
    await answerMailCheck({ configured: true, connected: true, recipient: "owner@example.com" });
    await crmPage.waitForFunction(() => !document.querySelector("#mailStatus").textContent, { timeout: 5000 });
    crmPage.off("request", holdMailCheck);
    await crmPage.setRequestInterception(false);
    console.log("✓ The dashboard does not wait for the mail check");

    // Someone clicks on before the server answered: the late answer, a form or a question must stay with its own screen.
    const held = [],
      seen = {},
      pause = (ms) => new Promise((done) => setTimeout(done, ms));
    let hold = () => false;
    const holdRequest = (request) => (hold(request) ? held.push(request) : request.continue());
    await crmPage.setRequestInterception(true);
    crmPage.on("request", holdRequest);
    const go = async (module) => {
      await crmPage.evaluate((m) => { openModule(m); }, module);
      if (!hold({ url: () => `/${module}?`, method: () => "GET" })) await crmPage.waitForSelector("#content table");
    };
    const waiting = async () => {
      for (let i = 0; !held.length; i++) {
        assert.ok(i < 100, "no request within 5 seconds: " + hold);
        await pause(50);
      }
    };
    const answer = async (status, body) => {
      await waiting();
      hold = () => false;
      const request = held.shift();
      await request.respond({ status, contentType: "application/json", body: JSON.stringify(body) });
      await pause(300);
      return new URL(request.url()).pathname.split("/")[3];
    };
    const closeForms = () => crmPage.evaluate(() => { while (document.querySelector("#modal")) document.querySelector("#modal .icon-btn").click(); });
    const heading = () => crmPage.$eval("#content", (c) => c.querySelector("h1")?.textContent || c.textContent);
    const late = { data: [{ id: "late", company_name: "Late" }], pagination: { total: 1, page: 1, pages: 1 } };

    hold = (r) => r.url().includes("/customers?");
    await go("customers");
    await waiting();
    await go("invoices");
    await answer(200, late);
    seen.lateTable = await heading();
    seen.lateRows = await crmPage.evaluate(() => cache.invoices.some((r) => r.id === "late"));

    hold = (r) => r.url().includes("/customers?");
    await go("customers");
    await waiting();
    await go("invoices");
    await crmPage.evaluate("page = 3");
    await answer(200, { data: [], pagination: { total: 1, page: 2, pages: 1 } });
    seen.page = await crmPage.evaluate("page");

    hold = (r) => r.url().includes("/customers?");
    await go("customers");
    await waiting();
    await go("invoices");
    await answer(500, {});
    seen.lateError = await heading();

    // Until the new screen arrives, the buttons of the old one would act under the new screen's name.
    hold = (r) => r.url().includes("/business-settings");
    await crmPage.evaluate(() => { openModule("settings"); });
    seen.oldButtons = (await crmPage.$$("#content button")).length;
    await answer(200, { company_name: "X" });
    seen.ownAnswer = (await crmPage.$$("#content button")).length;

    // A form stays open with what was typed, and is saved to the list it was opened from.
    await go("customers");
    await crmPage.evaluate(() => openForm(null));
    await crmPage.type('#recordForm [name="company_name"]', "Kept");
    await crmPage.type('#recordForm [name="phone"]', "0501234567");
    await go("invoices");
    await crmPage.evaluate(() => openForm({ id: "second", number: "2" }));
    seen.forms = (await crmPage.$$("#recordForm")).length;
    seen.typed = await crmPage.$eval('#recordForm [name="company_name"]', (f) => f.value);
    hold = (r) => r.method() !== "GET";
    await crmPage.$eval("#recordForm", (f) => f.requestSubmit());
    await waiting();
    await closeForms();
    await crmPage.evaluate(() => openForm({ id: "second", number: "2" }));
    seen.savedTo = await answer(201, {});
    seen.nextForm = (await crmPage.$$("#recordForm")).length;
    await closeForms();

    await go("customers");
    await crmPage.evaluate(() => { removeRecord("none"); });
    await go("invoices");
    hold = (r) => r.method() === "DELETE";
    await crmPage.click("#confirmOk");
    seen.deletedFrom = await answer(200, {});

    await go("customers");
    await crmPage.evaluate("selectedIds.add('none'); bulkDelete(); 0");
    await go("invoices");
    hold = (r) => r.method() === "DELETE";
    await crmPage.click("#confirmOk");
    seen.bulkDeletedFrom = await answer(200, {});

    // The list is refreshed after a delete, but not on top of the customer opened meanwhile.
    await go("customers");
    await crmPage.evaluate(() => { removeRecord("none"); });
    hold = (r) => r.method() === "DELETE";
    await crmPage.click("#confirmOk");
    await waiting();
    const opened = await crmPage.evaluate(() => { customer360(cache.customers[0].id); return cache.customers[0].company_name; });
    await crmPage.waitForSelector("#aiSummaryArea");
    await answer(200, {});
    seen.staysOnCustomer = (await heading()) === opened;

    // The question on top answers for itself, not for the one below it.
    await crmPage.evaluate(() => {
      promptForm("First", [{ name: "a", label: "A" }]);
      promptForm("Second", [{ name: "b", label: "B" }]);
    });
    await crmPage.$$eval("#promptCancel", (b) => b.at(-1).click());
    seen.questionLeft = await crmPage.$$eval("#promptModal h2", (h) => h.map((x) => x.textContent).join());
    await crmPage.$$eval("#promptCancel", (b) => b[0].click());

    // A search result opens its record only while its own screen is shown.
    hold = (r) => r.url().includes("/tasks?id=");
    await crmPage.evaluate(() => { goToSearchResult("tasks", "late"); });
    await waiting();
    await go("invoices");
    await answer(200, { data: [{ id: "late", title: "Late" }] });
    seen.lateForm = (await crmPage.$$("#recordForm")).length;
    await closeForms();
    crmPage.off("request", holdRequest);
    await crmPage.setRequestInterception(false);
    assert.deepEqual(seen, {
      lateTable: "Invoices", lateRows: false, lateError: "Invoices", page: 3, oldButtons: 0, ownAnswer: 1,
      forms: 1, typed: "Kept", savedTo: "customers", nextForm: 1, deletedFrom: "customers", bulkDeletedFrom: "customers",
      staysOnCustomer: true, questionLeft: "First", lateForm: 0,
    });
    console.log("✓ A late answer, form or question stays with its own screen");

    // After 15 minutes the token is no longer accepted: the next call renews it and the screen still loads.
    await crmPage.evaluate(() => {
      token = localStorage.accessToken = "expired";
      openModule("invoices");
    });
    await crmPage.waitForSelector("#content table");
    assert.notEqual(await crmPage.evaluate(() => localStorage.accessToken), "expired");
    console.log("✓ An expired sign-in is renewed");

    // A double click opens one form, not an empty second one on top.
    await crmPage.evaluate(() => Promise.all([openForm(null), openForm(null)]));
    await crmPage.waitForSelector('#recordForm [name="subtotal"]');
    assert.equal((await crmPage.$$("#recordForm")).length, 1);
    await crmPage.type('#recordForm [name="subtotal"]', "1234.5");
    const amounts = await crmPage.evaluate(() => {
      const f = document.querySelector("#recordForm").elements;
      return { rate: Number(f.vat_rate.value), vat: Number(f.vat_amount.value), total: Number(f.total.value), valid: f.subtotal.checkValidity(), dated: Boolean(f.issue_date.value) };
    });
    assert.ok(amounts.rate > 0 && amounts.valid && amounts.dated, "a new invoice starts with VAT and a date and takes agorot");
    assert.equal(amounts.vat, Math.round(1234.5 * amounts.rate) / 100);
    assert.equal(amounts.total, Math.round((1234.5 + amounts.vat) * 100) / 100);
    assert.equal(await crmPage.$$eval("#recordForm input, #recordForm select, #recordForm textarea", (f) => f.filter((x) => !x.labels.length).length), 0, "every field has a label");
    const halfAgora = await crmPage.evaluate(() => {
      const f = document.querySelector("#recordForm").elements;
      f.vat_rate.value = 18;
      f.subtotal.value = "2350.25";
      f.subtotal.dispatchEvent(new Event("input"));
      return [f.vat_amount.value, f.total.value];
    });
    assert.deepEqual(halfAgora, ["423.05", "2773.30"]);
    console.log("✓ New invoice form: VAT, agorot and labels");

    // Someone marks the invoice paid while it is open here: saving the notes must not turn it back.
    await crmPage.evaluate(() => document.querySelector("#modal").remove());
    const openInvoice = db.prepare("SELECT id,total FROM invoices LIMIT 1").get();
    await crmPage.evaluate((id) => openEdit(id), openInvoice.id);
    await crmPage.waitForSelector('#recordForm [name="notes"]');
    db.prepare("UPDATE invoices SET status='paid' WHERE id=?").run(openInvoice.id);
    await crmPage.$eval('#recordForm [name="notes"]', (el) => (el.value = "Only the notes"));
    await crmPage.click("#recordForm .modal-actions .btn:not(.secondary)");
    await crmPage.waitForFunction(() => !document.querySelector("#modal"));
    assert.deepEqual({ ...(db.prepare("SELECT status,notes,total FROM invoices WHERE id=?").get(openInvoice.id)) }, { status: "paid", notes: "Only the notes", total: openInvoice.total });
    // The amounts of a payslip add up only together.
    const payslip = await crmPage.evaluate(async () => {
      current = "payroll";
      cache.payroll = [{ id: "p", month: "2026-12", base_salary: 10000, bonuses: 0, deductions: 0, tax: 0, net_salary: 10000, status: "draft" }];
      await openForm(cache.payroll[0]);
      const real = window.api,
        sent = new Promise((done) => (window.api = (url, opt) => (opt?.method === "PATCH" ? done(Object.keys(JSON.parse(opt.body)).sort()) || new Promise(() => {}) : real(url, opt))));
      document.querySelector('#recordForm [name="base_salary"]').value = 11000;
      document.querySelector("#recordForm .modal-actions .btn:not(.secondary)").click();
      const fields = await sent;
      window.api = real;
      document.querySelector("#modal").remove();
      return fields;
    });
    assert.deepEqual(payslip, ["base_salary", "bonuses", "deductions", "net_salary", "tax"]);
    console.log("✓ Saving a form keeps what others changed meanwhile");

    // An old value that the list does not offer survives opening and saving the form.
    const kept = await crmPage.evaluate(() => {
      current = "deals";
      const read = (html) => { const box = document.createElement("div"); box.innerHTML = html; return box.querySelector("select").value; };
      return [read(inputField("stage", "new")), read(inputField("stage", "won")), read(inputField("stage", null)), read(inputField("stage"))];
    });
    assert.deepEqual(kept, ["new", "won", "", "qualification"]);
    assert.deepEqual(crmErrors, [], "CRM emitted browser errors");
    await crmPage.close();
    console.log("✓ Editing keeps values that are not in a list");

    db.prepare("UPDATE users SET two_factor_enabled=1,two_factor_secret=? WHERE email=?").run(TOTP_SECRET, "admin@greece.co.il");
    const context = await browser.createBrowserContext(),
      codePage = await context.newPage();
    await codePage.goto(base + "/crm#reset=already-used", { waitUntil: "networkidle0" });
    await codePage.click("#pwCancel");
    await signIn(codePage);
    await codePage.waitForSelector('#promptFormEl [name="code"]');
    await codePage.type('#promptFormEl [name="code"]', totpCode());
    await codePage.click("#promptFormEl .btn:not(.secondary)");
    await codePage.waitForFunction(() => document.querySelector("#content .kpis"));
    await context.close();
    console.log("✓ Sign-in with a two-factor code, also from a reset link");

    // What a customer sees on a phone: the portal, and a quote whose price changes while it is open.
    const stamp = new Date().toISOString(),
      customer = db.prepare("SELECT id FROM customers LIMIT 1").get(),
      quotePage = await browser.newPage();
    db.prepare("UPDATE customers SET portal_token='e2e-portal' WHERE id=?").run(customer.id);
    db.prepare("INSERT INTO quotes(id,number,title,customer_id,status,subtotal,vat_rate,vat_amount,total,public_token,created_at,updated_at) VALUES('e2e-quote','Q-E2E','ניקיון משרדים',?,'sent',100,18,18,118,'e2e-token',?,?)").run(customer.id, stamp, stamp);
    await quotePage.setViewport({ width: 390, height: 844 });
    for (const url of ["/portal.html?token=e2e-portal", "/quote.html?token=e2e-token"]) {
      await quotePage.goto(base + url, { waitUntil: "networkidle0" });
      if (url.startsWith("/portal")) await quotePage.click("#newRequestBtn");
      assert.ok(await quotePage.evaluate(() => document.documentElement.scrollWidth <= innerWidth), url + " fits a phone");
      const found = (await new AxePuppeteer(quotePage).analyze()).violations.filter((v) => ["critical", "serious"].includes(v.impact));
      assert.deepEqual(found.map((v) => v.id + " " + v.nodes[0].target), [], url);
    }
    db.prepare("UPDATE quotes SET subtotal=1000,vat_amount=180,total=1180,updated_at='changed' WHERE id='e2e-quote'").run();
    await quotePage.type("#signedName", "Customer");
    await quotePage.click("#acceptBtn");
    await quotePage.waitForFunction(() => document.querySelector("#error")?.textContent.includes("עודכנה"));
    assert.match(await quotePage.$eval(".grand", (e) => e.textContent), /1,180/);
    await quotePage.type("#signedName", "Customer");
    await quotePage.click("#acceptBtn");
    await quotePage.waitForFunction(() => document.querySelector(".badge.accepted"));
    await quotePage.close();
    console.log("✓ Customer portal and quote signing on a phone");
  } finally {
    db.prepare("DELETE FROM quotes WHERE id='e2e-quote'").run();
    db.prepare("UPDATE customers SET portal_token=NULL WHERE portal_token='e2e-portal'").run();
    db.prepare("UPDATE users SET two_factor_enabled=0,two_factor_secret=NULL WHERE email=? AND two_factor_secret=?").run("admin@greece.co.il", TOTP_SECRET);
    db.prepare("DELETE FROM leads WHERE email=?").run(
      "e2e-contact@example.com",
    );
    db.prepare("DELETE FROM job_applications WHERE email=?").run(
      "e2e-applicant@example.com",
    );
    await browser.close();
  }
})().catch((error) => {
  console.error(error);
  process.exit(1);
});
