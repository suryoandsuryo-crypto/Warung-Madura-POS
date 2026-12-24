-- WARUNG MADURA POS - Skema database pusat (PostgreSQL)

CREATE TABLE IF NOT EXISTS outlets (
  id          SERIAL PRIMARY KEY,
  code        VARCHAR(10)  NOT NULL UNIQUE,
  name        VARCHAR(100) NOT NULL,
  address     TEXT,
  is_active   BOOLEAN NOT NULL DEFAULT TRUE,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS users (
  id            SERIAL PRIMARY KEY,
  username      VARCHAR(50)  NOT NULL UNIQUE,
  full_name     VARCHAR(100) NOT NULL,
  password_hash TEXT NOT NULL,
  role          VARCHAR(20) NOT NULL CHECK (role IN ('ADMIN_PUSAT','ADMIN_OUTLET','KASIR')),
  outlet_id     INT REFERENCES outlets(id),
  can_adjust    BOOLEAN NOT NULL DEFAULT FALSE, -- izin koreksi stok untuk admin outlet
  is_active     BOOLEAN NOT NULL DEFAULT TRUE,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK (role = 'ADMIN_PUSAT' OR outlet_id IS NOT NULL)
);

CREATE TABLE IF NOT EXISTS products (
  id             SERIAL PRIMARY KEY,
  code           VARCHAR(30)  NOT NULL UNIQUE,
  name           VARCHAR(150) NOT NULL,
  category       VARCHAR(60)  NOT NULL DEFAULT 'Umum',
  unit           VARCHAR(20)  NOT NULL DEFAULT 'pcs',
  purchase_price NUMERIC(14,2) NOT NULL DEFAULT 0 CHECK (purchase_price >= 0),
  selling_price  NUMERIC(14,2) NOT NULL DEFAULT 0 CHECK (selling_price >= 0),
  min_stock      INT NOT NULL DEFAULT 0 CHECK (min_stock >= 0),
  is_active      BOOLEAN NOT NULL DEFAULT TRUE,
  created_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at     TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Saldo stok & harga khusus per outlet
CREATE TABLE IF NOT EXISTS outlet_products (
  outlet_id     INT NOT NULL REFERENCES outlets(id),
  product_id    INT NOT NULL REFERENCES products(id),
  stock         INT NOT NULL DEFAULT 0 CHECK (stock >= 0),   -- stok tidak boleh negatif
  selling_price NUMERIC(14,2) CHECK (selling_price >= 0),     -- NULL = pakai harga pusat
  min_stock     INT CHECK (min_stock >= 0),                   -- NULL = pakai stok minimum pusat
  updated_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (outlet_id, product_id)
);

CREATE TABLE IF NOT EXISTS sales (
  id             UUID PRIMARY KEY,                -- UUID dibuat di perangkat (anti duplikasi)
  sale_no        VARCHAR(40) NOT NULL UNIQUE,
  outlet_id      INT NOT NULL REFERENCES outlets(id),
  user_id        INT NOT NULL REFERENCES users(id),
  device_id      VARCHAR(64),
  total          NUMERIC(14,2) NOT NULL CHECK (total >= 0),
  paid           NUMERIC(14,2) NOT NULL CHECK (paid >= 0),
  change_amount  NUMERIC(14,2) NOT NULL DEFAULT 0,
  payment_method VARCHAR(10) NOT NULL CHECK (payment_method IN ('TUNAI','TRANSFER','QRIS')),
  item_count     INT NOT NULL,
  created_at     TIMESTAMPTZ NOT NULL,            -- waktu transaksi di perangkat
  synced_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_sales_outlet_date ON sales(outlet_id, created_at);

CREATE TABLE IF NOT EXISTS sale_items (
  id           SERIAL PRIMARY KEY,
  sale_id      UUID NOT NULL REFERENCES sales(id) ON DELETE CASCADE,
  product_id   INT NOT NULL REFERENCES products(id),
  product_name VARCHAR(150) NOT NULL,
  qty          INT NOT NULL CHECK (qty > 0),
  price        NUMERIC(14,2) NOT NULL CHECK (price >= 0),
  subtotal     NUMERIC(14,2) NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_sale_items_sale ON sale_items(sale_id);

-- Kartu stok: setiap perubahan stok tercatat di sini
CREATE TABLE IF NOT EXISTS stock_movements (
  id            BIGSERIAL PRIMARY KEY,
  outlet_id     INT NOT NULL REFERENCES outlets(id),
  product_id    INT NOT NULL REFERENCES products(id),
  movement_type VARCHAR(20) NOT NULL CHECK (movement_type IN
                 ('STOK_AWAL','BARANG_MASUK','PENJUALAN','TRANSFER_MASUK','TRANSFER_KELUAR','PENYESUAIAN','BATAL_TRANSFER')),
  ref_no        VARCHAR(40) NOT NULL,
  qty_in        INT NOT NULL DEFAULT 0 CHECK (qty_in >= 0),
  qty_out       INT NOT NULL DEFAULT 0 CHECK (qty_out >= 0),
  balance_after INT NOT NULL CHECK (balance_after >= 0),
  note          TEXT,
  user_id       INT NOT NULL REFERENCES users(id),
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_mov_outlet_product ON stock_movements(outlet_id, product_id, id);

CREATE TABLE IF NOT EXISTS stock_transfers (
  id             SERIAL PRIMARY KEY,
  transfer_no    VARCHAR(40) NOT NULL UNIQUE,
  from_outlet_id INT NOT NULL REFERENCES outlets(id),
  to_outlet_id   INT NOT NULL REFERENCES outlets(id),
  status         VARCHAR(20) NOT NULL DEFAULT 'DRAFT'
                 CHECK (status IN ('DRAFT','DIKIRIM','DALAM_PERJALANAN','DITERIMA','DIBATALKAN')),
  note           TEXT,
  created_by     INT NOT NULL REFERENCES users(id),
  sent_by        INT REFERENCES users(id),
  received_by    INT REFERENCES users(id),
  created_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
  sent_at        TIMESTAMPTZ,
  received_at    TIMESTAMPTZ,
  cancelled_at   TIMESTAMPTZ,
  CHECK (from_outlet_id <> to_outlet_id)
);

CREATE TABLE IF NOT EXISTS stock_transfer_items (
  id          SERIAL PRIMARY KEY,
  transfer_id INT NOT NULL REFERENCES stock_transfers(id) ON DELETE CASCADE,
  product_id  INT NOT NULL REFERENCES products(id),
  qty         INT NOT NULL CHECK (qty > 0)
);

-- Catatan setiap kiriman sinkronisasi yang diterima server
CREATE TABLE IF NOT EXISTS sync_queue (
  id          BIGSERIAL PRIMARY KEY,
  entity_type VARCHAR(20) NOT NULL,
  entity_id   UUID NOT NULL,
  outlet_id   INT REFERENCES outlets(id),
  user_id     INT REFERENCES users(id),
  device_id   VARCHAR(64),
  status      VARCHAR(20) NOT NULL CHECK (status IN ('DITERIMA','DUPLIKAT','DITOLAK')),
  message     TEXT,
  payload     JSONB,
  received_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_sync_entity ON sync_queue(entity_id);

CREATE TABLE IF NOT EXISTS audit_logs (
  id         BIGSERIAL PRIMARY KEY,
  user_id    INT REFERENCES users(id),
  outlet_id  INT REFERENCES outlets(id),
  action     VARCHAR(50) NOT NULL,
  entity     VARCHAR(50),
  entity_id  VARCHAR(64),
  detail     JSONB,
  ip         VARCHAR(64),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_audit_created ON audit_logs(created_at);

-- Pengaturan internal (kunci tanda masuk dibuat otomatis; tidak pernah dikirim ke peramban)
CREATE TABLE IF NOT EXISTS app_settings (
  key   VARCHAR(50) PRIMARY KEY,
  value TEXT NOT NULL
);

-- Tutup akses lewat API publik Supabase (PostgREST). Server aplikasi tersambung sebagai pemilik tabel,
-- jadi tetap bisa membaca/menulis. Tanpa policy = tidak ada akses untuk peran anon/authenticated.
ALTER TABLE outlets ENABLE ROW LEVEL SECURITY;
ALTER TABLE users ENABLE ROW LEVEL SECURITY;
ALTER TABLE products ENABLE ROW LEVEL SECURITY;
ALTER TABLE outlet_products ENABLE ROW LEVEL SECURITY;
ALTER TABLE sales ENABLE ROW LEVEL SECURITY;
ALTER TABLE sale_items ENABLE ROW LEVEL SECURITY;
ALTER TABLE stock_movements ENABLE ROW LEVEL SECURITY;
ALTER TABLE stock_transfers ENABLE ROW LEVEL SECURITY;
ALTER TABLE stock_transfer_items ENABLE ROW LEVEL SECURITY;
ALTER TABLE sync_queue ENABLE ROW LEVEL SECURITY;
ALTER TABLE audit_logs ENABLE ROW LEVEL SECURITY;
ALTER TABLE app_settings ENABLE ROW LEVEL SECURITY;
