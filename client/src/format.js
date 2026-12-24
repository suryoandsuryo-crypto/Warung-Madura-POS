export const rupiah = (n) => 'Rp ' + Math.round(Number(n) || 0).toLocaleString('id-ID');
export const angka = (n) => (Number(n) || 0).toLocaleString('id-ID');
export const tanggal = (d) => new Date(d).toLocaleDateString('id-ID', { day: '2-digit', month: 'short', year: 'numeric' });
export const tanggalJam = (d) => new Date(d).toLocaleString('id-ID', { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });
export const todayStr = () => new Intl.DateTimeFormat('en-CA').format(new Date());
export const daysAgoStr = (n) => new Intl.DateTimeFormat('en-CA').format(new Date(Date.now() - n * 864e5));

export const MOVEMENT_LABEL = {
  STOK_AWAL: 'Stok Awal', BARANG_MASUK: 'Barang Masuk', PENJUALAN: 'Penjualan', TRANSFER_MASUK: 'Transfer Masuk',
  TRANSFER_KELUAR: 'Transfer Keluar', PENYESUAIAN: 'Koreksi Stok', BATAL_TRANSFER: 'Transfer Batal (Kembali)',
};
export const TRANSFER_LABEL = { DRAFT: 'Draft', DIKIRIM: 'Dikirim', DALAM_PERJALANAN: 'Dalam Perjalanan', DITERIMA: 'Diterima', DIBATALKAN: 'Dibatalkan' };
export const ROLE_LABEL = { ADMIN_PUSAT: 'Admin Pusat', ADMIN_OUTLET: 'Admin Outlet', KASIR: 'Kasir' };
export const PAY_LABEL = { TUNAI: 'Tunai', TRANSFER: 'Transfer', QRIS: 'QRIS' };
