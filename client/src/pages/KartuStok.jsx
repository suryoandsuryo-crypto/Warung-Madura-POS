import { useState } from 'react';
import { useApp } from '../App.jsx';
import { api, qs } from '../api.js';
import { angka, tanggalJam, MOVEMENT_LABEL, daysAgoStr, todayStr } from '../format.js';
import { NeedOnline, NeedOutlet, useLoad, Field, Notice, ProductSelect } from '../ui.jsx';
import { exportExcel, exportPdf } from '../exporter.js';

export default function KartuStok() {
  const { outletId, outlet } = useApp();
  const [pid, setPid] = useState(null);
  const [from, setFrom] = useState(daysAgoStr(30));
  const [to, setTo] = useState(todayStr());
  const { data: products } = useLoad(() => (outletId ? api(`/products${qs({ outlet_id: outletId })}`) : Promise.resolve([])), [outletId]);
  const { data, error } = useLoad(() => (outletId && pid ? api(`/stock/card${qs({ outlet_id: outletId, product_id: pid, from, to })}`) : Promise.resolve(null)), [outletId, pid, from, to]);
  const product = products?.find((p) => p.id === pid);

  const cols = [
    { key: 'tanggal', label: 'Tanggal' }, { key: 'ref_no', label: 'No. Referensi' }, { key: 'jenis', label: 'Jenis Transaksi' },
    { key: 'qty_in', label: 'Masuk', type: 'number' }, { key: 'qty_out', label: 'Keluar', type: 'number' },
    { key: 'balance_after', label: 'Saldo', type: 'number' }, { key: 'user_name', label: 'Petugas' },
  ];
  const exportRows = () => [
    { tanggal: from, ref_no: '-', jenis: 'Saldo awal periode', qty_in: '', qty_out: '', balance_after: data.opening, user_name: '' },
    ...data.movements.map((m) => ({ ...m, tanggal: tanggalJam(m.created_at), jenis: MOVEMENT_LABEL[m.movement_type] })),
  ];
  const title = `Kartu Stok — ${product?.name || ''}`;
  const sub = `${outlet?.name || ''} · ${from} s/d ${to}`;
  const fname = `kartu-stok-${product?.code}-${from}-${to}`;

  return (
    <NeedOnline>
      <NeedOutlet outlet={outlet}>
        <div className="page-head"><h1>Kartu Stok <small>{outlet?.name}</small></h1></div>
        <div className="card">
          <div className="row gap wrap filters">
            <Field label="Barang"><ProductSelect products={products || []} value={pid} onChange={setPid} testid="card-product" /></Field>
            <Field label="Dari tanggal"><input type="date" value={from} onChange={(e) => setFrom(e.target.value)} /></Field>
            <Field label="Sampai tanggal"><input type="date" value={to} onChange={(e) => setTo(e.target.value)} /></Field>
          </div>
          {!pid && <p className="muted">Pilih barang untuk melihat riwayat keluar-masuk stoknya.</p>}
          {error && <Notice kind="err">{error}</Notice>}
          {data && (
            <>
              <div className="row gap wrap between">
                <div className="info-line">Stok sekarang: <b data-testid="card-current">{angka(data.current)} {product?.unit}</b></div>
                <div className="row gap">
                  <button className="btn small" onClick={() => exportExcel(fname, title, sub, cols, exportRows())}>⬇ Excel</button>
                  <button className="btn small" onClick={() => exportPdf(fname, title, sub, cols, exportRows())}>⬇ PDF</button>
                </div>
              </div>
              <div className="table-wrap">
                <table data-testid="card-table">
                  <thead><tr><th>Tanggal</th><th>No. Referensi</th><th>Jenis</th><th className="r">Masuk</th><th className="r">Keluar</th><th className="r">Saldo</th><th>Petugas</th></tr></thead>
                  <tbody>
                    <tr className="opening"><td>{from}</td><td>-</td><td>Saldo awal periode</td><td /><td /><td className="r"><b>{angka(data.opening)}</b></td><td /></tr>
                    {data.movements.map((m) => (
                      <tr key={m.id}>
                        <td>{tanggalJam(m.created_at)}</td><td className="mono">{m.ref_no}</td>
                        <td>{MOVEMENT_LABEL[m.movement_type]}{m.note && <small className="block muted">{m.note}</small>}</td>
                        <td className="r text-green">{m.qty_in ? `+${angka(m.qty_in)}` : ''}</td>
                        <td className="r text-red">{m.qty_out ? `−${angka(m.qty_out)}` : ''}</td>
                        <td className="r"><b>{angka(m.balance_after)}</b></td><td>{m.user_name}</td>
                      </tr>
                    ))}
                    {!data.movements.length && <tr><td colSpan="7" className="muted center">Tidak ada pergerakan stok di periode ini.</td></tr>}
                  </tbody>
                </table>
              </div>
            </>
          )}
        </div>
      </NeedOutlet>
    </NeedOnline>
  );
}
