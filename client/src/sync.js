// Mesin sinkronisasi: memantau koneksi, mengirim antrean transaksi, memperbarui katalog lokal.
import { api } from './api.js';
import { getUnsyncedSales, updateSale, saveCatalog, purgeSynced, getSalesByStatus } from './localdb.js';

const state = { online: navigator.onLine, syncing: false, pending: 0, rejected: 0, lastSync: null, lastError: null };
const listeners = new Set();
if (typeof window !== 'undefined') window.__wmposSync = state; // bantuan diagnosa (lihat di konsol peramban)
const emit = () => listeners.forEach((fn) => fn({ ...state }));

export const subscribe = (fn) => { listeners.add(fn); fn({ ...state }); return () => listeners.delete(fn); };
export const getState = () => ({ ...state });

/** ONLINE | OFFLINE | SYNCING | PENDING */
export function statusLabel(s) {
  if (!s.online) return 'OFFLINE';
  if (s.syncing) return 'SYNCING';
  if (s.pending > 0 || s.rejected > 0) return 'PENDING';
  return 'ONLINE';
}

async function refreshCounts() {
  state.pending = (await getUnsyncedSales()).length;
  state.rejected = (await getSalesByStatus('DITOLAK')).length;
}

async function checkServer() {
  if (!navigator.onLine) return false;
  try { await api('/health', { timeout: 5000 }); return true; } catch { return false; }
}

let running = null;
let catalogOutlet = null;
export const setCatalogOutlet = (id) => { catalogOutlet = id; };

/**
 * Kirim antrean ke server. Transaksi lokal HANYA ditandai SYNCED setelah server
 * membalas OK/DUPLIKAT untuk UUID tersebut. Gagal jaringan = tetap PENDING.
 */
export function syncNow() {
  if (running) return running;
  running = (async () => {
    try {
      await refreshCounts();
      state.online = await checkServer();
      if (!state.online) return;
      state.syncing = true; state.lastError = null; emit();
      const queue = await getUnsyncedSales();
      for (let i = 0; i < queue.length; i += 20) {
        const batch = queue.slice(i, i + 20);
        const payload = batch.map(({ sync_status, sync_message, attempts, outlet_name, cashier, ...s }) => s);
        const { results } = await api('/sync/sales', { method: 'POST', body: { sales: payload }, timeout: 30000 });
        for (const r of results) {
          const s = batch.find((b) => b.id === r.id);
          if (!s) continue;
          if (r.status === 'OK' || r.status === 'DUPLIKAT') {
            await updateSale(r.id, { sync_status: 'SYNCED', synced_at: new Date().toISOString(), sync_message: null });
          } else if (r.status === 'DITOLAK') {
            await updateSale(r.id, { sync_status: 'DITOLAK', sync_message: r.message, attempts: (s.attempts || 0) + 1 });
          } else {
            await updateSale(r.id, { sync_message: r.message, attempts: (s.attempts || 0) + 1 });
          }
        }
      }
      if (catalogOutlet) await refreshCatalog(catalogOutlet);
      await purgeSynced(14);
      state.lastSync = new Date().toISOString();
    } catch (e) {
      state.lastError = e.message;
      if (e.code === 'OFFLINE') state.online = false;
    } finally {
      state.syncing = false;
      await refreshCounts();
      emit();
      running = null;
    }
  })();
  return running;
}

export async function refreshCatalog(outletId) {
  const products = await api(`/products?outlet_id=${outletId}`);
  await saveCatalog(outletId, products);
  return products;
}

/** Kirim ulang transaksi yang ditolak (misalnya setelah admin menambah stok). */
export async function retryRejected(id) {
  await updateSale(id, { sync_status: 'PENDING', sync_message: null });
  return syncNow();
}

let started = false;
export function startSync() {
  if (started) return;
  started = true;
  window.addEventListener('online', () => { state.online = true; emit(); syncNow(); });
  window.addEventListener('offline', () => { state.online = false; emit(); });
  document.addEventListener('visibilitychange', () => { if (!document.hidden) syncNow(); });
  setInterval(syncNow, 15000);
  syncNow();
}

export async function notifyLocalChange() {
  await refreshCounts();
  emit();
  syncNow();
}
