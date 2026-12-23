const test = require("node:test");
const assert = require("node:assert/strict");
const { startOwnServer, PASSWORD } = require("./support");
let s, db, send;
test.before(async () => {
  s = await startOwnServer();
  ({ db, send } = s);
});
test.after(() => s.stop());

const login = async (role, password = PASSWORD) => {
  const r = await send("POST", "/auth/login", { email: s.users[role].email, password });
  return [r.status, (await r.json()).error?.message];
};
const forgot = async (role) => (await (await send("POST", "/auth/password/forgot", { email: s.users[role].email })).json()).developmentToken;

test("five wrong passwords lock the account, and after the lock one typo does not lock it again", async () => {
  for (let i = 1; i <= 4; i++) assert.deepEqual(await login("hr", "wrong"), [401, "Invalid email or password"]);
  assert.deepEqual(await login("hr", "wrong"), [401, "Account locked for 15 minutes"]);
  assert.equal((await login("hr"))[0], 423);
  await db.prepare("UPDATE users SET locked_until=? WHERE id=?").run(new Date(Date.now() - 1000).toISOString(), s.users.hr.id);
  assert.deepEqual(await login("hr", "wrong"), [401, "Invalid email or password"]);
  assert.equal((await login("hr"))[0], 200);
});

test("a password reset opens a locked account, ends its sessions and cancels older links", async () => {
  for (let i = 1; i <= 5; i++) await login("manager", "wrong");
  const older = await forgot("manager"),
    link = await forgot("manager"),
    password = "Another-password-2";
  assert.equal((await send("POST", "/auth/password/reset", { token: link, password })).status, 200);
  assert.equal((await s.call("manager", "GET", "/auth/me")).status, 401);
  assert.equal((await login("manager", password))[0], 200);
  for (const token of [older, link]) assert.equal((await send("POST", "/auth/password/reset", { token, password })).status, 400);
});

test("the session is renewed with the token from sign-in, and not without it", async () => {
  const r = await send("POST", "/auth/login", { email: s.users.employee.email, password: PASSWORD }),
    { csrfToken } = await r.json(),
    cookie = r.headers.getSetCookie().map((c) => c.split(";")[0]).join("; "),
    renew = (headers) => fetch(s.base + "/api/v1/auth/refresh", { method: "POST", headers: { cookie, ...headers } });
  assert.equal((await renew({})).status, 403);
  const renewed = await renew({ "x-csrf-token": csrfToken });
  assert.equal(renewed.status, 200);
  assert.equal((await send("GET", "/auth/me", null, (await renewed.json()).token)).status, 200);
});

test("an invitation says when its email did not go out", async () => {
  const { id } = await db.prepare("SELECT id FROM roles WHERE name='employee'").get(),
    r = await s.call("administrator", "POST", "/auth/users/invite", { name: "New", email: "new@example.com", role_id: id });
  assert.equal(r.status, 201);
  assert.equal((await r.json()).emailSent, false);
});

test("live notifications arrive at once, also to a browser that accepts compression", async () => {
  const stop = new AbortController(),
    r = await fetch(s.base + "/api/v1/notifications/stream", { headers: { authorization: "Bearer " + s.tokens.super_admin, "accept-encoding": "gzip" }, signal: stop.signal }),
    first = await Promise.race([r.body.getReader().read(), new Promise((done) => setTimeout(done, 3000, null).unref())]);
  assert.match(Buffer.from(first?.value || "").toString(), /^event: notifications/);
  stop.abort();
});

test("switching a user off ends their sessions, and nothing renews them", async () => {
  const r = await send("POST", "/auth/login", { email: s.users.accountant.email, password: PASSWORD }),
    { token, csrfToken } = await r.json(),
    cookie = r.headers.getSetCookie().map((c) => c.split(";")[0]).join("; "),
    refresh = async () => (await fetch(s.base + "/api/v1/auth/refresh", { method: "POST", headers: { cookie, "x-csrf-token": csrfToken } })).status;
  assert.equal(await refresh(), 200);
  assert.equal((await s.call("super_admin", "PATCH", `/users/${s.users.accountant.id}`, { verified: 0 })).status, 200);
  assert.equal((await send("GET", "/auth/me", null, token)).status, 401);
  assert.equal(await refresh(), 401);
  assert.equal((await login("accountant"))[0], 403);
  const { id } = await db.prepare("SELECT id FROM roles WHERE name='hr'").get();
  assert.equal((await s.call("super_admin", "POST", "/auth/users/invite", { name: "Back", email: s.users.accountant.email, role_id: id })).status, 409, "switched off is not the same as never accepted");
});

test("live notifications stop when the session is ended", async (t) => {
  t.mock.timers.enable({ apis: ["setInterval"] });
  const { token } = await (await send("POST", "/auth/login", { email: s.users.hr.email, password: PASSWORD })).json(),
    r = await fetch(s.base + "/api/v1/notifications/stream", { headers: { authorization: "Bearer " + token } }),
    reader = r.body.getReader();
  await reader.read();
  await db.prepare("UPDATE sessions SET revoked_at='x' WHERE user_id=?").run(s.users.hr.id);
  await db.prepare("INSERT INTO notifications(id,user_id,type,title,message,created_at,updated_at) VALUES('late',?,'x','Late','x','x','x')").run(s.users.hr.id);
  t.mock.timers.tick(15000);
  const next = await Promise.race([reader.read(), new Promise((done) => setTimeout(done, 3000, { value: "still open" }).unref())]);
  assert.equal(next.done, true);
});

test("an invitation that was not accepted can be sent again, and only the newest link works", async () => {
  const roleId = async (name) => (await db.prepare("SELECT id FROM roles WHERE name=?").get(name)).id,
    invite = async (role, email, target) => {
      const r = await s.call(role, "POST", "/auth/users/invite", { name: "Dana", email, role_id: await roleId(target) });
      return [r.status, (await r.json()).developmentToken];
    },
    accept = async (t) => (await send("POST", "/auth/users/accept-invite", { token: t, password: "Another-password-3" })).status;
  const [, first] = await invite("super_admin", "dana@example.com", "hr"),
    [status, second] = await invite("super_admin", "dana@example.com", "manager");
  assert.equal(status, 201);
  assert.equal(await accept(first), 400);
  assert.equal(await accept(second), 200);
  const rows = await db.prepare("SELECT r.name role FROM users u JOIN roles r ON r.id=u.role_id WHERE u.email='dana@example.com'").all();
  assert.deepEqual(rows, [{ role: "manager" }]);
  assert.equal((await invite("super_admin", "dana@example.com", "hr"))[0], 409, "an active user is not invited again");
  assert.equal((await invite("super_admin", "boss@example.com", "super_admin"))[0], 201);
  assert.equal((await invite("administrator", "boss@example.com", "hr"))[0], 409, "only a super administrator touches that invitation");
});
