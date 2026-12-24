import { useEffect, useState, useCallback } from 'react';
import { useSyncState } from './App.jsx';

export function Modal({ title, onClose, children, wide }) {
  useEffect(() => {
    const h = (e) => e.key === 'Escape' && onClose?.();
    window.addEventListener('keydown', h);
    return () => window.removeEventListener('keydown', h);
  }, [onClose]);
  return (
    <div className="modal-bg" onMouseDown={(e) => e.target === e.currentTarget && onClose?.()}>
      <div className={`modal ${wide ? 'wide' : ''}`} role="dialog" aria-label={title}>
        <div className="modal-head">
          <h3>{title}</h3>
          {onClose && <button className="btn ghost small" onClick={onClose} aria-label="Tutup">✕</button>}
        </div>
        {children}
      </div>
    </div>
  );
}

export function Tabs({ tabs, value, onChange }) {
  return (
    <div className="tabs">
      {tabs.map(([k, label]) => (
        <button key={k} className={value === k ? 'active' : ''} onClick={() => onChange(k)}>{label}</button>
      ))}
    </div>
  );
}

export function Field({ label, children, hint }) {
  return (
    <label className="field">
      <span>{label}</span>
      {children}
      {hint && <small>{hint}</small>}
    </label>
  );
}

export function Notice({ kind = 'info', children }) {
  return <div className={`notice ${kind}`}>{children}</div>;
}

export function NeedOnline({ children }) {
  const s = useSyncState();
  if (s && !s.online) return <Notice kind="warn">Halaman ini butuh internet. Kasir tetap bisa dipakai saat offline.</Notice>;
  return children;
}

export function NeedOutlet({ outlet, children }) {
  if (!outlet) return <Notice kind="warn">Pilih satu outlet dulu di bagian atas layar.</Notice>;
  return children;
}

/** Ambil data dari API, dengan muat ulang otomatis bila parameter berubah. */
export function useLoad(fn, deps) {
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);
  const [loading, setLoading] = useState(true);
  const reload = useCallback(async () => {
    setLoading(true); setError(null);
    try { setData(await fn()); } catch (e) { setError(e.message); } finally { setLoading(false); }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps);
  useEffect(() => { reload(); }, [reload]);
  return { data, error, loading, reload, setData };
}

export function StockPill({ stock, min }) {
  if (stock <= 0) return <span className="pill red">Habis</span>;
  if (stock <= min) return <span className="pill yellow">Menipis</span>;
  return <span className="pill green">Aman</span>;
}

export function Toast({ msg, kind = 'ok', onDone }) {
  useEffect(() => { const t = setTimeout(onDone, 3000); return () => clearTimeout(t); }, [msg, onDone]);
  if (!msg) return null;
  return <div className={`toast ${kind}`}>{msg}</div>;
}

export function useToast() {
  const [t, setT] = useState(null);
  const show = useCallback((msg, kind = 'ok') => setT({ msg, kind, k: Date.now() }), []);
  const el = t ? <Toast key={t.k} msg={t.msg} kind={t.kind} onDone={() => setT(null)} /> : null;
  return [el, show];
}

export function ProductSelect({ products, value, onChange, testid }) {
  return (
    <select value={value || ''} onChange={(e) => onChange(Number(e.target.value) || null)} data-testid={testid}>
      <option value="">— Pilih barang —</option>
      {products.map((p) => <option key={p.id} value={p.id}>{p.name} ({p.code})</option>)}
    </select>
  );
}
