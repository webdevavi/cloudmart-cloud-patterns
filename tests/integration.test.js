'use strict';

const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const path = require('node:path');
const fs = require('node:fs');

const TEST_PORT = 3399;
const BASE = `http://127.0.0.1:${TEST_PORT}`;
const TEST_DB = path.resolve(__dirname, '../tmp/test-cloudmart.db');

async function waitForHealth(url, timeoutMs = 10000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    try {
      const r = await fetch(url);
      if (r.ok) return r.json();
    } catch (_) {}
    await new Promise((r) => setTimeout(r, 200));
  }
  throw new Error(`Timed out waiting for ${url}`);
}

async function runTests() {
  fs.mkdirSync(path.dirname(TEST_DB), { recursive: true });
  if (fs.existsSync(TEST_DB)) fs.unlinkSync(TEST_DB);

  // Force isolated SQLite database for deterministic CI tests
  const env = {
    ...process.env,
    DATABASE_URL: '',
    SQLITE_PATH: TEST_DB,
    GATEWAY_PORT: String(TEST_PORT),
    CATALOGUE_BASE_PORT: '4391',
    ORDERS_BASE_PORT: '5391',
    MIN_REPLICAS: '2',
    MAX_REPLICAS: '3',
    MANAGE_LOCAL_WORKERS: 'true',
    RETRY_BASE_DELAY_MS: '30',
    CB_FAILURE_THRESHOLD: '3',
    CB_COOLDOWN_MS: '1500',
  };

  const gw = spawn(process.execPath, [path.resolve(__dirname, '../services/gateway/server.js')], {
    env,
    stdio: ['ignore', 'pipe', 'pipe'],
  });

  try {
    const health = await waitForHealth(`${BASE}/api/v1/health`);
    assert.equal(health.status, 'healthy');
    assert.equal(health.replicas.catalogue.length, 2, 'Expected 2 catalogue replicas');
    assert.equal(health.replicas.orders.length, 2, 'Expected 2 orders replicas');
    console.log('[PASS] Gateway + 4 microservice replicas healthy');

    // 1. RBAC checks
    const unauthIngest = await fetch(`${BASE}/api/v1/catalogue/ingest`, { method: 'POST', body: '{}' });
    assert.equal(unauthIngest.status, 401, 'Unauthenticated CSV ingest must return 401');

    const custLogin = await fetch(`${BASE}/api/v1/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ role: 'customer' }),
    }).then((r) => r.json());
    assert.ok(custLogin.token);

    const custIngest = await fetch(`${BASE}/api/v1/catalogue/ingest`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${custLogin.token}`, 'Content-Type': 'application/json' },
      body: '{}',
    });
    assert.equal(custIngest.status, 403, 'Customer role must receive 403 on CSV ingest');

    const adminLogin = await fetch(`${BASE}/api/v1/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ role: 'admin' }),
    }).then((r) => r.json());
    assert.ok(adminLogin.token);
    console.log('[PASS] RBAC authentication (401) and authorization (403) verified');

    // 2. Data ingestion (Dataset 1 CSV + Dataset 3 JSON logs)
    const csvRes = await fetch(`${BASE}/api/v1/catalogue/ingest`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${adminLogin.token}`, 'Content-Type': 'application/json' },
      body: '{}',
    });
    assert.equal(csvRes.status, 201);
    const csvJson = await csvRes.json();
    assert.equal(csvJson.rowsIngested, 30);

    const logsRes = await fetch(`${BASE}/api/v1/analytics/ingest-logs`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${adminLogin.token}`, 'Content-Type': 'application/json' },
      body: '{}',
    });
    assert.equal(logsRes.status, 201);
    const logsJson = await logsRes.json();
    assert.equal(logsJson.eventsProcessed, 40);
    console.log('[PASS] CSV catalogue (30 SKUs) & JSON behaviour logs (40 events) ingested');

    // 3. Load balancing round-robin verification
    const seenInstances = new Set();
    for (let i = 0; i < 6; i++) {
      const r = await fetch(`${BASE}/api/v1/catalogue?limit=5`);
      assert.equal(r.status, 200);
      seenInstances.add(r.headers.get('x-upstream-instance'));
    }
    assert.ok(seenInstances.size >= 2, `Expected traffic across >=2 replicas, saw: ${[...seenInstances]}`);
    console.log('[PASS] Round-robin load balancing verified across replicas:', [...seenInstances].join(', '));

    // 4. CQRS Order Command Write + Read Projection
    const orderRes = await fetch(`${BASE}/api/v1/orders`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${custLogin.token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ sku: 'CM-EL-101', quantity: 2 }),
    });
    assert.equal(orderRes.status, 201);
    const orderJson = await orderRes.json();
    assert.equal(orderJson.order.total_inr, 9998);

    const summary = await fetch(`${BASE}/api/v1/orders/summary`).then((r) => r.json());
    assert.equal(summary.summary.totalOrders, 1);
    assert.equal(summary.summary.totalRevenueInr, 9998);
    console.log('[PASS] CQRS command write + read projection verified');

    // 5. Retry + Circuit Breaker fault injection & graceful fallback
    await fetch(`${BASE}/api/v1/system/chaos`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${adminLogin.token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ failRate: 1.0, extraLatencyMs: 0 }),
    });

    let sawOpen = false;
    for (let i = 0; i < 5; i++) {
      const r = await fetch(`${BASE}/api/v1/orders`);
      const d = await r.json();
      if (d.circuitState === 'OPEN' && d.degraded) sawOpen = true;
    }
    assert.ok(sawOpen, 'Circuit breaker should open after consecutive upstream 503 failures');

    const tel = await fetch(`${BASE}/api/v1/system/telemetry`).then((r) => r.json());
    assert.ok(tel.circuitBreakers.orders.stats.retriesTriggered > 0, 'Retry attempts must be recorded');
    assert.equal(tel.circuitBreakers.orders.state, 'OPEN');

    // Restore & verify recovery
    await fetch(`${BASE}/api/v1/system/chaos`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${adminLogin.token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ failRate: 0, resetCircuit: true }),
    });
    const recovered = await fetch(`${BASE}/api/v1/orders`).then((r) => r.json());
    assert.equal(recovered.circuitState, 'CLOSED');
    assert.equal(recovered.orders.length, 1);
    console.log('[PASS] Retry + Circuit Breaker (CLOSED -> OPEN -> fallback -> CLOSED) verified');

    console.log('\nALL INTEGRATION TESTS PASSED.');
  } finally {
    gw.kill('SIGTERM');
    await new Promise((r) => setTimeout(r, 400));
    if (fs.existsSync(TEST_DB)) fs.unlinkSync(TEST_DB);
  }
}

runTests().catch((err) => {
  console.error('[FAIL]', err);
  process.exit(1);
});
