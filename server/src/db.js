import pg from 'pg';

// NUMERIC -> number, BIGINT -> number (aman untuk nilai rupiah & jumlah warung)
pg.types.setTypeParser(1700, (v) => (v === null ? null : Number(v)));
pg.types.setTypeParser(20, (v) => (v === null ? null : Number(v)));

// Alamat database: DATABASE_URL (Neon/umum) atau POSTGRES_URL (integrasi Supabase di Vercel)
function dbConfig() {
  let url = process.env.DATABASE_URL || process.env.POSTGRES_URL || 'postgres://postgres@localhost:5432/warung';
  let ssl;
  // Database awan memakai SSL. Sertifikat pooler Supabase tidak dikenali driver pg secara bawaan,
  // jadi koneksi tetap terenkripsi tetapi tanpa verifikasi rantai sertifikat.
  if (/sslmode=|supabase|neon\.tech/.test(url)) {
    ssl = { rejectUnauthorized: false };
    url = url.replace(/([?&])sslmode=[^&]*&?/, '$1').replace(/([?&])supa=[^&]*&?/, '$1').replace(/[?&]$/, '');
  }
  return { connectionString: url, ssl };
}

export const pool = new pg.Pool({
  ...dbConfig(),
  max: process.env.VERCEL ? 3 : 10,
  idleTimeoutMillis: process.env.VERCEL ? 5000 : 30000,
  connectionTimeoutMillis: 10000,
});

export const APP_TZ = process.env.APP_TZ || 'Asia/Jakarta';

export const q = (text, params) => pool.query(text, params);

export async function tx(fn) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const result = await fn(client);
    await client.query('COMMIT');
    return result;
  } catch (e) {
    await client.query('ROLLBACK');
    throw e;
  } finally {
    client.release();
  }
}

export class AppError extends Error {
  constructor(status, message, code) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

/**
 * Satu-satunya pintu perubahan stok. Mengunci baris stok, menolak saldo negatif,
 * dan mencatat kartu stok (stock_movements).
 */
export async function applyMovement(client, { outletId, productId, type, refNo, qtyIn = 0, qtyOut = 0, userId, note, at }) {
  await client.query(
    `INSERT INTO outlet_products (outlet_id, product_id, stock) VALUES ($1,$2,0)
     ON CONFLICT (outlet_id, product_id) DO NOTHING`,
    [outletId, productId]
  );
  const { rows } = await client.query(
    `SELECT op.stock, p.name FROM outlet_products op JOIN products p ON p.id = op.product_id
     WHERE op.outlet_id=$1 AND op.product_id=$2 FOR UPDATE OF op`,
    [outletId, productId]
  );
  const current = rows[0].stock;
  const next = current + qtyIn - qtyOut;
  if (next < 0) {
    throw new AppError(409, `Stok "${rows[0].name}" tidak cukup (tersisa ${current}, butuh ${qtyOut - qtyIn})`, 'STOK_KURANG');
  }
  await client.query(
    `UPDATE outlet_products SET stock=$3, updated_at=now() WHERE outlet_id=$1 AND product_id=$2`,
    [outletId, productId, next]
  );
  await client.query(
    `INSERT INTO stock_movements (outlet_id, product_id, movement_type, ref_no, qty_in, qty_out, balance_after, note, user_id, created_at)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9, COALESCE($10, now()))`,
    [outletId, productId, type, refNo, qtyIn, qtyOut, next, note || null, userId, at || null]
  );
  return next;
}

export async function audit(clientOrNull, req, action, entity, entityId, detail) {
  const runner = clientOrNull || pool;
  await runner.query(
    `INSERT INTO audit_logs (user_id, outlet_id, action, entity, entity_id, detail, ip) VALUES ($1,$2,$3,$4,$5,$6,$7)`,
    [req.user?.id || null, detail?.outlet_id || req.user?.outlet_id || null, action, entity || null,
     entityId != null ? String(entityId) : null, detail ? JSON.stringify(detail) : null, req.ip || null]
  );
}

export function refNo(prefix) {
  const d = new Date();
  const p = (n) => String(n).padStart(2, '0');
  return `${prefix}-${String(d.getFullYear()).slice(2)}${p(d.getMonth() + 1)}${p(d.getDate())}-${Math.random().toString(36).slice(2, 7).toUpperCase()}`;
}
