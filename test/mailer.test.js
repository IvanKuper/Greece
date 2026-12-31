// Mail goes to a local stand-in for a mail server. Nothing leaves this computer.
const test = require("node:test");
const assert = require("node:assert/strict");
const net = require("node:net");
const senders = [],
  smtp = net.createServer((socket) => {
    let body = false;
    socket.write("220 stand-in\r\n");
    socket.on("error", () => {});
    require("node:readline").createInterface({ input: socket }).on("line", (line) => {
      if (body && line !== ".") return;
      if (line.startsWith("MAIL FROM")) senders.push(line);
      body = line === "DATA";
      socket.write(line.startsWith("EHLO") ? "250 AUTH PLAIN\r\n" : line.startsWith("AUTH") ? "235 ok\r\n" : body ? "354 go\r\n" : "250 ok\r\n");
    });
  });

test("over SMTP the sender's address stays right, whatever marks are in the company name", async () => {
  await new Promise((done) => smtp.listen(0, "127.0.0.1", done));
  delete process.env.RESEND_API_KEY;
  Object.assign(process.env, { SMTP_HOST: "127.0.0.1", SMTP_PORT: String(smtp.address().port), SMTP_USER: "u@example.com", SMTP_PASS: "p" });
  const mailer = require("../src/mailer");
  for (const from of ['יוון אחזקות בע"מ <u@example.com>', "Greece @ Home <u@example.com>", '"Greece Ltd" <u@example.com>', "u@example.com"]) {
    process.env.EMAIL_FROM = from;
    assert.equal((await mailer.sendRaw({ subject: "A", body: "B" })).sent, true, from);
    assert.match(senders.pop(), /^MAIL FROM:<u@example\.com>/, from);
  }
  smtp.close();
});
