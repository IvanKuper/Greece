// @ts-nocheck - not yet type-annotated. Revisit in a future milestone.
const path = require("path");
const PDFDocument = require("pdfkit");
const bidi = require("bidi-js")();
const FONT = path.join(__dirname, "fonts", "Heebo-Regular.ttf");

// PDFKit draws characters in the order it gets them, so Hebrew has to arrive in display order.
// shortcut: text copied out of the PDF comes back reversed, fix when someone needs to copy from it.
const visual = (s) => (/[\u0590-\u05ff]/.test(s) ? bidi.getReorderedString(s, bidi.getEmbeddingLevels(s)) : s);

function newPdf(title, author) {
  // The built-in PDF fonts have no Hebrew letters.
  const doc = new PDFDocument({ size: "A4", margin: 48, info: { Title: title, Author: author || "" }, font: FONT }),
    font = doc._font,
    layout = font.font.layout.bind(font.font);
  font.font.layout = (s, features) => layout(s, features, undefined, undefined, "ltr");
  font.layout = (s) => font.layoutRun(visual(s), []);
  return doc;
}
// Header values are Latin only: a Hebrew name in filename="..." fails the whole download.
function sendPdf(res, doc, filename) {
  res.type("application/pdf");
  res.setHeader("Content-Disposition", `inline; filename*=UTF-8''${encodeURIComponent(filename)}`);
  doc.pipe(res);
}
module.exports = { newPdf, sendPdf, visual };
