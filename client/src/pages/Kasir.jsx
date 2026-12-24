import { useEffect, useMemo, useState, useCallback, useRef } from 'react';
import { useApp, useSyncState } from '../App.jsx';
import { getProducts, recordSale, getLocalSales } from '../localdb.js';
import { notifyLocalChange, refreshCatalog, retryRejected } from '../sync.js';
import { api, qs } from '../api.js';
import { rupiah, angka, tanggalJam, PAY_LABEL, todayStr } from '../format.js';
import { Modal, NeedOutlet, Tabs, Notice } from '../ui.jsx';

export default function Kasir() {
  const { outlet } = useApp();
  const [tab, setTab] = useState('jual');
  return (
    <NeedOutlet outlet={outlet}>
      <div className="page-head">
        <h1>Kasir <small>{outlet?.name}</small></h1>
        <Tabs tabs={[['jual', 'Jual'], ['riwayat', 'Riwayat Transaksi']]} value={tab} onChange={setTab} />
      </div>
      {tab === 'jual' ? <Jual key={outlet?.id} /> : <Riwayat key={outlet?.id} />}
    </NeedOutlet>
  );
}

function Jual() {
  const { outlet, user } = useApp();
  const sync = useSyncState();
  const [products, setProducts] = useState([]);
  const [search, setSearch] = useState('');
  const [cart, setCart] = useState([]);
  const [method, setMethod] = useState('TUNAI');
  const [paid, setPaid] = useState('');
  const [error, setError] = useState('');
  const [receipt, setReceipt] = useState(null);
  const [busy, setBusy] = useState(false);
  const searchRef = useRef();

  const load = useCallback(async () => setProducts(await getProducts(outlet.id)), [outlet.id]);
  useEffect(() => {
    load();
    refreshCatalog(outlet.id).then(load).catch(() => {});
  }, [outlet.id, load]);
  useEffect(() => { if (sync?.lastSync) load(); }, [sync?.lastSync, load]);

  const shown = useMemo(() => {
    const k = search.trim().toLowerCase();
    const list = products.filter((p) => p.is_active !== false && (!k || p.name.toLowerCase().includes(k) || p.code.toLowerCase().includes(k)));
    return list.sort((a, b) => a.name.localeCompare(b.name)).slice(0, 60);
  }, [products, search]);

  const total = cart.reduce((a, c) => a + c.price * c.qty, 0);
  const paidNum = method === 'TUNAI' ? Number(String(paid).replace(/\D/g, '')) || 0 : total;
  const change = paidNum - total;

  const add = (p) => {
    setError('');
    const inCart = cart.find((c) => c.product_id === p.id)?.qty || 0;
    if (inCart + 1 > p.stock) { setError(`Stok "${p.name}" tinggal ${p.stock}`); return; }
    setCart((c) => (c.some((x) => x.product_id === p.id)
      ? c.map((x) => (x.product_id === p.id ? { ...x, qty: x.qty + 1 } : x))
      : [...c, { product_id: p.id, name: p.name, unit: p.unit, price: Number(p.outlet_price), qty: 1, stock: p.stock }]));
  };
  const setQty = (id, qty) => {
    setError('');
    setCart((c) => c.map((x) => {
      if (x.product_id !== id) return x;
      const n = Math.max(1, Math.floor(Number(qty) || 1));
      if (n > x.stock) { setError(`Stok "${x.name}" tinggal ${x.stock}`); return { ...x, qty: x.stock }; }
      return { ...x, qty: n };
    }));
  };
  const remove = (id) => setCart((c) => c.filter((x) => x.product_id !== id));

  const pay = async () => {
    if (!cart.length) return setError('Keranjang masih kosong');
    if (method === 'TUNAI' && paidNum < total) return setError('Uang yang dibayar kurang');
    setBusy(true); setError('');
    try {
      // Disimpan ke perangkat dulu (offline-first), lalu antrean sinkron berjalan sendiri
      const sale = await recordSale({ outlet, user, cart, paymentMethod: method, paid: paidNum });
      setReceipt(sale);
      setCart([]); setPaid(''); setMethod('TUNAI'); setSearch('');
      await load();
      notifyLocalChange();
    } catch (e) {
      setError(e.message);
      await load();
    } finally { setBusy(false); }
  };

  const quick = [total, 10000, 20000, 50000, 100000].filter((v, i, a) => v > 0 && a.indexOf(v) === i && (i === 0 || v >= total));

  return (
    <div className="pos">
      <section className="pos-products card">
        <input ref={searchRef} className="search" placeholder="🔍 Cari nama barang…" value={search} onChange={(e) => setSearch(e.target.value)} data-testid="search" />
        {!products.length && <Notice kind="warn">Data barang belum ada di perangkat ini. Sambungkan internet sekali agar data barang terunduh.</Notice>}
        <div className="product-grid">
          {shown.map((p) => (
            <button key={p.id} className={`product ${p.stock <= 0 ? 'empty' : p.stock <= p.outlet_min_stock ? 'low' : ''}`} onClick={() => add(p)} disabled={p.stock <= 0} data-testid={`prod-${p.code}`}>
              <span className="pname">{p.name}</span>
              <span className="pprice">{rupiah(p.outlet_price)}</span>
              <span className="pstock">{p.stock <= 0 ? 'Stok habis' : `Stok ${angka(p.stock)} ${p.unit}`}</span>
            </button>
          ))}
        </div>
      </section>

      {cart.length > 0 && (
        <button className="mobile-cart-bar" onClick={() => document.getElementById('cart')?.scrollIntoView({ behavior: 'smooth' })}>
          🛒 {cart.reduce((a, c) => a + c.qty, 0)} barang · <b>{rupiah(total)}</b> <span>Bayar ›</span>
        </button>
      )}

      <section className="pos-cart card" id="cart">
        <h2>Keranjang</h2>
        {!cart.length && <p className="muted center">Ketuk barang di sebelah untuk menambahkan.</p>}
        <ul className="cart">
          {cart.map((c) => (
            <li key={c.product_id}>
              <div className="cname">{c.name}<small>{rupiah(c.price)} / {c.unit}</small></div>
              <div className="qty">
                <button className="btn small" onClick={() => (c.qty <= 1 ? remove(c.product_id) : setQty(c.product_id, c.qty - 1))} aria-label="Kurangi">−</button>
                <input inputMode="numeric" value={c.qty} onChange={(e) => setQty(c.product_id, e.target.value)} aria-label="Jumlah" />
                <button className="btn small" onClick={() => setQty(c.product_id, c.qty + 1)} aria-label="Tambah">+</button>
              </div>
              <div className="csub">{rupiah(c.price * c.qty)}</div>
              <button className="btn ghost small danger" onClick={() => remove(c.product_id)} aria-label="Hapus">🗑</button>
            </li>
          ))}
        </ul>

        <div className="total-row"><span>TOTAL</span><b data-testid="total">{rupiah(total)}</b></div>

        <div className="pay-methods">
          {['TUNAI', 'TRANSFER', 'QRIS'].map((m) => (
            <button key={m} className={`btn ${method === m ? 'primary' : ''}`} onClick={() => setMethod(m)} data-testid={`pay-${m}`}>{PAY_LABEL[m]}</button>
          ))}
        </div>

        {method === 'TUNAI' ? (
          <>
            <label className="field"><span>Uang diterima</span>
              <input className="money" inputMode="numeric" placeholder="0" value={paid ? angka(String(paid).replace(/\D/g, '')) : ''}
                onChange={(e) => setPaid(e.target.value.replace(/\D/g, ''))} data-testid="paid" />
            </label>
            <div className="quick">
              {quick.map((v, i) => <button key={v} className="btn small" onClick={() => setPaid(String(v))}>{i === 0 ? 'Uang Pas' : rupiah(v)}</button>)}
            </div>
            <div className={`change ${paid && change < 0 ? 'neg' : ''}`}><span>Kembalian</span><b data-testid="change">{paid ? rupiah(Math.max(change, 0)) : '-'}</b></div>
          </>
        ) : (
          <Notice>Pastikan dana {method === 'QRIS' ? 'QRIS' : 'transfer'} sebesar <b>{rupiah(total)}</b> sudah masuk sebelum menekan BAYAR.</Notice>
        )}

        {error && <div className="notice err">{error}</div>}
        <button className="btn pay" onClick={pay} disabled={busy || !cart.length} data-testid="bayar">BAYAR {total > 0 && rupiah(total)}</button>
      </section>

      {receipt && <Receipt sale={receipt} onClose={() => { setReceipt(null); searchRef.current?.focus(); }} />}
    </div>
  );
}

export function Receipt({ sale, onClose }) {
  return (
    <Modal title="Transaksi Berhasil" onClose={onClose}>
      <div className="success-banner">✔ Pembayaran berhasil disimpan</div>
      <div className="receipt" id="receipt" data-testid="receipt">
        <div className="center"><b>WARUNG MADURA</b><br />{sale.outlet_name}</div>
        <hr />
        <div className="rrow"><span>No.</span><span data-testid="sale-no">{sale.sale_no}</span></div>
        <div className="rrow"><span>Tanggal</span><span>{tanggalJam(sale.created_at)}</span></div>
        <div className="rrow"><span>Kasir</span><span>{sale.cashier}</span></div>
        <hr />
        {sale.items.map((it) => (
          <div key={it.product_id}>
            <div>{it.product_name}</div>
            <div className="rrow"><span>{it.qty} x {rupiah(it.price)}</span><span>{rupiah(it.subtotal ?? it.qty * it.price)}</span></div>
          </div>
        ))}
        <hr />
        <div className="rrow big"><span>TOTAL</span><b>{rupiah(sale.total)}</b></div>
        <div className="rrow"><span>Bayar ({PAY_LABEL[sale.payment_method]})</span><span>{rupiah(sale.paid)}</span></div>
        <div className="rrow"><span>Kembali</span><span>{rupiah(sale.change_amount)}</span></div>
        <hr />
        <div className="center small">Terima kasih</div>
      </div>
      <div className="row gap">
        <button className="btn" onClick={() => window.print()}>🖨 Cetak Struk</button>
        <button className="btn primary grow" onClick={onClose} autoFocus data-testid="new-trx">Transaksi Baru</button>
      </div>
    </Modal>
  );
}

const SYNC_PILL = { PENDING: ['yellow', 'Belum terkirim'], SYNCED: ['green', 'Terkirim'], DITOLAK: ['red', 'Ditolak pusat'], SERVER: ['green', 'Terkirim'] };

function Riwayat() {
  const { outlet } = useApp();
  const sync = useSyncState();
  const [rows, setRows] = useState([]);
  const [view, setView] = useState(null);
  const [note, setNote] = useState('');

  const load = useCallback(async () => {
    const local = await getLocalSales(outlet.id);
    const map = new Map(local.filter((s) => new Intl.DateTimeFormat('en-CA').format(new Date(s.created_at)) === todayStr() || s.sync_status !== 'SYNCED').map((s) => [s.id, s]));
    try {
      const server = await api(`/sales${qs({ outlet_id: outlet.id, from: todayStr(), to: todayStr() })}`);
      for (const s of server) if (!map.has(s.id)) map.set(s.id, { ...s, sync_status: 'SERVER' });
      setNote('');
    } catch { setNote('Offline: hanya menampilkan transaksi di perangkat ini.'); }
    setRows([...map.values()].sort((a, b) => b.created_at.localeCompare(a.created_at)));
  }, [outlet.id]);
  useEffect(() => { load(); }, [load, sync?.lastSync, sync?.pending]);

  const open = async (s) => {
    if (s.items) return setView(s);
    try { setView(await api(`/sales/${s.id}`)); } catch (e) { alert(e.message); }
  };

  return (
    <div className="card">
      <h2>Transaksi Hari Ini</h2>
      {note && <Notice kind="warn">{note}</Notice>}
      <div className="table-wrap">
        <table>
          <thead><tr><th>Jam</th><th>No. Transaksi</th><th>Kasir</th><th>Bayar</th><th className="r">Total</th><th>Status</th><th /></tr></thead>
          <tbody>
            {rows.map((s) => {
              const [c, l] = SYNC_PILL[s.sync_status];
              return (
                <tr key={s.id} data-testid="history-row">
                  <td>{new Date(s.created_at).toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' })}</td>
                  <td className="mono">{s.sale_no}</td>
                  <td>{s.cashier}</td>
                  <td>{PAY_LABEL[s.payment_method]}</td>
                  <td className="r">{rupiah(s.total)}</td>
                  <td><span className={`pill ${c}`}>{l}</span>{s.sync_message && <small className="block err-text">{s.sync_message}</small>}</td>
                  <td className="nowrap">
                    <button className="btn small" onClick={() => open(s)}>Struk</button>
                    {s.sync_status === 'DITOLAK' && <button className="btn small" onClick={() => retryRejected(s.id)}>Kirim Ulang</button>}
                  </td>
                </tr>
              );
            })}
            {!rows.length && <tr><td colSpan="7" className="muted center">Belum ada transaksi hari ini.</td></tr>}
          </tbody>
        </table>
      </div>
      {view && <Receipt sale={view} onClose={() => setView(null)} />}
    </div>
  );
}
