'use strict';

const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { query, initSchema } = require('./db');

let schemaReady = false;
async function ensureSchemaOnce() {
  if (schemaReady) return;
  if (process.env.VERCEL && process.env.DATABASE_URL) {
    schemaReady = true;
    return;
  }
  await initSchema();
  schemaReady = true;
}

function parseCsv(content) {
  const lines = content.trim().split(/\r?\n/);
  if (lines.length < 2) return [];
  const headers = lines[0].split(',').map((h) => h.trim());
  const rows = [];
  for (let i = 1; i < lines.length; i++) {
    const line = lines[i].trim();
    if (!line) continue;
    const cols = line.split(',').map((c) => c.trim());
    const obj = {};
    headers.forEach((h, idx) => {
      obj[h] = cols[idx] ?? '';
    });
    rows.push(obj);
  }
  return rows;
}

async function ingestCatalogueCsv(csvText) {
  await ensureSchemaOnce();
  const raw =
    csvText ||
    fs.readFileSync(path.resolve(__dirname, '../data/product_catalogue.csv'), 'utf8');
  const rows = parseCsv(raw);
  const now = new Date().toISOString();
  let upserted = 0;

  for (const r of rows) {
    if (!r.sku || !r.name) continue;
    await query(
      `INSERT INTO products (sku, name, category, price_inr, stock, warehouse, rating, updated_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
       ON CONFLICT (sku) DO UPDATE SET
         name = EXCLUDED.name,
         category = EXCLUDED.category,
         price_inr = EXCLUDED.price_inr,
         stock = EXCLUDED.stock,
         warehouse = EXCLUDED.warehouse,
         rating = EXCLUDED.rating,
         updated_at = EXCLUDED.updated_at`,
      [
        r.sku,
        r.name,
        r.category || 'General',
        Number(r.price_inr) || 0,
        Number(r.stock) || 0,
        r.warehouse || 'BLR-WH1',
        Number(r.rating) || 4.0,
        now,
      ]
    );
    upserted += 1;
  }
  return { source: 'product_catalogue.csv', rowsIngested: upserted, timestamp: now };
}

async function ingestBehaviourLogs(eventsInput) {
  await ensureSchemaOnce();
  const events =
    Array.isArray(eventsInput) && eventsInput.length > 0
      ? eventsInput
      : JSON.parse(
          fs.readFileSync(path.resolve(__dirname, '../data/user_behaviour_logs.json'), 'utf8')
        );
  let inserted = 0;
  for (const e of events) {
    if (!e.event_id || !e.event_type) continue;
    await query(
      `INSERT INTO user_behaviour_logs
         (event_id, session_id, user_id, event_type, sku, channel, latency_ms, timestamp)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
       ON CONFLICT (event_id) DO NOTHING`,
      [
        e.event_id,
        e.session_id || 'sess-unknown',
        e.user_id || 'anon',
        e.event_type,
        e.sku || 'UNKNOWN',
        e.channel || 'web',
        Number(e.latency_ms) || 50,
        e.timestamp || new Date().toISOString(),
      ]
    );
    inserted += 1;
  }
  return {
    source: 'user_behaviour_logs.json',
    eventsProcessed: inserted,
    timestamp: new Date().toISOString(),
  };
}

// CQRS Read Side: Catalogue
async function listProducts({ category, search, limit = 50 } = {}) {
  await ensureSchemaOnce();
  const clauses = [];
  const params = [];
  if (category && category !== 'ALL') {
    params.push(category);
    clauses.push(`category = $${params.length}`);
  }
  if (search) {
    params.push(`%${search.toLowerCase()}%`);
    clauses.push(`(LOWER(name) LIKE $${params.length} OR LOWER(sku) LIKE $${params.length})`);
  }
  const where = clauses.length ? `WHERE ${clauses.join(' AND ')}` : '';
  params.push(Math.min(100, Math.max(1, Number(limit) || 50)));
  const sql = `SELECT sku, name, category, price_inr, stock, warehouse, rating, updated_at
               FROM products ${where}
               ORDER BY category ASC, name ASC
               LIMIT $${params.length}`;
  const { rows } = await query(sql, params);
  return rows;
}

async function getProductBySku(sku) {
  await ensureSchemaOnce();
  const { rows } = await query(
    `SELECT sku, name, category, price_inr, stock, warehouse, rating, updated_at
     FROM products WHERE sku = $1`,
    [sku]
  );
  return rows[0] || null;
}

// CQRS Command Side: Place Order + Update Read Projection
async function createOrder({ customerId, sku, quantity, region = 'ap-southeast-1' }) {
  await ensureSchemaOnce();
  const qty = Number(quantity);
  if (!sku || !Number.isInteger(qty) || qty <= 0) {
    const err = new Error('Valid sku and positive integer quantity are required');
    err.statusCode = 400;
    err.retryable = false;
    throw err;
  }

  const product = await getProductBySku(sku);
  if (!product) {
    const err = new Error(`Product SKU '${sku}' not found`);
    err.statusCode = 404;
    err.retryable = false;
    throw err;
  }
  if (Number(product.stock) < qty) {
    const err = new Error(`Insufficient stock for ${sku} (available: ${product.stock})`);
    err.statusCode = 409;
    err.retryable = false;
    throw err;
  }

  const orderId = `ORD-${Date.now().toString(36).toUpperCase()}-${crypto
    .randomBytes(2)
    .toString('hex')
    .toUpperCase()}`;
  const unitPrice = Number(product.price_inr);
  const totalInr = unitPrice * qty;
  const createdAt = new Date().toISOString();

  // 1. Write model update: decrement stock & record order
  await query(`UPDATE products SET stock = stock - $1, updated_at = $2 WHERE sku = $3`, [
    qty,
    createdAt,
    sku,
  ]);
  await query(
    `INSERT INTO orders (order_id, customer_id, sku, quantity, unit_price_inr, total_inr, status, region, created_at)
     VALUES ($1, $2, $3, $4, $5, $6, 'CONFIRMED', $7, $8)`,
    [orderId, customerId || 'cust-101', sku, qty, unitPrice, totalInr, region, createdAt]
  );

  // 2. CQRS Read Model Projection sync (denormalized for zero-JOIN dashboard queries)
  await query(
    `INSERT INTO order_read_projection
       (order_id, customer_id, sku, product_name, category, quantity, total_inr, status, region, created_at)
     VALUES ($1, $2, $3, $4, $5, $6, $7, 'CONFIRMED', $8, $9)`,
    [
      orderId,
      customerId || 'cust-101',
      sku,
      product.name,
      product.category,
      qty,
      totalInr,
      region,
      createdAt,
    ]
  );

  return {
    order_id: orderId,
    customer_id: customerId || 'cust-101',
    sku,
    product_name: product.name,
    category: product.category,
    quantity: qty,
    unit_price_inr: unitPrice,
    total_inr: totalInr,
    status: 'CONFIRMED',
    region,
    created_at: createdAt,
  };
}

async function updateOrderStatus(orderId, status) {
  await ensureSchemaOnce();
  const allowed = ['CONFIRMED', 'PACKED', 'SHIPPED', 'DELIVERED', 'CANCELLED'];
  if (!allowed.includes(status)) {
    const err = new Error(`Invalid status. Allowed: ${allowed.join(', ')}`);
    err.statusCode = 400;
    err.retryable = false;
    throw err;
  }
  const { rowCount } = await query(`UPDATE orders SET status = $1 WHERE order_id = $2`, [
    status,
    orderId,
  ]);
  if (!rowCount) {
    const err = new Error(`Order '${orderId}' not found`);
    err.statusCode = 404;
    err.retryable = false;
    throw err;
  }
  await query(`UPDATE order_read_projection SET status = $1 WHERE order_id = $2`, [status, orderId]);
  return { order_id: orderId, status };
}

// CQRS Read Side: Orders & Summary
async function listOrdersReadModel({ customerId, limit = 25 } = {}) {
  await ensureSchemaOnce();
  const params = [];
  let where = '';
  if (customerId) {
    params.push(customerId);
    where = `WHERE customer_id = $1`;
  }
  params.push(Math.min(100, Math.max(1, Number(limit) || 25)));
  const { rows } = await query(
    `SELECT order_id, customer_id, sku, product_name, category, quantity, total_inr, status, region, created_at
     FROM order_read_projection ${where}
     ORDER BY created_at DESC
     LIMIT $${params.length}`,
    params
  );
  return rows;
}

async function getOrderSummary() {
  await ensureSchemaOnce();
  const totalsRes = await query(
    `SELECT COUNT(*) AS total_orders,
            COALESCE(SUM(total_inr), 0) AS total_revenue_inr,
            COALESCE(SUM(quantity), 0) AS total_units
     FROM order_read_projection`
  );
  const byCategoryRes = await query(
    `SELECT category,
            COUNT(*) AS order_count,
            COALESCE(SUM(total_inr), 0) AS revenue_inr
     FROM order_read_projection
     GROUP BY category
     ORDER BY revenue_inr DESC`
  );
  const prodCountRes = await query(
    `SELECT COUNT(*) AS sku_count, COALESCE(SUM(stock), 0) AS total_stock FROM products`
  );
  return {
    totalOrders: Number(totalsRes.rows[0]?.total_orders || 0),
    totalRevenueInr: Number(totalsRes.rows[0]?.total_revenue_inr || 0),
    totalUnits: Number(totalsRes.rows[0]?.total_units || 0),
    skuCount: Number(prodCountRes.rows[0]?.sku_count || 0),
    totalStock: Number(prodCountRes.rows[0]?.total_stock || 0),
    byCategory: byCategoryRes.rows.map((r) => ({
      category: r.category,
      orderCount: Number(r.order_count),
      revenueInr: Number(r.revenue_inr),
    })),
  };
}

async function getBehaviourFunnel() {
  await ensureSchemaOnce();
  const { rows } = await query(
    `SELECT event_type, COUNT(*) AS count, ROUND(AVG(latency_ms)) AS avg_latency_ms
     FROM user_behaviour_logs
     GROUP BY event_type`
  );
  const byChannel = await query(
    `SELECT channel, COUNT(*) AS count FROM user_behaviour_logs GROUP BY channel`
  );
  const map = {};
  for (const r of rows) {
    map[r.event_type] = {
      count: Number(r.count),
      avgLatencyMs: Number(r.avg_latency_ms || 0),
    };
  }
  const views = map.page_view?.count || 0;
  const carts = map.add_to_cart?.count || 0;
  const checkouts = map.checkout?.count || 0;
  return {
    stages: map,
    channels: byChannel.rows.map((r) => ({ channel: r.channel, count: Number(r.count) })),
    cartConversionPct: views ? Number(((carts / views) * 100).toFixed(1)) : 0,
    checkoutConversionPct: views ? Number(((checkouts / views) * 100).toFixed(1)) : 0,
  };
}

async function recordAudit({ actor, role, action, resource, outcome }) {
  try {
    await ensureSchemaOnce();
    await query(
      `INSERT INTO audit_logs (actor, role, action, resource, outcome, created_at)
       VALUES ($1, $2, $3, $4, $5, $6)`,
      [actor || 'anonymous', role || 'none', action, resource, outcome, new Date().toISOString()]
    );
  } catch (_) {
    // Non-blocking audit trail
  }
}

async function listAuditLogs(limit = 20) {
  await ensureSchemaOnce();
  const { rows } = await query(
    `SELECT id, actor, role, action, resource, outcome, created_at
     FROM audit_logs
     ORDER BY id DESC
     LIMIT $1`,
    [Math.min(100, Number(limit) || 20)]
  );
  return rows;
}

module.exports = {
  parseCsv,
  ingestCatalogueCsv,
  ingestBehaviourLogs,
  listProducts,
  getProductBySku,
  createOrder,
  updateOrderStatus,
  listOrdersReadModel,
  getOrderSummary,
  getBehaviourFunnel,
  recordAudit,
  listAuditLogs,
};
