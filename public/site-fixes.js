// @ts-nocheck - not yet type-annotated; DOM lookups here return the generic
// `Element` type until specific element types are declared. Revisit in a future milestone.
(function () {
  const submitLabels = [
    "שלח מועמדות",
    "Submit Application",
    "Отправить заявку",
  ];
  const publicHashRoutes = {
    "#hero": "/",
    "#services": "/#services",
    "#projects": "/#projects",
    "#calculator": "/#calculator",
    "#about": "/about",
    "#jobs": "/#jobs",
    "#faq": "/#faq",
    "#contact": "/contact",
  };
  // Everything this file adds or renames, in the site's three languages: Hebrew, English, Russian.
  const LANGS = ["he", "en", "ru"];
  const langIndex = () => Math.max(0, LANGS.indexOf(document.documentElement.lang));
  const TEXT = {
    skip: ["דלג לתוכן הראשי", "Skip to main content", "Перейти к основному содержанию"],
    statement: ["הצהרת נגישות", "Accessibility statement (Hebrew)", "Заявление о доступности (на иврите)"],
    whatsapp: ["שליחת הודעה בוואטסאפ (נפתח בחלון חדש)", "Send a WhatsApp message (opens in a new window)", "Написать в WhatsApp (откроется в новом окне)"],
    whatsappMessage: ["שלום, הגעתי מהאתר של GREECE ואשמח לקבל פרטים", "Hello, I am writing from the GREECE website and would like more details", "Здравствуйте! Пишу с сайта GREECE, хочу узнать подробности"],
    business: ["פרטי העסק", "Company details", "Данные компании"],
    companyNumber: ["ח.פ.", "Company no.", "Рег. №"],
    applied: ["המועמדות נשלחה בהצלחה!", "Application submitted successfully!", "Заявка успешно отправлена!"],
    appliedNext: ["ניצור איתך קשר בהקדם", "We'll contact you soon", "Мы свяжемся с вами в ближайшее время"],
    close: ["סגירה", "Close", "Закрыть"],
    badPhone: ["נא להזין מספר טלפון תקין", "Please enter a valid phone number", "Пожалуйста, введите корректный номер телефона"],
    badEmail: ["נא להזין כתובת אימייל תקינה", "Please enter a valid email address", "Пожалуйста, введите корректный адрес эл. почты"],
    tooMany: ["נשלחו כמה פניות ברצף. נסו שוב בעוד כמה דקות, או התקשרו אלינו.", "Several requests were sent in a row. Try again in a few minutes, or call us.", "Отправлено несколько запросов подряд. Попробуйте через несколько минут или позвоните нам."],
    failed: ["השליחה לא הצליחה. נסו שוב, או התקשרו אלינו.", "Sending failed. Try again, or call us.", "Не удалось отправить. Попробуйте снова или позвоните нам."],
    tooLong: ["הטקסט ארוך מדי (עד 2,000 תווים). קצרו אותו ושלחו שוב.", "The text is too long (up to 2,000 characters). Shorten it and send again.", "Текст слишком длинный (до 2,000 символов). Сократите его и отправьте снова."],
    sending: ["המועמדות הקודמת עוד נשלחת. חכו רגע ונסו שוב.", "Your previous application is still being sent. Wait a moment and try again.", "Предыдущая заявка ещё отправляется. Подождите немного и попробуйте снова."],
  };
  const say = (key) => TEXT[key][langIndex()];
  // Texts the compiled app wrote in one language only.
  const LABELS = [
    ["צוות GREECE בעבודה בשטח", "Professional team in action", "Команда GREECE за работой"],
    ["ניקיון", "Cleaning", "Уборка"],
    ["אבטחה ושמירה", "Security", "Охрана"],
    ["לוגיסטיקה ומחסנים", "Logistics", "Логистика"],
    ["צוות GREECE", "GREECE team", "Команда GREECE"],
    ["תוצאות עבודות תחזוקה", "Maintenance results", "Результаты обслуживания"],
    ["מעבר בין מצב כהה למצב בהיר", "Toggle theme", "Сменить тему"],
    ["מספר עובדים נדרש", "Workers needed", "Нужное количество работников"],
    ["שעות עבודה נדרשות", "Work hours needed", "Нужное количество часов"],
    ["סגור", "Close", "Закрыть"],
    ["תפריט נגישות", "Accessibility menu", "Меню доступности"],
    ["הגדרות נגישות", "Accessibility settings", "Настройки доступности"],
    ["ניגודיות גבוהה", "High contrast", "Высокая контрастность"],
    ["הפחתת אנימציות", "Reduce animations", "Меньше анимации"],
    ["גודל גופן", "Font size", "Размер шрифта"],
    ["רגיל", "Normal", "Обычный"],
    ["גדול", "Large", "Крупный"],
    ["גדול מאוד", "Extra large", "Очень крупный"],
    ["העמוד לא נמצא", "Page Not Found", "Страница не найдена"],
    ["העמוד", "The page", "Страница"],
    ["לא נמצא באתר.", "could not be found in this application.", "не найдена на сайте."],
    ["לעמוד הבית", "Go Home", "На главную"],
  ];
  const translate = (text) => LABELS.find((row) => row.includes(text))?.[langIndex()] || text;
  function translateInside(root) {
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    while (walker.nextNode()) {
      const text = walker.currentNode.data.trim(), next = translate(text);
      if (text && next !== text) walker.currentNode.data = walker.currentNode.data.replace(text, () => next);
    }
  }
  const setAttr = (el, name, value) => {
    if (el.getAttribute(name) !== value) el.setAttribute(name, value);
  };
  let business = null;
  function patchJobs() {
    for (const button of document.querySelectorAll("button")) {
      if (!submitLabels.some((x) => button.textContent.includes(x))) continue;
      const dialog =
        button.closest('[role="dialog"]') ||
        button.parentElement?.parentElement?.parentElement;
      const inputs = dialog
        ? [...dialog.querySelectorAll("input,textarea")]
        : [];
      const name = inputs.find((x) =>
          /שמכם|your name|ваше имя/i.test(x.placeholder || ""),
        ),
        phone = inputs.find((x) =>
          /050-|phone|телефон/i.test(x.placeholder || ""),
        );
      if (name?.value.trim() && phone?.value.trim()) {
        button.disabled = false;
        button.removeAttribute("disabled");
        button.style.pointerEvents = "auto";
      }
    }
  }
  // The compiled forms put <label> next to the field without linking them; link them for screen readers.
  let labelSeq = 0;
  function linkLabels() {
    for (const label of document.querySelectorAll("label:not([for])")) {
      if (label.querySelector("input,textarea,select")) continue;
      const field = label.nextElementSibling?.matches("input,textarea,select")
        ? label.nextElementSibling
        : label.parentElement?.querySelector("input,textarea,select");
      if (!field) continue;
      if (!field.id) field.id = "field-" + ++labelSeq;
      label.setAttribute("for", field.id);
    }
  }
  function patchCrmLinks() {
    for (const link of document.querySelectorAll('a[href="/dashboard"]'))
      link.setAttribute("href", "/crm");
  }
  function patchPublicNavigation() {
    for (const link of document.querySelectorAll('a[href^="#"]')) {
      const currentHref = link.getAttribute("href"),
        destination = publicHashRoutes[currentHref];
      if (destination) link.setAttribute("href", destination);
    }
  }
  function repairBrokenHashPath() {
    if (location.pathname === "/" || !location.hash) return false;
    const destination = publicHashRoutes[location.hash];
    if (!destination) return false;
    location.replace(destination);
    return true;
  }
  // The answer came after the applicant closed the pop-up: tell them on the page itself.
  function showNotice(text) {
    document.querySelector(".application-notice")?.remove();
    const notice = document.createElement("div");
    notice.className = "application-notice";
    notice.setAttribute("role", "alert");
    notice.innerHTML = '<span></span><button type="button">×</button>';
    notice.firstChild.textContent = text;
    notice.lastChild.setAttribute("aria-label", say("close"));
    notice.lastChild.onclick = () => notice.remove();
    // A press outside closes the app's pop-up; this notice may lie over a form opened again.
    notice.onpointerdown = (e) => e.stopPropagation();
    document.body.append(notice);
  }
  let sendingApplication = false;
  async function submitApplication(button) {
    const dialog =
        button.closest('[role="dialog"]') ||
        button.parentElement?.parentElement?.parentElement,
      inputs = [...dialog.querySelectorAll("input,textarea")],
      value = (pattern) =>
        inputs.find((x) => pattern.test(x.placeholder || ""))?.value.trim() ||
        "",
      full_name = value(/שמכם|your name|ваше имя/i),
      phone = value(/050-|phone|телефон/i),
      email = value(/email/i),
      experience = value(/עצמכם|yourself|себе/i),
      heading = dialog.querySelector("h2,h3")?.textContent || "",
      job_title = heading.split(/—| - /).slice(1).join(" ").trim();
    if (!full_name || !phone) return;
    const showError = (text) => {
      let msg = dialog.querySelector("[data-application-error]");
      if (!msg) {
        msg = document.createElement("p");
        msg.dataset.applicationError = "true";
        msg.className = "text-red-400 text-sm mt-2";
        msg.setAttribute("role", "alert");
        button.before(msg);
      }
      msg.textContent = text;
    };
    // Same rule as the contact form: a wrong number means nobody can call the applicant back.
    const digits = phone.replace(/\D/g, "").replace(/^00/, "").length;
    if (digits < 9 || digits > 15) return showError(say("badPhone"));
    if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email)) return showError(say("badEmail"));
    if (experience.length > 2000) return showError(say("tooLong")); // the server cuts there
    // The pop-up can be closed and opened again while the first application is on its way.
    if (sendingApplication) return showError(say("sending"));
    sendingApplication = true;
    document.querySelector(".application-notice")?.remove();
    const closed = () => !dialog.isConnected || dialog.dataset.state === "closed";
    const label = [...button.childNodes];
    button.disabled = true;
    button.textContent = "…";
    try {
      const r = await fetch("/api/v1/public/applications", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          full_name,
          phone,
          email,
          experience,
          job_title,
        }),
      });
      if (!r.ok) throw Error(say(r.status === 429 ? "tooMany" : "failed"));
      if (closed()) return showNotice(`${job_title}: ${say("applied")} ${say("appliedNext")}`);
      // The app owns this pop-up: hide its form and close through its own X. Removing the pop-up's
      // parent, as before, removed <body> itself and left the applicant on an empty page.
      const appClose = dialog.querySelector(":scope > button");
      for (const child of dialog.children) if (child !== appClose) child.style.display = "none";
      const done = document.createElement("div");
      done.className = "text-center py-10";
      done.innerHTML = `<div role="status"><div class="w-16 h-16 rounded-full bg-copper text-white grid place-items-center text-3xl mx-auto mb-5" aria-hidden="true">✓</div><h3 class="text-2xl font-display font-bold">${say("applied")}</h3><p class="text-muted-foreground mt-3">${say("appliedNext")}</p></div><button type="button" class="mt-6 px-6 py-3 rounded-full bg-copper text-white">${say("close")}</button>`;
      dialog.append(done);
      const close = done.querySelector("button");
      close.onclick = () => appClose.click();
      close.focus();
    } catch (error) {
      button.disabled = false;
      button.replaceChildren(...label);
      const text = error instanceof TypeError ? say("failed") : error.message;
      if (closed()) showNotice(`${job_title}: ${text}`);
      else showError(text);
    } finally {
      sendingApplication = false;
    }
  }
  // The side menu, the gallery pop-up and the accessibility menu of the compiled app have no keyboard
  // support: name their buttons, move focus in and back, and close them with Escape.
  const panelClose = () => {
    for (const panel of document.querySelectorAll(".fixed.z-50:not([role=dialog])")) {
      const button = [...panel.querySelectorAll("button")].find((b) => b.querySelector("svg.lucide-x"));
      if (button) return button;
    }
    return null;
  };
  let openClose = null,
    opener = null,
    giveBack = true; // closed with X, Escape or a press beside it; a chosen link keeps its own place
  // The gallery remembers its filter as a translated word, so after a language switch no filter matches
  // and it shows nothing. Choose the same filter again, by its place in the row.
  let galleryFilter = 0;
  function patchGallery() {
    const filters = [...document.querySelectorAll("#projects .flex-wrap > button")],
      chosen = filters.findIndex((b) => b.classList.contains("bg-copper"));
    if (chosen >= 0) galleryFilter = chosen;
    else filters[galleryFilter]?.click();
  }
  function patchPanels() {
    const close = panelClose();
    if (close) setAttr(close, "aria-label", translate("Close"));
    if (close && !openClose) {
      opener = document.activeElement;
      close.focus({ preventScroll: true });
    }
    if (!close && openClose && giveBack) opener?.focus({ preventScroll: true });
    openClose = close;
    const settings = document.querySelector(".fixed.z-50 h3.font-heading")?.closest(".fixed");
    if (settings) {
      translateInside(settings);
      for (const button of settings.querySelectorAll("button")) {
        const on = String(button.classList.contains("bg-copper"));
        if (button.classList.contains("w-11")) {
          setAttr(button, "role", "switch");
          setAttr(button, "aria-checked", on);
          setAttr(button, "aria-label", button.previousElementSibling.textContent.trim());
        } else if (button !== close) setAttr(button, "aria-pressed", on);
      }
    }
    for (const card of document.querySelectorAll("#projects div.cursor-pointer")) {
      setAttr(card, "role", "button");
      setAttr(card, "tabindex", "0");
    }
    // The app's own pop-ups close with an X that is named in English.
    for (const button of document.querySelectorAll("[role=dialog] > button")) translateInside(button);
    if (document.querySelector("#root h1")?.textContent === "404") translateInside(document.querySelector("#root"));
  }
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape") panelClose()?.click();
    if ((e.key === "Enter" || e.key === " ") && e.target.matches("#projects div.cursor-pointer")) {
      e.preventDefault();
      e.target.click();
    }
  });
  // A link such as /#jobs from another page: the section does not exist yet when the browser looks for it.
  // Only on a first visit; on reload and Back the browser returns to where the visitor was.
  let arrival = location.pathname === "/" && performance.getEntriesByType("navigation")[0]?.type === "navigate" ? location.hash.slice(1) : "";
  // The job list loads later and pushes the sections below it, so hold the place until the visitor moves.
  // shortcut: gives up after 5 seconds; a slower job list can still push the section down.
  const arrived = () => { arrival = ""; };
  for (const type of ["wheel", "touchstart", "pointerdown", "keydown"])
    addEventListener(type, arrived, { once: true, passive: true });
  setTimeout(arrived, 5000);
  function scrollToArrival() {
    if (arrival) document.getElementById(arrival)?.scrollIntoView({ behavior: "instant" });
  }
  function enhancePublicPage() {
    const main =
      document.querySelector("main") || document.querySelector("#root > div");
    if (main && !main.id) main.id = "main-content";
    if (main && main.tagName !== "MAIN") main.setAttribute("role", "main");
    let skip = document.querySelector(".skip-link");
    if (!skip) {
      skip = document.createElement("a");
      skip.href = "#main-content";
      skip.className = "skip-link";
      document.body.prepend(skip);
    }
    if (skip.textContent !== say("skip")) skip.textContent = say("skip");
    for (const [index, img] of [...document.images].entries()) {
      if (index > 0 && !img.loading) img.loading = "lazy";
      img.decoding = "async";
      if (!img.hasAttribute("alt")) img.alt = "";
      else setAttr(img, "alt", translate(img.alt));
    }
    for (const button of document.querySelectorAll("button[aria-label]"))
      setAttr(button, "aria-label", translate(button.getAttribute("aria-label")));
    patchPanels();
    patchGallery();
    // The hero heading is two block spans; without a space a screen reader reads "שמניעאת".
    const hero = document.querySelector("#hero h1");
    if (hero && hero.children.length > 1) {
      const name = [...hero.children].map((x) => x.textContent.trim()).filter(Boolean).join(" ");
      if (hero.getAttribute("aria-label") !== name) hero.setAttribute("aria-label", name);
    }
    for (const button of document.querySelectorAll(
      "button:not([aria-label])",
    )) {
      const text = button.textContent.trim();
      if (!text && button.title)
        button.setAttribute("aria-label", button.title);
    }
    for (const input of document.querySelectorAll('input[type="range"]')) {
      setAttr(input, "aria-label", translate(input.max === "24" ? "שעות עבודה נדרשות" : "מספר עובדים נדרש"));
    }
    const footer = document.querySelector("footer");
    if (footer && !footer.querySelector("[data-a11y-statement]")) {
      const line = document.createElement("p");
      line.className = "a11y-statement-link";
      line.innerHTML = '<a data-a11y-statement href="/accessibility"></a>';
      footer.append(line);
    }
    const statement = footer?.querySelector("[data-a11y-statement]");
    if (statement && statement.textContent !== say("statement")) statement.textContent = say("statement");
    let wa = document.querySelector(".wa-float");
    if (!wa) {
      wa = document.createElement("a");
      wa.className = "wa-float";
      wa.target = "_blank";
      wa.rel = "noopener";
      wa.innerHTML = WA_ICON;
      document.body.append(wa);
    }
    setAttr(wa, "href", "https://wa.me/972508816116?text=" + encodeURIComponent(say("whatsappMessage")));
    setAttr(wa, "aria-label", say("whatsapp"));
    queueWhatsApp();
    if (business) applyBusinessDetails();
  }
  const WA_ICON =
    '<svg aria-hidden="true" viewBox="0 0 24 24" fill="currentColor"><path d="M17.47 14.38c-.3-.15-1.76-.87-2.03-.97-.27-.1-.47-.15-.67.15-.2.3-.77.97-.94 1.17-.17.2-.35.22-.64.07-.3-.15-1.26-.46-2.4-1.48-.89-.79-1.49-1.77-1.66-2.07-.17-.3-.02-.46.13-.61.13-.13.3-.35.45-.52.15-.17.2-.3.3-.5.1-.2.05-.37-.03-.52-.07-.15-.67-1.62-.92-2.22-.24-.58-.49-.5-.67-.51h-.57c-.2 0-.52.07-.79.37-.27.3-1.04 1.02-1.04 2.48s1.07 2.88 1.21 3.08c.15.2 2.1 3.2 5.08 4.49.71.31 1.26.49 1.69.63.71.23 1.36.2 1.87.12.57-.09 1.76-.72 2.01-1.41.25-.7.25-1.29.17-1.41-.07-.13-.27-.2-.57-.35zM12.05 21.5h-.01a9.4 9.4 0 0 1-4.79-1.31l-.34-.2-3.56.93.95-3.47-.22-.36a9.38 9.38 0 0 1-1.44-5.01c0-5.19 4.23-9.41 9.42-9.41 2.51 0 4.88.98 6.66 2.76a9.35 9.35 0 0 1 2.75 6.66c0 5.19-4.23 9.41-9.42 9.41zm8.02-17.43A11.27 11.27 0 0 0 12.05.75C5.8.75.72 5.83.72 12.08c0 2 .52 3.95 1.52 5.66L.62 23.25l5.65-1.48a11.3 11.3 0 0 0 5.78 1.47h.01c6.25 0 11.33-5.08 11.33-11.33 0-3.03-1.18-5.87-3.32-8.01z"/></svg>';
  // On a phone every full-width control passes under the corner, so the floating button steps aside
  // while it would sit on a form field or form button, or while someone is filling a form.
  function syncWhatsApp() {
    const wa = document.querySelector(".wa-float");
    if (!wa) return;
    const r = wa.getBoundingClientRect();
    const coversForm = [...document.querySelectorAll("form button, input, textarea, select")].some((el) => {
      const b = el.getBoundingClientRect();
      return b.width && b.height && b.left < r.right && r.left < b.right && b.top < r.bottom && r.top < b.bottom;
    });
    const filling = Boolean(document.activeElement?.closest("form"));
    // The app's menus and pop-ups live in a lower layer than this button, so it hides while one is open.
    const overlayOpen = Boolean(document.querySelector(".fixed.inset-0.z-50, [role=dialog]"));
    wa.classList.toggle("wa-float--away", document.activeElement !== wa && (coversForm || filling || overlayOpen));
  }
  let waFrame = 0;
  const queueWhatsApp = () => {
    cancelAnimationFrame(waFrame);
    waFrame = requestAnimationFrame(syncWhatsApp);
  };
  addEventListener("scroll", queueWhatsApp, { passive: true });
  addEventListener("resize", queueWhatsApp);
  document.addEventListener("focusin", queueWhatsApp);
  document.addEventListener("focusout", queueWhatsApp);
  function applyBusinessDetails() {
    const mail = `mailto:${business.email}`,
      // The phone field can hold two numbers ("050-... / 052-..."): dial the first one.
      phone = `tel:${String(business.phone || "").split("/")[0].replace(/[^+\d]/g, "")}`;
    for (const a of document.querySelectorAll('a[href^="mailto:"]'))
      if (business.email && a.getAttribute("href") !== mail) a.href = mail;
    for (const a of document.querySelectorAll('a[href^="tel:"]')) {
      if (!business.phone) break;
      if (a.getAttribute("href") !== phone) a.href = phone;
      const numberText = a.querySelector('span[dir="ltr"]');
      if (numberText && numberText.textContent !== business.phone)
        numberText.textContent = business.phone;
    }
    let panel = document.querySelector("[data-business-info]");
    const footer = document.querySelector("footer");
    if (footer && !panel && Object.values(business).some(Boolean)) {
      panel = document.createElement("section");
      panel.dataset.businessInfo = "true";
      panel.className = "business-info";
      footer.prepend(panel);
    }
    if (panel) setAttr(panel, "aria-label", say("business"));
    // Hours are kept in Hebrew day letters ("א׳-ה׳ 08:00-18:00"); the other languages get day names.
    const days = [null, "Sun Mon Tue Wed Thu Fri Sat", "Вс Пн Вт Ср Чт Пт Сб"][langIndex()]?.split(" "),
      hours = days ? String(business.hours || "").replace(/([אבגדהוש])['׳]/g, (_, d) => days["אבגדהוש".indexOf(d)]) : business.hours;
    // A detail left empty in the settings is left out, not shown as an empty line or a dead link.
    const name = business.company_name && `<strong>${safe(business.company_name)}</strong>`,
      number = business.company_number && `<span>${say("companyNumber")} ${safe(business.company_number)}</span>`;
    const html = [
      (name || number) && `<div>${name || ""}${number || ""}</div>`,
      business.phone && `<a href="${safe(phone)}">${safe(business.phone)}</a>`,
      business.email && `<a href="${safe(mail)}">${safe(business.email)}</a>`,
      business.address && `<span>${safe(business.address)}</span>`,
      hours && `<span>${safe(hours)}</span>`,
    ].filter(Boolean).join("");
    if (panel && panel.innerHTML !== html) panel.innerHTML = html;
    if (!business.company_name) return;
    const data = JSON.stringify({
        "@context": "https://schema.org",
        "@type": "LocalBusiness",
        name: business.company_name,
        email: business.email,
        telephone: business.phone,
        address: business.address,
      }),
      schema =
        document.querySelector("script[data-runtime-business]") ||
        document.createElement("script");
    schema.type = "application/ld+json";
    schema.dataset.runtimeBusiness = "true";
    if (schema.textContent !== data) schema.textContent = data;
    if (!schema.isConnected) document.head.append(schema);
  }
  const safe = (value) =>
    String(value || "").replace(
      /[&<>"']/g,
      (c) =>
        ({
          "&": "&amp;",
          "<": "&lt;",
          ">": "&gt;",
          '"': "&quot;",
          "'": "&#39;",
        })[c],
    );
  async function loadBusiness() {
    try {
      const r = await fetch("/api/v1/public/business");
      if (r.ok) {
        business = await r.json();
        applyBusinessDetails();
      }
    } catch {}
  }
  function applySiteBranding() {
    const titleMap = {
      "/": "Greece | כוח אדם והחזקה",
      "/about": "אודות | Greece",
      "/process": "תהליך העבודה | Greece",
      "/applications": "קריירה | Greece",
      "/contact": "צור קשר | Greece",
    };
    const titles = {
      "/": ["GREECE | Staffing & Maintenance", "GREECE | Персонал и обслуживание"],
      "/about": ["About GREECE | Staffing & Maintenance", "О GREECE | Персонал и обслуживание"],
      "/process": ["Our Work Process | GREECE", "Наш рабочий процесс | GREECE"],
      "/contact": ["Contact | GREECE", "Контакты | GREECE"],
    };
    const pageTitle = titles[location.pathname]?.[langIndex() - 1] || titleMap[location.pathname] || "Greece";
    document.title = pageTitle;
    const titleMeta = document.querySelector("meta[property='og:title']");
    if (titleMeta) titleMeta.content = pageTitle;
    const twitterTitleMeta = document.querySelector("meta[name='twitter:title']");
    if (twitterTitleMeta) twitterTitleMeta.content = pageTitle;
    const descriptionMeta = document.querySelector("meta[name='description']");
    if (descriptionMeta) descriptionMeta.content = "חברת GREECE — פתרונות כוח אדם והחזקה מקצועיים. שירות מהיר, אמין ואיכותי לעסקים ברחבי הארץ.";
    const canonical = document.querySelector("link[rel='canonical']");
    if (canonical)
      canonical.href = location.origin + location.pathname;
    // fast path: the full-DOM text scan only runs when the placeholder word is on the page
    if (/\bgris\b/i.test(document.body.textContent))
    for (const el of document.querySelectorAll("body *")) {
      if (!el.textContent) continue;
      const nextText = el.textContent.replace(/\bgris\b/gi, "Greece");
      if (nextText !== el.textContent) el.textContent = nextText;
    }
    for (const attr of ["aria-label", "alt", "placeholder", "title"]) {
      for (const el of document.querySelectorAll(`[${attr}]`)) {
        const raw = el.getAttribute(attr) || "";
        const next = raw.replace(/\bgris\b/gi, "Greece");
        if (next !== raw) el.setAttribute(attr, next);
      }
    }
    document.documentElement.setAttribute("data-brand", "greece");
  }
  const observerOptions = {
    subtree: true,
    childList: true,
    attributes: true,
    attributeFilter: ["disabled", "href", "lang"],
  };
  const observer = new MutationObserver(patch);
  function patch() {
    observer.disconnect();
    patchJobs();
    patchCrmLinks();
    linkLabels();
    patchPublicNavigation();
    enhancePublicPage();
    applySiteBranding();
    scrollToArrival();
    observer.observe(document.documentElement, observerOptions);
  }
  document.addEventListener("input", () => queueMicrotask(patch), true);
  document.addEventListener(
    "click",
    (e) => {
      // The accessibility switches change only a class: read their state again after the app has redrawn.
      setTimeout(patch);
      giveBack = Boolean(openClose?.contains(e.target)) || e.target.matches(".fixed.inset-0");
      const application = e.target.closest("button");
      if (
        application &&
        submitLabels.some((x) => application.textContent.includes(x))
      ) {
        e.preventDefault();
        e.stopImmediatePropagation();
        submitApplication(application);
        return;
      }
      const link = e.target.closest('a[href="/crm"]');
      if (link) {
        e.preventDefault();
        e.stopImmediatePropagation();
        location.assign("/crm");
      }
    },
    true,
  );
  observer.observe(document.documentElement, observerOptions);
  addEventListener("DOMContentLoaded", () => {
    if (repairBrokenHashPath()) return;
    patch();
    loadBusiness();
  });
  setTimeout(patch, 500);
})();
