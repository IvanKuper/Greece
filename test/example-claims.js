"use strict";
// Licences, certificates, insurance, counters and recommendations that were only examples (Ivan, 23.12.2026).
// None of them may come back to the public site in Hebrew, English or Russian without a real document behind it.
exports.CLAIMS = [
  /\bISO[- ]?\d{4,5}|תו תקן|GR-(ISO|GOV)|58012|20741|33902/i,
  /הסמכ(ה|ות) (ו?תקנ|נדרש)|"הסמכות"|הסמכות (ו|תקנים)|מוסמכים|הצוות המוסמך|בכל הרישיונות|רישיון (מס|אבטחה|כוח אדם|קבלן|חברת|נשק)|משרד (העבודה|המשפטים)|משרדי ממשלה|מוסדות ציבוריים|ספק מורשה|אירוע ממשלתי|תקן ירוק|תקנים בינלאומיים|דרישות רגולטוריות|אישור יושר/,
  /כיסוי ביטוחי|מבוטחים|ביטוח (חבות|צד)|אחריות מקצועית/,
  /(licen[sc]e|permit) (no|for)|licensed (company|and|contractor)|(staffing|security|contractor'?s?) licen[sc]e|(required|government) licen[sc]es|certifications|certified team|ministry of|authorized supplier|public institutions|government event|international standards|regulatory (standards|requirements|compliance)|integrity clearance/i,
  /(liability|third.party) insurance|insurance coverage|\binsured\b/i,
  /лиценз|сертифи|Минтруд|Минюст|Министерств|государственн|международным стандартам|нормативным стандартам|благонадёжности|Застрахован|страхов(ое покрытие|ание третьих|ание ответственности)/i,
  /\b(500|200|15)\+(?!\d)|מאות עובדים|מ-15 שנה|hundreds of|over 15 years|более 15 лет|сот(ни|ен) /i,
  /דני לוי|מיכל כהן|יוסי ברק|Danny Levi|Michal Cohen|Yossi Barak|Дани Леви|Михаль Коэн|Йоси Барак|לקוחות מרוצים|Satisfied Clients|Довольных клиентов/,
  // The office answers Sunday to Thursday, 08:00-18:00; only guarding runs around the clock.
  /24\/7 (hotline|service|זמינות)|(זמין|קו חם) 24\/7|(линия|сервис) 24\/7|זמינות מלאה|full availability|полная доступность/i,
  /בכל עת|at all times|в любое время|קו חם|hotline|горяч(ая|ую) лини/i,
  /value:"24(ש'|h|ч)"/, // the same page promises a team within 24 to 72 hours
];
exports.findClaims = (text) => exports.CLAIMS.flatMap((r) => { const m = r.exec(text); return m ? [text.slice(Math.max(0, m.index - 30), m.index + m[0].length + 30)] : []; });
