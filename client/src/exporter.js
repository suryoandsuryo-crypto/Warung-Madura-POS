// Ekspor laporan ke Excel (.xlsx) dan PDF. Berjalan di perangkat, tidak perlu internet.
import * as XLSX from 'xlsx';
import { jsPDF } from 'jspdf';
import autoTable from 'jspdf-autotable';

/** columns: [{ key, label, type?: 'money'|'number'|'text' }] */
export function buildSheet(title, subtitle, columns, rows) {
  const header = columns.map((c) => c.label);
  const body = rows.map((r) => columns.map((c) => (c.type === 'money' || c.type === 'number' ? Number(r[c.key]) || 0 : r[c.key] ?? '')));
  const ws = XLSX.utils.aoa_to_sheet([[title], [subtitle], [], header, ...body]);
  ws['!cols'] = columns.map((c, i) => ({ wch: Math.min(45, Math.max(12, c.label.length + 2, ...body.map((b) => String(b[i]).length + 2))) }));
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, 'Laporan');
  return wb;
}

export function exportExcel(filename, title, subtitle, columns, rows) {
  XLSX.writeFile(buildSheet(title, subtitle, columns, rows), `${filename}.xlsx`);
}

const fmt = (v, type) => {
  if (type === 'money') return 'Rp ' + Math.round(Number(v) || 0).toLocaleString('id-ID');
  if (type === 'number') return (Number(v) || 0).toLocaleString('id-ID');
  return v ?? '';
};

export function buildPdf(title, subtitle, columns, rows, totals) {
  const doc = new jsPDF({ orientation: columns.length > 6 ? 'landscape' : 'portrait', unit: 'mm', format: 'a4' });
  doc.setFontSize(14);
  doc.text(title, 14, 16);
  doc.setFontSize(10);
  doc.text(subtitle, 14, 23);
  autoTable(doc, {
    startY: 28,
    head: [columns.map((c) => c.label)],
    body: rows.map((r) => columns.map((c) => fmt(r[c.key], c.type))),
    foot: totals ? [columns.map((c, i) => (i === 0 ? 'TOTAL' : totals[c.key] !== undefined ? fmt(totals[c.key], c.type) : ''))] : undefined,
    styles: { fontSize: 9 },
    headStyles: { fillColor: [22, 128, 72] },
    footStyles: { fillColor: [235, 245, 238], textColor: 20 },
    columnStyles: Object.fromEntries(columns.map((c, i) => [i, c.type === 'money' || c.type === 'number' ? { halign: 'right' } : {}])),
  });
  doc.setFontSize(8);
  doc.text(`Dicetak: ${new Date().toLocaleString('id-ID')} — WARUNG MADURA POS`, 14, doc.internal.pageSize.getHeight() - 8);
  return doc;
}

export function exportPdf(filename, title, subtitle, columns, rows, totals) {
  buildPdf(title, subtitle, columns, rows, totals).save(`${filename}.pdf`);
}
