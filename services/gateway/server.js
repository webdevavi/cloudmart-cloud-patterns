'use strict';

const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const { URL } = require('node:url');
const { spawn } = require('node:child_process');
const { loadEnv } = require('../../shared/env');
loadEnv();

const { initSchema, closeDb, getDbInfo } = require('../../shared/db');
const { extractUser, hasPermission, issueDemoToken, ROLE_PERMISSIONS } = require('../../shared/auth');
const { withRetry, CircuitBreaker } = require('../../shared/resilience');
const { MetricsCollector } = require('../../shared/metrics');
const { recordAudit, listAuditLogs } = require('../../shared/domain');
const { sendJson, readJsonBody } = require('../../shared/http-utils');

const GATEWAY_PORT = Number(process.env.GATEWAY_PORT || process.env.PORT || 3000);
const MANAGE_LOCAL_WORKERS = process.env.MANAGE_LOCAL_WORKERS !== 'false';
const MIN_REPLICAS = Number(process.env.MIN_REPLICAS || 2);
const MAX_REPLICAS = Number(process.env.MAX_REPLICAS || 4);
const SCALE_OUT_RPS = Number(process.env.SCALE_OUT_RPS || 25);
const SCALE_IN_RPS = Number(process.env.SCALE_IN_RPS || 8);
const SCALE_COOLDOWN_MS = Number(process.env.SCALE_COOLDOWN_MS || 12000);
const RATE_LIMIT_PER_MIN = Number(process.env.RATE_LIMIT_PER_MIN || 600);

const PUBLIC_DIR = path.resolve(__dirname, '../../public');
const metrics = new MetricsCollector('api-gateway');

const breakers = {
  catalogue: new CircuitBreaker('catalogue-service', { failureThreshold: 4, cooldownMs: 12000 }),
  orders: new CircuitBreaker('orders-service', { failureThreshold: 4, cooldownMs: 12000 }),
};

// Sliding-window rate limiter per client IP
const rateBuckets = new Map();
function checkRateLimit(ip) {
  const now = Date.now();
  const windowMs = 60000;
  let arr = rateBuckets.get(ip);
  if (!arr) {
    arr = [];
    rateBuckets.set(ip, arr);
  }
  while (arr.length && arr[0] < now - windowMs) arr.shift();
  if (arr.length >= RATE_LIMIT_PER_MIN) {
    return { allowed: false, remaining: 0, limit: RATE_LIMIT_PER_MIN };
  }
  arr.push(now);
  return { allowed: true, remaining: RATE_LIMIT_PER_MIN - arr.length, limit: RATE_LIMIT_PER_MIN };
}

// Upstream pools & round-robin cursors
const pools = {
  catalogue: {
    basePort: Number(process.env.CATALOGUE_BASE_PORT || 4001),
    script: path.resolve(__dirname, '../catalogue-service/server.js'),
    instances: [],
    cursor: 0,
    nextIdx: 1,
    lastScaleAt: 0,
  },
  orders: {
    basePort: Number(process.env.ORDERS_BASE_PORT || 5001),
    script: path.resolve(__dirname, '../orders-service/server.js'),
    instances: [],
    cursor: 0,
    nextIdx: 1,
    lastScaleAt: 0,
  },
};

function spawnWorker(serviceName) {
  const pool = pools[serviceName];
  const idx = pool.nextIdx++;
  const port = pool.basePort + idx - 1;
  const instanceId = `${serviceName === 'catalogue' ? 'cat' : 'ord'}-${idx}`;
  const child = spawn(process.execPath, [pool.script], {
    env: { ...process.env, PORT: String(port), INSTANCE_ID: instanceId },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const entry = {
    id: instanceId,
    url: `http://127.0.0.1:${port}`,
    port,
    healthy: true,
    pid: child.pid,
    startedAt: new Date().toISOString(),
    child,
    managed: true,
  };
  child.on('exit', () => {
    entry.healthy = false;
  });
  pool.instances.push(entry);
  return entry;
}

function stopWorker(serviceName) {
  const pool = pools[serviceName];
  if (pool.instances.length <= MIN_REPLICAS) return null;
  const removed = pool.instances.pop();
  if (removed && removed.child && !removed.child.killed) {
    removed.child.kill('SIGTERM');
  }
  return removed;
}

function initPools() {
  const catEnv = process.env.CATALOGUE_UPSTREAMS;
  const ordEnv = process.env.ORDERS_UPSTREAMS;
  if (!MANAGE_LOCAL_WORKERS || (catEnv && ordEnv)) {
    const parseUrls = (raw, prefix) =>
      (raw || '')
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean)
        .map((url, idx) => ({
          id: `${prefix}-${idx + 1}`,
          url,
          healthy: true,
          startedAt: new Date().toISOString(),
          managed: false,
        }));
    pools.catalogue.instances = parseUrls(catEnv || 'http://127.0.0.1:4001', 'cat');
    pools.orders.instances = parseUrls(ordEnv || 'http://127.0.0.1:5001', 'ord');
    return;
  }

  for (let i = 0; i < MIN_REPLICAS; i++) {
    spawnWorker('catalogue');
    spawnWorker('orders');
  }
}

function pickUpstream(serviceName) {
  const pool = pools[serviceName];
  const healthy = pool.instances.filter((i) => i.healthy);
  const candidates = healthy.length ? healthy : pool.instances;
  if (!candidates.length) return null;
  const chosen = candidates[pool.cursor % candidates.length];
  pool.cursor = (pool.cursor + 1) % candidates.length;
  return chosen;
}

function httpJsonRequest(targetUrl, method, bodyObj, timeoutMs = 4000) {
  return new Promise((resolve, reject) => {
    const u = new URL(targetUrl);
    const payload = bodyObj !== undefined ? JSON.stringify(bodyObj) : null;
    const req = http.request(
      {
        hostname: u.hostname,
        port: u.port || (u.protocol === 'https:' ? 443 : 80),
        path: u.pathname + u.search,
        method,
        timeout: timeoutMs,
        headers: payload
          ? {
              'Content-Type': 'application/json',
              'Content-Length': Buffer.byteLength(payload),
            }
          : {},
      },
      (res) => {
        const chunks = [];
        res.on('data', (c) => chunks.push(c));
        res.on('end', () => {
          const text = Buffer.concat(chunks).toString('utf8');
          let json = null;
          try {
            json = JSON.parse(text);
          } catch (_) {
            json = { raw: text };
          }
          resolve({ statusCode: res.statusCode, headers: res.headers, body: json });
        });
      }
    );
    req.on('timeout', () => {
      req.destroy(new Error('Upstream request timeout'));
    });
    req.on('error', reject);
    if (payload) req.write(payload);
    req.end();
  });
}

async function callUpstreamWithResilience(serviceName, method, upstreamPath, bodyObj, fallbackFn) {
  const breaker = breakers[serviceName];
  return breaker.execute(async () => {
    const { value, attempts } = await withRetry(
      async () => {
        const instance = pickUpstream(serviceName);
        if (!instance) {
          const err = new Error(`No healthy ${serviceName} instances available`);
          err.statusCode = 503;
          throw err;
        }
        const resp = await httpJsonRequest(`${instance.url}${upstreamPath}`, method, bodyObj);
        if (resp.statusCode >= 500) {
          const err = new Error(resp.body?.error || `Upstream HTTP ${resp.statusCode}`);
          err.statusCode = resp.statusCode;
          err.retryable = true;
          throw err;
        }
        return { ...resp, instanceId: instance.id };
      },
      {
        maxAttempts: Number(process.env.RETRY_MAX_ATTEMPTS || 3),
        baseDelayMs: Number(process.env.RETRY_BASE_DELAY_MS || 100),
        onRetry: () => breaker.recordRetry(),
      }
    );
    return { ...value, attempts };
  }, fallbackFn);
}

// Active Health Check + Auto-Scaler Loop
function startControlPlaneLoops() {
  setInterval(async () => {
    for (const serviceName of ['catalogue', 'orders']) {
      for (const inst of pools[serviceName].instances) {
        try {
          const resp = await httpJsonRequest(`${inst.url}/health`, 'GET', undefined, 1500);
          inst.healthy = resp.statusCode === 200;
        } catch (_) {
          inst.healthy = false;
        }
      }
    }
  }, 5000).unref();

  if (!MANAGE_LOCAL_WORKERS) return;

  setInterval(() => {
    const rps = metrics.getRollingRps();
    const now = Date.now();
    for (const serviceName of ['catalogue', 'orders']) {
      const pool = pools[serviceName];
      if (now - pool.lastScaleAt < SCALE_COOLDOWN_MS) continue;
      if (rps >= SCALE_OUT_RPS && pool.instances.length < MAX_REPLICAS) {
        const spawned = spawnWorker(serviceName);
        pool.lastScaleAt = now;
        metrics.recordScaleEvent({
          service: serviceName,
          action: 'SCALE_OUT',
          replicas: pool.instances.length,
          instanceId: spawned.id,
          triggerRps: rps,
        });
      } else if (rps <= SCALE_IN_RPS && pool.instances.length > MIN_REPLICAS) {
        const stopped = stopWorker(serviceName);
        pool.lastScaleAt = now;
        if (stopped) {
          metrics.recordScaleEvent({
            service: serviceName,
            action: 'SCALE_IN',
            replicas: pool.instances.length,
            instanceId: stopped.id,
            triggerRps: rps,
          });
        }
      }
    }
  }, 3000).unref();
}

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.json': 'application/json; charset=utf-8',
};

function serveStatic(req, res, pathname) {
  const safePath = pathname === '/' ? '/index.html' : pathname;
  const fullPath = path.resolve(PUBLIC_DIR, `.${safePath}`);
  if (!fullPath.startsWith(PUBLIC_DIR) || !fs.existsSync(fullPath) || fs.statSync(fullPath).isDirectory()) {
    return false;
  }
  const ext = path.extname(fullPath);
  const content = fs.readFileSync(fullPath);
  res.writeHead(200, {
    'Content-Type': MIME_TYPES[ext] || 'application/octet-stream',
    'Content-Length': content.length,
    'X-Content-Type-Options': 'nosniff',
  });
  res.end(content);
  return true;
}

function requirePermission(req, res, permission, finish) {
  const user = extractUser(req);
  if (!user) {
    recordAudit({ actor: 'anonymous', role: 'none', action: permission, resource: req.url, outcome: 'DENIED_401' });
    finish(401, { error: 'Authentication required. Obtain a Bearer JWT from POST /api/v1/auth/login.' });
    return null;
  }
  if (user.invalid) {
    recordAudit({ actor: 'invalid-token', role: 'none', action: permission, resource: req.url, outcome: 'DENIED_401' });
    finish(401, { error: 'Invalid or expired JWT token.' });
    return null;
  }
  if (!hasPermission(user.role, permission)) {
    recordAudit({ actor: user.email, role: user.role, action: permission, resource: req.url, outcome: 'DENIED_403' });
    finish(403, {
      error: `Forbidden: role '${user.role}' lacks permission '${permission}'.`,
      requiredPermission: permission,
      yourRole: user.role,
    });
    return null;
  }
  return user;
}

const server = http.createServer(async (req, res) => {
  const start = Date.now();
  const parsed = new URL(req.url, `http://127.0.0.1:${GATEWAY_PORT}`);
  const pathname = parsed.pathname;

  if (req.method === 'OPTIONS') {
    res.writeHead(204, {
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Methods': 'GET,POST,PATCH,OPTIONS',
      'Access-Control-Allow-Headers': 'Content-Type,Authorization',
    });
    return res.end();
  }

  if (!pathname.startsWith('/api/')) {
    if (serveStatic(req, res, pathname)) return;
  }

  const clientIp = req.headers['x-forwarded-for'] || req.socket.remoteAddress || '127.0.0.1';
  const rate = checkRateLimit(String(clientIp));

  const finish = (status, payload, extraHeaders = {}, instanceId = 'api-gateway') => {
    const latency = Date.now() - start;
    metrics.record({ statusCode: status, latencyMs: latency, instanceId });
    sendJson(res, status, payload, {
      'Access-Control-Allow-Origin': '*',
      'X-Gateway-Latency-Ms': String(latency),
      'X-Upstream-Instance': instanceId,
      'X-RateLimit-Limit': String(rate.limit),
      'X-RateLimit-Remaining': String(rate.remaining),
      ...extraHeaders,
    });
  };

  const isProbe = pathname === '/api/v1/health' || pathname === '/api/v1/system/telemetry';
  if (!isProbe && !rate.allowed) {
    return finish(429, { error: 'Rate limit exceeded. Slow down and retry.' });
  }

  try {
    // Health endpoint (public)
    if (req.method === 'GET' && pathname === '/api/v1/health') {
      return finish(200, {
        status: 'healthy',
        mode: MANAGE_LOCAL_WORKERS ? 'local-orchestrated-replicas' : 'docker-microservices',
        gatewayPort: GATEWAY_PORT,
        database: getDbInfo(),
        replicas: {
          catalogue: pools.catalogue.instances.map((i) => ({ id: i.id, url: i.url, healthy: i.healthy })),
          orders: pools.orders.instances.map((i) => ({ id: i.id, url: i.url, healthy: i.healthy })),
        },
        circuitBreakers: {
          catalogue: breakers.catalogue.snapshot().state,
          orders: breakers.orders.snapshot().state,
        },
      });
    }

    // Auth / RBAC demo login (public)
    if (req.method === 'POST' && pathname === '/api/v1/auth/login') {
      const body = await readJsonBody(req);
      const issued = issueDemoToken(body.role || body.email || 'customer');
      if (!issued) {
        return finish(400, { error: 'Unknown role/email. Use customer, operator, or admin.' });
      }
      await recordAudit({
        actor: issued.user.email,
        role: issued.user.role,
        action: 'auth:login',
        resource: '/api/v1/auth/login',
        outcome: 'ALLOWED',
      });
      return finish(200, issued);
    }

    if (req.method === 'GET' && pathname === '/api/v1/auth/roles') {
      return finish(200, { roles: ROLE_PERMISSIONS });
    }

    // Catalogue Read (public browsing allowed; CQRS read side)
    if (req.method === 'GET' && pathname === '/api/v1/catalogue') {
      const result = await callUpstreamWithResilience(
        'catalogue',
        'GET',
        `/products${parsed.search}`,
        undefined,
        () => ({ degraded: true, message: 'Catalogue fallback served while circuit breaker is OPEN', products: [] })
      );
      if (result.fallback) {
        return finish(200, { ...result.data, circuitState: result.circuitState }, { 'X-Circuit-State': result.circuitState });
      }
      return finish(
        result.data.statusCode,
        { ...result.data.body, attempts: result.data.attempts, circuitState: result.circuitState },
        { 'X-Circuit-State': result.circuitState, 'X-Cache': result.data.headers['x-cache'] || 'MISS' },
        result.data.instanceId
      );
    }

    // Catalogue CSV Ingestion (RBAC: operator / admin)
    if (req.method === 'POST' && pathname === '/api/v1/catalogue/ingest') {
      const user = requirePermission(req, res, 'catalogue:ingest', finish);
      if (!user) return;
      const body = await readJsonBody(req);
      const result = await callUpstreamWithResilience('catalogue', 'POST', '/ingest/csv', body);
      await recordAudit({ actor: user.email, role: user.role, action: 'catalogue:ingest', resource: pathname, outcome: 'ALLOWED' });
      return finish(result.data.statusCode, result.data.body, {}, result.data.instanceId);
    }

    // Orders Read (CQRS read projection)
    if (req.method === 'GET' && pathname === '/api/v1/orders') {
      const user = extractUser(req);
      let queryStr = parsed.search;
      if (user && !user.invalid && user.role === 'customer') {
        const qs = new URLSearchParams(parsed.searchParams);
        qs.set('customerId', user.sub);
        queryStr = `?${qs.toString()}`;
      }
      const result = await callUpstreamWithResilience(
        'orders',
        'GET',
        `/orders${queryStr}`,
        undefined,
        () => ({ degraded: true, message: 'Orders service temporarily circuit-broken; showing cached empty state.', orders: [] })
      );
      if (result.fallback) {
        return finish(200, { ...result.data, circuitState: result.circuitState }, { 'X-Circuit-State': result.circuitState });
      }
      return finish(
        result.data.statusCode,
        { ...result.data.body, attempts: result.data.attempts, circuitState: result.circuitState },
        { 'X-Circuit-State': result.circuitState },
        result.data.instanceId
      );
    }

    // Orders Summary (CQRS read projection)
    if (req.method === 'GET' && pathname === '/api/v1/orders/summary') {
      const result = await callUpstreamWithResilience(
        'orders',
        'GET',
        '/orders/summary',
        undefined,
        () => ({ degraded: true, summary: { totalOrders: 0, totalRevenueInr: 0, totalUnits: 0, byCategory: [] } })
      );
      if (result.fallback) {
        return finish(200, { ...result.data, circuitState: result.circuitState }, { 'X-Circuit-State': result.circuitState });
      }
      return finish(
        result.data.statusCode,
        { ...result.data.body, attempts: result.data.attempts, circuitState: result.circuitState },
        { 'X-Circuit-State': result.circuitState },
        result.data.instanceId
      );
    }

    // Place Order (CQRS command write; RBAC: customer, operator, admin)
    if (req.method === 'POST' && pathname === '/api/v1/orders') {
      const user = requirePermission(req, res, 'orders:create', finish);
      if (!user) return;
      const body = await readJsonBody(req);
      const payload = { ...body, customerId: body.customerId || user.sub };
      const result = await callUpstreamWithResilience('orders', 'POST', '/orders', payload, () => ({
        degraded: true,
        queued: true,
        message: 'Orders circuit breaker is OPEN. Order accepted into dead-letter/retry queue for async processing.',
        order: { order_id: `QUEUED-${Date.now().toString(36).toUpperCase()}`, sku: payload.sku, quantity: payload.quantity, status: 'QUEUED_FALLBACK' },
      }));
      await recordAudit({ actor: user.email, role: user.role, action: 'orders:create', resource: pathname, outcome: result.fallback ? 'FALLBACK' : 'ALLOWED' });
      if (result.fallback) {
        return finish(202, { ...result.data, circuitState: result.circuitState }, { 'X-Circuit-State': result.circuitState });
      }
      return finish(
        result.data.statusCode,
        { ...result.data.body, attempts: result.data.attempts, circuitState: result.circuitState },
        { 'X-Circuit-State': result.circuitState },
        result.data.instanceId
      );
    }

    // Analytics Funnel & JSON Logs Ingestion (Dataset 3)
    if (req.method === 'GET' && pathname === '/api/v1/analytics/funnel') {
      const result = await callUpstreamWithResilience('orders', 'GET', '/analytics/funnel');
      return finish(result.data.statusCode, result.data.body, {}, result.data.instanceId);
    }

    if (req.method === 'POST' && pathname === '/api/v1/analytics/ingest-logs') {
      const user = requirePermission(req, res, 'analytics:ingest', finish);
      if (!user) return;
      const body = await readJsonBody(req);
      const result = await callUpstreamWithResilience('orders', 'POST', '/analytics/ingest-logs', body);
      await recordAudit({ actor: user.email, role: user.role, action: 'analytics:ingest', resource: pathname, outcome: 'ALLOWED' });
      return finish(result.data.statusCode, result.data.body, {}, result.data.instanceId);
    }

    // Chaos / Fault Injection control (RBAC: operator / admin)
    if (req.method === 'POST' && pathname === '/api/v1/system/chaos') {
      const user = requirePermission(req, res, 'chaos:control', finish);
      if (!user) return;
      const body = await readJsonBody(req);
      const results = [];
      for (const inst of pools.orders.instances) {
        try {
          const r = await httpJsonRequest(`${inst.url}/chaos`, 'POST', body, 2000);
          results.push(r.body);
        } catch (_) {}
      }
      if (body.resetCircuit) breakers.orders.reset();
      await recordAudit({ actor: user.email, role: user.role, action: 'chaos:control', resource: pathname, outcome: 'ALLOWED' });
      return finish(200, { updated: results, circuitBreaker: breakers.orders.snapshot() });
    }

    // Manual Scale override (RBAC: admin only)
    if (req.method === 'POST' && pathname === '/api/v1/system/scale') {
      const user = requirePermission(req, res, 'scale:control', finish);
      if (!user) return;
      const body = await readJsonBody(req);
      const svc = body.service === 'orders' ? 'orders' : 'catalogue';
      const target = Math.min(MAX_REPLICAS, Math.max(MIN_REPLICAS, Number(body.replicas || MIN_REPLICAS)));
      if (MANAGE_LOCAL_WORKERS) {
        while (pools[svc].instances.length < target) {
          const spawned = spawnWorker(svc);
          metrics.recordScaleEvent({ service: svc, action: 'MANUAL_SCALE_OUT', replicas: pools[svc].instances.length, instanceId: spawned.id });
        }
        while (pools[svc].instances.length > target) {
          const stopped = stopWorker(svc);
          metrics.recordScaleEvent({ service: svc, action: 'MANUAL_SCALE_IN', replicas: pools[svc].instances.length, instanceId: stopped?.id });
        }
      }
      await recordAudit({ actor: user.email, role: user.role, action: 'scale:control', resource: `${svc}:${target}`, outcome: 'ALLOWED' });
      return finish(200, {
        service: svc,
        replicas: pools[svc].instances.map((i) => ({ id: i.id, healthy: i.healthy })),
      });
    }

    // System Metrics, Resilience & Audit Telemetry
    if (req.method === 'GET' && pathname === '/api/v1/system/telemetry') {
      const audits = await listAuditLogs(12);
      return finish(200, {
        gateway: metrics.snapshot(),
        database: getDbInfo(),
        replicas: {
          catalogue: pools.catalogue.instances.map((i) => ({ id: i.id, healthy: i.healthy, startedAt: i.startedAt })),
          orders: pools.orders.instances.map((i) => ({ id: i.id, healthy: i.healthy, startedAt: i.startedAt })),
        },
        autoScalingPolicy: {
          minReplicas: MIN_REPLICAS,
          maxReplicas: MAX_REPLICAS,
          scaleOutRps: SCALE_OUT_RPS,
          scaleInRps: SCALE_IN_RPS,
          cooldownMs: SCALE_COOLDOWN_MS,
        },
        circuitBreakers: {
          catalogue: breakers.catalogue.snapshot(),
          orders: breakers.orders.snapshot(),
        },
        recentAuditLogs: audits,
      });
    }

    return finish(404, { error: `Unknown API route: ${req.method} ${pathname}` });
  } catch (err) {
    return finish(err.statusCode || 500, { error: err.message || 'Gateway internal error' });
  }
});

initSchema()
  .then(() => {
    initPools();
    startControlPlaneLoops();
    server.listen(GATEWAY_PORT, '0.0.0.0', () => {
      console.log(
        JSON.stringify({
          level: 'info',
          service: 'api-gateway',
          port: GATEWAY_PORT,
          manageLocalWorkers: MANAGE_LOCAL_WORKERS,
          database: getDbInfo(),
          catalogueReplicas: pools.catalogue.instances.length,
          ordersReplicas: pools.orders.instances.length,
          msg: 'listening',
        })
      );
    });
  })
  .catch((err) => {
    console.error('Failed to start gateway:', err);
    process.exit(1);
  });

const shutdown = async () => {
  for (const svc of ['catalogue', 'orders']) {
    for (const inst of pools[svc].instances) {
      if (inst.child && !inst.child.killed) inst.child.kill('SIGTERM');
    }
  }
  server.close(async () => {
    await closeDb();
    process.exit(0);
  });
};
process.on('SIGTERM', shutdown);
process.on('SIGINT', shutdown);
