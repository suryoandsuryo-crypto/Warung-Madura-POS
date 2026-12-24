import { useMemo, useState } from 'react';
import { useApp } from '../App.jsx';
import { api, qs } from '../api.js';
import { getProducts } from '../localdb.js';
import { refreshCatalog } from '../sync.js';
import { rupiah, angka, tanggalJam, TRANSFER_LABEL } from '../format.js';
import { Tabs, Modal, Field, Notice, NeedOnline, NeedOutlet, useLoad, StockPill, useToast, ProductSelect } from '../ui.jsx';

export default function Inventory() {
  const { user } = useApp();
  const pusat = user.role === 'ADMIN_PUSAT';
  const admin = user.role !== 'KASIR';
  const canAdjust = pusat || (user.role === 'ADMIN_OUTLET' && user.can_adjust);
  const tabs = [['stok', 'Lihat Stok'], ...(pusat ? [['produk', 'Data Produk']] : []), ...(admin ? [['masuk', 'Barang Masuk']] : []),
    ...(canAdjust ? [['koreksi', 'Koreksi Stok']] : []), ...(admin ? [['transfer', 'Transfer Outlet']] : [])];
  const [tab, setTab] = useState('stok');
  return (
    <>
      <div className="page-head">
        <h1>Inventory</h1>
        <Tabs tabs={tabs} value={tab} onChange={setTab} />
      </div>
      {tab === 'stok' && <Stok />}
      {tab === 'produk' && <NeedOnline><Produk /></NeedOnline>}
      {tab === 'masuk' && <NeedOnline><BarangMasuk /></NeedOnline>}
      {tab === 'koreksi' && <NeedOnline><Koreksi /></NeedOnline>}
      {tab === 'transfer' && <NeedOnline><Transfer /></NeedOnline>}
    </>
  );
}

function Stok() {
  const { outletId, user } = useApp();
  const [search, setSearch] = useState('');
  const [filter, setFilter] = useState('all');
  const { data, error } = useLoad(async () => {
    if (!outletId) return (await api('/reports/inventory?kind=stock')).rows.map((r) => ({ ...r, name: r.product_name, outlet_min_stock: r.min_stock, outlet_price: r.selling_price }));
    // Stok ditampilkan dari data perangkat (sudah dikurangi transaksi yang belum terkirim)
    let server = [];
    try { server = await refreshCatalog(outletId); } catch { /* offline: pakai data perangkat */ }
    const cost = new Map(server.map((p) => [p.id, p.purchase_price]));
    return (await getProducts(outletId)).map((p) => ({ ...p, purchase_price: cost.get(p.id) }));
  }, [outletId]);
  const rows = useMemo(() => (data || []).filter((p) => {
    const k = search.toLowerCase();
    if (k && !p.name.toLowerCase().includes(k) && !p.code.toLowerCase().includes(k)) return false;
    if (filter === 'low') return p.stock > 0 && p.stock <= p.outlet_min_stock;
    if (filter === 'empty') return p.stock <= 0;
    return true;
  }), [data, search, filter]);
  const showCost = user.role !== 'KASIR' && outletId;
  return (
    <div className="card">
      <div className="row gap wrap">
        <input className="search grow" placeholder="🔍 Cari barang…" value={search} onChange={(e) => setSearch(e.target.value)} />
        <select value={filter} onChange={(e) => setFilter(e.target.value)}>
          <option value="all">Semua</option><option value="low">Stok menipis</option><option value="empty">Stok habis</option>
        </select>
      </div>
      {error && <Notice kind="err">{error}</Notice>}
      <div className="table-wrap">
        <table data-testid="stock-table">
          <thead><tr>{!outletId && <th>Outlet</th>}<th>Kode</th><th>Nama Barang</th><th>Kategori</th><th className="r">Harga Jual</th>{showCost && <th className="r">Harga Beli</th>}<th className="r">Stok</th><th className="r">Min.</th><th>Status</th></tr></thead>
          <tbody>
            {rows.map((p) => (
              <tr key={`${p.outlet_name || ''}-${p.code}`}>
                {!outletId && <td>{p.outlet_name}</td>}
                <td className="mono">{p.code}</td><td>{p.name}</td><td>{p.category}</td>
                <td className="r">{rupiah(p.outlet_price)}</td>
                {showCost && <td className="r">{p.purchase_price != null ? rupiah(p.purchase_price) : '-'}</td>}
                <td className="r"><b>{angka(p.stock)}</b> {p.unit}</td><td className="r">{angka(p.outlet_min_stock)}</td>
                <td><StockPill stock={p.stock} min={p.outlet_min_stock} /></td>
              </tr>
            ))}
            {data && !rows.length && <tr><td colSpan="9" className="muted center">Tidak ada barang.</td></tr>}
          </tbody>
        </table>
      </div>
    </div>
  );
}

const emptyProduct = { code: '', name: '', category: 'Sembako', unit: 'pcs', purchase_price: '', selling_price: '', min_stock: 5, is_active: true };

function Produk() {
  const { outletId, outlet } = useApp();
  const [toast, show] = useToast();
  const [edit, setEdit] = useState(null);
  const [priceEdit, setPriceEdit] = useState(null);
  const [search, setSearch] = useState('');
  const { data, reload } = useLoad(() => api(`/products${qs({ outlet_id: outletId, all: 1 })}`), [outletId]);
  const save = async (p) => {
    const body = { ...p, purchase_price: Number(p.purchase_price) || 0, selling_price: Number(p.selling_price) || 0, min_stock: Number(p.min_stock) || 0 };
    if (p.id) await api(`/products/${p.id}`, { method: 'PUT', body });
    else await api('/products', { method: 'POST', body });
    setEdit(null); show('Produk tersimpan'); reload();
    if (outletId) refreshCatalog(outletId).catch(() => {});
  };
  const savePrice = async () => {
    await api(`/outlets/${outletId}/products/${priceEdit.id}`, { method: 'PUT', body: { selling_price: priceEdit.price === '' ? null : Number(priceEdit.price), min_stock: priceEdit.min === '' ? null : Number(priceEdit.min) } });
    setPriceEdit(null); show('Harga outlet tersimpan'); reload(); refreshCatalog(outletId).catch(() => {});
  };
  const rows = (data || []).filter((p) => !search || p.name.toLowerCase().includes(search.toLowerCase()) || p.code.toLowerCase().includes(search.toLowerCase()));
  return (
    <div className="card">
      {toast}
      <div className="row gap wrap">
        <input className="search grow" placeholder="🔍 Cari produk…" value={search} onChange={(e) => setSearch(e.target.value)} />
        <button className="btn primary" onClick={() => setEdit({ ...emptyProduct })} data-testid="add-product">+ Tambah Produk</button>
      </div>
      <p className="muted small">Data produk berlaku untuk semua outlet. {outlet ? `Harga khusus diatur untuk ${outlet.name}.` : 'Pilih satu outlet di atas untuk mengatur harga khusus outlet.'}</p>
      <div className="table-wrap">
        <table>
          <thead><tr><th>Kode</th><th>Nama</th><th>Kategori</th><th>Satuan</th><th className="r">Harga Beli</th><th className="r">Harga Jual Pusat</th>{outlet && <th className="r">Harga di Outlet</th>}<th className="r">Stok Min.</th><th>Status</th><th /></tr></thead>
          <tbody>
            {rows.map((p) => (
              <tr key={p.id} className={p.is_active ? '' : 'inactive'}>
                <td className="mono">{p.code}</td><td>{p.name}</td><td>{p.category}</td><td>{p.unit}</td>
                <td className="r">{rupiah(p.purchase_price)}</td><td className="r">{rupiah(p.selling_price)}</td>
                {outlet && <td className="r">{rupiah(p.outlet_price)}{p.price_override != null && <small className="block muted">khusus outlet</small>}</td>}
                <td className="r">{p.min_stock}</td>
                <td>{p.is_active ? <span className="pill green">Aktif</span> : <span className="pill">Nonaktif</span>}</td>
                <td className="nowrap">
                  <button className="btn small" onClick={() => setEdit({ ...p })}>Ubah</button>
                  {outlet && <button className="btn small" onClick={() => setPriceEdit({ id: p.id, name: p.name, price: p.price_override ?? '', min: '' })}>Harga Outlet</button>}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {edit && <ProductForm initial={edit} onSave={save} onClose={() => setEdit(null)} />}
      {priceEdit && (
        <Modal title={`Harga khusus — ${priceEdit.name}`} onClose={() => setPriceEdit(null)}>
          <p className="muted">Berlaku hanya di {outlet.name}. Kosongkan agar mengikuti harga pusat.</p>
          <Field label="Harga jual di outlet ini"><input inputMode="numeric" value={priceEdit.price} onChange={(e) => setPriceEdit({ ...priceEdit, price: e.target.value.replace(/\D/g, '') })} /></Field>
          <Field label="Stok minimum di outlet ini (opsional)"><input inputMode="numeric" value={priceEdit.min} onChange={(e) => setPriceEdit({ ...priceEdit, min: e.target.value.replace(/\D/g, '') })} /></Field>
          <button className="btn primary big" onClick={() => savePrice().catch((e) => alert(e.message))}>Simpan</button>
        </Modal>
      )}
    </div>
  );
}

function ProductForm({ initial, onSave, onClose }) {
  const [p, setP] = useState(initial);
  const [err, setErr] = useState('');
  const set = (k) => (e) => setP({ ...p, [k]: e.target.type === 'checkbox' ? e.target.checked : e.target.value });
  const submit = async (e) => { e.preventDefault(); setErr(''); try { await onSave(p); } catch (ex) { setErr(ex.message); } };
  return (
    <Modal title={p.id ? 'Ubah Produk' : 'Tambah Produk'} onClose={onClose}>
      <form onSubmit={submit} className="form-grid">
        <Field label="Kode produk"><input value={p.code} onChange={set('code')} required name="code" /></Field>
        <Field label="Nama produk"><input value={p.name} onChange={set('name')} required name="name" /></Field>
        <Field label="Kategori"><input value={p.category} onChange={set('category')} list="cats" name="category" /></Field>
        <datalist id="cats">{['Sembako', 'Makanan', 'Minuman', 'Rokok', 'Kebutuhan Rumah', 'Lainnya'].map((c) => <option key={c} value={c} />)}</datalist>
        <Field label="Satuan"><input value={p.unit} onChange={set('unit')} name="unit" placeholder="pcs, bungkus, botol…" /></Field>
        <Field label="Harga beli (hanya admin)"><input inputMode="numeric" value={p.purchase_price} onChange={set('purchase_price')} name="purchase_price" /></Field>
        <Field label="Harga jual"><input inputMode="numeric" value={p.selling_price} onChange={set('selling_price')} required name="selling_price" /></Field>
        <Field label="Stok minimum"><input inputMode="numeric" value={p.min_stock} onChange={set('min_stock')} name="min_stock" /></Field>
        <label className="check"><input type="checkbox" checked={p.is_active} onChange={set('is_active')} /> Produk aktif (tampil di kasir)</label>
        {err && <Notice kind="err">{err}</Notice>}
        <button className="btn primary big">Simpan</button>
      </form>
    </Modal>
  );
}

function useOutletProducts(outletId) {
  return useLoad(() => (outletId ? api(`/products${qs({ outlet_id: outletId })}`) : Promise.resolve([])), [outletId]);
}

function BarangMasuk() {
  const { outletId, outlet } = useApp();
  const [toast, show] = useToast();
  const { data: products, reload } = useOutletProducts(outletId);
  const [rows, setRows] = useState([{ product_id: null, qty: '' }]);
  const [note, setNote] = useState('');
  const [err, setErr] = useState('');
  const submit = async () => {
    setErr('');
    const items = rows.filter((r) => r.product_id && Number(r.qty) > 0).map((r) => ({ product_id: r.product_id, qty: Number(r.qty) }));
    if (!items.length) return setErr('Isi minimal satu barang dan jumlahnya');
    try {
      const r = await api('/stock/in', { method: 'POST', body: { outlet_id: outletId, items, note } });
      show(`Barang masuk tersimpan (${r.ref_no})`);
      setRows([{ product_id: null, qty: '' }]); setNote(''); reload(); refreshCatalog(outletId).catch(() => {});
    } catch (e) { setErr(e.message); }
  };
  return (
    <NeedOutlet outlet={outlet}>
      <div className="card narrow">
        {toast}
        <h2>Input Barang Masuk — {outlet?.name}</h2>
        <p className="muted">Catat barang yang baru datang dari pemasok. Stok outlet akan bertambah.</p>
        {rows.map((r, i) => {
          const p = products?.find((x) => x.id === r.product_id);
          return (
            <div className="row gap line" key={i}>
              <div className="grow"><ProductSelect products={products || []} value={r.product_id} onChange={(v) => setRows(rows.map((x, j) => (j === i ? { ...x, product_id: v } : x)))} testid={`in-product-${i}`} />
                {p && <small className="muted">Stok sekarang: {p.stock} {p.unit}</small>}</div>
              <input className="qty-input" inputMode="numeric" placeholder="Jumlah" value={r.qty} onChange={(e) => setRows(rows.map((x, j) => (j === i ? { ...x, qty: e.target.value.replace(/\D/g, '') } : x)))} data-testid={`in-qty-${i}`} />
              {rows.length > 1 && <button className="btn ghost small danger" onClick={() => setRows(rows.filter((_, j) => j !== i))}>🗑</button>}
            </div>
          );
        })}
        <button className="btn small" onClick={() => setRows([...rows, { product_id: null, qty: '' }])}>+ Tambah baris</button>
        <Field label="Catatan (misal: nama pemasok / no. nota)"><input value={note} onChange={(e) => setNote(e.target.value)} /></Field>
        {err && <Notice kind="err">{err}</Notice>}
        <button className="btn primary big" onClick={submit} data-testid="save-in">Simpan Barang Masuk</button>
      </div>
    </NeedOutlet>
  );
}

function Koreksi() {
  const { outletId, outlet } = useApp();
  const [toast, show] = useToast();
  const { data: products, reload } = useOutletProducts(outletId);
  const [pid, setPid] = useState(null);
  const [actual, setActual] = useState('');
  const [note, setNote] = useState('');
  const [err, setErr] = useState('');
  const p = products?.find((x) => x.id === pid);
  const diff = p && actual !== '' ? Number(actual) - p.stock : null;
  const submit = async () => {
    setErr('');
    try {
      const r = await api('/stock/adjust', { method: 'POST', body: { outlet_id: outletId, product_id: pid, actual_qty: Number(actual), note } });
      show(r.diff === 0 ? 'Stok sudah sesuai, tidak ada perubahan' : `Stok dikoreksi (${r.diff > 0 ? '+' : ''}${r.diff})`);
      setActual(''); setNote(''); reload(); refreshCatalog(outletId).catch(() => {});
    } catch (e) { setErr(e.message); }
  };
  return (
    <NeedOutlet outlet={outlet}>
      <div className="card narrow">
        {toast}
        <h2>Koreksi Stok — {outlet?.name}</h2>
        <p className="muted">Hitung barang di rak, lalu masukkan jumlah sebenarnya. Sistem mencatat selisihnya di kartu stok.</p>
        <Field label="Barang"><ProductSelect products={products || []} value={pid} onChange={setPid} testid="adj-product" /></Field>
        {p && <div className="info-line">Stok di sistem: <b>{p.stock} {p.unit}</b></div>}
        <Field label="Jumlah stok sebenarnya (hasil hitung)"><input inputMode="numeric" value={actual} onChange={(e) => setActual(e.target.value.replace(/\D/g, ''))} data-testid="adj-qty" /></Field>
        {diff !== null && <div className={`info-line ${diff < 0 ? 'text-red' : diff > 0 ? 'text-green' : ''}`}>Selisih: <b>{diff > 0 ? '+' : ''}{diff}</b></div>}
        <Field label="Alasan koreksi (wajib)"><input value={note} onChange={(e) => setNote(e.target.value)} placeholder="Contoh: barang rusak, salah hitung" data-testid="adj-note" /></Field>
        {err && <Notice kind="err">{err}</Notice>}
        <button className="btn primary big" disabled={!pid || actual === '' || !note.trim()} onClick={submit} data-testid="save-adj">Simpan Koreksi</button>
      </div>
    </NeedOutlet>
  );
}

const T_TONE = { DRAFT: '', DIKIRIM: 'yellow', DALAM_PERJALANAN: 'yellow', DITERIMA: 'green', DIBATALKAN: 'red' };

function Transfer() {
  const { user, outletId, outlets } = useApp();
  const pusat = user.role === 'ADMIN_PUSAT';
  const [toast, show] = useToast();
  const [creating, setCreating] = useState(false);
  const { data, reload } = useLoad(() => api(`/transfers${qs({ outlet_id: outletId })}`), [outletId]);
  const act = async (t, action, confirmText) => {
    if (!confirm(confirmText)) return;
    try { await api(`/transfers/${t.id}/${action}`, { method: 'POST' }); show('Status transfer diperbarui'); reload(); if (outletId) refreshCatalog(outletId).catch(() => {}); }
    catch (e) { alert(e.message); }
  };
  return (
    <div className="card">
      {toast}
      <div className="row gap wrap between">
        <h2>Transfer Stok Antar-Outlet</h2>
        {pusat && <button className="btn primary" onClick={() => setCreating(true)} data-testid="new-transfer">+ Buat Transfer</button>}
      </div>
      <p className="muted small">Stok outlet asal berkurang saat <b>dikirim</b>. Stok outlet tujuan baru bertambah setelah <b>diterima</b>.</p>
      <div className="table-wrap">
        <table>
          <thead><tr><th>No.</th><th>Tanggal</th><th>Dari</th><th>Ke</th><th>Barang</th><th>Status</th><th /></tr></thead>
          <tbody>
            {(data || []).map((t) => (
              <tr key={t.id} data-testid="transfer-row">
                <td className="mono">{t.transfer_no}</td><td>{tanggalJam(t.created_at)}</td><td>{t.from_name}</td><td>{t.to_name}</td>
                <td>{(t.items || []).map((i) => `${i.product_name} × ${i.qty}`).join(', ')}</td>
                <td><span className={`pill ${T_TONE[t.status]}`}>{TRANSFER_LABEL[t.status]}</span></td>
                <td className="nowrap">
                  {pusat && t.status === 'DRAFT' && <button className="btn small primary" onClick={() => act(t, 'send', 'Kirim barang sekarang? Stok outlet asal akan berkurang.')}>Kirim</button>}
                  {pusat && t.status === 'DIKIRIM' && <button className="btn small" onClick={() => act(t, 'transit', 'Tandai barang sedang dalam perjalanan?')}>Dalam Perjalanan</button>}
                  {['DIKIRIM', 'DALAM_PERJALANAN'].includes(t.status) && (pusat || user.outlet_id === t.to_outlet_id) &&
                    <button className="btn small primary" onClick={() => act(t, 'receive', 'Barang sudah diterima dan dihitung? Stok outlet tujuan akan bertambah.')} data-testid="receive">Terima</button>}
                  {pusat && ['DRAFT', 'DIKIRIM', 'DALAM_PERJALANAN'].includes(t.status) && <button className="btn small danger" onClick={() => act(t, 'cancel', 'Batalkan transfer ini? Jika sudah dikirim, stok kembali ke outlet asal.')}>Batal</button>}
                </td>
              </tr>
            ))}
            {data && !data.length && <tr><td colSpan="7" className="muted center">Belum ada transfer.</td></tr>}
          </tbody>
        </table>
      </div>
      {creating && <TransferForm outlets={outlets} onClose={() => setCreating(false)} onDone={() => { setCreating(false); show('Draft transfer dibuat'); reload(); }} />}
    </div>
  );
}

function TransferForm({ outlets, onClose, onDone }) {
  const [from, setFrom] = useState(outlets[0]?.id);
  const [to, setTo] = useState(outlets[1]?.id);
  const { data: products } = useOutletProducts(from);
  const [rows, setRows] = useState([{ product_id: null, qty: '' }]);
  const [note, setNote] = useState('');
  const [err, setErr] = useState('');
  const submit = async () => {
    setErr('');
    const items = rows.filter((r) => r.product_id && Number(r.qty) > 0).map((r) => ({ product_id: r.product_id, qty: Number(r.qty) }));
    for (const it of items) {
      const p = products.find((x) => x.id === it.product_id);
      if (p && it.qty > p.stock) return setErr(`Stok ${p.name} di outlet asal hanya ${p.stock}`);
    }
    try { await api('/transfers', { method: 'POST', body: { from_outlet_id: from, to_outlet_id: to, items, note } }); onDone(); }
    catch (e) { setErr(e.message); }
  };
  return (
    <Modal title="Buat Transfer Stok" onClose={onClose} wide>
      <div className="row gap wrap">
        <Field label="Outlet asal"><select value={from} onChange={(e) => setFrom(Number(e.target.value))} data-testid="tf-from">{outlets.map((o) => <option key={o.id} value={o.id}>{o.name}</option>)}</select></Field>
        <Field label="Outlet tujuan"><select value={to} onChange={(e) => setTo(Number(e.target.value))} data-testid="tf-to">{outlets.map((o) => <option key={o.id} value={o.id}>{o.name}</option>)}</select></Field>
      </div>
      {rows.map((r, i) => {
        const p = products?.find((x) => x.id === r.product_id);
        return (
          <div className="row gap line" key={i}>
            <div className="grow"><ProductSelect products={products || []} value={r.product_id} onChange={(v) => setRows(rows.map((x, j) => (j === i ? { ...x, product_id: v } : x)))} testid={`tf-product-${i}`} />
              {p && <small className="muted">Stok di asal: {p.stock} {p.unit}</small>}</div>
            <input className="qty-input" inputMode="numeric" placeholder="Jumlah" value={r.qty} onChange={(e) => setRows(rows.map((x, j) => (j === i ? { ...x, qty: e.target.value.replace(/\D/g, '') } : x)))} data-testid={`tf-qty-${i}`} />
          </div>
        );
      })}
      <button className="btn small" onClick={() => setRows([...rows, { product_id: null, qty: '' }])}>+ Tambah baris</button>
      <Field label="Catatan"><input value={note} onChange={(e) => setNote(e.target.value)} /></Field>
      {err && <Notice kind="err">{err}</Notice>}
      <button className="btn primary big" onClick={submit} disabled={from === to} data-testid="tf-save">{from === to ? 'Outlet asal dan tujuan harus berbeda' : 'Simpan sebagai Draft'}</button>
    </Modal>
  );
}
