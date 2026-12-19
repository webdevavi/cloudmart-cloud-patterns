-- CloudMart PaaS Database Schema (Lakebase Postgres / PostgreSQL 18 on Neon)
-- Implements CQRS separation between transactional write tables and denormalized read projections.

CREATE TABLE IF NOT EXISTS products (
  sku            TEXT PRIMARY KEY,
  name           TEXT NOT NULL,
  category       TEXT NOT NULL,
  price_inr      INTEGER NOT NULL CHECK (price_inr >= 0),
  stock          INTEGER NOT NULL CHECK (stock >= 0),
  warehouse      TEXT NOT NULL,
  rating         DOUBLE PRECISION NOT NULL DEFAULT 4.0,
  updated_at     TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_products_category ON products(category);

-- Command (Write) Model for Customer Orders
CREATE TABLE IF NOT EXISTS orders (
  order_id       TEXT PRIMARY KEY,
  customer_id    TEXT NOT NULL,
  sku            TEXT NOT NULL REFERENCES products(sku),
  quantity       INTEGER NOT NULL CHECK (quantity > 0),
  unit_price_inr INTEGER NOT NULL,
  total_inr      INTEGER NOT NULL,
  status         TEXT NOT NULL DEFAULT 'CONFIRMED',
  region         TEXT NOT NULL DEFAULT 'ap-southeast-1',
  created_at     TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_orders_customer ON orders(customer_id);
CREATE INDEX IF NOT EXISTS idx_orders_created  ON orders(created_at DESC);

-- Query (Read) Model Projection for CQRS fast dashboard reads
CREATE TABLE IF NOT EXISTS order_read_projection (
  order_id       TEXT PRIMARY KEY,
  customer_id    TEXT NOT NULL,
  sku            TEXT NOT NULL,
  product_name   TEXT NOT NULL,
  category       TEXT NOT NULL,
  quantity       INTEGER NOT NULL,
  total_inr      INTEGER NOT NULL,
  status         TEXT NOT NULL,
  region         TEXT NOT NULL,
  created_at     TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_order_proj_created ON order_read_projection(created_at DESC);

-- Ingested JSON User Behaviour Logs (from cloud object storage bucket feed)
CREATE TABLE IF NOT EXISTS user_behaviour_logs (
  event_id       TEXT PRIMARY KEY,
  session_id     TEXT NOT NULL,
  user_id        TEXT NOT NULL,
  event_type     TEXT NOT NULL,
  sku            TEXT NOT NULL,
  channel        TEXT NOT NULL,
  latency_ms     INTEGER NOT NULL,
  timestamp      TIMESTAMPTZ NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_logs_event_type ON user_behaviour_logs(event_type);

-- Security & RBAC Audit Trail
CREATE TABLE IF NOT EXISTS audit_logs (
  id             BIGSERIAL PRIMARY KEY,
  actor          TEXT NOT NULL,
  role           TEXT NOT NULL,
  action         TEXT NOT NULL,
  resource       TEXT NOT NULL,
  outcome        TEXT NOT NULL,
  created_at     TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_audit_created ON audit_logs(created_at DESC);
