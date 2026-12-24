import { useEffect, useState } from 'react';
import { api } from '../api.js';

export default function Login({ onLogin }) {
  const [username, setU] = useState('');
  const [password, setP] = useState('');
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const [setup, setSetup] = useState(false);
  const [code, setCode] = useState('');
  const [fullName, setFullName] = useState('');
  const [password2, setP2] = useState('');

  useEffect(() => { api('/setup/status').then((r) => setSetup(!!r.needsSetup)).catch(() => {}); }, []);

  const submit = async (e) => {
    e.preventDefault();
    setBusy(true); setErr('');
    try { await onLogin(username.trim(), password); }
    catch (ex) { setErr(ex.code === 'OFFLINE' ? 'Masuk pertama kali butuh internet. Setelah itu kasir bisa dipakai tanpa internet.' : ex.message); }
    finally { setBusy(false); }
  };

  const submitSetup = async (e) => {
    e.preventDefault();
    setErr('');
    if (password.length < 8) return setErr('Kata sandi minimal 8 karakter');
    if (password !== password2) return setErr('Kedua kata sandi tidak sama');
    setBusy(true);
    try {
      await api('/setup', { method: 'POST', body: { code, password, full_name: fullName } });
      await onLogin('admin', password);
    } catch (ex) {
      if (ex.status === 409) setSetup(false);
      setErr(ex.code === 'OFFLINE' ? 'Butuh internet untuk membuat akun admin.' : ex.message);
    } finally { setBusy(false); }
  };

  if (setup) {
    return (
      <div className="login-wrap">
        <form className="login card" onSubmit={submitSetup}>
          <div className="brand big">WARUNG<br /><b>MADURA POS</b></div>
          <h2 className="center">Buat akun admin pertama</h2>
          <p className="muted">Belum ada akun di aplikasi ini. Masukkan kode setup, lalu buat kata sandi untuk akun <b>admin</b>.</p>
          <label className="field"><span>Kode setup</span>
            <input autoFocus value={code} onChange={(e) => setCode(e.target.value.toUpperCase())} placeholder="XXXX-XXXX" autoCapitalize="characters" autoComplete="off" name="setup_code" required />
          </label>
          <label className="field"><span>Nama Anda</span>
            <input value={fullName} onChange={(e) => setFullName(e.target.value)} placeholder="Admin Pusat" name="full_name" />
          </label>
          <label className="field"><span>Kata sandi baru (min. 8 karakter)</span>
            <input type="password" value={password} onChange={(e) => setP(e.target.value)} autoComplete="new-password" name="new_password" required />
          </label>
          <label className="field"><span>Ulangi kata sandi</span>
            <input type="password" value={password2} onChange={(e) => setP2(e.target.value)} autoComplete="new-password" name="new_password2" required />
          </label>
          {err && <div className="notice err">{err}</div>}
          <button className="btn primary big" disabled={busy}>{busy ? 'Memproses…' : 'BUAT AKUN ADMIN'}</button>
          <p className="muted small center">Nama pengguna untuk masuk: <b>admin</b></p>
        </form>
      </div>
    );
  }

  return (
    <div className="login-wrap">
      <form className="login card" onSubmit={submit}>
        <div className="brand big">WARUNG<br /><b>MADURA POS</b></div>
        <p className="muted">Kasir & stok barang untuk semua outlet</p>
        <label className="field"><span>Nama pengguna</span>
          <input autoFocus value={username} onChange={(e) => setU(e.target.value)} autoCapitalize="none" name="username" required />
        </label>
        <label className="field"><span>Kata sandi</span>
          <input type="password" value={password} onChange={(e) => setP(e.target.value)} name="password" required />
        </label>
        {err && <div className="notice err">{err}</div>}
        <button className="btn primary big" disabled={busy}>{busy ? 'Memproses…' : 'MASUK'}</button>
      </form>
    </div>
  );
}
