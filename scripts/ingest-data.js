'use strict';

const { loadEnv } = require('../shared/env');
loadEnv();

const { initSchema, closeDb, getDbInfo } = require('../shared/db');
const {
  ingestCatalogueCsv,
  ingestBehaviourLogs,
  createOrder,
  listOrdersReadModel,
  getOrderSummary,
  getBehaviourFunnel,
} = require('../shared/domain');

const SEED_ORDERS = [
  { customerId: 'cust-101', sku: 'CM-EL-101', quantity: 1 },
  { customerId: 'cust-102', sku: 'CM-EL-103', quantity: 1 },
  { customerId: 'cust-104', sku: 'CM-AC-401', quantity: 2 },
  { customerId: 'cust-105', sku: 'CM-EL-105', quantity: 1 },
  { customerId: 'cust-107', sku: 'CM-FT-501', quantity: 2 },
  { customerId: 'cust-108', sku: 'CM-EL-102', quantity: 3 },
  { customerId: 'cust-110', sku: 'CM-AC-404', quantity: 1 },
  { customerId: 'cust-112', sku: 'CM-AP-306', quantity: 2 },
];

async function main() {
  console.log('Target database:', getDbInfo());
  await initSchema();

  const csvRes = await ingestCatalogueCsv();
  console.log('Dataset 1 (CSV Catalogue):', csvRes);

  const logsRes = await ingestBehaviourLogs();
  console.log('Dataset 3 (JSON Behaviour Logs):', logsRes);

  const existingOrders = await listOrdersReadModel({ limit: 5 });
  if (existingOrders.length === 0) {
    for (const o of SEED_ORDERS) {
      await createOrder(o);
    }
    console.log(`Dataset 2 (Orders API Seed): inserted ${SEED_ORDERS.length} baseline orders.`);
  } else {
    console.log(`Dataset 2 (Orders API Seed): skipped (${existingOrders.length}+ orders already present).`);
  }

  const summary = await getOrderSummary();
  const funnel = await getBehaviourFunnel();
  console.log('CQRS Order Summary:', JSON.stringify(summary));
  console.log('Behaviour Funnel:', JSON.stringify(funnel));
  await closeDb();
}

main().catch((err) => {
  console.error('Ingestion failed:', err);
  process.exit(1);
});
