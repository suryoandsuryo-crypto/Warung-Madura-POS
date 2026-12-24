// Tes API backend. Jalankan: node --test tests/api.test.mjs  (server harus jalan dengan data contoh baru: npm run seed:reset)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';

const BASE = process.env.BASE_URL || 'http://localhost:3000';
async function call(token, path, method = 'GET', body) {
  const r = await fetch(BASE + '/api' + path, { method, headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) }, body: body ? JSON.stringify(body) : undefined });
  return { status: r.status, body: await r.json() };
}
const login = async (u, p) => (await call(null, '/auth/login', 'POST', { username: u, password: p })).body.token;
const stockOf = async (t, outlet, code) => (await call(t, `/products?outlet_id=${outlet}`)).body.find((p) => p.code === code);

let admin, adminA, adminB, kasirA, kasirB;
const A = 1, B = 2;

test('login semua peran', async () => {
  [admin, adminA, adminB, kasirA, kasirB] = await Promise.all([login('admin', 'admin123'), login('adminA', 'admin123'), login('adminB', 'admin123'), login('kasirA', 'kasir123'), login('kasirB', 'kasir123')]);
  assert.ok(admin && adminA && adminB && kasirA && kasirB);
  assert.equal((await call(null, '/auth/login', 'POST', { username: 'kasirA', password: 'salah' })).status, 401);
});

const mkSale = (outlet_id, product, qty, extra = {}) => ({
  id: randomUUID(), sale_no: `TRX-T-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`, outlet_id, device_id: 'tes', payment_method: 'TUNAI',
  paid: product.outlet_price * qty + 5000, created_at: new Date().toISOString(),
  items: [{ product_id: product.id, product_name: product.name, qty, price: product.outlet_price }], ...extra,
});

test('5. Pencegahan transaksi ganda: UUID yang sama dikirim 3x hanya tercatat sekali', async () => {
  const p = await stockOf(kasirA, A, 'MIE-001');
  const sale = mkSale(A, p, 2);
  const r1 = await call(kasirA, '/sync/sales', 'POST', { sales: [sale] });
  const r2 = await call(kasirA, '/sync/sales', 'POST', { sales: [sale] });
  const r3 = await call(kasirA, '/sync/sales', 'POST', { sales: [sale, sale] });
  assert.equal(r1.body.results[0].status, 'OK');
  assert.equal(r2.body.results[0].status, 'DUPLIKAT');
  assert.deepEqual(r3.body.results.map((x) => x.status), ['DUPLIKAT', 'DUPLIKAT']);
  const after = await stockOf(kasirA, A, 'MIE-001');
  assert.equal(after.stock, p.stock - 2, 'stok hanya berkurang sekali');
  const detail = await call(kasirA, `/sales/${sale.id}`);
  assert.equal(detail.body.total, p.outlet_price * 2);
  assert.equal(detail.body.change_amount, 5000);
});

test('6. Pemisahan stok & data antar-outlet', async () => {
  const pA = await stockOf(admin, A, 'GLA-001'), pB = await stockOf(admin, B, 'GLA-001');
  await call(kasirA, '/sync/sales', 'POST', { sales: [mkSale(A, pA, 3)] });
  assert.equal((await stockOf(admin, A, 'GLA-001')).stock, pA.stock - 3);
  assert.equal((await stockOf(admin, B, 'GLA-001')).stock, pB.stock, 'stok outlet B tidak berubah');
  // Kasir A tidak boleh melihat atau menjual atas nama outlet B
  assert.equal((await call(kasirA, `/products?outlet_id=${B}`)).status, 403);
  assert.equal((await call(kasirA, `/sales?outlet_id=${B}`)).status, 403);
  const rej = await call(kasirA, '/sync/sales', 'POST', { sales: [mkSale(B, pB, 1)] });
  assert.equal(rej.body.results[0].status, 'DITOLAK');
  assert.equal((await stockOf(admin, B, 'GLA-001')).stock, pB.stock);
  // Tanpa outlet_id, kasir otomatis dibatasi ke outlet sendiri
  const list = (await call(kasirA, '/sales')).body;
  assert.ok(list.length > 0 && list.every((s) => s.outlet_id === A));
  // Admin pusat melihat semua outlet
  assert.equal((await call(admin, '/outlets')).body.length, 3);
  assert.equal((await call(kasirA, '/outlets')).body.length, 1);
});

test('Stok tidak boleh negatif: penjualan melebihi stok ditolak, data tidak berubah', async () => {
  const p = await stockOf(kasirA, A, 'BRS-001');
  const r = await call(kasirA, '/sync/sales', 'POST', { sales: [mkSale(A, p, p.stock + 1)] });
  assert.equal(r.body.results[0].status, 'DITOLAK');
  assert.match(r.body.results[0].message, /tidak cukup/);
  assert.equal((await stockOf(kasirA, A, 'BRS-001')).stock, p.stock);
});

test('7. Transfer antar-outlet: stok tujuan baru bertambah setelah diterima', async () => {
  const a0 = (await stockOf(admin, A, 'MYK-001')).stock, b0 = (await stockOf(admin, B, 'MYK-001')).stock;
  const pid = (await stockOf(admin, A, 'MYK-001')).id;
  const t = (await call(admin, '/transfers', 'POST', { from_outlet_id: A, to_outlet_id: B, items: [{ product_id: pid, qty: 5 }] })).body;
  assert.equal(t.status, 'DRAFT');
  assert.equal((await stockOf(admin, A, 'MYK-001')).stock, a0, 'draft belum mengubah stok');
  const sent = (await call(admin, `/transfers/${t.id}/send`, 'POST')).body;
  assert.equal(sent.status, 'DIKIRIM');
  assert.equal((await stockOf(admin, A, 'MYK-001')).stock, a0 - 5);
  assert.equal((await stockOf(admin, B, 'MYK-001')).stock, b0, 'tujuan belum bertambah sebelum diterima');
  assert.equal((await call(admin, `/transfers/${t.id}/transit`, 'POST')).body.status, 'DALAM_PERJALANAN');
  assert.equal((await call(adminA, `/transfers/${t.id}/receive`, 'POST')).status, 403, 'outlet asal tidak boleh menerima');
  assert.equal((await call(kasirB, `/transfers/${t.id}/receive`, 'POST')).status, 403, 'kasir tidak boleh menerima');
  const rec = (await call(adminB, `/transfers/${t.id}/receive`, 'POST')).body;
  assert.equal(rec.status, 'DITERIMA');
  assert.equal((await stockOf(admin, B, 'MYK-001')).stock, b0 + 5);
  assert.equal((await call(adminB, `/transfers/${t.id}/receive`, 'POST')).status, 409, 'tidak bisa diterima dua kali');
  // Pembatalan setelah dikirim: stok kembali ke asal
  const t2 = (await call(admin, '/transfers', 'POST', { from_outlet_id: A, to_outlet_id: B, items: [{ product_id: pid, qty: 2 }] })).body;
  await call(admin, `/transfers/${t2.id}/send`, 'POST');
  assert.equal((await stockOf(admin, A, 'MYK-001')).stock, a0 - 7);
  assert.equal((await call(admin, `/transfers/${t2.id}/cancel`, 'POST')).body.status, 'DIBATALKAN');
  assert.equal((await stockOf(admin, A, 'MYK-001')).stock, a0 - 5);
  assert.equal((await stockOf(admin, B, 'MYK-001')).stock, b0 + 5);
  // Transfer melebihi stok ditolak saat dikirim
  const t3 = (await call(admin, '/transfers', 'POST', { from_outlet_id: A, to_outlet_id: B, items: [{ product_id: pid, qty: 99999 }] })).body;
  assert.equal((await call(admin, `/transfers/${t3.id}/send`, 'POST')).status, 409);
  assert.equal((await call(admin, '/transfers', 'POST', { from_outlet_id: A, to_outlet_id: A, items: [{ product_id: pid, qty: 1 }] })).status, 400);
});

test('8. Koreksi stok + kartu stok', async () => {
  const p = await stockOf(adminA, A, 'TLR-001');
  const r = await call(adminA, '/stock/adjust', 'POST', { outlet_id: A, product_id: p.id, actual_qty: p.stock - 4, note: 'Telur pecah' });
  assert.equal(r.status, 201); assert.equal(r.body.diff, -4);
  assert.equal((await stockOf(adminA, A, 'TLR-001')).stock, p.stock - 4);
  assert.equal((await call(adminA, '/stock/adjust', 'POST', { outlet_id: A, product_id: p.id, actual_qty: -1, note: 'x' })).status, 400, 'tidak boleh negatif');
  assert.equal((await call(adminA, '/stock/adjust', 'POST', { outlet_id: A, product_id: p.id, actual_qty: 10 })).status, 400, 'alasan wajib');
  assert.equal((await call(adminB, '/stock/adjust', 'POST', { outlet_id: B, product_id: p.id, actual_qty: 1, note: 'x' })).status, 403, 'admin B tanpa izin koreksi');
  assert.equal((await call(adminA, '/stock/adjust', 'POST', { outlet_id: B, product_id: p.id, actual_qty: 1, note: 'x' })).status, 403, 'admin A tidak boleh outlet B');
  // Barang masuk
  const bm = await call(adminA, '/stock/in', 'POST', { outlet_id: A, items: [{ product_id: p.id, qty: 30 }], note: 'Pemasok' });
  assert.equal(bm.status, 201);
  const card = (await call(adminA, `/stock/card?outlet_id=${A}&product_id=${p.id}`)).body;
  const types = card.movements.map((m) => m.movement_type);
  assert.deepEqual(types.slice(-2), ['PENYESUAIAN', 'BARANG_MASUK']);
  assert.equal(card.current, p.stock - 4 + 30);
  assert.equal(card.movements.at(-1).balance_after, card.current);
  assert.ok(card.movements.every((m) => m.user_name));
  // Saldo berjalan konsisten dengan rumus stok
  let bal = 0;
  for (const m of card.movements) { bal = bal + m.qty_in - m.qty_out; assert.equal(m.balance_after, bal); }
});

test('9. Hak akses pengguna', async () => {
  const prod = { code: 'TES-1', name: 'Produk Tes', selling_price: 1000, purchase_price: 800 };
  assert.equal((await call(kasirA, '/products', 'POST', prod)).status, 403);
  assert.equal((await call(adminA, '/products', 'POST', prod)).status, 403);
  assert.equal((await call(kasirA, '/stock/in', 'POST', { outlet_id: A, items: [{ product_id: 1, qty: 1 }] })).status, 403);
  assert.equal((await call(kasirA, '/stock/adjust', 'POST', { outlet_id: A, product_id: 1, actual_qty: 1, note: 'x' })).status, 403);
  assert.equal((await call(kasirA, '/reports/sales')).status, 403);
  assert.equal((await call(kasirA, '/users')).status, 403);
  assert.equal((await call(adminA, '/users')).status, 403);
  assert.equal((await call(kasirA, '/transfers', 'POST', { from_outlet_id: A, to_outlet_id: B, items: [] })).status, 403);
  assert.equal((await call(null, '/products')).status, 401);
  // Harga beli disembunyikan dari kasir, terlihat oleh admin
  assert.equal((await stockOf(kasirA, A, 'MIE-001')).purchase_price, undefined);
  assert.ok((await stockOf(adminA, A, 'MIE-001')).purchase_price > 0);
  const created = await call(admin, '/products', 'POST', prod);
  assert.equal(created.status, 201);
  assert.equal((await stockOf(kasirB, B, 'TES-1')).stock, 0, 'produk baru otomatis ada di semua outlet');
  assert.equal((await call(admin, '/products', 'POST', prod)).status, 409, 'kode produk unik');
  // Harga khusus outlet
  await call(admin, `/outlets/${B}/products/${created.body.id}`, 'PUT', { selling_price: 1500 });
  assert.equal((await stockOf(kasirB, B, 'TES-1')).outlet_price, 1500);
  assert.equal((await stockOf(kasirA, A, 'TES-1')).outlet_price, 1000);
});

test('Laporan & dashboard tanpa margin/keuntungan, audit tercatat', async () => {
  for (const g of ['day', 'week', 'month', 'outlet', 'product', 'payment']) {
    const r = await call(admin, `/reports/sales?group=${g}`);
    assert.equal(r.status, 200, g);
    for (const row of r.body.rows) assert.ok(!('profit' in row) && !('margin' in row) && !('purchase_price' in row));
  }
  const d = (await call(kasirA, '/dashboard')).body;
  assert.ok(d.trx_count >= 2 && d.total_sales > 0 && d.product_types >= 20);
  for (const k of ['stock', 'min', 'empty']) assert.equal((await call(adminA, `/reports/inventory?kind=${k}`)).status, 200);
  assert.ok((await call(adminA, `/reports/inventory?kind=stock`)).body.rows.every((r) => r.outlet_name === 'Warung Madura A'));
  const audit = (await call(admin, '/audit')).body.map((a) => a.action);
  for (const a of ['PENJUALAN', 'KOREKSI_STOK', 'TRANSFER_TERIMA', 'BARANG_MASUK', 'PRODUK_TAMBAH', 'LOGIN']) assert.ok(audit.includes(a), a);
});
