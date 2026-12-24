import { useState } from 'react';

export default function Login({ onLogin }) {
  const [username, setU] = useState('');
  const [password, setP] = useState('');
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const submit = async (e) => {
    e.preventDefault();
    setBusy(true); setErr('');
    try { await onLogin(username.trim(), password); }
    catch (ex) { setErr(ex.code === 'OFFLINE' ? 'Masuk pertama kali butuh internet. Setelah itu kasir bisa dipakai tanpa internet.' : ex.message); }
    finally { setBusy(false); }
  };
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
