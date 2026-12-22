// Runs on its own throwaway database, so the shared development data is never touched.
const os = require("os");
const fs = require("fs");
const path = require("path");
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "greece-security-"));
process.env.DATABASE_PATH = path.join(dir, "app.db");
const test = require("node:test");
const assert = require("node:assert/strict");
const crypto = require("crypto");
const { spawnSync } = require("child_process");
const bcrypt = require("bcryptjs");
const app = require("../src/app");
const { db } = require("../src/db");

const ROLES = ["super_admin", "administrator", "manager", "accountant", "hr", "employee", "read_only"];
const PASSWORD = "A-unique-test-password1";
const HASH = bcrypt.hashSync(PASSWORD, 4);
const roleId = (name) => db.prepare("SELECT id FROM roles WHERE name=?").get(name).id;
const userRow = (id) => db.prepare("SELECT * FROM users WHERE id=?").get(id);
const users = {},
  tokens = {};
let server, base;

function addUser(role) {
  const id = crypto.randomUUID(),
    ts = new Date().toISOString();
  db.prepare("INSERT INTO users VALUES(?,?,?,?,?,1,0,?,0,NULL,?,?)").run(
    id, `Test ${role}`, `${id}@example.com`, HASH, roleId(role), `SECRET${id}`, ts, ts,
  );
  return id;
}
async function login(id) {
  const r = await fetch(base + "/api/v1/auth/login", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ email: userRow(id).email, password: PASSWORD }),
  });
  assert.equal(r.status, 200);
  return (await r.json()).token;
}
// A new address per request, so the per-address rate limit never hides a result.
let address = 0;
const from = () => ({ "x-forwarded-for": `10.0.${(++address >> 8) & 255}.${address & 255}` });
const call = (role, method, url, body) =>
  fetch(base + "/api/v1" + url, {
    method,
    headers: { "content-type": "application/json", authorization: "Bearer " + tokens[role], ...from() },
    body: method === "GET" ? undefined : JSON.stringify(body || {}),
  });

test.before(async () => {
  server = app.listen(0);
  await new Promise((r) => server.once("listening", r));
  base = `http://127.0.0.1:${server.address().port}`;
  for (const role of ROLES) {
    users[role] = addUser(role);
    tokens[role] = await login(users[role]);
  }
});
test.after(() => {
  server.close();
  server.closeAllConnections();
  db.close();
  fs.rmSync(dir, { recursive: true, force: true });
});

// Who may pass the permission check. Empty bodies and unknown ids keep the allowed calls harmless.
const SA = "super_admin", AD = "administrator", MG = "manager", AC = "accountant", HR = "hr", EM = "employee", RO = "read_only";
const ACCESS = {
  "GET /dashboard": ROLES,
  "GET /customers": [SA, AD, MG, RO],
  "GET /projects": [SA, AD, MG, EM, RO],
  "GET /tasks": [SA, MG, EM, RO],
  "GET /employees": [SA, MG, HR, RO],
  "GET /attendance": [SA, AD, HR, RO],
  "GET /payroll": [SA, HR, RO],
  "GET /transactions": [SA, AD, AC, RO],
  "GET /invoices": [SA, AC, RO],
  "GET /quotes": [SA, AC, RO],
  "GET /reports/finance": [SA, AD, AC],
  "GET /users": [SA, AD],
  "GET /export/users.csv": [SA, AD],
  "GET /audit_logs": [SA, AD],
  "GET /export/audit_logs.csv": [SA, AD],
  "GET /business-settings": [SA, AD],
  "GET /integrations": [SA, AD],
  "GET /security/overview": [SA, AD],
  "GET /monitoring/overview": [SA, AD],
  "GET /auth/roles": [SA, AD],
  "GET /backups": [SA, AD],
  "GET /backups/none/download": [SA],
  "POST /customers": [SA, AD, MG],
  "POST /transactions": [SA, AD, AC],
  "POST /quotes": [SA, AC],
  "POST /payroll": [SA, HR],
  "POST /auth/users/invite": [SA, AD],
  "PATCH /users/none": [SA, AD],
  "PATCH /users/none/role": [SA, AD],
  "DELETE /users/none": [SA, AD],
  "DELETE /quotes/none": [SA, AC],
};
for (const role of ROLES)
  test(`${role} reaches only what the role allows`, async () => {
    const wrong = [];
    for (const [label, allowed] of Object.entries(ACCESS)) {
      const [method, url] = label.split(" "),
        { status } = await call(role, method, url);
      if ((status !== 403) !== allowed.includes(role) || status === 401 || status === 429 || status >= 500) wrong.push(`${status} ${label}`);
    }
    assert.deepEqual(wrong, []);
  });

test("no role ever receives a password hash or a two-factor secret", async () => {
  // A row written before audit entries were cleaned.
  db.prepare("INSERT INTO audit_logs VALUES(?,?,?,?,?,?,?,?,?,?)").run(
    crypto.randomUUID(), null, "users.update", "users", users.employee,
    JSON.stringify(userRow(users.employee)), JSON.stringify(userRow(users.employee)), "", "", new Date().toISOString(),
  );
  const patched = await call(SA, "PATCH", `/users/${users.employee}`, { name: "Renamed" });
  assert.equal(patched.status, 200);
  const values = db.prepare("SELECT password_hash h,two_factor_secret s FROM users").all().flatMap((u) => [u.h, u.s]).filter(Boolean);
  const leaks = (text) => /password_hash|two_factor_secret/.test(text) || values.some((v) => text.includes(v));
  assert.ok(!leaks(await patched.text()), "PATCH response");
  const stored = db.prepare("SELECT before_data,after_data FROM audit_logs WHERE entity_id=? ORDER BY rowid DESC LIMIT 1").get(users.employee);
  assert.ok(!leaks(JSON.stringify(stored)), "stored audit entry");

  const id = { customers: db.prepare("SELECT id FROM customers").get().id, employees: db.prepare("SELECT id FROM employees").get().id };
  const paths = app.router.stack
    .filter((l) => l.route?.methods.get && String(l.route.path).startsWith("/api/") && !/stream|\/backups\/:id/.test(l.route.path))
    .map((l) => l.route.path);
  const tables = paths.map((p) => p.match(/^\/api\/v1\/([a-z_]+)$/)?.[1]).filter(Boolean);
  const urls = paths
    .flatMap((p) => (p.includes(":table") ? tables.map((t) => p.replace(":table", t)) : [p]))
    .map((p) => p.replace(/(customers|employees)\/:id/, (_, t) => `${t}/${id[t]}`).replace(/:\w+/g, "none"));
  assert.ok(urls.includes("/api/v1/export/users.csv") && urls.includes("/api/v1/audit_logs"));
  const found = [];
  for (const role of ROLES)
    for (const url of urls) {
      const r = await fetch(`${base}${url}?limit=100`, { headers: { authorization: "Bearer " + tokens[role], ...from() } });
      assert.notEqual(r.status, 429);
      if (leaks(await r.text())) found.push(`${role} ${url}`);
    }
  assert.deepEqual(found, []);
});

test("replacing two-factor authentication needs the current code", async () => {
  const id = users.employee,
    before = userRow(id).two_factor_secret;
  db.prepare("UPDATE users SET two_factor_enabled=1 WHERE id=?").run(id);
  assert.equal((await call(EM, "POST", "/auth/2fa/setup")).status, 409);
  assert.equal(userRow(id).two_factor_secret, before);
  db.prepare("UPDATE users SET two_factor_enabled=0 WHERE id=?").run(id);
  assert.equal((await call(EM, "POST", "/auth/2fa/setup")).status, 200);
});

test("an administrator cannot become, create or take over a super_admin", async () => {
  const me = users.administrator,
    boss = users.super_admin,
    other = addUser("employee"),
    superRole = roleId("super_admin");
  // The general edit route ignores the role altogether.
  await call(AD, "PATCH", `/users/${me}`, { name: "Still administrator", role_id: superRole });
  assert.equal(userRow(me).role_id, roleId("administrator"));
  assert.equal((await call(AD, "PATCH", `/users/${me}/role`, { role_id: superRole })).status, 403);
  assert.equal((await call(AD, "PATCH", `/users/${other}/role`, { role_id: superRole })).status, 403);
  assert.equal((await call(AD, "PATCH", `/users/${boss}/role`, { role_id: roleId("employee") })).status, 403);
  assert.equal((await call(AD, "PATCH", `/users/${boss}`, { email: "taken@example.com" })).status, 403);
  assert.equal((await call(AD, "DELETE", `/users/${boss}`)).status, 403);
  assert.equal(
    (await call(AD, "POST", "/auth/users/invite", { name: "X", email: "x@example.com", role_id: superRole })).status,
    403,
  );
  assert.equal(userRow(boss).role_id, superRole);
  assert.notEqual(userRow(boss).email, "taken@example.com");
  assert.equal(userRow(other).role_id, roleId("employee"));
  // Nobody changes their own role, so at least one super_admin always remains.
  assert.equal((await call(SA, "PATCH", `/users/${boss}/role`, { role_id: roleId("employee") })).status, 403);
});

test("a role change goes through its own route, is logged and ends open sessions", async () => {
  const id = addUser("employee"),
    old = await login(id);
  assert.equal((await call(AD, "PATCH", `/users/${id}/role`, { role_id: 9999 })).status, 400);
  const r = await call(AD, "PATCH", `/users/${id}/role`, { role_id: roleId("manager") });
  assert.equal(r.status, 200);
  assert.equal(userRow(id).role_id, roleId("manager"));
  assert.ok(db.prepare("SELECT 1 FROM audit_logs WHERE action='users.role' AND entity_id=?").get(id));
  assert.equal((await fetch(base + "/api/v1/auth/me", { headers: { authorization: "Bearer " + old } })).status, 401);
  assert.equal((await call(SA, "PATCH", `/users/${id}/role`, { role_id: roleId("super_admin") })).status, 200);
});

test("a signed quote can no longer be edited or deleted", async () => {
  const make = async (number) =>
    (await call(AC, "POST", "/quotes", { number, title: "Cleaning", status: "sent", total: 100 })).json();
  const open = await make("Q-OPEN"),
    signed = await make("Q-SIGNED");
  assert.equal((await call(AC, "PATCH", `/quotes/${open.id}`, { total: 150 })).status, 200);
  assert.equal((await call(AC, "DELETE", `/quotes/${open.id}`)).status, 204);
  const accept = await fetch(`${base}/api/v1/public/quotes/${signed.public_token}/accept`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ signed_name: "Customer" }),
  });
  assert.equal(accept.status, 200);
  for (const role of [AC, SA]) {
    assert.equal((await call(role, "PATCH", `/quotes/${signed.id}`, { total: 999 })).status, 409);
    assert.equal((await call(role, "DELETE", `/quotes/${signed.id}`)).status, 409);
  }
  const row = db.prepare("SELECT total,status FROM quotes WHERE id=?").get(signed.id);
  assert.deepEqual(row, { total: 100, status: "accepted" });
  assert.equal((await call(AC, "POST", `/quotes/${signed.id}/convert`, { number: "INV-Q" })).status, 200);
});

// Start-up behaviour, in a separate process per start.
const start = (file, module, env = {}) => {
  const clean = { ...process.env };
  for (const k of ["NODE_ENV", "JWT_SECRET", "JWT_REFRESH_SECRET", "INITIAL_ADMIN_EMAIL", "INITIAL_ADMIN_PASSWORD"]) delete clean[k];
  return spawnSync(process.execPath, ["-e", `require(${JSON.stringify(module)})`], {
    cwd: path.join(__dirname, ".."),
    env: { ...clean, DATABASE_PATH: path.join(dir, file), ...env },
    encoding: "utf8",
  });
};
const inFile = (file, fn) => {
  const other = new (require("better-sqlite3"))(path.join(dir, file));
  try {
    return fn(other);
  } finally {
    other.close();
  }
};
const PROD = { NODE_ENV: "production", INITIAL_ADMIN_EMAIL: "owner@example.com", INITIAL_ADMIN_PASSWORD: "First-password-1" };
const ownerHash = (d) => d.prepare("SELECT password_hash FROM users WHERE email='owner@example.com'").get().password_hash;

test("a restart keeps the administrator's own password", () => {
  assert.notEqual(start("a.db", "./src/db", { NODE_ENV: "production" }).status, 0, "a new database needs a password");
  assert.equal(start("a.db", "./src/db", PROD).status, 0);
  const chosen = bcrypt.hashSync("Chosen-by-owner-1", 4);
  inFile("a.db", (d) => d.prepare("UPDATE users SET password_hash=?,name='Owner'").run(chosen));
  assert.equal(start("a.db", "./src/db", PROD).status, 0);
  assert.equal(start("a.db", "./src/db", { NODE_ENV: "production" }).status, 0, "no password needed once an administrator exists");
  inFile("a.db", (d) => {
    assert.equal(ownerHash(d), chosen);
    assert.equal(d.prepare("SELECT count(*) n FROM users").get().n, 1);
  });
});
test("the public development password never survives into production", () => {
  assert.equal(start("b.db", "./src/db").status, 0);
  assert.notEqual(start("b.db", "./src/db", { NODE_ENV: "production" }).status, 0);
  assert.equal(start("b.db", "./src/db", PROD).status, 0);
  inFile("b.db", (d) => {
    const all = d.prepare("SELECT password_hash h FROM users").all();
    assert.equal(all.length, 1);
    assert.ok(bcrypt.compareSync(PROD.INITIAL_ADMIN_PASSWORD, all[0].h));
  });
});
test("an existing database loses the old read_only wildcard, custom roles stay", () => {
  assert.equal(start("c.db", "./src/db").status, 0);
  inFile("c.db", (d) => {
    d.prepare("UPDATE roles SET permissions='[\"*.read\"]' WHERE name='read_only'").run();
    d.prepare("UPDATE roles SET permissions='[\"crm.read\"]' WHERE name='manager'").run();
  });
  assert.equal(start("c.db", "./src/db").status, 0);
  inFile("c.db", (d) => {
    const p = (n) => JSON.parse(d.prepare("SELECT permissions FROM roles WHERE name=?").get(n).permissions);
    assert.ok(p("read_only").includes("crm.read"));
    assert.ok(!p("read_only").some((x) => x.startsWith("*") || x.startsWith("settings")));
    assert.deepEqual(p("manager"), ["crm.read"]);
  });
});
test("production refuses to start without its own signing secrets", () => {
  const both = { JWT_SECRET: "a".repeat(40), JWT_REFRESH_SECRET: "b".repeat(40) };
  assert.equal(start("d.db", "./src/auth", { ...PROD, ...both }).status, 0);
  for (const missing of Object.keys(both)) {
    const r = start("d.db", "./src/auth", { ...PROD, ...both, [missing]: "" });
    assert.notEqual(r.status, 0, missing);
    assert.match(r.stderr, /JWT_SECRET and JWT_REFRESH_SECRET/);
  }
  assert.equal(start("d.db", "./src/auth").status, 0, "development still works without them");
});
