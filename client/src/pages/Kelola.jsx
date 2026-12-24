import { useState } from 'react';
import { useApp } from '../App.jsx';
import { api } from '../api.js';
import { setMeta } from '../localdb.js';
import { ROLE_LABEL, tanggalJam } from '../format.js';
import { Tabs, NeedOnline, useLoad, Modal, Field, Notice, useToast } from '../ui.jsx';

export default function Kelola() {
  const [tab, setTab] = useState('outlet');
  return (
    <NeedOnline>
      <div className="page-head"><h1>Kelola</h1><Tabs tabs={[['outlet', 'Outlet'], ['user', 'Pengguna'], ['audit', 'Catatan Aktivitas']]} value={tab} onChange={setTab} /></div>
      {tab === 'outlet' && <Outlets />}
      {tab === 'user' && <Users />}
      {tab === 'audit' && <Audit />}
    </NeedOnline>
  );
}

function Outlets() {
  const [toast, show] = useToast();
  const { data, reload } = useLoad(() => api('/outlets'), []);
  const [edit, setEdit] = useState(null);
  const [err, setErr] = useState('');
  const save = async (e) => {
    e.preventDefault(); setErr('');
    try {
      if (edit.id) await api(`/outlets/${edit.id}`, { method: 'PUT', body: edit });
      else await api('/outlets', { method: 'POST', body: edit });
      setEdit(null); show('Outlet tersimpan');
      const o = await api('/outlets'); await setMeta('outlets', o); reload();
    } catch (ex) { setErr(ex.message); }
  };
  return (
    <div className="card">
      {toast}
      <div className="row between"><h2>Daftar Outlet</h2><button className="btn primary" onClick={() => setEdit({ code: '', name: '', address: '', is_active: true })}>+ Tambah Outlet</button></div>
      <p className="muted small">Muat ulang aplikasi setelah menambah outlet agar muncul di pilihan outlet.</p>
      <div className="table-wrap"><table>
        <thead><tr><th>Kode</th><th>Nama</th><th>Alamat</th><th>Status</th><th /></tr></thead>
        <tbody>{(data || []).map((o) => (
          <tr key={o.id}><td className="mono">{o.code}</td><td>{o.name}</td><td>{o.address}</td>
            <td>{o.is_active ? <span className="pill green">Aktif</span> : <span className="pill">Nonaktif</span>}</td>
            <td><button className="btn small" onClick={() => setEdit({ ...o })}>Ubah</button></td></tr>
        ))}</tbody>
      </table></div>
      {edit && (
        <Modal title={edit.id ? 'Ubah Outlet' : 'Tambah Outlet'} onClose={() => setEdit(null)}>
          <form onSubmit={save}>
            <Field label="Kode outlet"><input value={edit.code} disabled={!!edit.id} onChange={(e) => setEdit({ ...edit, code: e.target.value })} required /></Field>
            <Field label="Nama outlet"><input value={edit.name} onChange={(e) => setEdit({ ...edit, name: e.target.value })} required /></Field>
            <Field label="Alamat"><input value={edit.address || ''} onChange={(e) => setEdit({ ...edit, address: e.target.value })} /></Field>
            <label className="check"><input type="checkbox" checked={edit.is_active} onChange={(e) => setEdit({ ...edit, is_active: e.target.checked })} /> Outlet aktif</label>
            {err && <Notice kind="err">{err}</Notice>}
            <button className="btn primary big">Simpan</button>
          </form>
        </Modal>
      )}
    </div>
  );
}

function Users() {
  const { outlets } = useApp();
  const [toast, show] = useToast();
  const { data, reload } = useLoad(() => api('/users'), []);
  const [edit, setEdit] = useState(null);
  const [err, setErr] = useState('');
  const save = async (e) => {
    e.preventDefault(); setErr('');
    const body = { ...edit, outlet_id: edit.role === 'ADMIN_PUSAT' ? null : Number(edit.outlet_id) || null };
    if (!body.password) delete body.password;
    try {
      if (edit.id) await api(`/users/${edit.id}`, { method: 'PUT', body });
      else await api('/users', { method: 'POST', body });
      setEdit(null); show('Pengguna tersimpan'); reload();
    } catch (ex) { setErr(ex.message); }
  };
  return (
    <div className="card">
      {toast}
      <div className="row between"><h2>Pengguna</h2><button className="btn primary" onClick={() => setEdit({ username: '', full_name: '', password: '', role: 'KASIR', outlet_id: outlets[0]?.id, can_adjust: false, is_active: true })}>+ Tambah Pengguna</button></div>
      <div className="table-wrap"><table>
        <thead><tr><th>Nama Pengguna</th><th>Nama Lengkap</th><th>Peran</th><th>Outlet</th><th>Izin Koreksi</th><th>Status</th><th /></tr></thead>
        <tbody>{(data || []).map((u) => (
          <tr key={u.id}><td className="mono">{u.username}</td><td>{u.full_name}</td><td>{ROLE_LABEL[u.role]}</td><td>{u.outlet_name || 'Semua'}</td>
            <td>{u.role === 'ADMIN_OUTLET' ? (u.can_adjust ? 'Ya' : 'Tidak') : u.role === 'ADMIN_PUSAT' ? 'Ya' : '-'}</td>
            <td>{u.is_active ? <span className="pill green">Aktif</span> : <span className="pill">Nonaktif</span>}</td>
            <td><button className="btn small" onClick={() => setEdit({ ...u, password: '' })}>Ubah</button></td></tr>
        ))}</tbody>
      </table></div>
      {edit && (
        <Modal title={edit.id ? 'Ubah Pengguna' : 'Tambah Pengguna'} onClose={() => setEdit(null)}>
          <form onSubmit={save}>
            <Field label="Nama pengguna (untuk masuk)"><input value={edit.username} disabled={!!edit.id} onChange={(e) => setEdit({ ...edit, username: e.target.value })} required /></Field>
            <Field label="Nama lengkap"><input value={edit.full_name} onChange={(e) => setEdit({ ...edit, full_name: e.target.value })} required /></Field>
            <Field label={edit.id ? 'Kata sandi baru (kosongkan jika tidak diganti)' : 'Kata sandi (min. 6 karakter)'}><input type="password" value={edit.password} onChange={(e) => setEdit({ ...edit, password: e.target.value })} required={!edit.id} /></Field>
            <Field label="Peran"><select value={edit.role} onChange={(e) => setEdit({ ...edit, role: e.target.value })}>{Object.entries(ROLE_LABEL).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></Field>
            {edit.role !== 'ADMIN_PUSAT' && <Field label="Outlet"><select value={edit.outlet_id || ''} onChange={(e) => setEdit({ ...edit, outlet_id: e.target.value })}>{outlets.map((o) => <option key={o.id} value={o.id}>{o.name}</option>)}</select></Field>}
            {edit.role === 'ADMIN_OUTLET' && <label className="check"><input type="checkbox" checked={edit.can_adjust} onChange={(e) => setEdit({ ...edit, can_adjust: e.target.checked })} /> Boleh koreksi stok</label>}
            <label className="check"><input type="checkbox" checked={edit.is_active} onChange={(e) => setEdit({ ...edit, is_active: e.target.checked })} /> Pengguna aktif</label>
            {err && <Notice kind="err">{err}</Notice>}
            <button className="btn primary big">Simpan</button>
          </form>
        </Modal>
      )}
    </div>
  );
}

const ACTION_LABEL = {
  LOGIN: 'Masuk', PENJUALAN: 'Penjualan', BARANG_MASUK: 'Barang masuk', KOREKSI_STOK: 'Koreksi stok', PRODUK_TAMBAH: 'Tambah produk', PRODUK_UBAH: 'Ubah produk',
  HARGA_OUTLET_UBAH: 'Ubah harga outlet', TRANSFER_DRAFT: 'Buat transfer', TRANSFER_KIRIM: 'Kirim transfer', TRANSFER_PERJALANAN: 'Transfer dalam perjalanan',
  TRANSFER_TERIMA: 'Terima transfer', TRANSFER_BATAL: 'Batal transfer', PENGGUNA_TAMBAH: 'Tambah pengguna', PENGGUNA_UBAH: 'Ubah pengguna', OUTLET_TAMBAH: 'Tambah outlet', OUTLET_UBAH: 'Ubah outlet',
};

function Audit() {
  const { data } = useLoad(() => api('/audit?limit=300'), []);
  return (
    <div className="card">
      <h2>Catatan Aktivitas</h2>
      <p className="muted small">Semua perubahan data tercatat otomatis dan tidak bisa diubah dari aplikasi.</p>
      <div className="table-wrap"><table>
        <thead><tr><th>Waktu</th><th>Pengguna</th><th>Aktivitas</th><th>Rujukan</th></tr></thead>
        <tbody>{(data || []).map((a) => (
          <tr key={a.id}><td>{tanggalJam(a.created_at)}</td><td>{a.full_name || '-'}</td><td>{ACTION_LABEL[a.action] || a.action}</td>
            <td className="mono small">{a.detail?.sale_no || a.detail?.transfer_no || a.entity_id}</td></tr>
        ))}</tbody>
      </table></div>
    </div>
  );
}
