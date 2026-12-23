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
  // Nobody changes their own role.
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

const post = (url, body, token) =>
  fetch(base + "/api/v1" + url, {
    method: "POST",
    headers: { "content-type": "application/json", ...from(), ...(token && { authorization: "Bearer " + token }) },
    body: JSON.stringify(body),
  });

test("a link sent before a promotion to super_admin stops working", async () => {
  const password = "Another-password1",
    invite = await (
      await call(AD, "POST", "/auth/users/invite", { name: "Y", email: "y@example.com", role_id: await roleId("employee") })
    ).json(),
    id = (await db.prepare("SELECT id FROM users WHERE email='y@example.com'").get()).id,
    reset = await (await post("/auth/password/forgot", { email: "y@example.com" })).json();
  assert.equal((await call(SA, "PATCH", `/users/${id}/role`, { role_id: await roleId("super_admin") })).status, 200);
  assert.equal((await post("/auth/users/accept-invite", { token: invite.developmentToken, password })).status, 400);
  assert.equal((await post("/auth/password/reset", { token: reset.developmentToken, password })).status, 400);
});

function totp(secret) {
  const bits = [...secret].map((c) => "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567".indexOf(c).toString(2).padStart(5, "0")).join(""),
    key = Buffer.from(bits.match(/.{8}/g).map((b) => parseInt(b, 2))),
    step = Buffer.alloc(8);
  step.writeBigUInt64BE(BigInt(Math.floor(Date.now() / 30000)));
  const h = crypto.createHmac("sha1", key).update(step).digest();
  return String((h.readUInt32BE(h[19] & 15) & 0x7fffffff) % 1000000).padStart(6, "0");
}

test("two-factor cannot be turned off, replaced or skipped without the current code", async () => {
  const id = await addUser("employee"),
    token = await login(id),
    { secret } = await (await post("/auth/2fa/setup", {}, token)).json(),
    status = async (url, code) => (await post(url, { code }, token)).status,
    wrong = () => String((Number(totp(secret)) + 1) % 1000000).padStart(6, "0");
  assert.equal(await status("/auth/2fa/enable", totp(secret)), 200);
  assert.equal(await status("/auth/2fa/setup"), 409);
  assert.equal(await status("/auth/2fa/disable", wrong()), 400);
  assert.equal(await status("/auth/passkeys/register/options"), 403);
  assert.equal(await status("/auth/passkeys/register/options", wrong()), 403);
  assert.equal((await userRow(id)).two_factor_secret, secret);
  assert.equal(await status("/auth/passkeys/register/options", totp(secret)), 200);
  assert.equal(await status("/auth/2fa/disable", totp(secret)), 200);
});

test("a user cannot be given another user's email in different capitals", async () => {
  const other = await addUser("employee"),
    boss = (await userRow(users.super_admin)).email;
  assert.equal((await call(AD, "PATCH", `/users/${other}`, { email: boss.toUpperCase() })).status, 409);
  assert.equal((await call(AD, "PATCH", `/users/${other}`, { email: " New@Example.com " })).status, 200);
  assert.equal((await userRow(other)).email, "new@example.com");
});

test("two-factor codes cannot be guessed without limit", async () => {
  const token = await login(await addUser("employee")),
    codes = [];
  for (let i = 0; i < 13; i++)
    codes.push(
      (
        await fetch(base + "/api/v1/auth/2fa/disable", {
          method: "POST",
          headers: { "content-type": "application/json", authorization: "Bearer " + token, "x-forwarded-for": "10.77.0.1" },
          body: '{"code":"000000"}',
        })
      ).status,
    );
  assert.equal(codes[0], 400);
  assert.equal(codes[12], 429);
});

test("the public site gets only the public business details", async () => {
  await call(SA, "PUT", "/business-settings/internal_note", { value: "secret" });
  const shown = await (await fetch(base + "/api/v1/public/business")).json();
  assert.deepEqual(Object.keys(shown).sort(), ["address", "company_name", "company_number", "email", "hours", "phone", "privacy_email"]);
});

test("a signed quote can no longer be edited or deleted", async () => {
  const make = async (number) =>
    (await call(AC, "POST", "/quotes", { number, title: "Cleaning", status: "sent", subtotal: 100, vat_rate: 0, total: 100 })).json();
  const open = await make("Q-OPEN"),
    signed = await make("Q-SIGNED");
  assert.equal((await call(AC, "PATCH", `/quotes/${open.id}`, { subtotal: 150, vat_rate: 0, total: 150 })).status, 200);
  assert.equal((await call(AC, "DELETE", `/quotes/${open.id}`)).status, 204);
  const accept = await fetch(`${base}/api/v1/public/quotes/${signed.public_token}/accept`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ version: signed.updated_at, signed_name: "Customer" }),
  });
  assert.equal(accept.status, 200);
  for (const role of [AC, SA]) {
    assert.equal((await call(role, "PATCH", `/quotes/${signed.id}`, { subtotal: 999, vat_rate: 0, total: 999 })).status, 409);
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
  const published = "replace-with-a-unique-password-of-at-least-8-characters";
  assert.notEqual(start("b.db", "./src/db", { ...PROD, INITIAL_ADMIN_PASSWORD: published }).status, 0);
  inFile("b.db", (d) =>
    d.prepare("INSERT INTO sessions VALUES('s',(SELECT id FROM users),'h','','','2026-01-01','2099-01-01',NULL)").run(),
  );
  assert.equal(start("b.db", "./src/db", PROD).status, 0);
  inFile("b.db", (d) => {
    const all = d.prepare("SELECT password_hash h,email FROM users").all();
    assert.equal(all.length, 1);
    assert.equal(all[0].email, PROD.INITIAL_ADMIN_EMAIL);
    assert.ok(d.prepare("SELECT revoked_at FROM sessions WHERE id='s'").get().revoked_at, "old sessions end");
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
    for (const bad of ["", "replace-with-a-long-random-secret"]) {
      const r = start("d.db", "./src/auth", { ...PROD, ...both, [missing]: bad });
      assert.notEqual(r.status, 0, missing);
      assert.match(r.stderr, /JWT_SECRET and JWT_REFRESH_SECRET/);
    }
  }
  assert.equal(start("d.db", "./src/auth").status, 0, "development still works without them");
});

test("only roles that may edit quotes receive a quote's signing link, and no list holds a portal link", async () => {
  // Tests above ended some of these sessions.
  for (const role of ROLES) tokens[role] = await login(users[role]);
  const customer = (await db.prepare("SELECT id FROM customers LIMIT 1").get()).id,
    q = await (await call(AC, "POST", "/quotes", { number: "Q-LINK", title: "Linked", customer_id: customer, status: "sent" })).json();
  await db.prepare("UPDATE customers SET portal_token='portal-link-secret' WHERE id=?").run(customer);
  assert.match(q.public_token, /^[0-9a-f]{48}$/);
  // Written before audit entries were cleaned.
  await db.prepare("INSERT INTO audit_logs VALUES(?,?,?,?,?,?,?,?,?,?)").run(crypto.randomUUID(), null, "quote.update", "quote", q.id, JSON.stringify(q), JSON.stringify({ ...q, portal_token: "portal-link-secret" }), "", "", new Date().toISOString());
  // A customer's request that the database failed is reported in Monitoring, with its address.
  const real = db.prepare;
  db.prepare = function (sql) {
    if (/UPDATE quotes SET status='accepted'|INSERT INTO service_requests/.test(sql)) throw new Error("no database");
    return real.call(db, sql);
  };
  const visitor = (path, body) => fetch(base + "/api/v1/public" + path, { method: "POST", headers: { "content-type": "application/json", ...from() }, body: JSON.stringify(body) });
  try {
    assert.equal((await visitor(`/quotes/${q.public_token}/accept`, { signed_name: "C", version: q.updated_at })).status, 500);
    assert.equal((await visitor("/portal/portal-link-secret/service-requests", { title: "Leak" })).status, 500);
  } finally {
    db.prepare = real;
  }
  await new Promise((r) => setTimeout(r, 200));
  // Logged before addresses were cleaned.
  await db.prepare("INSERT INTO monitoring_events(id,level,source,event_type,message,metadata,created_at) VALUES('old-link','error','api','x','x',?,'2020')").run(JSON.stringify({ path: `/api/v1/public/quotes/${q.public_token}/accept` }));
  db.prepare("INSERT INTO monitoring_events(id,level,source,event_type,message,metadata,created_at) VALUES('old-page','warning','csp','x','x',?,'2020')").run(JSON.stringify({ documentUri: `https://x.example/quote.html?lang=he&token=${q.public_token}` }));
  // The browser reports a blocked script with the whole address of the page.
  for (const page of [`quote.html?token=${q.public_token}`, "portal.html?token=portal-link-secret"])
    assert.equal((await fetch(base + "/api/csp-report", { method: "POST", headers: { "content-type": "application/json", ...from() }, body: JSON.stringify({ "csp-report": { "violated-directive": "script-src", "document-uri": "https://x.example/" + page, "source-file": "https://x.example/" + page } }) })).status, 204);
  const paths = app.router.stack
      .filter((l) => l.route?.methods.get && String(l.route.path).startsWith("/api/") && !/stream|\/public\/|\/backups\/:id/.test(l.route.path))
      .map((l) => l.route.path),
    tables = paths.map((p) => p.match(/^\/api\/v1\/([a-z_]+)$/)?.[1]).filter(Boolean),
    urls = paths.flatMap((p) => (p.includes(":table") ? tables.map((t) => p.replace(":table", t)) : [p])).map((p) => p.replace("customers/:id", `customers/${customer}`).replace("quotes/:id", `quotes/${q.id}`).replace(/:\w+/g, "none")),
    found = [];
  assert.ok(urls.includes("/api/v1/quotes") && urls.includes(`/api/v1/customers/${customer}/360`) && urls.includes("/api/v1/export/quotes.csv"));
  for (const role of ROLES)
    for (const url of [...urls, "/api/v1/search?q=Linked"]) {
      const r = await fetch(base + url + (url.includes("?") ? "" : "?limit=100"), { headers: { authorization: "Bearer " + tokens[role], ...from() } }),
        text = await r.text();
      assert.ok(r.status !== 429 && (r.status !== 401 || url.includes("/apps/")), `${r.status} ${role} ${url}`);
      if (text.includes("portal-link-secret")) found.push(`${role} ${url} portal`);
      if (text.includes(q.public_token) && ![SA, AC].includes(role)) found.push(`${role} ${url} quote`);
    }
  assert.deepEqual(found, []);
  const reports = await (await call(AD, "GET", "/monitoring_events?source=csp&limit=100")).json();
  assert.ok(reports.data.some((x) => JSON.parse(x.metadata).documentUri === "https://x.example/quote.html?token=…"), "the page itself stays in the report");
  // A deleted row goes into the audit log as it was.
  for (const old of ["old-link", "old-page"]) assert.equal((await call(AD, "DELETE", `/monitoring_events/${old}`)).status, 204);
  for (const url of ["/audit_logs?entity_type=monitoring_events", "/export/audit_logs.csv"]) {
    const text = await (await call(AD, "GET", url)).text();
    assert.ok(text.includes("monitoring_events.delete") && !text.includes(q.public_token), url);
  }
  assert.ok(!(await (await call(MG, "PATCH", `/customers/${customer}`, { notes: "n" })).text()).includes("portal-link-secret"));
  const list = await (await call(AC, "GET", `/quotes?id=${q.id}`)).json();
  assert.equal(list.data[0].public_token, q.public_token, "who edits quotes still copies the link");
  const seen = await (await call(RO, "GET", `/quotes?id=${q.id}`)).json();
  assert.equal(seen.data[0].number, "Q-LINK");
});
