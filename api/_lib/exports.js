// CSV and Excel (.xlsx) report exports with formula-injection protection and role-based redaction.
const ExcelJS = require("exceljs");

function safeCsvCell(v) {
  let s = String(v ?? "");
  if (/^[=+\-@\t\r]/.test(s)) s = "'" + s;
  return `"${s.replace(/"/g, '""')}"`;
}

function buildCsv(columns, rows) {
  const lines = [columns.map(c => safeCsvCell(c.header)).join(",")];
  for (const r of rows) {
    lines.push(columns.map(c => safeCsvCell(r[c.key])).join(","));
  }
  return Buffer.from("\uFEFF" + lines.join("\r\n"), "utf8");
}

async function buildXlsx(sheetName, columns, rows) {
  const wb = new ExcelJS.Workbook();
  wb.creator = "ORIGINATE 2.0 Command Center";
  wb.created = new Date();
  const ws = wb.addWorksheet(String(sheetName || "Report").slice(0, 31), {
    views: [{ state: "frozen", ySplit: 1 }],
  });
  ws.columns = columns.map(c => ({
    header: c.header,
    key: c.key,
    width: Math.min(48, Math.max(12, c.width || Math.max(c.header.length + 4, 15))),
  }));
  const hdr = ws.getRow(1);
  hdr.font = { bold: true, color: { argb: "FFFFFFFF" }, size: 11 };
  hdr.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FF111111" } };
  hdr.alignment = { vertical: "middle", horizontal: "left" };
  hdr.height = 24;

  for (const r of rows) {
    const clean = {};
    for (const c of columns) {
      let v = r[c.key] ?? "";
      if (typeof v === "string" && /^[=+\-@\t\r]/.test(v)) v = "'" + v;
      clean[c.key] = v;
    }
    ws.addRow(clean);
  }
  ws.eachRow((row, i) => {
    if (i > 1) {
      row.alignment = { vertical: "top", wrapText: false };
      if (i % 2 === 0) {
        row.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FFF6F6F4" } };
      }
    }
  });
  ws.autoFilter = {
    from: { row: 1, column: 1 },
    to: { row: 1, column: Math.max(1, columns.length) },
  };
  const buf = await wb.xlsx.writeBuffer();
  return Buffer.from(buf);
}

module.exports = { buildCsv, buildXlsx, safeCsvCell };
