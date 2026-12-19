'use strict';

const http = require('node:http');
const { URL } = require('node:url');
const { loadEnv } = require('../../shared/env');
loadEnv();

const { initSchema, closeDb, getDbInfo } = require('../../shared/db');
const {
  listProducts,
  getProductBySku,
  ingestCatalogueCsv,
} = require('../../shared/domain');
const { sendJson, readJsonBody } = require('../../shared/http-utils');
const { MetricsCollector } = require('../../shared/metrics');

const PORT = Number(process.env.PORT || 4001);
const INSTANCE_ID = process.env.INSTANCE_ID || `catalogue-${PORT}`;
const metrics = new MetricsCollector(INSTANCE_ID);

// Short-lived in-memory read cache for CQRS Query side (TTL = 5s)
let catalogueCache = { expiresAt: 0, key: '', rows: null };

function invalidateCache() {
  catalogueCache = { expiresAt: 0, key: '', rows: null };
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
        service: 'catalogue-service',
        instanceId: INSTANCE_ID,
        db: getDbInfo(),
        uptimeSec: metrics.snapshot().uptimeSec,
      });
    }

    if (req.method === 'GET' && pathname === '/metrics') {
      return finish(200, metrics.snapshot());
    }

    if (req.method === 'GET' && pathname === '/products') {
      const category = parsed.searchParams.get('category') || 'ALL';
      const search = parsed.searchParams.get('search') || '';
      const limit = parsed.searchParams.get('limit') || '50';
      const cacheKey = `${category}|${search}|${limit}`;

      if (catalogueCache.rows && catalogueCache.key === cacheKey && Date.now() < catalogueCache.expiresAt) {
        return finish(
          200,
          {
            source: 'cqrs-read-cache',
            instanceId: INSTANCE_ID,
            count: catalogueCache.rows.length,
            products: catalogueCache.rows,
          },
          { 'X-Cache': 'HIT', 'Cache-Control': 'public, max-age=5' }
        );
      }

      const rows = await listProducts({ category, search, limit });
      catalogueCache = { key: cacheKey, rows, expiresAt: Date.now() + 5000 };
      return finish(
        200,
        {
          source: 'paas-db',
          instanceId: INSTANCE_ID,
          count: rows.length,
          products: rows,
        },
        { 'X-Cache': 'MISS', 'Cache-Control': 'public, max-age=5' }
      );
    }

    if (req.method === 'GET' && pathname.startsWith('/products/')) {
      const sku = decodeURIComponent(pathname.slice('/products/'.length));
      const product = await getProductBySku(sku);
      if (!product) return finish(404, { error: `SKU '${sku}' not found` });
      return finish(200, { instanceId: INSTANCE_ID, product });
    }

    if (req.method === 'POST' && pathname === '/ingest/csv') {
      const body = await readJsonBody(req);
      const result = await ingestCatalogueCsv(body.csv || null);
      invalidateCache();
      return finish(201, { instanceId: INSTANCE_ID, ...result });
    }

    return finish(404, { error: 'Route not found on catalogue-service' });
  } catch (err) {
    return finish(err.statusCode || 500, {
      error: err.message || 'Internal error in catalogue-service',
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
          service: 'catalogue-service',
          instanceId: INSTANCE_ID,
          port: PORT,
          db: getDbInfo(),
          msg: 'listening',
        })
      );
    });
  })
  .catch((err) => {
    console.error('Failed to initialize catalogue-service:', err);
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
