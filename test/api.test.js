const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const bcrypt = require("bcryptjs");
const app = require("../src/app");
const { db } = require("../src/db");
let server, base, token, adminId, sessionId;
const auth = () => ({ authorization: "Bearer " + token }),
  json = () => ({ "content-type": "application/json", ...auth() });
test.before(async () => {
  server = app.listen(0);
  await new Promise((r) => server.once("listening", r));
  base = `http://127.0.0.1:${server.address().port}`;
  const r = await fetch(base + "/api/v1/auth/login", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      email: "admin@greece.co.il",
      password: "Admin123!",
    }),
  });
  assert.equal(r.status, 200);
  const x = await r.json();
  token = x.token;
  adminId = x.user.id;
  sessionId = JSON.parse(
    Buffer.from(token.split(".")[1], "base64url"),
  ).sid;
  assert.equal(x.user.role, "super_admin");
});
test.after(() => {
  db.prepare("DELETE FROM sessions WHERE id=?").run(sessionId);
  server.close();
});
test("rejects protected API without credentials", async () =>
  assert.equal((await fetch(base + "/api/v1/customers")).status, 401));
test("returns executive dashboard", async () => {
  const r = await fetch(base + "/api/v1/dashboard", {
      headers: { authorization: "Bearer " + token },
    }),
    x = await r.json();
  assert.equal(r.status, 200);
  assert.equal(typeof x.kpis.revenue, "number");
  assert.ok(Array.isArray(x.pipeline));
});
test("supports paginated CRM search", async () => {
  const r = await fetch(
      base + "/api/v1/customers?page=1&limit=10&search=Alpha",
      { headers: { authorization: "Bearer " + token } },
    ),
    x = await r.json();
  assert.equal(r.status, 200);
  assert.ok(x.data.some((c) => c.company_name === "Alpha Industries"));
  assert.equal(x.pagination.page, 1);
});
test("keeps global search and exports within role permissions", async () => {
  const roleName = `limited-${crypto.randomUUID()}`,
    userId = crypto.randomUUID(),
    email = `limited-${crypto.randomUUID()}@example.com`,
    created = new Date().toISOString();
  db.prepare("INSERT INTO roles(name,permissions) VALUES(?,?)").run(
    roleName,
    JSON.stringify(["dashboard.read", "crm.read"]),
  );
  const role = db.prepare("SELECT id FROM roles WHERE name=?").get(roleName);
  db.prepare(
    "INSERT INTO users VALUES(?,?,?,?,?,?,?,?,?,?,?,?)",
  ).run(
    userId,
    "Limited User",
    email,
    bcrypt.hashSync("A-unique-test-password", 10),
    role.id,
    1,
    0,
    null,
    0,
    null,
    created,
    created,
  );
  try {
    const login = await fetch(base + "/api/v1/auth/login", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ email, password: "A-unique-test-password" }),
    });
    const limitedToken = (await login.json()).token,
      headers = { authorization: "Bearer " + limitedToken },
      search = await fetch(base + "/api/v1/search?q=INV-1001", { headers }),
      blockedExport = await fetch(base + "/api/v1/export/invoices.csv", {
        headers,
      }),
      allowedExport = await fetch(base + "/api/v1/export/customers.csv", {
        headers,
      });
    assert.equal(login.status, 200);
    assert.deepEqual(await search.json(), []);
    assert.equal(blockedExport.status, 403);
    assert.equal(allowedExport.status, 200);
  } finally {
    db.prepare("DELETE FROM login_history WHERE user_id=?").run(userId);
    db.prepare("DELETE FROM notifications WHERE user_id=?").run(userId);
    db.prepare("DELETE FROM users WHERE id=?").run(userId);
    db.prepare("DELETE FROM roles WHERE name=?").run(roleName);
  }
});
test("issues a one-time password reset token in development", async () => {
  const userId = crypto.randomUUID(),
    email = `reset-${crypto.randomUUID()}@example.com`,
    created = new Date().toISOString(),
    role = db.prepare("SELECT id FROM roles WHERE name='employee'").get();
  db.prepare(
    "INSERT INTO users VALUES(?,?,?,?,?,?,?,?,?,?,?,?)",
  ).run(
    userId,
    "Reset Test",
    email,
    bcrypt.hashSync("A-unique-test-password", 10),
    role.id,
    1,
    0,
    null,
    0,
    null,
    created,
    created,
  );
  try {
    const forgot = await fetch(base + "/api/v1/auth/password/forgot", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ email }),
      }),
      { developmentToken } = await forgot.json();
    assert.equal(forgot.status, 200);
    assert.ok(developmentToken);
    const reset = await fetch(base + "/api/v1/auth/password/reset", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ token: developmentToken, password: "A-new-unique-password9" }),
    });
    assert.equal(reset.status, 200);
    assert.equal(
      (
        await fetch(base + "/api/v1/auth/login", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ email, password: "A-new-unique-password9" }),
        })
      ).status,
      200,
    );
  } finally {
    db.prepare("DELETE FROM login_history WHERE user_id=?").run(userId);
    db.prepare("DELETE FROM notifications WHERE user_id=?").run(userId);
    db.prepare("DELETE FROM users WHERE id=?").run(userId);
  }
});
test("serves public jobs and CRM shell", async () => {
  const jobs = await fetch(base + "/api/v1/public/jobs"),
    crm = await fetch(base + "/crm"),
    crmDeep = await fetch(base + "/crm/customers");
  assert.equal(jobs.status, 200);
  assert.ok(Array.isArray(await jobs.json()));
  assert.match(await crm.text(), /Greece Business Platform/);
  assert.match(await crmDeep.text(), /Greece Business Platform/);
});
test("the demo asks search engines not to list any page", async () => {
  for (const url of ["/", "/about", "/accessibility", "/sitemap.xml", "/no-such-page"])
    assert.equal((await fetch(base + url)).headers.get("x-robots-tag"), "noindex", url);
});
test("serves a sitemap with lastmod and priority for every page", async () => {
  const r = await fetch(base + "/sitemap.xml"),
    xml = await r.text();
  assert.equal(r.status, 200);
  assert.equal((xml.match(/<url>/g) || []).length, 5);
  assert.match(xml, /<lastmod>\d{4}-\d{2}-\d{2}<\/lastmod>/);
  assert.match(xml, /<priority>1\.0<\/priority>/);
});
test("publishes editable business information", async () => {
  const r = await fetch(base + "/api/v1/public/business"),
    x = await r.json();
  assert.equal(r.status, 200);
  assert.match(x.company_name, /GREECE/);
  assert.match(x.email, /@/);
  assert.ok(x.phone);
});
test("serves Customer 360 and business modules", async () => {
  const customer = db.prepare("SELECT id FROM customers LIMIT 1").get();
  for (const url of [
    `/api/v1/customers/${customer.id}/360`,
    "/api/v1/calendar_events",
    "/api/v1/automation_rules",
    "/api/v1/integrations",
    "/api/v1/security/overview",
    "/api/v1/monitoring/overview",
    "/api/v1/portal/me",
  ]) {
    const r = await fetch(base + url, { headers: auth() });
    assert.equal(r.status, 200, `${url} returned ${r.status}`);
  }
  const x = await (
    await fetch(base + `/api/v1/customers/${customer.id}/360`, {
      headers: auth(),
    })
  ).json();
  assert.equal(x.customer.id, customer.id);
  assert.ok(Array.isArray(x.activities));
});
test("creates and decides an approval request", async () => {
  const created = await fetch(base + "/api/v1/approval_requests", {
    method: "POST",
    headers: json(),
    body: JSON.stringify({
      entity_type: "transaction",
      action: "API test approval",
      requested_by: adminId,
      assigned_role: "administrator",
      status: "pending",
      amount: 100,
      reason: "Automated test",
    }),
  });
  assert.equal(created.status, 201);
  const row = await created.json(),
    decision = await fetch(base + `/api/v1/approvals/${row.id}/decision`, {
      method: "POST",
      headers: json(),
      body: JSON.stringify({ decision: "approved", notes: "Verified" }),
    });
  assert.equal(decision.status, 200);
  assert.equal((await decision.json()).status, "approved");
  await fetch(base + `/api/v1/approval_requests/${row.id}`, {
    method: "DELETE",
    headers: auth(),
  });
  db.prepare(
    "DELETE FROM notifications WHERE message='API test approval was approved'",
  ).run();
});
test("submits and decides employee leave", async () => {
  const created = await fetch(base + "/api/v1/portal/leave", {
    method: "POST",
    headers: json(),
    body: JSON.stringify({
      leave_type: "vacation",
      start_date: "2026-08-02",
      end_date: "2026-08-03",
      days: 2,
      reason: "Automated test",
    }),
  });
  assert.equal(created.status, 201);
  const row = await created.json(),
    decision = await fetch(base + `/api/v1/leave/${row.id}/decision`, {
      method: "POST",
      headers: json(),
      body: JSON.stringify({ decision: "approved" }),
    });
  assert.equal(decision.status, 200);
  assert.equal((await decision.json()).status, "approved");
  db.prepare("DELETE FROM leave_requests WHERE id=?").run(row.id);
  db.prepare(
    "DELETE FROM notifications WHERE message IN ('2026-08-02 to 2026-08-03','System Administrator requested 2 day(s)')",
  ).run();
});
test("opens a real-time notification stream", async () => {
  const controller = new AbortController(),
    response = await fetch(base + "/api/v1/notifications/stream", {
      headers: auth(),
      signal: controller.signal,
    });
  assert.equal(response.status, 200);
  assert.match(response.headers.get("content-type"), /text\/event-stream/);
  controller.abort();
});
test("uploads and downloads a role-protected file", async () => {
  const created = await fetch(base + "/api/v1/files", {
    method: "POST",
    headers: json(),
    body: JSON.stringify({
      name: "api-test.txt",
      data: "data:text/plain;base64,dGVzdCBmaWxl",
      access_role: "administrator",
    }),
  });
  assert.equal(created.status, 201);
  const doc = await created.json(),
    download = await fetch(base + `/api/v1/files/${doc.id}/download`, {
      headers: auth(),
    });
  assert.equal(download.status, 200);
  assert.equal(await download.text(), "test file");
  db.prepare("DELETE FROM documents WHERE id=?").run(doc.id);
  fs.rmSync(path.join(__dirname, "..", "storage", "uploads", doc.stored_name), {
    force: true,
  });
});
test("generates valid invoice PDF and Excel report", async () => {
  const invoice = db.prepare("SELECT id FROM invoices LIMIT 1").get(),
    pdf = await fetch(base + `/api/v1/invoices/${invoice.id}/pdf`, {
      headers: auth(),
    }),
    xlsx = await fetch(base + "/api/v1/reports/business.xlsx", {
      headers: auth(),
    });
  assert.equal(pdf.status, 200);
  assert.equal(
    Buffer.from(await pdf.arrayBuffer())
      .subarray(0, 4)
      .toString(),
    "%PDF",
  );
  assert.equal(xlsx.status, 200);
  assert.equal(
    Buffer.from(await xlsx.arrayBuffer())
      .subarray(0, 2)
      .toString(),
    "PK",
  );
});
test("creates a checksum-verified backup", async () => {
  const r = await fetch(base + "/api/v1/backups", {
    method: "POST",
    headers: json(),
    body: "{}",
  });
  assert.equal(r.status, 201);
  const backup = await r.json();
  assert.equal(backup.status, "completed");
  assert.equal(backup.checksum.length, 64);
  assert.ok(
    fs.existsSync(
      path.join(__dirname, "..", "storage", "backups", backup.filename),
    ),
  );
  db.prepare("DELETE FROM backup_runs WHERE id=?").run(backup.id);
  db.prepare("DELETE FROM notifications WHERE message=?").run(
    `${backup.filename} (${Math.round(backup.size / 1024)} KB)`,
  );
  fs.rmSync(path.join(__dirname, "..", "storage", "backups", backup.filename), {
    force: true,
  });
});
test("creates WebAuthn registration options", async () => {
  const r = await fetch(base + "/api/v1/auth/passkeys/register/options", {
      method: "POST",
      headers: json(),
      body: "{}",
    }),
    x = await r.json();
  assert.equal(r.status, 200, JSON.stringify(x));
  assert.ok(x.challenge);
  assert.equal(x.rp.name, "GREECE Business Platform");
  db.prepare(
    "DELETE FROM webauthn_challenges WHERE user_id=? AND purpose='registration'",
  ).run(adminId);
});
test("keeps leads and job applications private on the public compatibility API", async () => {
  const entity = (name, headers = {}) =>
    fetch(`${base}/api/apps/6a44dca7580bc27a93b13907/entities/${name}`, { headers });
  assert.equal((await entity("Lead")).status, 401);
  assert.equal((await entity("JobApplication")).status, 401);
  assert.equal((await entity("JobListing")).status, 200);
  const leads = await entity("Lead", auth());
  assert.equal(leads.status, 200);
  assert.ok(Array.isArray(await leads.json()));
  assert.equal((await entity("JobApplication", auth())).status, 200);
});
test("sends the old applications page to the staff system", async () => {
  const r = await fetch(base + "/applications", { redirect: "manual" });
  assert.equal(r.status, 302);
  assert.equal(r.headers.get("location"), "/crm");
});
// Every /api route must refuse an anonymous caller unless it is public on purpose.
const PUBLIC_ON_PURPOSE = [
  /^POST \/api\/v1\/auth\/(login|refresh|logout|password\/forgot|password\/reset|users\/accept-invite|passkeys\/options|passkeys\/verify)$/,
  /^GET \/api\/health$/,
  /^GET \/api\/v1\/public\//,
  /^POST \/api\/v1\/public\//,
  /^POST \/api\/csp-report$/,
  /^(GET|POST) \/api\/(apps|app-logs)\//,
];
test("every API route refuses anonymous callers unless public on purpose", async () => {
  const open = [];
  for (const layer of app.router.stack) {
    if (!layer.route || !String(layer.route.path).startsWith("/api")) continue;
    for (const method of Object.keys(layer.route.methods)) {
      const label = `${method.toUpperCase()} ${layer.route.path}`;
      if (layer.route.path.includes("stream") || PUBLIC_ON_PURPOSE.some((re) => re.test(label))) continue;
      const url = layer.route.path.replace(":table", "customers").replace(/:\w+/g, "x");
      const body = ["post", "put", "patch", "delete"].includes(method) ? "{}" : undefined;
      const r = await fetch(base + url, { method: method.toUpperCase(), headers: { "content-type": "application/json" }, body });
      if (r.status !== 401 && r.status !== 403) open.push(`${r.status} ${label}`);
    }
  }
  assert.deepEqual(open, []);
});
test("anonymous endpoints that send email are rate limited", async () => {
  const hit = (p, body) => fetch(base + p, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  for (const [p, body] of [
    ["/api/apps/6a44dca7580bc27a93b13907/integration-endpoints/Core/SendEmail", { subject: "x", body: "x" }],
    ["/api/v1/auth/password/forgot", { email: "nobody@example.com" }],
  ]) {
    let last;
    for (let i = 0; i < 9; i++) last = (await hit(p, body)).status;
    assert.equal(last, 429, p);
  }
});
test("pages carry a Hebrew title in the HTML and unknown paths are real 404s", async () => {
  const about = await fetch(base + "/about");
  assert.equal(about.status, 200);
  assert.match(await about.text(), /<title>אודות \| Greece<\/title>/);
  assert.equal((await fetch(base + "/no-such-page")).status, 404);
  const api = await fetch(base + "/api/v1/no-such-thing");
  assert.equal(api.status, 404);
  assert.match(api.headers.get("content-type"), /json/);
});
test("nothing the public site serves carries an example licence, certificate, counter or recommendation", async () => {
  const { findClaims } = require("./example-claims");
  const files = new Set(["/", "/about", "/process", "/contact", "/accessibility", "/no-such-page", "/manifest.json", "/sitemap.xml", "/sw.js", "/offline.html"]);
  const found = [];
  for (const file of files) {
    const body = await (await fetch(base + file)).text();
    for (const [, src] of body.matchAll(/(?:src|href)="(\/[^"]+\.(?:js|css)[^"]*)"/g)) files.add(src);
    for (const text of findClaims(body)) found.push(`${file}: ${text}`);
  }
  assert.ok([...files].some((f) => f.startsWith("/assets/") && f.endsWith(".js")), "the compiled site was read");
  assert.deepEqual(found, []);
  // The page that held nothing else is gone; its old address in search results leads home.
  const old = await fetch(base + "/certifications", { redirect: "manual" });
  assert.deepEqual([old.status, old.headers.get("location")], [301, "/"]);
  assert.doesNotMatch(await (await fetch(base + "/sitemap.xml")).text(), /certifications/);
  // A browser that kept the previous compiled file must not find it here again.
  assert.equal((await fetch(base + "/assets/index-B83c03c98.js")).status, 404);
});
test("the accessibility statement is a real Hebrew page listed in the sitemap", async () => {
  const r = await fetch(base + "/accessibility");
  assert.equal(r.status, 200);
  const html = await r.text();
  assert.match(html, /<title>הצהרת נגישות \| Greece<\/title>/);
  assert.match(html, /name="description"/);
  assert.doesNotMatch(html, /נשאר מימין לשמאל/, "English and Russian pages read left to right");
  assert.match(html, /tel:\+972508816116/);
  assert.match(html, /mailto:greece\.maintenance\.servicese\.ltd@gmail\.com/);
  assert.match(html, /https:\/\/wa\.me\/972508816116\?text=/);
  assert.match(await (await fetch(base + "/sitemap.xml")).text(), /\/accessibility<\/loc>/);
});
