'use strict';

const fs = require('node:fs');
const path = require('node:path');

const TARGET = process.env.LOAD_TARGET || 'http://127.0.0.1:3000';
const CONCURRENCY = Number(process.env.LOAD_CONCURRENCY || 20);
const DURATION_SEC = Number(process.env.LOAD_DURATION_SEC || 15);
const OUTPUT_FILE = process.env.LOAD_OUTPUT || path.resolve(__dirname, '../docs/load-test-results.json');

const SKUS = ['CM-EL-101', 'CM-EL-102', 'CM-HM-201', 'CM-AP-301', 'CM-AC-403', 'CM-FT-502'];

function percentile(arr, p) {
  if (!arr.length) return 0;
  const s = [...arr].sort((a, b) => a - b);
  const idx = Math.min(s.length - 1, Math.max(0, Math.ceil((p / 100) * s.length) - 1));
  return Number(s[idx].toFixed(1));
}

async function run() {
  console.log(`Load test target: ${TARGET} | VUs: ${CONCURRENCY} | Duration: ${DURATION_SEC}s`);

  // Authenticate as customer to include realistic authenticated order writes
  const loginRes = await fetch(`${TARGET}/api/v1/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ role: 'customer' }),
  });
  const loginData = await loginRes.json();
  const token = loginData.token;

  const latencies = [];
  const statusCounts = {};
  const instanceCounts = {};
  const perSecond = [];
  let totalRequests = 0;
  let errors = 0;

  const startTime = Date.now();
  const endTime = startTime + DURATION_SEC * 1000;
  let currentSecIndex = 0;
  let secReqCount = 0;
  let secLatencies = [];

  // Sample timeline every second
  const sampler = setInterval(async () => {
    const snapSec = ++currentSecIndex;
    const elapsedSec = Math.round((Date.now() - startTime) / 1000);
    const snapRps = secReqCount;
    const snapP95 = percentile(secLatencies, 95);
    secReqCount = 0;
    secLatencies = [];
    const slot = { sec: snapSec, elapsedSec, rps: snapRps, p95Ms: snapP95, activeReplicas: 0 };
    perSecond.push(slot);
    try {
      const h = await fetch(`${TARGET}/api/v1/health`).then((r) => r.json());
      slot.activeReplicas = (h.replicas?.catalogue?.length || 0) + (h.replicas?.orders?.length || 0);
    } catch (_) {}
  }, 1000);

  async function worker(id) {
    while (Date.now() < endTime) {
      const roll = Math.random();
      const t0 = Date.now();
      let resp;
      try {
        if (roll < 0.6) {
          resp = await fetch(`${TARGET}/api/v1/catalogue?limit=20`);
        } else if (roll < 0.82) {
          resp = await fetch(`${TARGET}/api/v1/orders/summary`);
        } else if (roll < 0.94) {
          resp = await fetch(`${TARGET}/api/v1/analytics/funnel`);
        } else {
          const sku = SKUS[Math.floor(Math.random() * SKUS.length)];
          resp = await fetch(`${TARGET}/api/v1/orders`, {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              Authorization: `Bearer ${token}`,
            },
            body: JSON.stringify({ sku, quantity: 1, customerId: `load-vu-${id}` }),
          });
        }
        await resp.text();
        const dt = Date.now() - t0;
        totalRequests += 1;
        secReqCount += 1;
        latencies.push(dt);
        secLatencies.push(dt);
        const code = String(resp.status);
        statusCounts[code] = (statusCounts[code] || 0) + 1;
        if (resp.status >= 500) errors += 1;
        const inst = resp.headers.get('x-upstream-instance') || 'unknown';
        instanceCounts[inst] = (instanceCounts[inst] || 0) + 1;
      } catch (_) {
        totalRequests += 1;
        errors += 1;
        statusCounts['NETWORK_ERR'] = (statusCounts['NETWORK_ERR'] || 0) + 1;
      }
    }
  }

  await Promise.all(Array.from({ length: CONCURRENCY }, (_, i) => worker(i + 1)));
  clearInterval(sampler);

  // Pull final telemetry snapshot (includes scaleEvents and circuit breaker counters)
  let telemetry = null;
  try {
    telemetry = await fetch(`${TARGET}/api/v1/system/telemetry`).then((r) => r.json());
  } catch (_) {}

  const actualDurationSec = Number(((Date.now() - startTime) / 1000).toFixed(2));
  const avgMs = latencies.length
    ? Number((latencies.reduce((a, b) => a + b, 0) / latencies.length).toFixed(1))
    : 0;

  const summary = {
    target: TARGET,
    executedAt: new Date().toISOString(),
    concurrency: CONCURRENCY,
    durationSec: actualDurationSec,
    totalRequests,
    throughputRps: Number((totalRequests / actualDurationSec).toFixed(2)),
    errorCount: errors,
    errorRatePct: totalRequests ? Number(((errors / totalRequests) * 100).toFixed(2)) : 0,
    latencyMs: {
      min: latencies.length ? Math.min(...latencies) : 0,
      avg: avgMs,
      p50: percentile(latencies, 50),
      p95: percentile(latencies, 95),
      p99: percentile(latencies, 99),
      max: latencies.length ? Math.max(...latencies) : 0,
    },
    statusCounts,
    instanceDistribution: instanceCounts,
    timeline: perSecond,
    scaleEvents: telemetry?.gateway?.scaleEvents || [],
    database: telemetry?.database || null,
  };

  fs.mkdirSync(path.dirname(OUTPUT_FILE), { recursive: true });
  fs.writeFileSync(OUTPUT_FILE, JSON.stringify(summary, null, 2));
  console.log(JSON.stringify(summary, null, 2));
}

run().catch((err) => {
  console.error('Load test failed:', err);
  process.exit(1);
});
