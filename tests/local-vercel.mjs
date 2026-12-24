// Peniru routing Vercel untuk uji lokal: /api/* → api/index.js, lainnya → dist (fallback index.html)
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import handler from '../api/index.js';

const DIST = new URL('../dist/', import.meta.url).pathname;
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.png': 'image/png', '.webmanifest': 'application/manifest+json', '.json': 'application/json', '.svg': 'image/svg+xml' };
http.createServer((req, res) => {
  const url = new URL(req.url, 'http://x');
  if (url.pathname.startsWith('/api/')) return handler(req, res);
  let f = path.join(DIST, decodeURIComponent(url.pathname));
  if (!f.startsWith(DIST) || !fs.existsSync(f) || fs.statSync(f).isDirectory()) f = path.join(DIST, 'index.html');
  if (/sw\.js$|index\.html$/.test(f)) res.setHeader('Cache-Control', 'no-cache');
  res.setHeader('content-type', TYPES[path.extname(f)] || 'application/octet-stream');
  res.end(fs.readFileSync(f));
}).listen(process.env.PORT || 3000, () => console.log('lokal ala Vercel di http://localhost:' + (process.env.PORT || 3000)));
