'use strict';

const http = require('node:http');
const { URL } = require('node:url');
const { loadEnv } = require('../../shared/env');
loadEnv();

const { initSchema, closeDb, getDbInfo } = require('../../shared/db');
const {
  createOrder,
  updateOrderStatus,
  listOrdersReadModel,
  getOrderSummary,
  ingestBehaviourLogs,
  getBehaviourFunnel,
} = require('../../shared/domain');
const { sendJson, readJsonBody } = require('../../shared/http-utils');
const { MetricsCollector } = require('../../shared/metrics');

const PORT = Number(process.env.PORT || 5001);
const INSTANCE_ID = process.env.INSTANCE_ID || `orders-${PORT}`;
const metrics = new MetricsCollector(INSTANCE_ID);

// Fault-injection state for demonstrating Retry & Circuit Breaker resilience patterns
let chaosState = {
  failRate: 0, // 0..1 probability of simulated transient 503
  extraLatencyMs: 0,
};

function maybeInjectFault() {
  if (chaosState.failRate > 0 && Math.random() < chaosState.failRate) {
    const err = new Error(`Simulated transient downstream fault on ${INSTANCE_ID}`);
    err.statusCode = 503;
    err.retryable = true;
    throw err;
  }
}

const server = http.createServer(async (req, res) => {
  const start = Date.now();
  const parsed = new URL(req.url, `http://127.0.0.1:${PORT}`);
  const pathname = parsed.pathname;

  const finish = (status, payload, headers = {}) => {
    const latency = Date.now() - start;
    metrics.record({ statusCode: status, latencyMs: latency, instanceId: INSTANCE_ID });
    sendJson(res, status, payload, {
      'X-Service-Instance': INSTANCE_ID,
      'X-Response-Time-Ms': String(latency),
      ...headers,
    });
  };

  try {
    if (req.method === 'GET' && pathname === '/health') {
      return finish(200, {
        status: 'healthy',
        service: 'orders-service',
        instanceId: INSTANCE_ID,
        chaos: chaosState,
        db: getDbInfo(),
        uptimeSec: metrics.snapshot().uptimeSec,
      });
    }

    if (req.method === 'GET' && pathname === '/metrics') {
      return finish(200, metrics.snapshot());
    }

    if (req.method === 'POST' && pathname === '/chaos') {
      const body = await readJsonBody(req);
      chaosState = {
        failRate: Math.min(1, Math.max(0, Number(body.failRate ?? 0))),
        extraLatencyMs: Math.min(2000, Math.max(0, Number(body.extraLatencyMs ?? 0))),
      };
      return finish(200, { instanceId: INSTANCE_ID, chaos: chaosState });
    }

    if (chaosState.extraLatencyMs > 0) {
      await new Promise((r) => setTimeout(r, chaosState.extraLatencyMs));
    }

    // CQRS Read Side: Orders list
    if (req.method === 'GET' && pathname === '/orders') {
      maybeInjectFault();
      const customerId = parsed.searchParams.get('customerId') || null;
      const limit = parsed.searchParams.get('limit') || '25';
      const orders = await listOrdersReadModel({ customerId, limit });
      return finish(200, {
        source: 'cqrs-read-projection',
        instanceId: INSTANCE_ID,
        count: orders.length,
        orders,
      });
    }

    // CQRS Read Side: Pre-aggregated Summary
    if (req.method === 'GET' && pathname === '/orders/summary') {
      maybeInjectFault();
      const summary = await getOrderSummary();
      return finish(200, {
        source: 'cqrs-read-projection',
        instanceId: INSTANCE_ID,
        summary,
      });
    }

    // CQRS Command Side: Create Order
    if (req.method === 'POST' && pathname === '/orders') {
      maybeInjectFault();
      const body = await readJsonBody(req);
      const order = await createOrder({
        customerId: body.customerId || body.customer_id || 'cust-101',
        sku: body.sku,
        quantity: body.quantity,
        region: body.region || 'ap-southeast-1',
      });
      return finish(201, {
        source: 'cqrs-command-write',
        instanceId: INSTANCE_ID,
        order,
      });
    }

    // CQRS Command Side: Update Order Status
    if (req.method === 'PATCH' && pathname.startsWith('/orders/') && pathname.endsWith('/status')) {
      maybeInjectFault();
      const orderId = decodeURIComponent(pathname.slice('/orders/'.length, -'/status'.length));
      const body = await readJsonBody(req);
      const updated = await updateOrderStatus(orderId, body.status);
      return finish(200, { instanceId: INSTANCE_ID, ...updated });
    }

    // User Behaviour Logs Analytics (Dataset 3: JSON bucket ingestion)
    if (req.method === 'POST' && pathname === '/analytics/ingest-logs') {
      const body = await readJsonBody(req);
      const result = await ingestBehaviourLogs(body.events || null);
      return finish(201, { instanceId: INSTANCE_ID, ...result });
    }

    if (req.method === 'GET' && pathname === '/analytics/funnel') {
      const funnel = await getBehaviourFunnel();
      return finish(200, { instanceId: INSTANCE_ID, funnel });
    }

    return finish(404, { error: 'Route not found on orders-service' });
  } catch (err) {
    return finish(err.statusCode || 500, {
      error: err.message || 'Internal error in orders-service',
      instanceId: INSTANCE_ID,
    });
  }
});

initSchema()
  .then(() => {
    server.listen(PORT, '0.0.0.0', () => {
      console.log(
        JSON.stringify({
          level: 'info',
          service: 'orders-service',
          instanceId: INSTANCE_ID,
          port: PORT,
          db: getDbInfo(),
          msg: 'listening',
        })
      );
    });
  })
  .catch((err) => {
    console.error('Failed to initialize orders-service:', err);
    process.exit(1);
  });

const shutdown = async () => {
  server.close(async () => {
    await closeDb();
    process.exit(0);
  });
};
process.on('SIGTERM', shutdown);
process.on('SIGINT', shutdown);
