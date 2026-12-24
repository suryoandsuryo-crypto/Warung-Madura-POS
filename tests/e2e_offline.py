"""
Tes end-to-end di Chrome sungguhan (Playwright): offline, tutup-buka aplikasi, sinkronisasi, anti-duplikasi,
antrean yang ditolak, dan ekspor laporan.
Jalankan: python3 tests/e2e_offline.py   (server di http://localhost:3000 dengan data contoh baru)
"""
import json, os, shutil, sys, tempfile, time, urllib.request, zipfile
from playwright.sync_api import sync_playwright, expect

BASE = os.environ.get('BASE_URL', 'http://localhost:3000')
CHROME = os.environ.get('CHROME', '/usr/bin/google-chrome')
OUT = os.environ.get('OUT_DIR', '/tmp/e2e-out')
os.makedirs(OUT, exist_ok=True)
PROFILE = tempfile.mkdtemp(prefix='wmpos-profile-')
results = []

def api(token, path, method='GET', body=None):
    req = urllib.request.Request(BASE + '/api' + path, method=method, data=json.dumps(body).encode() if body else None,
                                 headers={'content-type': 'application/json', **({'authorization': 'Bearer ' + token} if token else {})})
    try:
        with urllib.request.urlopen(req) as r: return json.loads(r.read())
    except urllib.error.HTTPError as e: return json.loads(e.read())

def login(u, p): return api(None, '/auth/login', 'POST', {'username': u, 'password': p})['token']
def stock(token, outlet, code): return next(p for p in api(token, f'/products?outlet_id={outlet}') if p['code'] == code)
def server_sales(token): return api(token, '/sales?outlet_id=1&from=2000-01-01&to=2100-01-01')

def check(name, cond, detail=''):
    results.append((name, bool(cond), detail))
    print(('  ✔ ' if cond else '  ✘ ') + name + (f' — {detail}' if detail else ''))
    if not cond: raise AssertionError(name + ' ' + detail)

ADMIN = login('admin', 'admin123')

def launch(p, offline=False):
    return p.chromium.launch_persistent_context(PROFILE, executable_path=CHROME, headless=True, offline=offline,
        timezone_id='Asia/Jakarta', locale='id-ID', viewport={'width': 1366, 'height': 860}, accept_downloads=True,
        args=['--no-sandbox'])

def sell(page, items, method='TUNAI', paid=None):
    page.goto(BASE + '/kasir') if '/kasir' not in page.url else None
    for code, qty in items:
        for _ in range(qty): page.get_by_test_id(f'prod-{code}').click()
    page.get_by_test_id(f'pay-{method}').click()
    if method == 'TUNAI':
        if paid is None: page.get_by_role('button', name='Uang Pas').click()
        else: page.get_by_test_id('paid').fill(str(paid))
    page.get_by_test_id('bayar').click()
    expect(page.get_by_test_id('receipt')).to_be_visible()
    no = page.get_by_test_id('sale-no').inner_text()
    page.get_by_test_id('new-trx').click()
    return no

def pending_count(page):
    el = page.get_by_test_id('pending-count')
    return int(el.inner_text().split()[0]) if el.count() else 0

with sync_playwright() as p:
    print('1. Transaksi saat ONLINE')
    ctx = launch(p)
    page = ctx.new_page()
    page.goto(BASE)
    page.fill('input[name=username]', 'kasirA'); page.fill('input[name=password]', 'kasir123')
    page.get_by_role('button', name='MASUK').click()
    expect(page.get_by_test_id('status')).to_contain_text('ONLINE', timeout=15000)
    page.evaluate('navigator.serviceWorker.ready.then(() => true)')
    page.goto(BASE + '/kasir')
    page.wait_for_function('navigator.serviceWorker.controller !== null', timeout=20000)
    check('Service worker aktif (aplikasi tersimpan untuk offline)', True)
    kasir_token = page.evaluate("""() => new Promise(r => { const q = indexedDB.open('warung-madura-pos'); q.onsuccess = () => {
        const g = q.result.transaction('meta').objectStore('meta').get('session'); g.onsuccess = () => r(g.result.token); }; })""")
    s0 = stock(ADMIN, 1, 'MIE-001')['stock']
    n0 = len(server_sales(ADMIN))
    page.get_by_test_id('search').fill('mie instan goreng')
    sell(page, [('MIE-001', 2)], paid=10000)
    page.wait_for_function("!document.querySelector('[data-testid=pending-count]')", timeout=20000)
    check('Transaksi online langsung tersimpan di server', len(server_sales(ADMIN)) == n0 + 1)
    check('Stok server berkurang 2', stock(ADMIN, 1, 'MIE-001')['stock'] == s0 - 2, f"{s0} -> {stock(ADMIN, 1, 'MIE-001')['stock']}")
    page.screenshot(path=f'{OUT}/01-kasir-online.png')

    print('2. Transaksi saat OFFLINE')
    ctx.set_offline(True)
    page.get_by_test_id('search').fill('')
    expect(page.get_by_test_id('status')).to_contain_text('OFFLINE', timeout=10000)
    sell(page, [('KPI-001', 3), ('AIR-001', 1)])
    sell(page, [('GLA-001', 1)], method='QRIS')
    expect(page.get_by_test_id('status')).to_contain_text('2 antre')
    check('Server belum menerima transaksi offline', len(server_sales(ADMIN)) == n0 + 1)
    kpi_local = page.get_by_test_id('prod-KPI-001').inner_text()
    kpi_server = stock(ADMIN, 1, 'KPI-001')['stock']
    check('Stok lokal langsung berkurang saat offline', f'Stok {kpi_server - 3}' in kpi_local, kpi_local.replace('\n', ' | '))
    page.screenshot(path=f'{OUT}/02-kasir-offline.png')
    ctx.close()

    print('3. Aplikasi DITUTUP lalu DIBUKA kembali (masih offline)')
    ctx = launch(p, offline=True)
    page = ctx.new_page()
    page.goto(BASE + '/kasir')
    expect(page.get_by_test_id('status')).to_contain_text('OFFLINE', timeout=15000)
    check('Aplikasi terbuka tanpa internet & sesi masih aktif', page.get_by_test_id('search').is_visible())
    check('Antrean 2 transaksi masih ada setelah ditutup', pending_count(page) == 2, str(pending_count(page)))
    sell(page, [('SNK-001', 5)])
    check('Bisa transaksi lagi setelah dibuka ulang offline', pending_count(page) == 3)
    page.get_by_role('button', name='Riwayat Transaksi').click()
    expect(page.get_by_text('Belum terkirim')).to_have_count(3, timeout=10000)
    check('Riwayat menampilkan transaksi belum terkirim', True, '3 baris')
    page.screenshot(path=f'{OUT}/03-riwayat-offline.png')
    page.goto(BASE + '/')
    page.screenshot(path=f'{OUT}/04-dashboard-offline.png')

    print('4. Sinkronisasi setelah internet AKTIF kembali')
    ctx.set_offline(False)
    page.wait_for_function("!document.querySelector('[data-testid=pending-count]')", timeout=30000)
    expect(page.get_by_test_id('status')).to_contain_text('ONLINE', timeout=10000)
    check('3 transaksi offline masuk ke server', len(server_sales(ADMIN)) == n0 + 4, f'{len(server_sales(ADMIN)) - n0 - 1} masuk')
    check('Stok server sesuai setelah sinkron (kopi −3)', stock(ADMIN, 1, 'KPI-001')['stock'] == kpi_server - 3)
    qris = [s for s in server_sales(ADMIN) if s['payment_method'] == 'QRIS']
    check('Metode QRIS tersimpan', len(qris) == 1)
    page.screenshot(path=f'{OUT}/05-dashboard-online.png')

    print('5. Pencegahan transaksi GANDA (kirim ulang yang sudah terkirim)')
    page.evaluate("""() => new Promise(r => { const q = indexedDB.open('warung-madura-pos'); q.onsuccess = () => {
        const t = q.result.transaction('sales', 'readwrite'); const st = t.objectStore('sales');
        st.getAll().onsuccess = (e) => { for (const s of e.target.result) st.put({ ...s, sync_status: 'PENDING' }); };
        t.oncomplete = () => r(); }; })""")
    page.reload()
    page.wait_for_function("!document.querySelector('[data-testid=pending-count]')", timeout=30000)
    check('Kirim ulang 4 transaksi tidak menggandakan data', len(server_sales(ADMIN)) == n0 + 4)
    check('Stok tidak berkurang dua kali', stock(ADMIN, 1, 'KPI-001')['stock'] == kpi_server - 3)

    print('6. Antrean DITOLAK pusat tidak dihapus & bisa dikirim ulang')
    ctx.set_offline(True)
    page.goto(BASE + '/kasir')
    expect(page.get_by_test_id('status')).to_contain_text('OFFLINE', timeout=10000)
    sell(page, [('TEH-001', 2)])
    teh = stock(ADMIN, 1, 'TEH-001')
    api(ADMIN, '/stock/adjust', 'POST', {'outlet_id': 1, 'product_id': teh['id'], 'actual_qty': 0, 'note': 'Tes: stok diambil habis'})
    ctx.set_offline(False)
    expect(page.get_by_test_id('status')).to_contain_text('ditolak', timeout=30000)
    page.get_by_role('button', name='Riwayat Transaksi').click()
    expect(page.get_by_text('Ditolak pusat')).to_have_count(1, timeout=10000)
    check('Transaksi ditolak tetap tersimpan di perangkat', True)
    page.screenshot(path=f'{OUT}/06-ditolak.png')
    api(ADMIN, '/stock/in', 'POST', {'outlet_id': 1, 'items': [{'product_id': teh['id'], 'qty': 10}], 'note': 'Tes'})
    page.get_by_role('button', name='Kirim Ulang').click()
    expect(page.get_by_text('Ditolak pusat')).to_have_count(0, timeout=20000)
    check('Setelah stok ditambah, kirim ulang berhasil', len(server_sales(ADMIN)) == n0 + 5 and stock(ADMIN, 1, 'TEH-001')['stock'] == 8)

    print('Layar smartphone')
    page.set_viewport_size({'width': 390, 'height': 844})
    page.goto(BASE + '/kasir')
    page.get_by_test_id('prod-MIE-002').click(); page.get_by_test_id('prod-AIR-001').click()
    page.screenshot(path=f'{OUT}/07-mobile-kasir.png', full_page=True)
    ctx.close()

    print('10. Ekspor laporan (admin pusat)')
    shutil.rmtree(PROFILE, ignore_errors=True)
    ctx = launch(p)
    page = ctx.new_page()
    page.goto(BASE)
    page.fill('input[name=username]', 'admin'); page.fill('input[name=password]', 'admin123')
    page.get_by_role('button', name='MASUK').click()
    expect(page.get_by_test_id('status')).to_contain_text('ONLINE', timeout=15000)
    page.get_by_test_id('outlet-select').select_option('all')
    page.goto(BASE + '/laporan')
    page.get_by_test_id('sales-group').select_option('product')
    expect(page.get_by_test_id('report-table')).to_contain_text('Mie Instan Goreng')
    page.screenshot(path=f'{OUT}/08-laporan.png')
    with page.expect_download() as d: page.get_by_test_id('export-xlsx').click()
    xlsx = f'{OUT}/' + d.value.suggested_filename; d.value.save_as(xlsx)
    with page.expect_download() as d: page.get_by_test_id('export-pdf').click()
    pdf = f'{OUT}/' + d.value.suggested_filename; d.value.save_as(pdf)
    import openpyxl
    ws = openpyxl.load_workbook(xlsx).active
    rows = list(ws.iter_rows(values_only=True))
    check('File Excel valid & berisi data', zipfile.is_zipfile(xlsx) and any(r and r[0] == 'Mie Instan Goreng' for r in rows), os.path.basename(xlsx))
    check('File PDF valid', open(pdf, 'rb').read(5) == b'%PDF-' and os.path.getsize(pdf) > 2000, os.path.basename(pdf))
    page.get_by_role('button', name='Inventory').click()
    page.get_by_test_id('inv-kind').select_option('empty')
    page.get_by_test_id('outlet-select').select_option('1')
    page.goto(BASE + '/kartu-stok')
    page.get_by_test_id('card-product').select_option(label=f"Teh Celup isi 25 (TEH-001)")
    expect(page.get_by_test_id('card-table')).to_contain_text('Koreksi Stok')
    check('Kartu stok menampilkan penjualan, koreksi & barang masuk',
          all(t in page.get_by_test_id('card-table').inner_text() for t in ['Penjualan', 'Koreksi Stok', 'Barang Masuk']))
    page.screenshot(path=f'{OUT}/09-kartu-stok.png')
    page.goto(BASE + '/inventory')
    page.get_by_role('button', name='Transfer Outlet').click()
    page.screenshot(path=f'{OUT}/10-transfer.png')
    page.goto(BASE + '/')
    page.screenshot(path=f'{OUT}/11-dashboard-admin.png')
    ctx.close()

shutil.rmtree(PROFILE, ignore_errors=True)
print(f"\nHASIL: {sum(r[1] for r in results)}/{len(results)} pemeriksaan lolos")
sys.exit(0 if all(r[1] for r in results) else 1)
