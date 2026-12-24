import express from 'express';
import cors from 'cors';
import bcrypt from 'bcryptjs';
import path from 'node:path';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { q, tx, applyMovement, audit, AppError, refNo, APP_TZ } from './db.js';
import { signToken, authRequired, roles, scopeOutlet } from './auth.js';
import { createAdmin, newSetupCode } from './bootstrap.js';
import crypto from 'node:crypto';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PUSAT = 'ADMIN_PUSAT', OUTLET = 'ADMIN_OUTLET', KASIR = 'KASIR';
const wrap = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);
const int = (v, name) => {
  const n = Number(v);
  if (!Number.isInteger(n)) throw new AppError(400, `${name} harus berupa angka bulat`);
  return n;
};
const today = () => new Intl.DateTimeFormat('en-CA', { timeZone: APP_TZ }).format(new Date());
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function createApp() {
  const app = express();
  app.set('trust proxy', true);
  app.use(cors());
  app.use(express.json({ limit: '5mb' }));

  const api = express.Router();
  app.use('/api', api);

  api.get('/health', (_req, res) => res.json({ ok: true, time: new Date().toISOString() }));

  // ---------------- AUTH ----------------
  api.post('/auth/login', wrap(async (req, res) => {
    const { username, password } = req.body || {};
    const { rows } = await q(
      `SELECT u.*, o.name AS outlet_name, o.code AS outlet_code FROM users u
       LEFT JOIN outlets o ON o.id=u.outlet_id WHERE lower(u.username)=lower($1)`, [username || '']);
    const u = rows[0];
    if (!u || !u.is_active || !(await bcrypt.compare(password || '', u.password_hash))) {
      throw new AppError(401, 'Nama pengguna atau kata sandi salah');
    }
    req.user = u;
    await audit(null, req, 'LOGIN', 'users', u.id, { device_id: req.body.device_id || null });
    const user = { id: u.id, username: u.username, full_name: u.full_name, role: u.role, outlet_id: u.outlet_id,
      outlet_name: u.outlet_name, outlet_code: u.outlet_code, can_adjust: u.can_adjust };
    res.json({ token: signToken(u), user });
  }));

  // ---------------- SETUP ADMIN PERTAMA ----------------
  api.get('/setup/status', wrap(async (_req, res) => {
    const n = (await q('SELECT COUNT(*)::int n FROM users')).rows[0].n;
    res.json({ needsSetup: n === 0 });
  }));

  api.post('/setup', wrap(async (req, res) => {
    const { code, password, full_name } = req.body || {};
    if (!password || String(password).length < 8) throw new AppError(400, 'Kata sandi minimal 8 karakter');
    const user = await tx(async (c) => {
      await c.query('SELECT pg_advisory_xact_lock(7203391)');
      if ((await c.query('SELECT COUNT(*)::int n FROM users')).rows[0].n > 0) throw new AppError(409, 'Akun admin sudah dibuat. Silakan masuk.');
      const stored = (await c.query(`SELECT value FROM app_settings WHERE key='setup_code'`)).rows[0]?.value;
      const given = String(code || '').trim().toUpperCase().replace(/\s+/g, '');
      const ok = stored && given.length === stored.length && crypto.timingSafeEqual(Buffer.from(given), Buffer.from(stored));
      if (!ok) return null;
      const id = await createAdmin(c, { password: String(password), fullName: String(full_name || '').trim() || 'Admin Pusat' });
      return (await c.query('SELECT id, username, full_name, role, outlet_id, can_adjust FROM users WHERE id=$1', [id])).rows[0];
    });
    if (!user) {
      // Kode salah: hitung percobaan; setelah 10 kali salah, kode diganti baru
      await tx(async (c) => {
        const f = (await c.query(`INSERT INTO app_settings (key,value) VALUES ('setup_fails','1')
          ON CONFLICT (key) DO UPDATE SET value=(app_settings.value::int+1)::text RETURNING value::int AS n`)).rows[0].n;
        if (f >= 10) {
          await c.query(`UPDATE app_settings SET value=$1 WHERE key='setup_code'`, [newSetupCode()]);
          await c.query(`DELETE FROM app_settings WHERE key='setup_fails'`);
        }
      });
      throw new AppError(403, 'Kode setup salah');
    }
    req.user = user;
    await audit(null, req, 'LOGIN', 'users', user.id, { setup: true });
    res.status(201).json({ token: signToken(user), user });
  }));

  api.use(authRequired);

  api.get('/auth/me', (req, res) => res.json({ user: req.user }));

  // ---------------- OUTLETS ----------------
  api.get('/outlets', wrap(async (req, res) => {
    const { rows } = req.user.role === PUSAT
      ? await q('SELECT * FROM outlets ORDER BY code')
      : await q('SELECT * FROM outlets WHERE id=$1', [req.user.outlet_id]);
    res.json(rows);
  }));

  api.post('/outlets', roles(PUSAT), wrap(async (req, res) => {
    const { code, name, address } = req.body;
    if (!code || !name) throw new AppError(400, 'Kode dan nama outlet wajib diisi');
    const row = await tx(async (c) => {
      const { rows } = await c.query('INSERT INTO outlets (code,name,address) VALUES ($1,$2,$3) RETURNING *', [code, name, address || null]);
      await c.query(`INSERT INTO outlet_products (outlet_id, product_id) SELECT $1, id FROM products ON CONFLICT DO NOTHING`, [rows[0].id]);
      await audit(c, req, 'OUTLET_TAMBAH', 'outlets', rows[0].id, rows[0]);
      return rows[0];
    });
    res.status(201).json(row);
  }));

  api.put('/outlets/:id', roles(PUSAT), wrap(async (req, res) => {
    const { name, address, is_active } = req.body;
    const { rows } = await q(
      'UPDATE outlets SET name=COALESCE($2,name), address=COALESCE($3,address), is_active=COALESCE($4,is_active) WHERE id=$1 RETURNING *',
      [int(req.params.id, 'id'), name, address, is_active]);
    if (!rows[0]) throw new AppError(404, 'Outlet tidak ditemukan');
    await audit(null, req, 'OUTLET_UBAH', 'outlets', rows[0].id, req.body);
    res.json(rows[0]);
  }));

  // ---------------- USERS ----------------
  api.get('/users', roles(PUSAT), wrap(async (_req, res) => {
    const { rows } = await q(`SELECT u.id,u.username,u.full_name,u.role,u.outlet_id,u.can_adjust,u.is_active,o.name AS outlet_name
                              FROM users u LEFT JOIN outlets o ON o.id=u.outlet_id ORDER BY u.role,u.username`);
    res.json(rows);
  }));

  api.post('/users', roles(PUSAT), wrap(async (req, res) => {
    const { username, full_name, password, role, outlet_id, can_adjust } = req.body;
    if (!username || !full_name || !password || !role) throw new AppError(400, 'Data pengguna belum lengkap');
    if (password.length < 6) throw new AppError(400, 'Kata sandi minimal 6 karakter');
    if (role !== PUSAT && !outlet_id) throw new AppError(400, 'Pilih outlet untuk pengguna ini');
    const hash = await bcrypt.hash(password, 10);
    const { rows } = await q(
      `INSERT INTO users (username,full_name,password_hash,role,outlet_id,can_adjust) VALUES ($1,$2,$3,$4,$5,$6)
       RETURNING id,username,full_name,role,outlet_id,can_adjust,is_active`,
      [username, full_name, hash, role, role === PUSAT ? null : outlet_id, !!can_adjust]);
    await audit(null, req, 'PENGGUNA_TAMBAH', 'users', rows[0].id, { username, role, outlet_id });
    res.status(201).json(rows[0]);
  }));

  api.put('/users/:id', roles(PUSAT), wrap(async (req, res) => {
    const id = int(req.params.id, 'id');
    const { full_name, password, role, outlet_id, can_adjust, is_active } = req.body;
    const hash = password ? await bcrypt.hash(password, 10) : null;
    const { rows } = await q(
      `UPDATE users SET full_name=COALESCE($2,full_name), password_hash=COALESCE($3,password_hash), role=COALESCE($4,role),
         outlet_id=CASE WHEN COALESCE($4,role)='ADMIN_PUSAT' THEN NULL ELSE COALESCE($5,outlet_id) END,
         can_adjust=COALESCE($6,can_adjust), is_active=COALESCE($7,is_active)
       WHERE id=$1 RETURNING id,username,full_name,role,outlet_id,can_adjust,is_active`,
      [id, full_name, hash, role, outlet_id, can_adjust, is_active]);
    if (!rows[0]) throw new AppError(404, 'Pengguna tidak ditemukan');
    const { password: _p, ...detail } = req.body;
    await audit(null, req, 'PENGGUNA_UBAH', 'users', id, detail);
    res.json(rows[0]);
  }));

  // ---------------- PRODUCTS ----------------
  // Katalog per outlet: harga jual outlet (atau harga pusat) + stok outlet.
  api.get('/products', wrap(async (req, res) => {
    const outletId = scopeOutlet(req, req.query.outlet_id);
    const showCost = req.user.role !== KASIR; // harga beli hanya untuk admin
    const includeInactive = req.query.all === '1' && req.user.role !== KASIR;
    if (outletId === null) {
      const { rows } = await q(
        `SELECT p.*, COALESCE((SELECT SUM(stock) FROM outlet_products WHERE product_id=p.id),0)::int AS stock,
                p.selling_price AS outlet_price, p.min_stock AS outlet_min_stock
         FROM products p ${includeInactive ? '' : 'WHERE p.is_active'} ORDER BY p.name`);
      return res.json(rows.map((r) => (showCost ? r : { ...r, purchase_price: undefined })));
    }
    const { rows } = await q(
      `SELECT p.id,p.code,p.name,p.category,p.unit,p.purchase_price,p.selling_price,p.min_stock,p.is_active,p.updated_at,
              COALESCE(op.stock,0) AS stock,
              COALESCE(op.selling_price,p.selling_price) AS outlet_price,
              op.selling_price AS price_override,
              COALESCE(op.min_stock,p.min_stock) AS outlet_min_stock
       FROM products p LEFT JOIN outlet_products op ON op.product_id=p.id AND op.outlet_id=$1
       ${includeInactive ? '' : 'WHERE p.is_active'} ORDER BY p.name`, [outletId]);
    res.json(rows.map((r) => (showCost ? r : { ...r, purchase_price: undefined })));
  }));

  const productFields = (b) => {
    if (!b.code || !b.name) throw new AppError(400, 'Kode dan nama produk wajib diisi');
    const sp = Number(b.selling_price), pp = Number(b.purchase_price || 0), ms = Number(b.min_stock || 0);
    if (!(sp >= 0) || !(pp >= 0) || !(ms >= 0)) throw new AppError(400, 'Harga dan stok minimum tidak boleh negatif');
    return [b.code.trim(), b.name.trim(), b.category || 'Umum', b.unit || 'pcs', pp, sp, Math.floor(ms), b.is_active !== false];
  };

  api.post('/products', roles(PUSAT), wrap(async (req, res) => {
    const row = await tx(async (c) => {
      const { rows } = await c.query(
        `INSERT INTO products (code,name,category,unit,purchase_price,selling_price,min_stock,is_active)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING *`, productFields(req.body));
      await c.query(`INSERT INTO outlet_products (outlet_id, product_id) SELECT id, $1 FROM outlets ON CONFLICT DO NOTHING`, [rows[0].id]);
      await audit(c, req, 'PRODUK_TAMBAH', 'products', rows[0].id, rows[0]);
      return rows[0];
    }).catch((e) => { if (e.code === '23505') throw new AppError(409, 'Kode produk sudah dipakai'); throw e; });
    res.status(201).json(row);
  }));

  api.put('/products/:id', roles(PUSAT), wrap(async (req, res) => {
    const id = int(req.params.id, 'id');
    const before = (await q('SELECT * FROM products WHERE id=$1', [id])).rows[0];
    if (!before) throw new AppError(404, 'Produk tidak ditemukan');
    const { rows } = await q(
      `UPDATE products SET code=$2,name=$3,category=$4,unit=$5,purchase_price=$6,selling_price=$7,min_stock=$8,is_active=$9,updated_at=now()
       WHERE id=$1 RETURNING *`, [id, ...productFields({ ...before, ...req.body })])
      .catch((e) => { if (e.code === '23505') throw new AppError(409, 'Kode produk sudah dipakai'); throw e; });
    await audit(null, req, 'PRODUK_UBAH', 'products', id, { sebelum: before, sesudah: rows[0] });
    res.json(rows[0]);
  }));

  // Harga jual & stok minimum khusus outlet (null = ikut pusat)
  api.put('/outlets/:oid/products/:pid', roles(PUSAT), wrap(async (req, res) => {
    const oid = int(req.params.oid, 'outlet'), pid = int(req.params.pid, 'produk');
    const price = req.body.selling_price === null || req.body.selling_price === '' || req.body.selling_price === undefined ? null : Number(req.body.selling_price);
    const ms = req.body.min_stock === null || req.body.min_stock === '' || req.body.min_stock === undefined ? null : Number(req.body.min_stock);
    if ((price !== null && !(price >= 0)) || (ms !== null && !(ms >= 0))) throw new AppError(400, 'Nilai tidak boleh negatif');
    const { rows } = await q(
      `INSERT INTO outlet_products (outlet_id,product_id,selling_price,min_stock) VALUES ($1,$2,$3,$4)
       ON CONFLICT (outlet_id,product_id) DO UPDATE SET selling_price=$3, min_stock=$4, updated_at=now() RETURNING *`, [oid, pid, price, ms]);
    await audit(null, req, 'HARGA_OUTLET_UBAH', 'outlet_products', `${oid}:${pid}`, { outlet_id: oid, product_id: pid, selling_price: price, min_stock: ms });
    res.json(rows[0]);
  }));

  // ---------------- PENJUALAN & SINKRONISASI ----------------
  async function saveSale(c, req, s) {
    if (!s || !UUID_RE.test(s.id || '')) throw new AppError(400, 'UUID transaksi tidak valid');
    const outletId = scopeOutlet(req, s.outlet_id, { allowAll: false });
    if (!['TUNAI', 'TRANSFER', 'QRIS'].includes(s.payment_method)) throw new AppError(400, 'Metode pembayaran tidak dikenal');
    if (!Array.isArray(s.items) || !s.items.length) throw new AppError(400, 'Keranjang kosong');

    // Anti duplikasi: UUID sebagai primary key
    const ins = await c.query(
      `INSERT INTO sales (id,sale_no,outlet_id,user_id,device_id,total,paid,change_amount,payment_method,item_count,created_at)
       VALUES ($1,$2,$3,$4,$5,0,0,0,$6,0,$7) ON CONFLICT (id) DO NOTHING RETURNING id`,
      [s.id, s.sale_no, outletId, req.user.id, s.device_id || null, s.payment_method, s.created_at || new Date().toISOString()]);
    if (!ins.rows.length) return { duplicate: true };

    let total = 0, count = 0;
    for (const it of s.items) {
      const qty = int(it.qty, 'Jumlah');
      const price = Number(it.price);
      if (qty <= 0 || !(price >= 0)) throw new AppError(400, 'Jumlah atau harga barang tidak valid');
      const p = (await c.query('SELECT id,name FROM products WHERE id=$1', [it.product_id])).rows[0];
      if (!p) throw new AppError(400, `Produk ${it.product_id} tidak ditemukan`);
      const sub = qty * price;
      total += sub; count += qty;
      await c.query('INSERT INTO sale_items (sale_id,product_id,product_name,qty,price,subtotal) VALUES ($1,$2,$3,$4,$5,$6)',
        [s.id, p.id, it.product_name || p.name, qty, price, sub]);
      await applyMovement(c, { outletId, productId: p.id, type: 'PENJUALAN', refNo: s.sale_no, qtyOut: qty, userId: req.user.id });
    }
    const paid = Number(s.paid ?? total);
    if (s.payment_method === 'TUNAI' && paid < total) throw new AppError(400, 'Uang pembayaran kurang dari total');
    await c.query('UPDATE sales SET total=$2, paid=$3, change_amount=$4, item_count=$5 WHERE id=$1',
      [s.id, total, s.payment_method === 'TUNAI' ? paid : total, s.payment_method === 'TUNAI' ? paid - total : 0, count]);
    return { duplicate: false, total };
  }

  // Menerima satu atau banyak transaksi dari antrean perangkat.
  // Setiap transaksi diproses dalam transaksi DB sendiri: satu yang gagal tidak menggagalkan yang lain.
  api.post('/sync/sales', wrap(async (req, res) => {
    const list = Array.isArray(req.body.sales) ? req.body.sales : [];
    const results = [];
    for (const s of list) {
      try {
        const r = await tx(async (c) => {
          const out = await saveSale(c, req, s);
          await c.query(`INSERT INTO sync_queue (entity_type,entity_id,outlet_id,user_id,device_id,status,payload) VALUES ('sale',$1,$2,$3,$4,$5,$6)`,
            [s.id, req.user.role === PUSAT ? s.outlet_id : req.user.outlet_id, req.user.id, s.device_id || null, out.duplicate ? 'DUPLIKAT' : 'DITERIMA',
             out.duplicate ? null : JSON.stringify(s)]);
          if (!out.duplicate) await audit(c, req, 'PENJUALAN', 'sales', s.id, { outlet_id: s.outlet_id, sale_no: s.sale_no, total: out.total });
          return out;
        });
        results.push({ id: s?.id, status: r.duplicate ? 'DUPLIKAT' : 'OK' });
      } catch (e) {
        const status = e instanceof AppError && e.status < 500 ? 'DITOLAK' : 'ERROR';
        results.push({ id: s?.id, status, message: e.message, code: e.code });
        if (status === 'DITOLAK' && s && UUID_RE.test(s.id || '')) {
          await q(`INSERT INTO sync_queue (entity_type,entity_id,outlet_id,user_id,device_id,status,message,payload) VALUES ('sale',$1,$2,$3,$4,'DITOLAK',$5,$6)`,
            [s.id, req.user.outlet_id || (Number(s.outlet_id) || null), req.user.id, s.device_id || null, e.message, JSON.stringify(s)]).catch(() => {});
        }
      }
    }
    res.json({ results });
  }));

  api.get('/sales', wrap(async (req, res) => {
    const outletId = scopeOutlet(req, req.query.outlet_id);
    const from = req.query.from || today(), to = req.query.to || today();
    const { rows } = await q(
      `SELECT s.*, u.full_name AS cashier, o.name AS outlet_name FROM sales s
       JOIN users u ON u.id=s.user_id JOIN outlets o ON o.id=s.outlet_id
       WHERE ($1::int IS NULL OR s.outlet_id=$1) AND (s.created_at AT TIME ZONE $4)::date BETWEEN $2 AND $3
       ORDER BY s.created_at DESC LIMIT 1000`, [outletId, from, to, APP_TZ]);
    res.json(rows);
  }));

  api.get('/sales/:id', wrap(async (req, res) => {
    if (!UUID_RE.test(req.params.id)) throw new AppError(400, 'ID tidak valid');
    const s = (await q(`SELECT s.*, u.full_name AS cashier, o.name AS outlet_name FROM sales s JOIN users u ON u.id=s.user_id
                        JOIN outlets o ON o.id=s.outlet_id WHERE s.id=$1`, [req.params.id])).rows[0];
    if (!s) throw new AppError(404, 'Transaksi tidak ditemukan');
    scopeOutlet(req, s.outlet_id);
    s.items = (await q('SELECT * FROM sale_items WHERE sale_id=$1 ORDER BY id', [s.id])).rows;
    res.json(s);
  }));

  // ---------------- DASHBOARD ----------------
  api.get('/dashboard', wrap(async (req, res) => {
    const outletId = scopeOutlet(req, req.query.outlet_id);
    const date = req.query.date || today();
    const s = (await q(
      `SELECT COALESCE(SUM(total),0) AS total_sales, COUNT(*)::int AS trx_count, COALESCE(SUM(item_count),0)::int AS items_sold
       FROM sales WHERE ($1::int IS NULL OR outlet_id=$1) AND (created_at AT TIME ZONE $3)::date=$2`, [outletId, date, APP_TZ])).rows[0];
    const stock = (await q(
      `SELECT p.id, p.name, p.unit, o.id AS outlet_id, o.name AS outlet_name, op.stock, COALESCE(op.min_stock,p.min_stock) AS min_stock
       FROM outlet_products op JOIN products p ON p.id=op.product_id JOIN outlets o ON o.id=op.outlet_id
       WHERE p.is_active AND o.is_active AND ($1::int IS NULL OR op.outlet_id=$1)
         AND op.stock <= COALESCE(op.min_stock,p.min_stock) ORDER BY op.stock, p.name`, [outletId])).rows;
    const productTypes = (await q('SELECT COUNT(*)::int AS n FROM products WHERE is_active')).rows[0].n;
    res.json({
      date, ...s, product_types: productTypes,
      low_stock: stock.filter((r) => r.stock > 0),
      out_of_stock: stock.filter((r) => r.stock === 0),
    });
  }));

  // ---------------- STOK ----------------
  const canManageStock = roles(PUSAT, OUTLET);

  api.post('/stock/in', canManageStock, wrap(async (req, res) => {
    const outletId = scopeOutlet(req, req.body.outlet_id, { allowAll: false });
    const items = Array.isArray(req.body.items) ? req.body.items : [];
    if (!items.length) throw new AppError(400, 'Pilih minimal satu barang');
    const ref = refNo('BM');
    await tx(async (c) => {
      for (const it of items) {
        const qty = int(it.qty, 'Jumlah');
        if (qty <= 0) throw new AppError(400, 'Jumlah barang masuk harus lebih dari 0');
        await applyMovement(c, { outletId, productId: int(it.product_id, 'Produk'), type: 'BARANG_MASUK', refNo: ref, qtyIn: qty, userId: req.user.id, note: req.body.note });
      }
      await audit(c, req, 'BARANG_MASUK', 'stock_movements', ref, { outlet_id: outletId, items, note: req.body.note });
    });
    res.status(201).json({ ref_no: ref });
  }));

  // Koreksi stok: petugas memasukkan stok fisik hasil hitung, sistem mencatat selisihnya
  api.post('/stock/adjust', canManageStock, wrap(async (req, res) => {
    if (req.user.role === OUTLET && !req.user.can_adjust) throw new AppError(403, 'Anda belum diberi izin koreksi stok');
    const outletId = scopeOutlet(req, req.body.outlet_id, { allowAll: false });
    const productId = int(req.body.product_id, 'Produk');
    const actual = int(req.body.actual_qty, 'Stok fisik');
    if (actual < 0) throw new AppError(400, 'Stok tidak boleh negatif');
    if (!req.body.note || !String(req.body.note).trim()) throw new AppError(400, 'Alasan koreksi wajib diisi');
    const ref = refNo('KS');
    const result = await tx(async (c) => {
      await c.query(`INSERT INTO outlet_products (outlet_id, product_id) VALUES ($1,$2) ON CONFLICT DO NOTHING`, [outletId, productId]);
      const cur = (await c.query('SELECT stock FROM outlet_products WHERE outlet_id=$1 AND product_id=$2 FOR UPDATE', [outletId, productId])).rows[0].stock;
      const diff = actual - cur;
      if (diff === 0) return { ref_no: null, diff: 0, stock: cur };
      const stock = await applyMovement(c, { outletId, productId, type: 'PENYESUAIAN', refNo: ref, qtyIn: Math.max(diff, 0), qtyOut: Math.max(-diff, 0), userId: req.user.id, note: req.body.note });
      await audit(c, req, 'KOREKSI_STOK', 'stock_movements', ref, { outlet_id: outletId, product_id: productId, sebelum: cur, sesudah: actual, note: req.body.note });
      return { ref_no: ref, diff, stock };
    });
    res.status(201).json(result);
  }));

  api.get('/stock/card', wrap(async (req, res) => {
    const outletId = scopeOutlet(req, req.query.outlet_id, { allowAll: false });
    const productId = int(req.query.product_id, 'Produk');
    const from = req.query.from || '2000-01-01', to = req.query.to || today();
    const { rows } = await q(
      `SELECT m.id, m.created_at, m.ref_no, m.movement_type, m.qty_in, m.qty_out, m.balance_after, m.note, u.full_name AS user_name
       FROM stock_movements m JOIN users u ON u.id=m.user_id
       WHERE m.outlet_id=$1 AND m.product_id=$2 AND (m.created_at AT TIME ZONE $5)::date BETWEEN $3 AND $4
       ORDER BY m.id`, [outletId, productId, from, to, APP_TZ]);
    const opening = (await q(
      `SELECT balance_after FROM stock_movements WHERE outlet_id=$1 AND product_id=$2 AND (created_at AT TIME ZONE $4)::date < $3
       ORDER BY id DESC LIMIT 1`, [outletId, productId, from, APP_TZ])).rows[0]?.balance_after ?? 0;
    const current = (await q('SELECT stock FROM outlet_products WHERE outlet_id=$1 AND product_id=$2', [outletId, productId])).rows[0]?.stock ?? 0;
    res.json({ opening, current, movements: rows });
  }));

  // Riwayat pergerakan stok (laporan barang masuk / keluar)
  api.get('/stock/movements', wrap(async (req, res) => {
    const outletId = scopeOutlet(req, req.query.outlet_id);
    const from = req.query.from || today(), to = req.query.to || today();
    const dir = req.query.direction; // in | out
    const { rows } = await q(
      `SELECT m.created_at, o.name AS outlet_name, p.code, p.name AS product_name, p.unit, m.movement_type, m.ref_no,
              m.qty_in, m.qty_out, m.balance_after, m.note, u.full_name AS user_name
       FROM stock_movements m JOIN products p ON p.id=m.product_id JOIN outlets o ON o.id=m.outlet_id JOIN users u ON u.id=m.user_id
       WHERE ($1::int IS NULL OR m.outlet_id=$1) AND (m.created_at AT TIME ZONE $4)::date BETWEEN $2 AND $3
         AND ($5::text IS NULL OR ($5='in' AND m.qty_in>0) OR ($5='out' AND m.qty_out>0))
       ORDER BY m.created_at DESC, m.id DESC LIMIT 5000`, [outletId, from, to, APP_TZ, dir || null]);
    res.json(rows);
  }));

  // ---------------- TRANSFER ANTAR-OUTLET ----------------
  async function loadTransfer(c, id, lock) {
    const t = (await c.query(`SELECT * FROM stock_transfers WHERE id=$1 ${lock ? 'FOR UPDATE' : ''}`, [id])).rows[0];
    if (!t) throw new AppError(404, 'Transfer tidak ditemukan');
    t.items = (await c.query(`SELECT ti.*, p.name AS product_name, p.unit FROM stock_transfer_items ti JOIN products p ON p.id=ti.product_id
                              WHERE ti.transfer_id=$1 ORDER BY ti.id`, [id])).rows;
    return t;
  }

  api.get('/transfers', wrap(async (req, res) => {
    const outletId = scopeOutlet(req, req.query.outlet_id);
    const { rows } = await q(
      `SELECT t.*, fo.name AS from_name, too.name AS to_name, u.full_name AS created_by_name,
              (SELECT json_agg(json_build_object('product_id',ti.product_id,'product_name',p.name,'unit',p.unit,'qty',ti.qty) ORDER BY ti.id)
                 FROM stock_transfer_items ti JOIN products p ON p.id=ti.product_id WHERE ti.transfer_id=t.id) AS items
       FROM stock_transfers t JOIN outlets fo ON fo.id=t.from_outlet_id JOIN outlets too ON too.id=t.to_outlet_id JOIN users u ON u.id=t.created_by
       WHERE ($1::int IS NULL OR t.from_outlet_id=$1 OR t.to_outlet_id=$1)
       ORDER BY t.id DESC LIMIT 500`, [outletId]);
    res.json(rows);
  }));

  api.post('/transfers', roles(PUSAT), wrap(async (req, res) => {
    const from = int(req.body.from_outlet_id, 'Outlet asal'), to = int(req.body.to_outlet_id, 'Outlet tujuan');
    if (from === to) throw new AppError(400, 'Outlet asal dan tujuan tidak boleh sama');
    const items = (req.body.items || []).filter((i) => Number(i.qty) > 0);
    if (!items.length) throw new AppError(400, 'Pilih minimal satu barang');
    const t = await tx(async (c) => {
      const no = refNo('TRF');
      const { rows } = await c.query(`INSERT INTO stock_transfers (transfer_no,from_outlet_id,to_outlet_id,note,created_by) VALUES ($1,$2,$3,$4,$5) RETURNING id`,
        [no, from, to, req.body.note || null, req.user.id]);
      for (const it of items) await c.query('INSERT INTO stock_transfer_items (transfer_id,product_id,qty) VALUES ($1,$2,$3)', [rows[0].id, int(it.product_id, 'Produk'), int(it.qty, 'Jumlah')]);
      await audit(c, req, 'TRANSFER_DRAFT', 'stock_transfers', rows[0].id, { transfer_no: no, from, to, items });
      return loadTransfer(c, rows[0].id);
    });
    res.status(201).json(t);
  }));

  // Kirim: stok outlet asal berkurang. Stok tujuan BELUM bertambah.
  api.post('/transfers/:id/send', roles(PUSAT), wrap(async (req, res) => {
    const t = await tx(async (c) => {
      const t = await loadTransfer(c, int(req.params.id, 'id'), true);
      if (t.status !== 'DRAFT') throw new AppError(409, 'Hanya transfer berstatus Draft yang bisa dikirim');
      for (const it of t.items) {
        await applyMovement(c, { outletId: t.from_outlet_id, productId: it.product_id, type: 'TRANSFER_KELUAR', refNo: t.transfer_no, qtyOut: it.qty, userId: req.user.id, note: 'Kirim transfer' });
      }
      await c.query(`UPDATE stock_transfers SET status='DIKIRIM', sent_by=$2, sent_at=now() WHERE id=$1`, [t.id, req.user.id]);
      await audit(c, req, 'TRANSFER_KIRIM', 'stock_transfers', t.id, { transfer_no: t.transfer_no });
      return loadTransfer(c, t.id);
    });
    res.json(t);
  }));

  api.post('/transfers/:id/transit', roles(PUSAT), wrap(async (req, res) => {
    const t = await tx(async (c) => {
      const t = await loadTransfer(c, int(req.params.id, 'id'), true);
      if (t.status !== 'DIKIRIM') throw new AppError(409, 'Transfer harus berstatus Dikirim');
      await c.query(`UPDATE stock_transfers SET status='DALAM_PERJALANAN' WHERE id=$1`, [t.id]);
      await audit(c, req, 'TRANSFER_PERJALANAN', 'stock_transfers', t.id, { transfer_no: t.transfer_no });
      return loadTransfer(c, t.id);
    });
    res.json(t);
  }));

  // Terima: baru di sini stok outlet tujuan bertambah.
  api.post('/transfers/:id/receive', roles(PUSAT, OUTLET), wrap(async (req, res) => {
    const t = await tx(async (c) => {
      const t = await loadTransfer(c, int(req.params.id, 'id'), true);
      if (req.user.role === OUTLET && req.user.outlet_id !== t.to_outlet_id) throw new AppError(403, 'Hanya outlet tujuan yang boleh menerima');
      if (!['DIKIRIM', 'DALAM_PERJALANAN'].includes(t.status)) throw new AppError(409, 'Transfer ini belum dikirim atau sudah selesai');
      for (const it of t.items) {
        await applyMovement(c, { outletId: t.to_outlet_id, productId: it.product_id, type: 'TRANSFER_MASUK', refNo: t.transfer_no, qtyIn: it.qty, userId: req.user.id, note: 'Terima transfer' });
      }
      await c.query(`UPDATE stock_transfers SET status='DITERIMA', received_by=$2, received_at=now() WHERE id=$1`, [t.id, req.user.id]);
      await audit(c, req, 'TRANSFER_TERIMA', 'stock_transfers', t.id, { transfer_no: t.transfer_no, outlet_id: t.to_outlet_id });
      return loadTransfer(c, t.id);
    });
    res.json(t);
  }));

  // Batal: jika sudah dikirim, stok dikembalikan ke outlet asal.
  api.post('/transfers/:id/cancel', roles(PUSAT), wrap(async (req, res) => {
    const t = await tx(async (c) => {
      const t = await loadTransfer(c, int(req.params.id, 'id'), true);
      if (!['DRAFT', 'DIKIRIM', 'DALAM_PERJALANAN'].includes(t.status)) throw new AppError(409, 'Transfer ini sudah selesai atau sudah dibatalkan');
      if (t.status !== 'DRAFT') {
        for (const it of t.items) {
          await applyMovement(c, { outletId: t.from_outlet_id, productId: it.product_id, type: 'BATAL_TRANSFER', refNo: t.transfer_no, qtyIn: it.qty, userId: req.user.id, note: 'Transfer dibatalkan, stok kembali' });
        }
      }
      await c.query(`UPDATE stock_transfers SET status='DIBATALKAN', cancelled_at=now() WHERE id=$1`, [t.id]);
      await audit(c, req, 'TRANSFER_BATAL', 'stock_transfers', t.id, { transfer_no: t.transfer_no, status_sebelum: t.status });
      return loadTransfer(c, t.id);
    });
    res.json(t);
  }));

  // ---------------- LAPORAN ----------------
  api.get('/reports/sales', roles(PUSAT, OUTLET, KASIR), wrap(async (req, res) => {
    const outletId = scopeOutlet(req, req.query.outlet_id);
    if (req.user.role === KASIR) throw new AppError(403, 'Laporan hanya untuk admin');
    const from = req.query.from || today(), to = req.query.to || today();
    const group = req.query.group || 'day';
    const base = `FROM sales s WHERE ($1::int IS NULL OR s.outlet_id=$1) AND (s.created_at AT TIME ZONE $4)::date BETWEEN $2 AND $3`;
    const P = [outletId, from, to, APP_TZ];
    let sql;
    if (group === 'day' || group === 'week' || group === 'month') {
      const trunc = { day: 'day', week: 'week', month: 'month' }[group];
      sql = `SELECT to_char(date_trunc('${trunc}', s.created_at AT TIME ZONE $4), 'YYYY-MM-DD') AS label,
                    COUNT(*)::int AS trx_count, SUM(s.item_count)::int AS items_sold, SUM(s.total) AS total ${base} GROUP BY 1 ORDER BY 1`;
    } else if (group === 'outlet') {
      sql = `SELECT o.name AS label, COUNT(*)::int AS trx_count, SUM(s.item_count)::int AS items_sold, SUM(s.total) AS total
             ${base.replace('FROM sales s', 'FROM sales s JOIN outlets o ON o.id=s.outlet_id')} GROUP BY o.name ORDER BY total DESC`;
    } else if (group === 'payment') {
      sql = `SELECT s.payment_method AS label, COUNT(*)::int AS trx_count, SUM(s.item_count)::int AS items_sold, SUM(s.total) AS total ${base} GROUP BY 1 ORDER BY total DESC`;
    } else if (group === 'product') {
      sql = `SELECT si.product_name AS label, COUNT(DISTINCT s.id)::int AS trx_count, SUM(si.qty)::int AS items_sold, SUM(si.subtotal) AS total
             ${base.replace('FROM sales s', 'FROM sales s JOIN sale_items si ON si.sale_id=s.id')} GROUP BY si.product_name ORDER BY items_sold DESC`;
    } else throw new AppError(400, 'Jenis laporan tidak dikenal');
    const { rows } = await q(sql, P);
    res.json({ from, to, group, rows });
  }));

  api.get('/reports/inventory', roles(PUSAT, OUTLET), wrap(async (req, res) => {
    const outletId = scopeOutlet(req, req.query.outlet_id);
    const kind = req.query.kind || 'stock'; // stock | min | empty
    const cond = { stock: 'TRUE', min: 'op.stock > 0 AND op.stock <= COALESCE(op.min_stock,p.min_stock)', empty: 'op.stock = 0' }[kind];
    if (!cond) throw new AppError(400, 'Jenis laporan tidak dikenal');
    const { rows } = await q(
      `SELECT o.name AS outlet_name, p.code, p.name AS product_name, p.category, p.unit, op.stock,
              COALESCE(op.min_stock,p.min_stock) AS min_stock, COALESCE(op.selling_price,p.selling_price) AS selling_price
       FROM outlet_products op JOIN products p ON p.id=op.product_id JOIN outlets o ON o.id=op.outlet_id
       WHERE p.is_active AND ($1::int IS NULL OR op.outlet_id=$1) AND ${cond}
       ORDER BY o.code, p.name`, [outletId]);
    res.json({ kind, rows });
  }));

  api.get('/audit', roles(PUSAT), wrap(async (req, res) => {
    const { rows } = await q(`SELECT a.*, u.full_name FROM audit_logs a LEFT JOIN users u ON u.id=a.user_id ORDER BY a.id DESC LIMIT $1`,
      [Math.min(Number(req.query.limit) || 200, 1000)]);
    res.json(rows);
  }));

  api.use((_req, _res, next) => next(new AppError(404, 'Alamat API tidak ditemukan')));

  // ---------------- FRONTEND (PWA) ----------------
  const dist = process.env.CLIENT_DIST || path.resolve(__dirname, '../../client/dist');
  if (fs.existsSync(dist)) {
    app.use(express.static(dist, {
      setHeaders: (res, file) => { if (file.endsWith('sw.js') || file.endsWith('index.html')) res.setHeader('Cache-Control', 'no-cache'); },
    }));
    app.get(/^\/(?!api\/).*/, (_req, res) => res.sendFile(path.join(dist, 'index.html')));
  }

  // eslint-disable-next-line no-unused-vars
  app.use((err, _req, res, _next) => {
    if (err instanceof AppError) return res.status(err.status).json({ error: err.message, code: err.code });
    if (err.code === '23514') return res.status(409).json({ error: 'Data melanggar aturan (misalnya stok negatif)', code: 'CHECK' });
    if (err.code === '23505') return res.status(409).json({ error: 'Data sudah ada', code: 'DUPLIKAT' });
    if (err.type === 'entity.parse.failed') return res.status(400).json({ error: 'Format data tidak valid' });
    console.error(err);
    res.status(500).json({ error: 'Terjadi kesalahan di server' });
  });

  return app;
}
