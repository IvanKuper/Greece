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
          script.src.includes("/assets/index-B83c03c98-r2.js"),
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
    // "Close" used to remove <body> itself: the applicant was left on an empty page.
    await page.evaluate(() => [...document.querySelectorAll("[role=dialog] button")].find((b) => b.textContent === "סגירה").click());
    await page.waitForFunction(() => document.body && !document.querySelector("[role=dialog]") && document.querySelector("#jobs"), { timeout: 5000 });
    console.log("✓ Job application flow");

    for (const route of [
      "/about",
      "/contact",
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

    // English and Russian: the page reads left to right, and nothing the visitor meets is left in Hebrew.
    for (const [lang, apply, submit, sent] of [
      ["en", "Apply Now", "Submit Application", "Application submitted successfully!"],
      ["ru", "Откликнуться", "Отправить заявку", "Заявка успешно отправлена!"],
    ]) {
      const visitor = await (await browser.createBrowserContext()).newPage(),
        replies = [];
      await visitor.setViewport({ width: 375, height: 812 });
      await visitor.setRequestInterception(true);
      visitor.on("request", (r) => (r.url().endsWith("/public/applications") ? r.respond(replies.shift()) : r.continue()));
      const press = (selector, text) =>
        visitor.evaluate((q, t) => [...document.querySelectorAll(q)].find((b) => b.textContent.trim() === t).click(), selector, text);
      await visitor.goto(base + "/", { waitUntil: "networkidle0" });
      await visitor.click("[data-service=both]");
      await visitor.click("#stable-contact-form button[type=submit]");
      await visitor.type('[data-contact-field="location"]', "Typed before the switch");
      await press("nav button", lang.toUpperCase());
      await visitor.waitForFunction((l) => document.querySelector("#contact").dataset.lang === l, {}, lang);
      assert.equal(await visitor.$eval('[data-contact-field="location"]', (x) => x.value), "Typed before the switch", "the language switch lost what was typed");
      await visitor.click("button.fixed[aria-label]");
      await visitor.waitForSelector(".fixed h3.font-heading");
      // The gallery fades its old cards out, and must show the translated ones instead of nothing.
      await visitor.waitForFunction(() => document.querySelectorAll("#projects div.cursor-pointer").length === 6 && !/[\u0590-\u05FF]/.test(document.querySelector("#projects").textContent), { timeout: 5000 });
      const hebrew = await visitor.evaluate(() => {
        const texts = [document.title],
          walk = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
        // The address and the job titles are shown as the office typed them.
        while (walk.nextNode()) if (!walk.currentNode.parentElement.closest("script,style,#jobs,.business-info > span")) texts.push(walk.currentNode.data);
        for (const el of document.querySelectorAll("[aria-label],[alt]")) texts.push(el.getAttribute("aria-label") || el.alt);
        return texts.filter((t) => /[\u0590-\u05FF]/.test(t));
      });
      assert.deepEqual(hebrew, [], `${lang}: Hebrew left on the page`);
      assert.equal(await visitor.$eval("#faq h2", (h) => getComputedStyle(h).direction), "ltr", `${lang} reads right to left`);
      assert.equal(await visitor.$eval("#faq button.text-right", (b) => getComputedStyle(b).textAlign), "left", `${lang}: questions stick to the right`);

      // The accessibility menu: switches with a name that say on or off; Escape closes it and focus goes back.
      const contrast = () =>
        visitor.$eval(".fixed button[role=switch]", (b) => b.getAttribute("aria-checked") + " " + Boolean(b.getAttribute("aria-label")));
      assert.equal(await contrast(), "false true");
      await visitor.click(".fixed button[role=switch]");
      await visitor.waitForSelector(".fixed button[role=switch][aria-checked=true]");
      await visitor.click(".fixed button[role=switch]");
      await visitor.keyboard.press("Escape");
      await visitor.waitForFunction(() => !document.querySelector(".fixed h3.font-heading"), { timeout: 5000 });
      await visitor.waitForFunction(() => document.activeElement.matches("button.fixed[aria-label]"), { timeout: 5000 });

      // A job application: a wrong phone is caught, a failure is said in plain words, closing keeps the page.
      await press("#jobs button", apply);
      await visitor.waitForSelector("[role=dialog] input");
      const [name, phone] = await visitor.$$("[role=dialog] input");
      await name.type("E2E Visitor");
      await phone.type("05");
      const refused = async (reply) => {
        if (reply) replies.push(reply);
        const before = await visitor.evaluate(() => document.querySelector("[data-application-error]")?.textContent || "");
        await press("[role=dialog] button", submit);
        await visitor.waitForFunction((old) => (document.querySelector("[data-application-error]")?.textContent || old) !== old, { timeout: 5000 }, before);
        return visitor.$eval("[data-application-error]", (e) => e.textContent);
      };
      const messages = [await refused()];
      await phone.type("00001234");
      messages.push(await refused({ status: 429, contentType: "text/html", body: "Too many requests, please try again later." }));
      messages.push(await refused({ status: 500, contentType: "application/json", body: '{"error":{"message":"Unexpected server error"}}' }));
      assert.doesNotMatch(messages.join(" "), /[\u0590-\u05FF]|JSON|server/, "the applicant sees a technical or Hebrew message");
      replies.push({ status: 201, contentType: "application/json", body: '{"ok":true}' });
      await press("[role=dialog] button", submit);
      await visitor.waitForFunction((t) => document.querySelector("[role=dialog]")?.innerText.includes(t), { timeout: 5000 }, sent);
      await visitor.keyboard.press("Enter"); // focus is already on "close"
      await visitor.waitForFunction(() => document.body && !document.querySelector("[role=dialog]") && document.querySelector("#jobs"), { timeout: 5000 });
      await visitor.browserContext().close();
    }
    console.log("✓ English and Russian visitors: direction, texts, accessibility menu, job application");

    // A link such as /#faq from another page: it lands on the section, also when the job list above it comes late.
    const keys = await (await browser.createBrowserContext()).newPage();
    await keys.setRequestInterception(true);
    keys.on("request", (r) => (r.url().includes("/public/jobs") ? setTimeout(() => r.continue(), 1500) : r.continue()));
    await keys.goto(base + "/#faq", { waitUntil: "networkidle0" });
    await keys.waitForFunction(() => scrollY > 100 && Math.abs(document.querySelector("#faq").getBoundingClientRect().top) < 120, { timeout: 5000 });

    // Keyboard only: a gallery card opens with Enter and Escape brings the visitor back to it; Escape closes the side menu.
    await keys.focus("#projects div.cursor-pointer[tabindex='0']");
    await keys.keyboard.press("Enter");
    await keys.waitForSelector('.fixed.z-50 button[aria-label="סגור"]');
    await keys.waitForFunction(() => document.activeElement.closest(".fixed.z-50"), { timeout: 5000 });
    await keys.keyboard.press("Escape");
    await keys.waitForFunction(() => !document.querySelector(".fixed.inset-0.z-50") && document.activeElement.closest("#projects"), { timeout: 5000 });
    await keys.evaluate(() => scrollTo(0, 0));
    await keys.click("nav.fixed button");
    await keys.waitForSelector("aside.fixed");
    await keys.waitForFunction(() => document.activeElement.closest("aside"), { timeout: 5000 });
    await keys.keyboard.press("Escape");
    await keys.waitForFunction(() => !document.querySelector("aside.fixed"), { timeout: 5000 });

    await keys.goto(base + "/no-such-page", { waitUntil: "networkidle0" });
    assert.match(await keys.$eval("#root", (r) => r.innerText), /העמוד לא נמצא/, "the not-found page is not in Hebrew");
    await keys.browserContext().close();
    console.log("✓ Section links from other pages, keyboard use of the gallery and menus, Hebrew not-found page");

    // Small things on the public pages, each on its own page. Forms are held here and never reach the server.
    const faults = [];
    const until = async (done) => {
      for (let i = 0; i < 50 && !done(); i++) await new Promise((next) => setTimeout(next, 100));
      assert.ok(done(), "the form was not sent as expected");
    };
    const setField = (p, name, value) => p.$eval(`[data-contact-field="${name}"]`, (x, v) => { x.value = v; }, value);
    // The server allows 240 calls a minute; these pages share one answer to each, so the checks after them have room.
    const answers = {};
    const shared = async (r) => {
      const get = async () => {
        const x = await fetch(r.url(), { method: r.method(), headers: { "Content-Type": "application/json" }, body: r.postData() });
        return { status: x.status, contentType: x.headers.get("content-type") || "text/plain", body: await x.text() };
      };
      await r.respond(await (answers[r.method() + r.url()] ??= get())).catch(() => {}); // the page may be closed by now
    };
    const detail = async (name, path, check) => {
      const context = await browser.createBrowserContext(), p = await context.newPage(), held = [];
      try {
        await p.setViewport({ width: 1366, height: 800 });
        await p.setRequestInterception(true);
        p.on("request", (r) => (/\/public\/(leads|applications)$/.test(r.url()) ? held.push(r) : r.url().includes("/api/") ? shared(r) : r.continue()));
        await p.goto(base + path, { waitUntil: "networkidle0" });
        await check(p, held);
      } catch (error) {
        faults.push(`${name}: ${error.message.split("\n")[0]}`);
      }
      await context.close();
    };
    const language = (p, code) => p.evaluate((c) => [...document.querySelectorAll("nav button")].find((b) => b.textContent.trim() === c).click(), code);
    const cards = (p, count) => p.waitForFunction((n) => document.querySelectorAll("#projects div.cursor-pointer").length === n, { timeout: 5000 }, count);
    const openJob = async (p) => {
      await p.evaluate(() => [...document.querySelectorAll("#jobs button")].find((b) => b.textContent.includes("הגש מועמדות")).click());
      await p.waitForSelector("[role=dialog] input");
    };
    const fillJob = (p, phone, experience = "") =>
      p.$$eval("[role=dialog] input, [role=dialog] textarea", (fields, values) => {
        for (const [i, x] of fields.entries()) {
          Object.getOwnPropertyDescriptor(Object.getPrototypeOf(x), "value").set.call(x, values[i]);
          x.dispatchEvent(new Event("input", { bubbles: true }));
        }
      }, ["E2E Detail", phone, "", experience]);
    const sendJob = (p) => p.evaluate(() => [...document.querySelectorAll("[role=dialog] button")].find((b) => b.textContent.includes("שלח מועמדות")).click());
    const fillContact = async (p, over = {}) => {
      const v = { location: "", message: "", full_name: "E2E Detail", phone: "0500001234", ...over };
      const next = () => p.click("#stable-contact-form button[type=submit]");
      await p.click("[data-service=both]");
      await next();
      await setField(p, "location", v.location);
      await setField(p, "message", v.message);
      await next();
      if (await p.$eval("#contact-error", (x) => x.textContent)) return;
      await setField(p, "full_name", v.full_name);
      await setField(p, "phone", v.phone);
      await next();
    };

    await detail("gallery keeps its cards and filter after a language switch", "/", async (p) => {
      await language(p, "EN");
      await cards(p, 6);
      await p.evaluate(() => document.querySelectorAll("#projects .flex-wrap > button")[1].click());
      await cards(p, 2);
      await language(p, "RU");
      await p.waitForFunction(() => document.querySelector("#projects .flex-wrap > button.bg-copper")?.textContent === "Уборка", { timeout: 5000 });
      await cards(p, 2);
    });
    await detail("closing the job pop-up while sending: one send, and the failure is still told", "/", async (p, held) => {
      await openJob(p);
      await fillJob(p, "0500001234");
      await sendJob(p);
      await until(() => held.length === 1);
      await p.click("[role=dialog] > button");
      await p.waitForFunction(() => !document.querySelector("[role=dialog]"), { timeout: 5000 });
      await openJob(p);
      await fillJob(p, "0500001234");
      await sendJob(p);
      await p.waitForSelector("[role=dialog] [data-application-error]", { timeout: 5000 });
      assert.equal(held.length, 1, "the application was sent twice");
      held[0].respond({ status: 500, contentType: "application/json", body: "{}" });
      await p.waitForFunction(() => [...document.querySelectorAll("[role=alert]")].some((x) => !x.closest("[role=dialog]") && x.textContent.includes("השליחה לא הצליחה")), { timeout: 5000 });
      await p.click(".application-notice button");
      assert.ok(await p.$("[role=dialog] input"), "closing the notice closed the form");
      await sendJob(p); // the first one is over, so a new try goes out
      await until(() => held.length === 2);
    });
    await detail("job form takes a number dialled with 00", "/", async (p, held) => {
      await openJob(p);
      await fillJob(p, "0030 691 234 5678");
      await sendJob(p);
      await until(() => held.length === 1);
    });
    await detail("a section chosen in the side menu by keyboard keeps the visitor there", "/", async (p) => {
      const open = async () => {
        await p.click("nav.fixed button");
        await p.waitForFunction(() => document.activeElement.closest("aside"), { timeout: 5000 });
      };
      const closed = () => p.waitForFunction(() => !document.querySelector("aside.fixed"), { timeout: 5000 });
      await open();
      await p.focus('aside a[href="/#jobs"]');
      await p.keyboard.press("Enter");
      await closed();
      await p.keyboard.press("Tab");
      assert.ok(await p.evaluate(() => Boolean(document.activeElement.closest("#jobs"))), "Tab does not continue inside the section");
      await p.evaluate(() => scrollTo({ top: 0, behavior: "instant" }));
      await open();
      await p.keyboard.press("Enter"); // focus is on the X
      await closed();
      await p.waitForFunction(() => document.activeElement.closest("nav.fixed"), { timeout: 5000 });
    });
    // Settings can be empty: the footer then leaves the detail out, and the rest of the page keeps working.
    const businessUrl = "GET" + base + "/api/v1/public/business", realBusiness = await answers[businessUrl];
    const noDetails = Object.fromEntries(Object.keys(JSON.parse(realBusiness.body)).map((k) => [k, ""]));
    for (const [name, business, lines] of [["missing", {}, 0], ["empty", noDetails, 0], ["only a name and hours", { company_name: "Example Ltd", hours: "א׳-ה׳ 08:00-18:00" }, 2]]) {
      answers[businessUrl] = { ...realBusiness, body: JSON.stringify(business) };
      await detail(`business details ${name}`, "/", async (p) => {
        const errors = [];
        p.on("pageerror", (e) => /localStorage/.test(e.message) || errors.push(e.message));
        await language(p, "EN");
        await p.waitForFunction(() => document.title === "GREECE | Staffing & Maintenance", { timeout: 5000 });
        assert.equal(await p.evaluate(() => document.querySelector("[data-business-info]")?.children.length || 0), lines);
        assert.deepEqual(await p.$$eval("a[href]", (all) => all.map((a) => a.getAttribute("href")).filter((h) => /^(tel|mailto):(undefined|null)?$/.test(h))), []);
        assert.deepEqual(errors, []);
      });
    }
    answers[businessUrl] = realBusiness;
    await detail("the arrow on /process points forward in English and Russian", "/process", async (p) => {
      for (const code of ["en", "ru"]) {
        await p.evaluate((c) => localStorage.setItem("app_lang", c), code);
        await p.reload({ waitUntil: "networkidle0" });
        const flips = await p.$eval("svg.lucide-arrow-left", (x) => {
          const style = getComputedStyle(x);
          return (new DOMMatrix(style.transform).a < 0) + style.scale.startsWith("-1");
        });
        assert.equal(flips, 1, `${code}: flipped ${flips} times`);
      }
    });
    await detail("job form says when the text is too long", "/", async (p, held) => {
      await openJob(p);
      await fillJob(p, "0500001234", "א".repeat(2001));
      await sendJob(p);
      await p.waitForFunction(() => document.querySelector("[role=dialog] [data-application-error]")?.textContent.includes("2,000"), { timeout: 5000 });
      assert.equal(held.length, 0);
    });
    await detail("contact form says when the text is too long, with the location counted", "/", async (p, held) => {
      await fillContact(p, { message: "א".repeat(1990), location: "Tel Aviv" });
      await p.click("#stable-contact-form button[type=submit]");
      await p.waitForFunction(() => document.querySelector("#contact-error")?.textContent.includes("2,000"), { timeout: 5000 });
      assert.equal(held.length, 0);
    });
    await detail("the thank-you message follows a language switch", "/", async (p, held) => {
      await fillContact(p);
      await p.click("#stable-contact-form button[type=submit]");
      await until(() => held.length === 1);
      held[0].respond({ status: 201, contentType: "application/json", body: '{"ok":true}' });
      await p.waitForFunction(() => document.querySelector("#contact").textContent.includes("הפנייה נשלחה בהצלחה"), { timeout: 5000 });
      await language(p, "EN");
      await p.waitForFunction(() => document.querySelector("#contact").textContent.includes("Your request was sent"), { timeout: 5000 });
    });
    assert.deepEqual(faults, [], "public page details");
    console.log("✓ Public page details: gallery, one application at a time, long texts, foreign numbers, keyboard menu");

    // What a visitor reads, in three languages: no example licence, certificate, counter or recommendation, and no link to them.
    const { findClaims } = require("../test/example-claims");
    for (const code of ["he", "en", "ru"]) {
      const context = await browser.createBrowserContext(), p = await context.newPage();
      await p.setRequestInterception(true);
      p.on("request", (r) => (r.url().includes("/api/") ? shared(r) : r.continue()));
      for (const path of ["/", "/about", "/process", "/contact"]) {
        await p.goto(base + path, { waitUntil: "networkidle0" });
        await p.evaluate((c) => localStorage.setItem("app_lang", c), code);
        await p.reload({ waitUntil: "networkidle0" });
        assert.equal(await p.evaluate(() => document.documentElement.lang), code);
        if (path === "/") {
          await p.click("nav.fixed button"); // the side menu, with all its entries
          await p.waitForSelector("aside.fixed");
          assert.equal(await p.$$eval("#faq .flex-wrap button", (b) => b.length), 2);
        }
        const texts = await p.evaluate(() => [document.title, document.body.innerText, ...[...document.querySelectorAll("[aria-label],[alt],meta[content]")].map((x) => x.getAttribute("aria-label") || x.getAttribute("alt") || x.content || "")].join("\n"));
        assert.deepEqual(findClaims(texts), [], `${code} ${path}`);
        const dead = await p.evaluate(() => [...document.querySelectorAll("a[href]")].map((a) => a.getAttribute("href")).filter((h) => /certifications|testimonials/.test(h) || (/^\/?#/.test(h) && location.pathname === "/" && !document.getElementById(h.split("#")[1]))));
        assert.deepEqual(dead, [], `${code} ${path}: links that lead nowhere`);
      }
      await context.close();
    }
    console.log("✓ No example licences, certificates, counters or recommendations in three languages");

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
