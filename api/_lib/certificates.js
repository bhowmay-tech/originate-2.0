// Automated PDF certificate generator using pdf-lib (zero native dependencies, Vercel-safe).
const { PDFDocument, StandardFonts, rgb } = require("pdf-lib");
const QRCode = require("qrcode");

const TYPE_LABEL = {
  participant: "CERTIFICATE OF PARTICIPATION",
  winner:      "CERTIFICATE OF EXCELLENCE",
  volunteer:   "CERTIFICATE OF APPRECIATION",
  organizer:   "CERTIFICATE OF LEADERSHIP",
  judge:       "CERTIFICATE OF JURY RECOGNITION",
  mentor:      "CERTIFICATE OF MENTORSHIP",
};

const TYPE_SUB = {
  participant: "for successfully participating in the 36-hour international-level hackathon",
  winner:      "for outstanding achievement at the 36-hour international-level hackathon",
  volunteer:   "for dedicated service as a Volunteer during",
  organizer:   "for leadership and organization of",
  judge:       "for serving as an esteemed Jury Member at",
  mentor:      "for guiding and mentoring teams at",
};

async function generateCertificatePdf(cert, verifyBaseUrl = "https://www.origin-dac.in") {
  const doc = await PDFDocument.create();
  const page = doc.addPage([842, 595]); // A4 landscape
  const { width, height } = page.getSize();

  const fontBold = await doc.embedFont(StandardFonts.HelveticaBold);
  const fontReg = await doc.embedFont(StandardFonts.Helvetica);
  const fontObl = await doc.embedFont(StandardFonts.HelveticaOblique);

  const black = rgb(0.03, 0.03, 0.03);
  const charc = rgb(0.09, 0.09, 0.09);
  const bone = rgb(0.96, 0.96, 0.94);
  const dim = rgb(0.62, 0.62, 0.60);
  const faint = rgb(0.24, 0.24, 0.23);

  // Sleek dark monochrome architectural frame
  page.drawRectangle({ x: 0, y: 0, width, height, color: black });
  page.drawRectangle({ x: 24, y: 24, width: width - 48, height: height - 48, borderColor: bone, borderWidth: 1.5 });
  page.drawRectangle({ x: 34, y: 34, width: width - 68, height: height - 68, borderColor: faint, borderWidth: 0.75 });

  // Corner brackets
  const cLen = 18;
  const corners = [
    [24, 24, 1, 1], [width - 24, 24, -1, 1],
    [24, height - 24, 1, -1], [width - 24, height - 24, -1, -1],
  ];
  for (const [cx, cy, sx, sy] of corners) {
    page.drawLine({ start: { x: cx, y: cy }, end: { x: cx + sx * cLen, y: cy }, thickness: 3, color: bone });
    page.drawLine({ start: { x: cx, y: cy }, end: { x: cx, y: cy + sy * cLen }, thickness: 3, color: bone });
  }

  const centerText = (text, y, font, size, color) => {
    const w = font.widthOfTextAtSize(text, size);
    page.drawText(text, { x: (width - w) / 2, y, font, size, color });
  };

  // Header brand
  centerText("ORIGIN  x  ST. PETER'S ENGINEERING COLLEGE, HYDERABAD", height - 76, fontBold, 10, dim);
  centerText("ORIGINATE 2.0", height - 122, fontBold, 42, bone);
  centerText("36 HRS INTERNATIONAL LEVEL HACKATHON  ·  DEPARTMENT OF CSE", height - 144, fontReg, 10, dim);

  // Certificate badge bar
  const title = TYPE_LABEL[cert.certType] || TYPE_LABEL.participant;
  const tWidth = fontBold.widthOfTextAtSize(title, 12) + 40;
  page.drawRectangle({ x: (width - tWidth) / 2, y: height - 196, width: tWidth, height: 28, color: bone });
  centerText(title, height - 186, fontBold, 12, black);

  // Recipient
  centerText("THIS IS PROUDLY PRESENTED TO", height - 242, fontReg, 10, dim);
  const name = String(cert.recipientName || "Participant").toUpperCase();
  let nameSize = 34;
  while (fontBold.widthOfTextAtSize(name, nameSize) > width - 160 && nameSize > 18) nameSize -= 1;
  centerText(name, height - 288, fontBold, nameSize, bone);

  // Underline
  const uw = Math.min(460, Math.max(240, fontBold.widthOfTextAtSize(name, nameSize) + 40));
  page.drawLine({ start: { x: (width - uw) / 2, y: height - 300 }, end: { x: (width + uw) / 2, y: height - 300 }, thickness: 1, color: bone });

  // Team / affiliation line
  const metaParts = [];
  if (cert.teamName) metaParts.push(`Team ${cert.teamName}`);
  if (cert.teamId) metaParts.push(`ID: ${cert.teamId}`);
  if (cert.college) metaParts.push(cert.college);
  if (cert.roleLabel) metaParts.push(cert.roleLabel);
  if (metaParts.length) {
    centerText(metaParts.join("  ·  "), height - 328, fontBold, 11, dim);
  }

  // Body description
  const sub = TYPE_SUB[cert.certType] || TYPE_SUB.participant;
  centerText(sub, height - 364, fontObl, 13, bone);
  centerText("ORIGINATE 2.0 held on 7th & 8th January 2027 at St. Peter's Engineering College, Hyderabad.", height - 386, fontReg, 12, dim);
  if (cert.domain) {
    centerText(`Track: ${cert.domain}`, height - 408, fontReg, 10.5, dim);
  }

  // Signatures row
  const sigY = 104;
  const sigs = [
    { x: 150, label: "Dr. M. Gowtham", sub: "HoD · Dept. of CSE, SPEC" },
    { x: width / 2, label: "Dr. K. Venkata Rao", sub: "Principal · SPEC Hyderabad" },
    { x: width - 190, label: "ORIGIN Core Team", sub: "CSE & IT Dept. Association" },
  ];
  for (const s of sigs) {
    page.drawLine({ start: { x: s.x - 75, y: sigY + 22 }, end: { x: s.x + 75, y: sigY + 22 }, thickness: 0.75, color: faint });
    const lw = fontBold.widthOfTextAtSize(s.label, 10.5);
    page.drawText(s.label, { x: s.x - lw / 2, y: sigY + 8, font: fontBold, size: 10.5, color: bone });
    const sw = fontReg.widthOfTextAtSize(s.sub, 8.5);
    page.drawText(s.sub, { x: s.x - sw / 2, y: sigY - 5, font: fontReg, size: 8.5, color: dim });
  }

  // Verification QR + ID in bottom-right corner
  const verifyUrl = `${verifyBaseUrl.replace(/\/+$/, "")}/originate2.0/verify.html?id=${encodeURIComponent(cert.verificationId)}`;
  try {
    const qrDataUrl = await QRCode.toDataURL(verifyUrl, { width: 120, margin: 1, color: { dark: "#050505", light: "#ffffff" } });
    const qrBytes = Buffer.from(qrDataUrl.split(",")[1], "base64");
    const qrImg = await doc.embedPng(qrBytes);
    page.drawRectangle({ x: width - 104, y: 46, width: 56, height: 56, color: rgb(1, 1, 1) });
    page.drawImage(qrImg, { x: width - 102, y: 48, width: 52, height: 52 });
  } catch {}

  // Footer metadata
  page.drawText(`VERIFICATION ID: ${cert.verificationId}`, { x: 52, y: 54, font: fontBold, size: 8.5, color: bone });
  page.drawText(`ISSUED: ${new Date(cert.issuedAt).toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric" })}  ·  Verify at /originate2.0/verify.html`, { x: 52, y: 42, font: fontReg, size: 7.5, color: dim });

  const bytes = await doc.save();
  return Buffer.from(bytes);
}

module.exports = { generateCertificatePdf, TYPE_LABEL };
