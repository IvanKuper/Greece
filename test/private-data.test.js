const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { startOwnServer } = require("./support");
let s, db, call;
test.before(async () => {
  s = await startOwnServer();
  ({ db, call } = s);
});
test.after(async () => {
  for (const { stored_name } of db.prepare("SELECT stored_name FROM documents WHERE stored_name IS NOT NULL").all())
    fs.rmSync(path.join(__dirname, "..", "storage", "uploads", stored_name), { force: true });
  await s.stop();
});
const notify = (id, userId, title) =>
  db.prepare("INSERT INTO notifications(id,user_id,type,title,created_at,updated_at) VALUES(?,?,'security',?,?,?)").run(id, userId, title, `2026-12-01T00:00:0${id}`, "x");

test("everyone reads and exports only their own notifications", async () => {
  await notify("1", s.users.super_admin.id, "ADMIN-ONLY");
  await notify("2", s.users.employee.id, "EMPLOYEE-ONLY");
  await notify("3", null, "FOR-ALL");
  for (const role of Object.keys(s.users)) {
    const mine = { super_admin: "ADMIN-ONLY", employee: "EMPLOYEE-ONLY" }[role];
    for (const url of ["/notifications?limit=100", "/export/notifications.csv", `/notifications?limit=100&user_id=${s.users.super_admin.id}`, "/notifications?limit=100&search=ONLY"]) {
      const text = await (await call(role, "GET", url)).text(),
        seen = ["ADMIN-ONLY", "EMPLOYEE-ONLY"].filter((t) => text.includes(t));
      assert.deepEqual(seen.filter((t) => t !== mine), [], `${role} ${url}`);
    }
    const all = await (await call(role, "GET", "/notifications?limit=100")).json();
    assert.ok(all.data.some((n) => n.title === "FOR-ALL"), role);
    assert.equal(all.pagination.total, all.data.length);
  }
});

test("a leave request is announced to those who decide on it, the decision to the employee", async () => {
  const ts = new Date().toISOString();
  await db.prepare("INSERT INTO employees(id,employee_number,full_name,email,created_at,updated_at) VALUES('e1','E1','Test employee',?,?,?)").run(s.users.employee.email, ts, ts);
  await db.prepare("INSERT INTO employees(id,employee_number,full_name,email,created_at,updated_at) VALUES('e2','E2','No account','none@example.com',?,?)").run(ts, ts);
  const row = await (await call("employee", "POST", "/portal/leave", { start_date: "2026-12-27", end_date: "2026-12-28", days: 2 })).json();
  await db.prepare("INSERT INTO leave_requests(id,employee_id,leave_type,start_date,end_date,status,created_at,updated_at) VALUES('l2','e2','sick','2026-12-27','2026-12-27','pending',?,?)").run(ts, ts);
  const receivers = async (title) =>
    (await db.prepare("SELECT r.name FROM notifications n LEFT JOIN users u ON u.id=n.user_id LEFT JOIN roles r ON r.id=u.role_id WHERE n.title=? AND (u.email LIKE '%@example.com' OR u.id IS NULL) ORDER BY r.name").all(title)).map((x) => x.name);
  assert.deepEqual(await receivers("New leave request"), ["administrator", "hr", "super_admin"]);
  for (const id of [row.id, "l2"]) assert.equal((await call("hr", "POST", `/leave/${id}/decision`, { decision: "approved" })).status, 200);
  assert.deepEqual(await receivers("Leave request approved"), ["employee"]);
});

test("company money on the dashboard only for roles that work with it", async () => {
  await call("accountant", "POST", "/transactions", { type: "income", amount: 10, date: "2026-12-01" });
  for (const role of Object.keys(s.users)) {
    const d = await (await call(role, "GET", "/dashboard")).json(),
      expected = !["employee", "hr"].includes(role);
    assert.equal("revenue" in d.kpis && "outstanding" in d.kpis && "profit" in d.kpis, expected, role);
    assert.equal(d.cashflow.length + d.pipeline.length > 0, expected, role);
    assert.equal(typeof d.kpis.employees, "number");
  }
});

test("a file comes back unchanged, and one above the role cannot be read, opened up or deleted", async () => {
  const bytes = Buffer.from([0, 255, 13, 10, 65]),
    upload = async (access_role) =>
      (await call("super_admin", "POST", "/files", { name: "חוזה 1.png", access_role, data: `data:image/png;base64,${bytes.toString("base64")}` })).json(),
    open = await upload("employee"),
    secret = await upload("administrator"),
    r = await call("employee", "GET", `/files/${open.id}/download`);
  assert.equal(r.status, 200);
  assert.equal(r.headers.get("content-type"), "image/png");
  assert.match(r.headers.get("content-disposition"), /^attachment;.*filename\*=UTF-8''%D7%97/);
  assert.deepEqual(Buffer.from(await r.arrayBuffer()), bytes);
  for (const [method, url, body] of [
    ["GET", `/files/${secret.id}/download`],
    ["PATCH", `/documents/${secret.id}`, { access_role: "employee" }],
    ["DELETE", `/documents/${secret.id}`],
  ])
    assert.equal((await call("manager", method, url, body)).status, 403, method);
  // A record that points at someone else's stored file would open it.
  const fake = await (await call("manager", "POST", "/documents", { name: "x", stored_name: secret.stored_name, access_role: "employee" })).json();
  assert.equal((await call("manager", "GET", `/files/${fake.id}/download`)).status, 404);
  await call("manager", "PATCH", `/documents/${open.id}`, { name: "renamed", stored_name: secret.stored_name });
  const after = await db.prepare("SELECT name,stored_name FROM documents WHERE id=?").get(open.id);
  assert.deepEqual([after.name, after.stored_name], ["renamed", open.stored_name]);
  assert.equal((await call("administrator", "PATCH", `/documents/${secret.id}`, { access_role: "manager" })).status, 200);
});

test("the name of a file above the role shows in no list", async () => {
  const customer = (await db.prepare("SELECT id FROM customers LIMIT 1").get()).id,
    add = (name, access_role) => call("super_admin", "POST", "/documents", { name, access_role, entity_type: "customer", entity_id: customer });
  await add("Letter-SECRET", "administrator");
  await add("Letter-OPEN", "read_only");
  for (const role of ["manager", "read_only", "administrator"])
    for (const url of ["/documents?limit=100", "/documents?search=Letter", "/search?q=Letter", "/export/documents.csv", `/customers/${customer}/360`]) {
      const text = await (await call(role, "GET", url)).text();
      assert.deepEqual([text.includes("Letter-OPEN"), text.includes("Letter-SECRET")], [true, role === "administrator"], `${role} ${url}`);
    }
});

test("old leave requests that were stored for everyone are shown to nobody", async () => {
  await db.prepare("INSERT INTO notifications(id,user_id,type,title,created_at,updated_at) VALUES('old',NULL,'leave','OLD-LEAVE','2099-01-01','x')").run();
  for (const url of ["/notifications?limit=100", "/export/notifications.csv", "/dashboard"])
    assert.ok(!(await (await call("employee", "GET", url)).text()).includes("OLD-LEAVE"), url);
});

test("a visitor's request that could not be saved shows in monitoring", async () => {
  const r = await s.send("POST", "/public/applications", { job_id: "gone", full_name: "Visitor", phone: "050-0000000", email: "v@example.com" });
  assert.equal(r.status, 400);
  // Written after the answer, so a slow computer needs a moment
  const saved = async () => (await db.prepare("SELECT count(*) n FROM monitoring_events WHERE event_type='unhandled_error'").get()).n > 0;
  for (let i = 0; i < 100 && !(await saved()); i++) await new Promise((done) => setTimeout(done, 30));
  assert.equal(await saved(), true);
});

test("messages to customers go out only from roles that manage customers", async () => {
  await db.prepare("INSERT INTO provider_integrations(id,provider,category,mode,created_at,updated_at) VALUES('w','whatsapp','x','sandbox','x','x') ON CONFLICT DO NOTHING").run();
  for (const role of Object.keys(s.users)) {
    const { status } = await call(role, "POST", "/integrations/whatsapp/jobs", { payload: {} });
    assert.equal(status, ["super_admin", "administrator", "manager"].includes(role) ? 201 : 403, role);
  }
});
