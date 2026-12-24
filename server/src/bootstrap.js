// Setup otomatis saat fungsi pertama kali jalan: buat tabel, lalu bila database kosong
// buat akun admin pusat (dari ADMIN_PASSWORD, atau lewat halaman setup dengan kode sekali pakai)
// dan, bila SEED_DEMO != 0, outlet + barang contoh.
import bcrypt from 'bcryptjs';
import crypto from 'node:crypto';
import { setSecret } from './auth.js';
import { pool, applyMovement } from './db.js';
import { migrate } from './migrate.js';
import { DEMO_OUTLETS, DEMO_PRODUCTS } from './demo-data.js';

const ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; // tanpa huruf/angka yang mirip (O/0, I/1)
export function newSetupCode() {
  const b = crypto.randomBytes(8);
  const s = [...b].map((x) => ALPHABET[x % ALPHABET.length]).join('');
  return `${s.slice(0, 4)}-${s.slice(4)}`;
}

/** Buat akun admin pusat pertama + (bila SEED_DEMO != 0) outlet dan barang contoh. Dipanggil di dalam transaksi. */
export async function createAdmin(c, { password, fullName }) {
  const adminId = (await c.query(
    `INSERT INTO users (username, full_name, password_hash, role, can_adjust) VALUES ('admin',$2,$1,'ADMIN_PUSAT',true) RETURNING id`,
    [await bcrypt.hash(password, 10), fullName || 'Admin Pusat'])).rows[0].id;
  if (process.env.SEED_DEMO !== '0') {
    const outlets = [];
    for (const [code, name, addr] of DEMO_OUTLETS)
      outlets.push((await c.query('INSERT INTO outlets (code,name,address) VALUES ($1,$2,$3) RETURNING id', [code, name, addr])).rows[0].id);
    for (const [code, name, cat, unit, buy, sell, min] of DEMO_PRODUCTS) {
      const pid = (await c.query(`INSERT INTO products (code,name,category,unit,purchase_price,selling_price,min_stock) VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING id`,
        [code, name, cat, unit, buy, sell, min])).rows[0].id;
      for (const [i, oid] of outlets.entries()) {
        await applyMovement(c, { outletId: oid, productId: pid, type: 'STOK_AWAL', refNo: 'STOK-AWAL', qtyIn: [40, 25, 12][i] + (pid % 7) * 3, userId: adminId, note: 'Stok awal contoh' });
      }
    }
  }
  await c.query(`INSERT INTO audit_logs (user_id, action, entity, detail) VALUES ($1,'SETUP_AWAL','system',$2)`, [adminId, JSON.stringify({ demo: process.env.SEED_DEMO !== '0' })]);
  await c.query(`DELETE FROM app_settings WHERE key IN ('setup_code','setup_fails')`);
  return adminId;
}

export async function ensureReady() {
  const c = await pool.connect();
  try {
    // Satu transaksi + kunci per-transaksi: aman di pooler mode transaksi (Supabase/Neon)
    await c.query('BEGIN');
    await c.query('SELECT pg_advisory_xact_lock(7203391)'); // cegah dua fungsi menyiapkan bersamaan
    // Pengaman: jangan pernah memasang tabel di database milik aplikasi lain
    const hasSchema = (await c.query(`SELECT to_regclass('public.app_settings') IS NOT NULL AS ok`)).rows[0].ok;
    if (!hasSchema) {
      const other = (await c.query(
        `SELECT string_agg(tablename, ', ' ORDER BY tablename) AS t, COUNT(*)::int AS n FROM pg_tables WHERE schemaname = 'public'`)).rows[0];
      if (other.n > 0) {
        throw new Error(`Database ini sudah berisi ${other.n} tabel aplikasi lain (${other.t.slice(0, 120)}). ` +
          'Sambungkan proyek Vercel ke database Supabase khusus Warung Madura.');
      }
      await migrate(c);
    }
    await c.query(`INSERT INTO app_settings (key, value) VALUES ('jwt_secret', $1) ON CONFLICT (key) DO NOTHING`, [crypto.randomBytes(48).toString('base64url')]);
    setSecret((await c.query(`SELECT value FROM app_settings WHERE key='jwt_secret'`)).rows[0].value);
    const users = (await c.query('SELECT COUNT(*)::int n FROM users')).rows[0].n;
    if (users > 0) { await c.query('COMMIT'); return; }
    const pass = process.env.ADMIN_PASSWORD;
    if (pass && pass.length >= 8) {
      await createAdmin(c, { password: pass, fullName: 'Admin Pusat' });
    } else {
      // Belum ada admin dan ADMIN_PASSWORD tidak diisi: siapkan kode setup sekali pakai.
      // Pemilik membuat akun admin sendiri lewat halaman login (kata sandi tidak pernah lewat pihak lain).
      await c.query(`INSERT INTO app_settings (key, value) VALUES ('setup_code', $1) ON CONFLICT (key) DO NOTHING`, [newSetupCode()]);
    }
    await c.query('COMMIT');
  } catch (e) {
    await c.query('ROLLBACK').catch(() => {});
    throw e;
  } finally {
    c.release();
  }
}
