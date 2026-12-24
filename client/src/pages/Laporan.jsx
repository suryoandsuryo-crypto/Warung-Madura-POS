import { useState } from 'react';
import { useApp } from '../App.jsx';
import { api, qs } from '../api.js';
import { tanggal, tanggalJam, MOVEMENT_LABEL, TRANSFER_LABEL, PAY_LABEL, todayStr, daysAgoStr } from '../format.js';
import { Tabs, NeedOnline, useLoad, Field, Notice } from '../ui.jsx';
import { exportExcel, exportPdf } from '../exporter.js';

const SALES_GROUPS = [['day', 'Harian'], ['week', 'Mingguan'], ['month', 'Bulanan'], ['outlet', 'Per Outlet'], ['product', 'Per Produk'], ['payment', 'Per Metode Bayar']];
const INV_KINDS = [['stock', 'Stok per Outlet'], ['min', 'Stok Minimum'], ['empty', 'Stok Kosong'], ['in', 'Barang Masuk'], ['out', 'Barang Keluar'], ['transfer', 'Riwayat Transfer']];

const fmtCell = (v, type) => {
  if (type === 'money') return 'Rp ' + Math.round(Number(v) || 0).toLocaleString('id-ID');
  if (type === 'number') return (Number(v) || 0).toLocaleString('id-ID');
  return v ?? '';
};

function Period({ from, to, setFrom, setTo }) {
  const presets = [['Hari ini', 0], ['7 hari', 6], ['30 hari', 29], ['90 hari', 89]];
  return (
    <div className="row gap wrap filters">
      <div className="row gap">{presets.map(([l, n]) => <button key={l} className={`btn small ${from === daysAgoStr(n) && to === todayStr() ? 'primary' : ''}`} onClick={() => { setFrom(daysAgoStr(n)); setTo(todayStr()); }}>{l}</button>)}</div>
      <Field label="Dari"><input type="date" value={from} onChange={(e) => setFrom(e.target.value)} /></Field>
      <Field label="Sampai"><input type="date" value={to} onChange={(e) => setTo(e.target.value)} /></Field>
    </div>
  );
}

function ReportTable({ title, subtitle, filename, columns, rows, totals }) {
  return (
    <>
      <div className="row gap wrap between">
        <div><b>{title}</b><br /><small className="muted">{subtitle}</small></div>
        <div className="row gap">
          <button className="btn small" onClick={() => exportExcel(filename, title, subtitle, columns, rows)} disabled={!rows.length} data-testid="export-xlsx">⬇ Excel</button>
          <button className="btn small" onClick={() => exportPdf(filename, title, subtitle, columns, rows, totals)} disabled={!rows.length} data-testid="export-pdf">⬇ PDF</button>
        </div>
      </div>
      <div className="table-wrap">
        <table data-testid="report-table">
          <thead><tr>{columns.map((c) => <th key={c.key} className={c.type ? 'r' : ''}>{c.label}</th>)}</tr></thead>
          <tbody>
            {rows.map((r, i) => <tr key={i}>{columns.map((c) => <td key={c.key} className={c.type ? 'r' : ''}>{fmtCell(r[c.key], c.type)}</td>)}</tr>)}
            {!rows.length && <tr><td colSpan={columns.length} className="muted center">Tidak ada data.</td></tr>}
          </tbody>
          {totals && rows.length > 0 && <tfoot><tr>{columns.map((c, i) => <td key={c.key} className={c.type ? 'r' : ''}><b>{i === 0 ? 'TOTAL' : totals[c.key] !== undefined ? fmtCell(totals[c.key], c.type) : ''}</b></td>)}</tr></tfoot>}
        </table>
      </div>
    </>
  );
}

export default function Laporan() {
  const [tab, setTab] = useState('sales');
  return (
    <NeedOnline>
      <div className="page-head"><h1>Laporan</h1><Tabs tabs={[['sales', 'Penjualan'], ['inv', 'Inventory']]} value={tab} onChange={setTab} /></div>
      {tab === 'sales' ? <SalesReport /> : <InventoryReport />}
    </NeedOnline>
  );
}

function SalesReport() {
  const { outletId, outlet } = useApp();
  const [group, setGroup] = useState('day');
  const [from, setFrom] = useState(daysAgoStr(6));
  const [to, setTo] = useState(todayStr());
  const { data, error } = useLoad(() => api(`/reports/sales${qs({ outlet_id: outletId, from, to, group })}`), [outletId, from, to, group]);
  const labelName = { day: 'Tanggal', week: 'Minggu mulai', month: 'Bulan', outlet: 'Outlet', product: 'Produk', payment: 'Metode Bayar' }[group];
  const rows = (data?.rows || []).map((r) => ({ ...r,
    label: group === 'day' || group === 'week' ? tanggal(r.label) : group === 'month' ? new Date(r.label).toLocaleDateString('id-ID', { month: 'long', year: 'numeric' }) : group === 'payment' ? PAY_LABEL[r.label] : r.label }));
  const columns = [{ key: 'label', label: labelName }, { key: 'trx_count', label: 'Jumlah Transaksi', type: 'number' }, { key: 'items_sold', label: 'Barang Terjual', type: 'number' }, { key: 'total', label: 'Total Penjualan', type: 'money' }];
  const totals = group === 'product'
    ? { items_sold: rows.reduce((a, r) => a + r.items_sold, 0), total: rows.reduce((a, r) => a + r.total, 0) }
    : { trx_count: rows.reduce((a, r) => a + r.trx_count, 0), items_sold: rows.reduce((a, r) => a + r.items_sold, 0), total: rows.reduce((a, r) => a + r.total, 0) };
  const gname = SALES_GROUPS.find((g) => g[0] === group)[1];
  return (
    <div className="card">
      <div className="row gap wrap">
        <Field label="Jenis laporan">
          <select value={group} onChange={(e) => setGroup(e.target.value)} data-testid="sales-group">{SALES_GROUPS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select>
        </Field>
      </div>
      <Period from={from} to={to} setFrom={setFrom} setTo={setTo} />
      {error && <Notice kind="err">{error}</Notice>}
      <ReportTable title={`Laporan Penjualan ${gname}`} subtitle={`${outlet ? outlet.name : 'Semua Outlet'} · ${from} s/d ${to}`}
        filename={`laporan-penjualan-${group}-${from}-${to}`} columns={columns} rows={rows} totals={totals} />
    </div>
  );
}

function InventoryReport() {
  const { outletId, outlet } = useApp();
  const [kind, setKind] = useState('stock');
  const [from, setFrom] = useState(daysAgoStr(29));
  const [to, setTo] = useState(todayStr());
  const dated = ['in', 'out', 'transfer'].includes(kind);
  const { data, error } = useLoad(async () => {
    if (['stock', 'min', 'empty'].includes(kind)) return (await api(`/reports/inventory${qs({ outlet_id: outletId, kind })}`)).rows;
    if (kind === 'transfer') {
      const list = await api(`/transfers${qs({ outlet_id: outletId })}`);
      return list.filter((t) => { const d = new Intl.DateTimeFormat('en-CA').format(new Date(t.created_at)); return d >= from && d <= to; })
        .map((t) => ({ ...t, tanggal: tanggalJam(t.created_at), status_label: TRANSFER_LABEL[t.status], barang: (t.items || []).map((i) => `${i.product_name} × ${i.qty}`).join(', ') }));
    }
    return (await api(`/stock/movements${qs({ outlet_id: outletId, from, to, direction: kind })}`))
      .map((m) => ({ ...m, tanggal: tanggalJam(m.created_at), jenis: MOVEMENT_LABEL[m.movement_type] }));
  }, [outletId, kind, from, to]);

  const C = {
    stock: [{ key: 'outlet_name', label: 'Outlet' }, { key: 'code', label: 'Kode' }, { key: 'product_name', label: 'Nama Barang' }, { key: 'category', label: 'Kategori' }, { key: 'unit', label: 'Satuan' }, { key: 'stock', label: 'Stok', type: 'number' }, { key: 'min_stock', label: 'Stok Min.', type: 'number' }],
    in: [{ key: 'tanggal', label: 'Tanggal' }, { key: 'outlet_name', label: 'Outlet' }, { key: 'ref_no', label: 'No. Ref' }, { key: 'jenis', label: 'Jenis' }, { key: 'product_name', label: 'Barang' }, { key: 'qty_in', label: 'Jumlah Masuk', type: 'number' }, { key: 'user_name', label: 'Petugas' }],
    out: [{ key: 'tanggal', label: 'Tanggal' }, { key: 'outlet_name', label: 'Outlet' }, { key: 'ref_no', label: 'No. Ref' }, { key: 'jenis', label: 'Jenis' }, { key: 'product_name', label: 'Barang' }, { key: 'qty_out', label: 'Jumlah Keluar', type: 'number' }, { key: 'user_name', label: 'Petugas' }],
    transfer: [{ key: 'transfer_no', label: 'No. Transfer' }, { key: 'tanggal', label: 'Tanggal' }, { key: 'from_name', label: 'Dari' }, { key: 'to_name', label: 'Ke' }, { key: 'barang', label: 'Barang' }, { key: 'status_label', label: 'Status' }],
  };
  const columns = C[kind] || C.stock;
  const kname = INV_KINDS.find((k) => k[0] === kind)[1];
  const rows = data || [];
  const totals = kind === 'in' ? { qty_in: rows.reduce((a, r) => a + r.qty_in, 0) } : kind === 'out' ? { qty_out: rows.reduce((a, r) => a + r.qty_out, 0) } : undefined;
  return (
    <div className="card">
      <Field label="Jenis laporan">
        <select value={kind} onChange={(e) => setKind(e.target.value)} data-testid="inv-kind">{INV_KINDS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select>
      </Field>
      {dated && <Period from={from} to={to} setFrom={setFrom} setTo={setTo} />}
      {error && <Notice kind="err">{error}</Notice>}
      <ReportTable title={`Laporan ${kname}`} subtitle={`${outlet ? outlet.name : 'Semua Outlet'}${dated ? ` · ${from} s/d ${to}` : ` · per ${tanggal(new Date())}`}`}
        filename={`laporan-${kind}-${todayStr()}`} columns={columns} rows={rows} totals={totals} />
    </div>
  );
}
