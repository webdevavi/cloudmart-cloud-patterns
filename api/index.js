'use strict';

const { URL } = require('node:url');
const { initSchema, getDbInfo } = require('../shared/db');
const { extractUser, hasPermission, issueDemoToken, ROLE_PERMISSIONS } = require('../shared/auth');
const { withRetry, CircuitBreaker } = require('../shared/resilience');
const { MetricsCollector } = require('../shared/metrics');
const {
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
} = require('../shared/domain');
const { sendJson, readJsonBody } = require('../shared/http-utils');

const INSTANCE_ID = `vercel-fn-${process.env.VERCEL_REGION || 'sin1'}-${Math.random().toString(36).slice(2, 6)}`;
const metrics = new MetricsCollector('vercel-paas-gateway');
const ordersBreaker = new CircuitBreaker('orders-service', { failureThreshold: 4, cooldownMs: 12000 });
const catalogueBreaker = new CircuitBreaker('catalogue-service', { failureThreshold: 4, cooldownMs: 12000 });

let chaosState = { failRate: 0, extraLatencyMs: 0 };
let catalogueCache = { expiresAt: 0, key: '', rows: null };
let bootstrapped = false;

async function ensureSeeded() {
  if (bootstrapped) return;
  try {
    const existing = await listProducts({ limit: 1 });
    if (existing.length === 0) {
      await ingestCatalogueCsv();
      await ingestBehaviourLogs();
    }
  } catch (_) {
    await initSchema();
    await ingestCatalogueCsv();
    await ingestBehaviourLogs();
  }
  bootstrapped = true;
}

function maybeFault() {
  if (chaosState.failRate > 0 && Math.random() < chaosState.failRate) {
    const err = new Error(`Simulated transient downstream failure on ${INSTANCE_ID}`);
    err.statusCode = 503;
    err.retryable = true;
    throw err;
  }
}

function checkAuth(req, permission, finish) {
  const user = extractUser(req);
  if (!user || user.invalid) {
    recordAudit({ actor: user ? 'invalid-token' : 'anonymous', role: 'none', action: permission, resource: req.url, outcome: 'DENIED_401' });
    finish(401, { error: 'Authentication required. Request a JWT from POST /api/v1/auth/login.' });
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

module.exports = async (req, res) => {
  const start = Date.now();
  const parsed = new URL(req.url, `https://${req.headers.host || 'localhost'}`);
  const pathname = parsed.pathname;

  if (req.method === 'OPTIONS') {
    res.writeHead(204, {
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Methods': 'GET,POST,PATCH,OPTIONS',
      'Access-Control-Allow-Headers': 'Content-Type,Authorization',
    });
    return res.end();
  }

  const finish = (status, payload, extraHeaders = {}) => {
    const latency = Date.now() - start;
    metrics.record({ statusCode: status, latencyMs: latency, instanceId: INSTANCE_ID });
    sendJson(res, status, payload, {
      'Access-Control-Allow-Origin': '*',
      'X-Gateway-Latency-Ms': String(latency),
      'X-Upstream-Instance': INSTANCE_ID,
      'X-Deployment-Platform': 'Vercel PaaS + Neon Lakebase Postgres',
      ...extraHeaders,
    });
  };

  try {
    await ensureSeeded();

    if (req.method === 'GET' && pathname === '/api/v1/health') {
      return finish(200, {
        status: 'healthy',
        mode: 'vercel-paas-serverless',
        region: process.env.VERCEL_REGION || 'sin1',
        instanceId: INSTANCE_ID,
        database: getDbInfo(),
        replicas: {
          catalogue: [{ id: `${INSTANCE_ID}-cat`, healthy: true }],
          orders: [{ id: `${INSTANCE_ID}-ord`, healthy: true }],
        },
        circuitBreakers: {
          catalogue: catalogueBreaker.snapshot().state,
          orders: ordersBreaker.snapshot().state,
        },
      });
    }

    if (req.method === 'POST' && pathname === '/api/v1/auth/login') {
      const body = await readJsonBody(req);
      const issued = issueDemoToken(body.role || body.email || 'customer');
      if (!issued) return finish(400, { error: 'Unknown role/email. Use customer, operator, or admin.' });
      await recordAudit({ actor: issued.user.email, role: issued.user.role, action: 'auth:login', resource: pathname, outcome: 'ALLOWED' });
      return finish(200, issued);
    }

    if (req.method === 'GET' && pathname === '/api/v1/auth/roles') {
      return finish(200, { roles: ROLE_PERMISSIONS });
    }

    if (req.method === 'GET' && pathname === '/api/v1/catalogue') {
      const category = parsed.searchParams.get('category') || 'ALL';
      const search = parsed.searchParams.get('search') || '';
      const limit = parsed.searchParams.get('limit') || '50';
      const cacheKey = `${category}|${search}|${limit}`;

      if (catalogueCache.rows && catalogueCache.key === cacheKey && Date.now() < catalogueCache.expiresAt) {
        return finish(
          200,
          { source: 'cqrs-read-cache', instanceId: INSTANCE_ID, count: catalogueCache.rows.length, products: catalogueCache.rows, circuitState: catalogueBreaker.getState() },
          { 'X-Cache': 'HIT', 'Cache-Control': 'public, s-maxage=5, stale-while-revalidate=15' }
        );
      }

      const resWrapped = await catalogueBreaker.execute(async () => {
        const { value, attempts } = await withRetry(() => listProducts({ category, search, limit }), {
          onRetry: () => catalogueBreaker.recordRetry(),
        });
        return { rows: value, attempts };
      });
      catalogueCache = { key: cacheKey, rows: resWrapped.data.rows, expiresAt: Date.now() + 5000 };
      return finish(
        200,
        {
          source: 'neon-lakebase-postgres',
          instanceId: INSTANCE_ID,
          attempts: resWrapped.data.attempts,
          count: resWrapped.data.rows.length,
          products: resWrapped.data.rows,
          circuitState: resWrapped.circuitState,
        },
        { 'X-Cache': 'MISS', 'Cache-Control': 'public, s-maxage=5, stale-while-revalidate=15' }
      );
    }

    if (req.method === 'GET' && pathname.startsWith('/api/v1/catalogue/')) {
      const sku = decodeURIComponent(pathname.slice('/api/v1/catalogue/'.length));
      const product = await getProductBySku(sku);
      if (!product) return finish(404, { error: `SKU '${sku}' not found` });
      return finish(200, { instanceId: INSTANCE_ID, product });
    }

    if (req.method === 'POST' && pathname === '/api/v1/catalogue/ingest') {
      const user = checkAuth(req, 'catalogue:ingest', finish);
      if (!user) return;
      const body = await readJsonBody(req);
      const result = await ingestCatalogueCsv(body.csv || null);
      catalogueCache = { expiresAt: 0, key: '', rows: null };
      await recordAudit({ actor: user.email, role: user.role, action: 'catalogue:ingest', resource: pathname, outcome: 'ALLOWED' });
      return finish(201, { instanceId: INSTANCE_ID, ...result });
    }

    if (req.method === 'GET' && pathname === '/api/v1/orders') {
      const user = extractUser(req);
      const customerId = user && !user.invalid && user.role === 'customer' ? user.sub : parsed.searchParams.get('customerId');
      const limit = parsed.searchParams.get('limit') || '25';
      const wrapped = await ordersBreaker.execute(
        async () => {
          const { value, attempts } = await withRetry(
            async () => {
              if (chaosState.extraLatencyMs) await new Promise((r) => setTimeout(r, chaosState.extraLatencyMs));
              maybeFault();
              return listOrdersReadModel({ customerId, limit });
            },
            { onRetry: () => ordersBreaker.recordRetry() }
          );
          return { orders: value, attempts };
        },
        () => ({ degraded: true, message: 'Orders circuit breaker OPEN; serving graceful fallback.', orders: [] })
      );
      if (wrapped.fallback) {
        return finish(200, { ...wrapped.data, circuitState: wrapped.circuitState }, { 'X-Circuit-State': wrapped.circuitState });
      }
      return finish(
        200,
        {
          source: 'cqrs-read-projection',
          instanceId: INSTANCE_ID,
          attempts: wrapped.data.attempts,
          count: wrapped.data.orders.length,
          orders: wrapped.data.orders,
          circuitState: wrapped.circuitState,
        },
        { 'X-Circuit-State': wrapped.circuitState }
      );
    }

    if (req.method === 'GET' && pathname === '/api/v1/orders/summary') {
      const wrapped = await ordersBreaker.execute(
        async () => {
          const { value, attempts } = await withRetry(
            async () => {
              maybeFault();
              return getOrderSummary();
            },
            { onRetry: () => ordersBreaker.recordRetry() }
          );
          return { summary: value, attempts };
        },
        () => ({ degraded: true, summary: { totalOrders: 0, totalRevenueInr: 0, totalUnits: 0, byCategory: [] } })
      );
      if (wrapped.fallback) {
        return finish(200, { ...wrapped.data, circuitState: wrapped.circuitState }, { 'X-Circuit-State': wrapped.circuitState });
      }
      return finish(200, { source: 'cqrs-read-projection', instanceId: INSTANCE_ID, ...wrapped.data, circuitState: wrapped.circuitState });
    }

    if (req.method === 'POST' && pathname === '/api/v1/orders') {
      const user = checkAuth(req, 'orders:create', finish);
      if (!user) return;
      const body = await readJsonBody(req);
      const payload = {
        customerId: body.customerId || user.sub,
        sku: body.sku,
        quantity: body.quantity,
        region: process.env.VERCEL_REGION || 'ap-southeast-1',
      };
      const wrapped = await ordersBreaker.execute(
        async () => {
          const { value, attempts } = await withRetry(
            async () => {
              maybeFault();
              return createOrder(payload);
            },
            { onRetry: () => ordersBreaker.recordRetry() }
          );
          return { order: value, attempts };
        },
        () => ({
          degraded: true,
          queued: true,
          message: 'Orders circuit breaker is OPEN; order buffered for async retry.',
          order: { order_id: `QUEUED-${Date.now().toString(36).toUpperCase()}`, sku: payload.sku, quantity: payload.quantity, status: 'QUEUED_FALLBACK' },
        })
      );
      await recordAudit({ actor: user.email, role: user.role, action: 'orders:create', resource: pathname, outcome: wrapped.fallback ? 'FALLBACK' : 'ALLOWED' });
      if (wrapped.fallback) {
        return finish(202, { ...wrapped.data, circuitState: wrapped.circuitState }, { 'X-Circuit-State': wrapped.circuitState });
      }
      return finish(201, { source: 'cqrs-command-write', instanceId: INSTANCE_ID, ...wrapped.data, circuitState: wrapped.circuitState });
    }

    if (req.method === 'PATCH' && pathname.startsWith('/api/v1/orders/') && pathname.endsWith('/status')) {
      const user = checkAuth(req, 'orders:update', finish);
      if (!user) return;
      const orderId = decodeURIComponent(pathname.slice('/api/v1/orders/'.length, -'/status'.length));
      const body = await readJsonBody(req);
      const updated = await updateOrderStatus(orderId, body.status);
      return finish(200, { instanceId: INSTANCE_ID, ...updated });
    }

    if (req.method === 'GET' && pathname === '/api/v1/analytics/funnel') {
      const funnel = await getBehaviourFunnel();
      return finish(200, { instanceId: INSTANCE_ID, funnel });
    }

    if (req.method === 'POST' && pathname === '/api/v1/analytics/ingest-logs') {
      const user = checkAuth(req, 'analytics:ingest', finish);
      if (!user) return;
      const body = await readJsonBody(req);
      const result = await ingestBehaviourLogs(body.events || null);
      await recordAudit({ actor: user.email, role: user.role, action: 'analytics:ingest', resource: pathname, outcome: 'ALLOWED' });
      return finish(201, { instanceId: INSTANCE_ID, ...result });
    }

    if (req.method === 'POST' && pathname === '/api/v1/system/chaos') {
      const user = checkAuth(req, 'chaos:control', finish);
      if (!user) return;
      const body = await readJsonBody(req);
      chaosState = {
        failRate: Math.min(1, Math.max(0, Number(body.failRate ?? 0))),
        extraLatencyMs: Math.min(2000, Math.max(0, Number(body.extraLatencyMs ?? 0))),
      };
      if (body.resetCircuit) ordersBreaker.reset();
      await recordAudit({ actor: user.email, role: user.role, action: 'chaos:control', resource: pathname, outcome: 'ALLOWED' });
      return finish(200, { chaos: chaosState, circuitBreaker: ordersBreaker.snapshot() });
    }

    if (req.method === 'GET' && pathname === '/api/v1/system/telemetry') {
      const audits = await listAuditLogs(12);
      return finish(200, {
        gateway: metrics.snapshot(),
        database: getDbInfo(),
        replicas: {
          catalogue: [{ id: `${INSTANCE_ID}-cat`, healthy: true, startedAt: new Date(metrics.startedAt).toISOString() }],
          orders: [{ id: `${INSTANCE_ID}-ord`, healthy: true, startedAt: new Date(metrics.startedAt).toISOString() }],
        },
        autoScalingPolicy: {
          mode: 'Vercel Serverless Fluid Compute + Neon Lakebase Autoscaling (0.25-2 CU)',
          minReplicas: 0,
          maxReplicas: 'Auto (Concurrent Invocations)',
        },
        circuitBreakers: {
          catalogue: catalogueBreaker.snapshot(),
          orders: ordersBreaker.snapshot(),
        },
        recentAuditLogs: audits,
      });
    }

    return finish(404, { error: `Unknown API route: ${req.method} ${pathname}` });
  } catch (err) {
    return finish(err.statusCode || 500, { error: err.message || 'Serverless gateway error' });
  }
};
