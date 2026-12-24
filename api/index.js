// Vercel Function: seluruh API Express berjalan di sini (/api/*).
import { createApp } from '../server/src/app.js';
import { ensureReady } from '../server/src/bootstrap.js';

const app = createApp();
let ready;

export default async function handler(req, res) {
  try {
    ready ||= ensureReady();
    await ready;
  } catch (e) {
    ready = null;
    console.error('Setup database gagal:', e);
    res.statusCode = 503;
    res.setHeader('content-type', 'application/json');
    return res.end(JSON.stringify({ error: 'Database belum siap: ' + e.message }));
  }
  return app(req, res);
}
