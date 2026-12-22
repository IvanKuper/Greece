// A server on its own throwaway database with one signed-in user per role.
const crypto = require("crypto");
const fs = require("fs");
const os = require("os");
const path = require("path");
const bcrypt = require("bcryptjs");

const PASSWORD = "A-unique-test-password1";
const ROLES = ["super_admin", "administrator", "manager", "accountant", "hr", "employee", "read_only"];

async function startOwnServer() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "greece-test-"));
  process.env.DATABASE_PATH = path.join(dir, "app.db");
  const { db } = require("../src/db");
  const server = require("../src/app").listen(0);
  await new Promise((r) => server.once("listening", r));
  const base = `http://127.0.0.1:${server.address().port}`,
    users = {},
    tokens = {},
    hash = bcrypt.hashSync(PASSWORD, 4);
  // A new address per request, so the per-address rate limit never hides a result.
  let address = 0;
  const send = (method, url, body, token) =>
    fetch(base + "/api/v1" + url, {
      method,
      headers: {
        "content-type": "application/json",
        "x-forwarded-for": `10.9.${(++address >> 8) & 255}.${address & 255}`,
        ...(token && { authorization: "Bearer " + token }),
      },
      body: method === "GET" ? undefined : JSON.stringify(body || {}),
    });
  for (const role of ROLES) {
    const id = crypto.randomUUID(),
      ts = new Date().toISOString(),
      email = `${role}@example.com`;
    db
      .prepare("INSERT INTO users(id,name,email,password_hash,role_id,verified,created_at,updated_at) VALUES(?,?,?,?,(SELECT id FROM roles WHERE name=?),1,?,?)")
      .run(id, `Test ${role}`, email, hash, role, ts, ts);
    users[role] = { id, email };
    tokens[role] = (await (await send("POST", "/auth/login", { email, password: PASSWORD })).json()).token;
  }
  return {
    db,
    base,
    users,
    tokens,
    send,
    call: (role, method, url, body) => send(method, url, body, tokens[role]),
    async stop() {
      server.close();
      server.closeAllConnections();
      db.close();
      fs.rmSync(dir, { recursive: true, force: true });
    },
  };
}
module.exports = { startOwnServer, PASSWORD };
