import jwt from 'jsonwebtoken';
import { AppError } from './db.js';

// Kunci tanda masuk: dari JWT_SECRET bila diisi, selain itu dibuat acak sekali dan disimpan di database (bootstrap.js)
let SECRET = process.env.JWT_SECRET && process.env.JWT_SECRET.length >= 16 ? process.env.JWT_SECRET : null;
export const setSecret = (s) => { if (!SECRET) SECRET = s; };
const secret = () => { if (!SECRET) throw new AppError(503, 'Server belum siap'); return SECRET; };
// Sesi perangkat kasir berlaku lama agar tetap bisa beroperasi saat offline
const TTL = process.env.SESSION_TTL || '30d';

export function signToken(user) {
  return jwt.sign(
    { id: user.id, username: user.username, full_name: user.full_name, role: user.role, outlet_id: user.outlet_id, can_adjust: user.can_adjust },
    secret(),
    { expiresIn: TTL }
  );
}

export function authRequired(req, _res, next) {
  const h = req.headers.authorization || '';
  const token = h.startsWith('Bearer ') ? h.slice(7) : null;
  if (!token) return next(new AppError(401, 'Silakan masuk terlebih dahulu'));
  try {
    req.user = jwt.verify(token, secret());
    next();
  } catch {
    next(new AppError(401, 'Sesi berakhir, silakan masuk lagi'));
  }
}

export const roles = (...allowed) => (req, _res, next) =>
  allowed.includes(req.user.role) ? next() : next(new AppError(403, 'Anda tidak punya akses untuk fitur ini'));

/**
 * Perlindungan data antar-outlet.
 * Admin pusat: boleh outlet mana saja (null = semua outlet).
 * Admin outlet & kasir: selalu dipaksa ke outlet miliknya; meminta outlet lain = ditolak.
 */
export function scopeOutlet(req, requested, { allowAll = true } = {}) {
  const want = requested === undefined || requested === null || requested === '' || requested === 'all' ? null : Number(requested);
  if (req.user.role === 'ADMIN_PUSAT') {
    if (want === null && !allowAll) throw new AppError(400, 'Pilih outlet terlebih dahulu');
    return want;
  }
  if (want !== null && want !== req.user.outlet_id) throw new AppError(403, 'Anda hanya boleh mengakses outlet sendiri');
  return req.user.outlet_id;
}
