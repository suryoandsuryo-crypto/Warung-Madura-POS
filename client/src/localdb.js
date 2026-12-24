// Database lokal perangkat (IndexedDB). Data tetap ada walau aplikasi/peramban ditutup.
import { openDB } from 'idb';

const DB_NAME = 'warung-madura-pos';
let dbp;

export function db() {
  if (!dbp) {
    dbp = openDB(DB_NAME, 1, {
      upgrade(d) {
        d.createObjectStore('meta');                                   // sesi, deviceId, nomor urut, cache dashboard
        const p = d.createObjectStore('products', { keyPath: 'key' }); // key = `${outlet_id}:${product_id}`
        p.createIndex('outlet', 'outlet_id');
        const s = d.createObjectStore('sales', { keyPath: 'id' });     // transaksi lokal + antrean sinkronisasi
        s.createIndex('status', 'sync_status');
        s.createIndex('outlet', 'outlet_id');
      },
    });
  }
  return dbp;
}

export const getMeta = async (k) => (await db()).get('meta', k);
export const setMeta = async (k, v) => (await db()).put('meta', v, k);
export const delMeta = async (k) => (await db()).delete('meta', k);

export async function getDeviceId() {
  let id = await getMeta('deviceId');
  if (!id) {
    id = crypto.randomUUID();
    await setMeta('deviceId', id);
  }
  return id;
}

export async function getProducts(outletId) {
  return (await db()).getAllFromIndex('products', 'outlet', Number(outletId));
}

/** Simpan katalog dari server. Stok lokal = stok server − barang di transaksi yang belum tersinkron. */
export async function saveCatalog(outletId, serverProducts) {
  const d = await db();
  const t = d.transaction(['products', 'sales'], 'readwrite');
  const pendingQty = {};
  for (const s of await t.objectStore('sales').index('outlet').getAll(Number(outletId))) {
    if (s.sync_status === 'SYNCED') continue;
    for (const it of s.items) pendingQty[it.product_id] = (pendingQty[it.product_id] || 0) + it.qty;
  }
  const store = t.objectStore('products');
  for (const old of await store.index('outlet').getAllKeys(Number(outletId))) await store.delete(old);
  for (const p of serverProducts) {
    await store.put({ ...p, purchase_price: undefined, key: `${outletId}:${p.id}`, outlet_id: Number(outletId),
      stock: Math.max(0, p.stock - (pendingQty[p.id] || 0)) });
  }
  await t.done;
}

/** Nomor transaksi unik per perangkat: TRX-<outlet>-<yymmdd>-<4 huruf perangkat>-<urut> */
async function nextSaleNo(t, outletCode, deviceId) {
  const meta = t.objectStore('meta');
  const d = new Date();
  const p = (n) => String(n).padStart(2, '0');
  const day = `${String(d.getFullYear()).slice(2)}${p(d.getMonth() + 1)}${p(d.getDate())}`;
  const counter = (await meta.get('seq')) || { day: '', n: 0 };
  const n = counter.day === day ? counter.n + 1 : 1;
  await meta.put({ day, n }, 'seq');
  return `TRX-${outletCode}-${day}-${deviceId.slice(0, 4).toUpperCase()}-${String(n).padStart(4, '0')}`;
}

/**
 * Simpan penjualan secara lokal dalam SATU transaksi IndexedDB:
 * cek stok → kurangi stok lokal → simpan transaksi berstatus PENDING (masuk antrean).
 */
export async function recordSale({ outlet, user, cart, paymentMethod, paid }) {
  const d = await db();
  const deviceId = await getDeviceId();
  const t = d.transaction(['products', 'sales', 'meta'], 'readwrite');
  t.done.catch(() => {}); // pembatalan ditangani lewat throw di bawah
  const pstore = t.objectStore('products');
  let total = 0;
  const items = [];
  for (const c of cart) {
    const key = `${outlet.id}:${c.product_id}`;
    const p = await pstore.get(key);
    if (!p) { t.abort(); throw new Error(`Produk ${c.name} tidak ada di outlet ini`); }
    if (p.stock < c.qty) { t.abort(); throw new Error(`Stok "${p.name}" tidak cukup (tersisa ${p.stock})`); }
    await pstore.put({ ...p, stock: p.stock - c.qty });
    const price = Number(p.outlet_price);
    items.push({ product_id: p.id, product_name: p.name, unit: p.unit, qty: c.qty, price, subtotal: price * c.qty });
    total += price * c.qty;
  }
  const paidAmt = paymentMethod === 'TUNAI' ? Number(paid) : total;
  if (paymentMethod === 'TUNAI' && !(paidAmt >= total)) { t.abort(); throw new Error('Uang pembayaran kurang'); }
  const sale = {
    id: crypto.randomUUID(),
    sale_no: await nextSaleNo(t, outlet.code, deviceId),
    outlet_id: outlet.id, outlet_name: outlet.name,
    user_id: user.id, cashier: user.full_name,
    device_id: deviceId,
    items, total, paid: paidAmt, change_amount: paidAmt - total,
    item_count: items.reduce((a, b) => a + b.qty, 0),
    payment_method: paymentMethod,
    created_at: new Date().toISOString(),
    sync_status: 'PENDING', sync_message: null, attempts: 0,
  };
  await t.objectStore('sales').add(sale);
  await t.done;
  return sale;
}

export async function getUnsyncedSales() {
  const d = await db();
  const pend = await d.getAllFromIndex('sales', 'status', 'PENDING');
  return pend.sort((a, b) => a.created_at.localeCompare(b.created_at));
}

export async function getSalesByStatus(status) {
  return (await db()).getAllFromIndex('sales', 'status', status);
}

export async function getLocalSales(outletId) {
  const all = await (await db()).getAllFromIndex('sales', 'outlet', Number(outletId));
  return all.sort((a, b) => b.created_at.localeCompare(a.created_at));
}

export async function updateSale(id, patch) {
  const d = await db();
  const t = d.transaction('sales', 'readwrite');
  const s = await t.store.get(id);
  if (s) await t.store.put({ ...s, ...patch });
  await t.done;
}

/** Bersihkan transaksi yang SUDAH dikonfirmasi server dan lebih tua dari N hari. */
export async function purgeSynced(days = 14) {
  const d = await db();
  const limit = new Date(Date.now() - days * 864e5).toISOString();
  const t = d.transaction('sales', 'readwrite');
  for (const s of await t.store.index('status').getAll('SYNCED')) {
    if (s.created_at < limit) await t.store.delete(s.id);
  }
  await t.done;
}

export async function clearSessionData() {
  await delMeta('session');
}
