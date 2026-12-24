import { useEffect, useState, useCallback } from 'react';
import { useApp, useSyncState, StatusBadge } from '../App.jsx';
import { api, qs } from '../api.js';
import { getMeta, setMeta, getProducts, getLocalSales } from '../localdb.js';
import { statusLabel } from '../sync.js';
import { rupiah, angka, tanggalJam, todayStr } from '../format.js';
import { Notice } from '../ui.jsx';

export default function Dashboard() {
  const { outletId, outlet, user } = useApp();
  const sync = useSyncState();
  const [d, setD] = useState(null);
  const [stale, setStale] = useState(false);

  const load = useCallback(async () => {
    const key = `dash:${outletId ?? 'all'}`;
    let base;
    try {
      base = await api(`/dashboard${qs({ outlet_id: outletId, date: todayStr() })}`);
      await setMeta(key, base);
      setStale(false);
    } catch {
      base = (await getMeta(key)) || { total_sales: 0, trx_count: 0, items_sold: 0, product_types: 0, low_stock: [], out_of_stock: [] };
      if (outletId) {
        // Offline: hitung stok menipis/habis dari data lokal
        const prods = await getProducts(outletId);
        base = { ...base, product_types: prods.length,
          low_stock: prods.filter((p) => p.stock > 0 && p.stock <= p.outlet_min_stock).map((p) => ({ ...p, min_stock: p.outlet_min_stock })),
          out_of_stock: prods.filter((p) => p.stock <= 0) };
      }
      setStale(true);
    }
    // Tambahkan penjualan hari ini yang belum terkirim (belum dihitung server)
    if (outletId) {
      const today = todayStr();
      const pending = (await getLocalSales(outletId)).filter((s) => s.sync_status !== 'SYNCED' && new Intl.DateTimeFormat('en-CA').format(new Date(s.created_at)) === today);
      base = { ...base,
        total_sales: base.total_sales + pending.reduce((a, s) => a + s.total, 0),
        trx_count: base.trx_count + pending.length,
        items_sold: base.items_sold + pending.reduce((a, s) => a + s.item_count, 0),
        pending_local: pending.length };
    }
    setD(base);
  }, [outletId]);

  useEffect(() => { load(); }, [load, sync?.lastSync, sync?.pending, sync?.online]);

  if (!d) return <div className="muted">Memuat…</div>;
  const st = sync ? statusLabel(sync) : 'ONLINE';
  return (
    <>
      <div className="page-head">
        <h1>Dashboard <small>{outlet ? outlet.name : 'Semua Outlet'} · {new Date().toLocaleDateString('id-ID', { weekday: 'long', day: 'numeric', month: 'long' })}</small></h1>
      </div>
      {stale && <Notice kind="warn">Sedang offline. Angka diambil dari data terakhir di perangkat ini ditambah transaksi yang belum terkirim.</Notice>}
      <div className="stats">
        <Stat label="Penjualan Hari Ini" value={rupiah(d.total_sales)} tone="green" testid="stat-sales" />
        <Stat label="Jumlah Transaksi" value={angka(d.trx_count)} testid="stat-trx" />
        <Stat label="Produk Terjual" value={angka(d.items_sold)} />
        <Stat label="Jenis Produk" value={angka(d.product_types)} />
        <Stat label="Stok Menipis" value={angka(d.low_stock.length)} tone="yellow" />
        <Stat label="Stok Habis" value={angka(d.out_of_stock.length)} tone="red" />
        <div className="stat">
          <span>Koneksi Internet</span>
          <b className={sync?.online ? 'text-green' : 'text-red'}>{sync?.online ? 'Tersambung' : 'Tidak ada internet'}</b>
        </div>
        <div className="stat">
          <span>Status Sinkronisasi</span>
          <div><StatusBadge big /></div>
          <small className="muted">
            {st === 'ONLINE' && 'Semua transaksi sudah terkirim'}
            {sync?.pending > 0 && `${sync.pending} transaksi menunggu dikirim`}
            {sync?.lastSync && <><br />Terakhir sinkron: {tanggalJam(sync.lastSync)}</>}
          </small>
        </div>
      </div>

      <div className="two-col">
        <StockList title="⚠️ Stok Menipis" tone="yellow" rows={d.low_stock} showOutlet={!outletId && user.role === 'ADMIN_PUSAT'} />
        <StockList title="⛔ Stok Habis" tone="red" rows={d.out_of_stock} showOutlet={!outletId && user.role === 'ADMIN_PUSAT'} />
      </div>
    </>
  );
}

function Stat({ label, value, tone, testid }) {
  return <div className={`stat ${tone || ''}`}><span>{label}</span><b data-testid={testid}>{value}</b></div>;
}

function StockList({ title, tone, rows, showOutlet }) {
  return (
    <div className={`card list-card ${tone}`}>
      <h2>{title} <small>({rows.length})</small></h2>
      {!rows.length && <p className="muted">Tidak ada.</p>}
      <ul className="simple-list">
        {rows.slice(0, 12).map((r) => (
          <li key={`${r.outlet_id}-${r.id}`}>
            <span>{r.name}{showOutlet && <small className="muted"> · {r.outlet_name}</small>}</span>
            <b>{angka(r.stock)} <small>/ min {angka(r.min_stock)}</small></b>
          </li>
        ))}
      </ul>
      {rows.length > 12 && <p className="muted small">+{rows.length - 12} lainnya, lihat di Laporan.</p>}
    </div>
  );
}
