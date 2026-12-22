const test = require("node:test");
const assert = require("node:assert/strict");
const { startOwnServer } = require("./support");
let s, call;
test.before(async () => {
  s = await startOwnServer();
  ({ call } = s);
});
test.after(() => s.stop());

test("choice lists hold every record by name, only for roles that fill such a form", async () => {
  const ts = new Date().toISOString();
  for (let i = 0; i < 120; i++)
    await s.db.prepare("INSERT INTO customers(id,company_name,phone,created_at,updated_at) VALUES(?,?,'050-0000000',?,?)").run(`c${i}`, `Customer ${i}`, ts, ts);
  const readers = {
    customers: ["super_admin", "administrator", "manager", "accountant", "read_only"],
    employees: ["super_admin", "administrator", "manager", "hr", "read_only"],
    users: ["super_admin", "administrator", "manager"],
  };
  for (const [entity, allowed] of Object.entries(readers))
    for (const role of Object.keys(s.users)) assert.equal((await call(role, "GET", `/options/${entity}`)).status, allowed.includes(role) ? 200 : 403, `${role} ${entity}`);
  const rows = await (await call("accountant", "GET", "/options/customers")).json();
  assert.ok(rows.length >= 120);
  assert.deepEqual(Object.keys(rows[0]).sort(), ["id", "label"]);
  assert.equal((await call("super_admin", "GET", "/options/sessions")).status, 404);
  assert.equal((await call("super_admin", "GET", "/options/constructor")).status, 404);
});

test("a search result can be opened by its id, wherever it is in the list", async () => {
  const list = await (await call("manager", "GET", "/customers?id=c0")).json();
  assert.deepEqual(list.data.map((c) => c.id), ["c0"]);
  const q = await (await call("accountant", "POST", "/quotes", { number: "Q-ID", title: "One" })).json();
  await call("accountant", "POST", "/quotes", { number: "Q-ID2", title: "Two" });
  assert.deepEqual((await (await call("accountant", "GET", `/quotes?id=${q.id}`)).json()).data.map((x) => x.number), ["Q-ID"]);
});

test("a file cannot get an access role that does not exist", async () => {
  await s.db.prepare("INSERT INTO documents(id,name,stored_name,access_role,created_at,updated_at) VALUES('d','f','f','administrator','x','x')").run();
  assert.equal((await call("administrator", "PATCH", "/documents/d", { access_role: "admin" })).status, 400);
});
