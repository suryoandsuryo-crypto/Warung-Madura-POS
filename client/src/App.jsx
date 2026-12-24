import { createContext, useContext, useEffect, useState, useCallback } from 'react';
import { BrowserRouter, Routes, Route, NavLink, Navigate } from 'react-router-dom';
import { api, setToken } from './api.js';
import { getMeta, setMeta, clearSessionData, getUnsyncedSales, getDeviceId } from './localdb.js';
import { startSync, subscribe, statusLabel, syncNow, setCatalogOutlet, refreshCatalog } from './sync.js';
import { ROLE_LABEL } from './format.js';
import Login from './pages/Login.jsx';
import Dashboard from './pages/Dashboard.jsx';
import Kasir from './pages/Kasir.jsx';
import Inventory from './pages/Inventory.jsx';
import KartuStok from './pages/KartuStok.jsx';
import Laporan from './pages/Laporan.jsx';
import Kelola from './pages/Kelola.jsx';

const Ctx = createContext(null);
export const useApp = () => useContext(Ctx);

export function useSyncState() {
  const [s, set] = useState(null);
  useEffect(() => subscribe(set), []);
  return s;
}

export function StatusBadge({ big }) {
  const s = useSyncState();
  if (!s) return null;
  const label = statusLabel(s);
  const text = { ONLINE: 'ONLINE', OFFLINE: 'OFFLINE', SYNCING: 'SYNCING', PENDING: 'PENDING' }[label];
  return (
    <button className={`status status-${label.toLowerCase()} ${big ? 'big' : ''}`} onClick={() => syncNow()} title="Ketuk untuk sinkron sekarang" data-testid={big ? 'status-big' : 'status'}>
      <span className="dot" /> {text}
      {s.pending > 0 && <span className="count" data-testid={big ? undefined : 'pending-count'}>{s.pending} antre</span>}
      {s.rejected > 0 && <span className="count warn">{s.rejected} ditolak</span>}
    </button>
  );
}

function Shell({ children }) {
  const { user, logout, outlets, outletId, setOutletId } = useApp();
  const isPusat = user.role === 'ADMIN_PUSAT';
  const menu = [
    ['/', 'Dashboard', '🏠'],
    ['/kasir', 'Kasir', '🛒'],
    ['/inventory', 'Inventory', '📦'],
    ['/kartu-stok', 'Kartu Stok', '📋'],
    ...(user.role !== 'KASIR' ? [['/laporan', 'Laporan', '📊']] : []),
    ...(isPusat ? [['/kelola', 'Kelola', '⚙️']] : []),
  ];
  return (
    <div className="shell">
      <aside className="sidebar">
        <div className="brand">WARUNG<br /><b>MADURA POS</b></div>
        <nav>
          {menu.map(([to, label, icon]) => (
            <NavLink key={to} to={to} end={to === '/'} className={({ isActive }) => (isActive ? 'active' : '')}>
              <span className="ico">{icon}</span><span>{label}</span>
            </NavLink>
          ))}
        </nav>
      </aside>
      <div className="main">
        <header className="topbar">
          <div className="who">
            <b>{user.full_name}</b>
            <small>{ROLE_LABEL[user.role]}{!isPusat && ` · ${user.outlet_name}`}</small>
          </div>
          {isPusat && (
            <select className="outlet-select" value={outletId ?? 'all'} onChange={(e) => setOutletId(e.target.value === 'all' ? null : Number(e.target.value))} data-testid="outlet-select">
              <option value="all">Semua Outlet</option>
              {outlets.map((o) => <option key={o.id} value={o.id}>{o.code} – {o.name}</option>)}
            </select>
          )}
          <StatusBadge />
          <button className="btn ghost small" onClick={logout}>Keluar</button>
        </header>
        <main className="content">{children}</main>
      </div>
      <nav className="bottomnav">
        {menu.map(([to, label, icon]) => (
          <NavLink key={to} to={to} end={to === '/'} className={({ isActive }) => (isActive ? 'active' : '')}>
            <span className="ico">{icon}</span><span>{label}</span>
          </NavLink>
        ))}
      </nav>
    </div>
  );
}

export default function App() {
  const [session, setSession] = useState(undefined); // undefined = memuat
  const [outlets, setOutlets] = useState([]);
  const [outletId, setOutletIdState] = useState(null);

  // Muat sesi perangkat yang sudah diotorisasi dari IndexedDB (berfungsi saat offline)
  useEffect(() => {
    (async () => {
      const s = await getMeta('session');
      if (s) {
        setToken(s.token);
        setOutlets((await getMeta('outlets')) || []);
        const saved = await getMeta('selectedOutlet');
        setOutletIdState(s.user.role === 'ADMIN_PUSAT' ? (saved ?? null) : s.user.outlet_id);
        startSync();
        api('/auth/me').catch((e) => { if (e.status === 401) doLogout(true); });
        api('/outlets').then(async (o) => { setOutlets(o); await setMeta('outlets', o); }).catch(() => {});
      }
      setSession(s || null);
    })();
  }, []);

  useEffect(() => { if (outletId) setCatalogOutlet(outletId); }, [outletId]);

  const setOutletId = useCallback(async (id) => {
    setOutletIdState(id);
    await setMeta('selectedOutlet', id);
    if (id) refreshCatalog(id).catch(() => {});
  }, []);

  const login = async (username, password) => {
    const deviceId = await getDeviceId();
    const r = await api('/auth/login', { method: 'POST', body: { username, password, device_id: deviceId } });
    setToken(r.token);
    await setMeta('session', r);
    const o = await api('/outlets');
    await setMeta('outlets', o);
    setOutlets(o);
    const oid = r.user.role === 'ADMIN_PUSAT' ? (o[0]?.id ?? null) : r.user.outlet_id;
    setOutletIdState(oid);
    await setMeta('selectedOutlet', oid);
    if (oid) await refreshCatalog(oid);
    setSession(r);
    startSync();
  };

  const doLogout = async (force) => {
    if (!force) {
      const pending = await getUnsyncedSales();
      if (pending.length) {
        alert(`Masih ada ${pending.length} transaksi yang belum terkirim ke pusat.\nSambungkan internet dan tunggu sampai status ONLINE sebelum keluar.`);
        return;
      }
      if (!confirm('Keluar dari aplikasi? Perangkat ini harus masuk lagi saat ada internet.')) return;
    }
    await clearSessionData();
    setToken(null);
    setSession(null);
  };

  if (session === undefined) return <div className="loading">Memuat…</div>;
  if (!session) return <Login onLogin={login} />;

  const user = { ...session.user };
  const outlet = outletId ? outlets.find((o) => o.id === outletId) || (user.outlet_id === outletId ? { id: outletId, name: user.outlet_name, code: user.outlet_code } : null) : null;

  return (
    <Ctx.Provider value={{ user, outlets, outletId, outlet, setOutletId, logout: () => doLogout(false) }}>
      <BrowserRouter>
        <Shell>
          <Routes>
            <Route path="/" element={<Dashboard />} />
            <Route path="/kasir" element={<Kasir />} />
            <Route path="/inventory" element={<Inventory />} />
            <Route path="/kartu-stok" element={<KartuStok />} />
            {user.role !== 'KASIR' && <Route path="/laporan" element={<Laporan />} />}
            {user.role === 'ADMIN_PUSAT' && <Route path="/kelola" element={<Kelola />} />}
            <Route path="*" element={<Navigate to="/" replace />} />
          </Routes>
        </Shell>
      </BrowserRouter>
    </Ctx.Provider>
  );
}
