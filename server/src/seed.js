// Data contoh: 3 outlet, pengguna per peran, 20 produk khas Warung Madura, stok awal.
import bcrypt from 'bcryptjs';
import { pool, tx, applyMovement } from './db.js';
import { migrate } from './migrate.js';
import { DEMO_PRODUCTS } from './demo-data.js';

const reset = process.argv.includes('--reset');
await migrate();

if (reset) {
  await pool.query(`TRUNCATE audit_logs, sync_queue, stock_transfer_items, stock_transfers, stock_movements, sale_items, sales,
                    outlet_products, products, users, outlets RESTART IDENTITY CASCADE`);
}

const exists = (await pool.query('SELECT COUNT(*)::int n FROM users')).rows[0].n;
if (exists) {
  console.log('Data sudah ada. Jalankan dengan --reset untuk mengulang dari awal.');
  await pool.end();
  process.exit(0);
}

const products = DEMO_PRODUCTS;

await tx(async (c) => {
  const outlets = [];
  for (const [code, name, addr] of [['001', 'Warung Madura A', 'Jl. Melati No. 1'], ['002', 'Warung Madura B', 'Jl. Kenanga No. 2'], ['003', 'Warung Madura C', 'Jl. Mawar No. 3']]) {
    outlets.push((await c.query('INSERT INTO outlets (code,name,address) VALUES ($1,$2,$3) RETURNING id', [code, name, addr])).rows[0].id);
  }
  const hash = (p) => bcrypt.hashSync(p, 10);
  const users = [
    ['admin', 'Admin Pusat', 'admin123', 'ADMIN_PUSAT', null, true],
    ['adminA', 'Admin Outlet A', 'admin123', 'ADMIN_OUTLET', outlets[0], true],
    ['adminB', 'Admin Outlet B', 'admin123', 'ADMIN_OUTLET', outlets[1], false],
    ['kasirA', 'Kasir Outlet A', 'kasir123', 'KASIR', outlets[0], false],
    ['kasirB', 'Kasir Outlet B', 'kasir123', 'KASIR', outlets[1], false],
    ['kasirC', 'Kasir Outlet C', 'kasir123', 'KASIR', outlets[2], false],
  ];
  let adminId;
  for (const [u, n, p, r, o, adj] of users) {
    const id = (await c.query('INSERT INTO users (username,full_name,password_hash,role,outlet_id,can_adjust) VALUES ($1,$2,$3,$4,$5,$6) RETURNING id', [u, n, hash(p), r, o, adj])).rows[0].id;
    if (u === 'admin') adminId = id;
  }
  for (const [code, name, cat, unit, buy, sell, min] of products) {
    const pid = (await c.query(`INSERT INTO products (code,name,category,unit,purchase_price,selling_price,min_stock) VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING id`,
      [code, name, cat, unit, buy, sell, min])).rows[0].id;
    for (const [i, oid] of outlets.entries()) {
      const qty = [40, 25, 12][i] + (pid % 7) * 3;
      await applyMovement(c, { outletId: oid, productId: pid, type: 'STOK_AWAL', refNo: 'STOK-AWAL', qtyIn: qty, userId: adminId, note: 'Stok awal' });
    }
  }
  // Contoh harga khusus: bensin eceran di Outlet C lebih mahal
  await c.query(`UPDATE outlet_products SET selling_price=14000 WHERE outlet_id=$1 AND product_id=(SELECT id FROM products WHERE code='BBM-001')`, [outlets[2]]);
});

console.log('Data contoh berhasil dibuat.');
console.log('Masuk sebagai: admin/admin123 (pusat), adminA/admin123, adminB/admin123, kasirA/kasir123, kasirB/kasir123, kasirC/kasir123');
await pool.end();
