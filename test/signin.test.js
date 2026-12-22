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
