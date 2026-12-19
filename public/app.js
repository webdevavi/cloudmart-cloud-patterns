'use strict';

let authToken = null;
let currentRole = 'admin';
let productsCache = [];

const $ = (id) => document.getElementById(id);

function formatInr(n) {
  return 'INR ' + Number(n || 0).toLocaleString('en-IN');
}

async function apiFetch(path, options = {}) {
  const headers = { 'Content-Type': 'application/json', ...(options.headers || {}) };
  if (authToken) headers['Authorization'] = `Bearer ${authToken}`;
  const res = await fetch(path, { ...options, headers });
  const data = await res.json().catch(() => ({}));
  return { status: res.status, ok: res.ok, headers: res.headers, data };
}

function showFeedback(message, isError = false) {
  const el = $('actionFeedback');
  el.textContent = message;
  el.className = isError ? 'feedback error' : 'feedback';
}

function appendChaosLog(line) {
  const el = $('chaosLog');
  const ts = new Date().toLocaleTimeString();
  el.textContent = `[${ts}] ${line}\n` + el.textContent;
}

async function loginAs(role) {
  currentRole = role;
  const res = await apiFetch('/api/v1/auth/login', {
    method: 'POST',
    body: JSON.stringify({ role }),
  });
  if (res.ok && res.data.token) {
    authToken = res.data.token;
    appendChaosLog(`Switched RBAC session to ${res.data.user.role} (${res.data.user.email})`);
  }
}

async function loadCatalogue() {
  const cat = $('categoryFilter').value;
  const q = $('searchInput').value.trim();
  const params = new URLSearchParams();
  if (cat && cat !== 'ALL') params.set('category', cat);
  if (q) params.set('search', q);
  const res = await apiFetch(`/api/v1/catalogue?${params.toString()}`);
  const rows = res.data.products || [];
  productsCache = rows;

  const tbody = $('catalogueBody');
  if (!rows.length) {
    tbody.innerHTML = '<tr><td colspan="7" class="muted">No matching SKUs found.</td></tr>';
  } else {
    tbody.innerHTML = rows
      .slice(0, 15)
      .map(
        (p) => `
        <tr>
          <td class="mono">${p.sku}</td>
          <td>${p.name}</td>
          <td>${p.category}</td>
          <td>${formatInr(p.price_inr)}</td>
          <td>${p.stock}</td>
          <td class="mono">${p.warehouse}</td>
          <td><button class="btn small secondary" data-buy="${p.sku}">Select</button></td>
        </tr>`
      )
      .join('');
    tbody.querySelectorAll('[data-buy]').forEach((btn) => {
      btn.addEventListener('click', () => {
        $('orderSku').value = btn.getAttribute('data-buy');
        $('orderQty').focus();
      });
    });
  }

  const skuSelect = $('orderSku');
  if (skuSelect.options.length === 0 && rows.length > 0) {
    skuSelect.innerHTML = rows
      .map((p) => `<option value="${p.sku}">${p.sku} — ${p.name} (${formatInr(p.price_inr)})</option>`)
      .join('');
  }
}

async function loadOrdersAndSummary() {
  const [ordersRes, summaryRes] = await Promise.all([
    apiFetch('/api/v1/orders?limit=12'),
    apiFetch('/api/v1/orders/summary'),
  ]);

  const summary = summaryRes.data.summary || {};
  $('kpiSkus').textContent = summary.skuCount ?? productsCache.length;
  $('kpiStock').textContent = `${Number(summary.totalStock || 0).toLocaleString('en-IN')} units across 3 warehouses`;
  $('kpiOrders').textContent = summary.totalOrders ?? 0;
  $('kpiRevenue').textContent = `Revenue: ${formatInr(summary.totalRevenueInr || 0)}`;

  const orders = ordersRes.data.orders || [];
  const tbody = $('ordersBody');
  if (ordersRes.data.degraded) {
    tbody.innerHTML = `<tr><td colspan="6" class="muted">${ordersRes.data.message}</td></tr>`;
    return;
  }
  if (!orders.length) {
    tbody.innerHTML = '<tr><td colspan="6" class="muted">No orders yet. Place one on the right.</td></tr>';
    return;
  }
  tbody.innerHTML = orders
    .map(
      (o) => `
      <tr>
        <td class="mono">${o.order_id}</td>
        <td class="mono">${o.customer_id}</td>
        <td>${o.product_name}</td>
        <td>${o.quantity}</td>
        <td>${formatInr(o.total_inr)}</td>
        <td><span class="badge">${o.status}</span></td>
      </tr>`
    )
    .join('');
}

async function loadFunnel() {
  const res = await apiFetch('/api/v1/analytics/funnel');
  const f = res.data.funnel;
  if (!f) return;
  $('kpiConversion').textContent = `${f.checkoutConversionPct}%`;
  $('kpiFunnelSub').textContent = `Cart rate: ${f.cartConversionPct}%`;

  const stages = [
    { key: 'page_view', label: 'Product Views' },
    { key: 'search', label: 'Catalogue Searches' },
    { key: 'add_to_cart', label: 'Add to Cart' },
    { key: 'checkout', label: 'Checkout Completed' },
  ];
  const maxVal = Math.max(1, ...stages.map((s) => f.stages[s.key]?.count || 0));
  $('funnelBars').innerHTML = stages
    .map((s) => {
      const info = f.stages[s.key] || { count: 0, avgLatencyMs: 0 };
      const pct = Math.round((info.count / maxVal) * 100);
      return `
        <div class="funnel-row">
          <div class="funnel-meta">
            <span>${s.label}</span>
            <span class="muted">${info.count} events &middot; avg ${info.avgLatencyMs} ms</span>
          </div>
          <div class="bar-track"><div class="bar-fill" style="width:${pct}%"></div></div>
        </div>`;
    })
    .join('');
}

async function loadTelemetry() {
  const [healthRes, telRes] = await Promise.all([
    apiFetch('/api/v1/health'),
    apiFetch('/api/v1/system/telemetry'),
  ]);

  if (healthRes.ok) {
    const h = healthRes.data;
    $('healthText').textContent = `${h.status.toUpperCase()} · ${h.mode}`;
  }

  if (!telRes.ok) return;
  const t = telRes.data;
  const ordCb = t.circuitBreakers?.orders || { state: 'CLOSED', stats: {} };
  const stateClass = ordCb.state === 'OPEN' ? 'badge open' : ordCb.state === 'HALF_OPEN' ? 'badge half' : 'badge';

  $('kpiCbState').textContent = ordCb.state;
  $('kpiCbMeta').textContent = `${ordCb.stats?.failed || 0} failures · ${ordCb.stats?.retriesTriggered || 0} retries`;
  $('cbBadgeOrders').textContent = ordCb.state;
  $('cbBadgeOrders').className = stateClass;
  $('cbRetries').textContent = ordCb.stats?.retriesTriggered || 0;
  $('cbShortCircuited').textContent = ordCb.stats?.shortCircuited || 0;

  const lat = t.gateway?.latencyMs || {};
  $('kpiLatency').textContent = `${lat.p50 || 0} / ${lat.p95 || 0} ms`;
  $('kpiDbInfo').textContent = `${t.database?.provider || 'PaaS Postgres'} ${t.database?.pooled ? '(Pooled)' : ''}`;

  const policy = t.autoScalingPolicy || {};
  $('scalingPolicyText').textContent = policy.mode
    ? policy.mode
    : `Auto-scale ${policy.minReplicas}-${policy.maxReplicas} replicas (out >= ${policy.scaleOutRps} RPS)`;

  const hits = t.gateway?.instanceHits || {};
  const allReplicas = [
    ...(t.replicas?.catalogue || []).map((r) => ({ ...r, svc: 'catalogue-service' })),
    ...(t.replicas?.orders || []).map((r) => ({ ...r, svc: 'orders-service' })),
  ];
  $('replicasView').innerHTML = allReplicas
    .map(
      (r) => `
      <div class="replica-item">
        <div>
          <strong class="mono">${r.id}</strong>
          <span class="muted">(${r.svc})</span>
        </div>
        <div>
          <span class="muted">${hits[r.id] || 0} reqs</span>
          <span class="badge">${r.healthy ? 'HEALTHY' : 'DOWN'}</span>
        </div>
      </div>`
    )
    .join('');

  const audits = t.recentAuditLogs || [];
  $('auditList').innerHTML = audits.length
    ? audits
        .slice(0, 8)
        .map(
          (a) => `
          <div class="audit-item">
            <span class="mono">${a.role}: ${a.action}</span>
            <span class="badge ${a.outcome.startsWith('DENIED') ? 'denied' : ''}">${a.outcome}</span>
          </div>`
        )
        .join('')
    : '<div class="muted">No audit events recorded yet.</div>';
}

async function refreshAll() {
  await Promise.all([loadCatalogue(), loadOrdersAndSummary(), loadFunnel(), loadTelemetry()]);
}

$('roleSelect').addEventListener('change', async (e) => {
  await loginAs(e.target.value);
  await loadTelemetry();
});

$('categoryFilter').addEventListener('change', loadCatalogue);
$('searchInput').addEventListener('input', loadCatalogue);
$('btnRefreshOrders').addEventListener('click', refreshAll);

$('orderForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  const payload = {
    sku: $('orderSku').value,
    quantity: Number($('orderQty').value),
    customerId: $('orderCustomer').value.trim() || 'cust-101',
  };
  const res = await apiFetch('/api/v1/orders', { method: 'POST', body: JSON.stringify(payload) });
  if (res.status === 201) {
    showFeedback(
      `Order ${res.data.order.order_id} confirmed (${formatInr(res.data.order.total_inr)}) via ${res.data.instanceId} in ${res.data.attempts || 1} attempt(s).`
    );
  } else if (res.status === 202) {
    showFeedback(`Fallback active (HTTP 202): ${res.data.message}`, false);
  } else {
    showFeedback(`HTTP ${res.status}: ${res.data.error || 'Order failed'}`, true);
  }
  await refreshAll();
});

$('btnIngestCsv').addEventListener('click', async () => {
  const res = await apiFetch('/api/v1/catalogue/ingest', { method: 'POST', body: '{}' });
  if (res.ok) {
    showFeedback(`Ingested ${res.data.rowsIngested} SKUs from ${res.data.source} into PaaS Postgres.`);
    await refreshAll();
  } else {
    showFeedback(`RBAC Blocked (HTTP ${res.status}): ${res.data.error}`, true);
    await loadTelemetry();
  }
});

$('btnIngestLogs').addEventListener('click', async () => {
  const res = await apiFetch('/api/v1/analytics/ingest-logs', { method: 'POST', body: '{}' });
  if (res.ok) {
    showFeedback(`Processed ${res.data.eventsProcessed} JSON behaviour log events.`);
    await refreshAll();
  } else {
    showFeedback(`RBAC Blocked (HTTP ${res.status}): ${res.data.error}`, true);
    await loadTelemetry();
  }
});

$('btnInjectFault').addEventListener('click', async () => {
  const res = await apiFetch('/api/v1/system/chaos', {
    method: 'POST',
    body: JSON.stringify({ failRate: 1.0, extraLatencyMs: 60 }),
  });
  if (res.ok) {
    appendChaosLog('Injected 100% transient 503 fault rate on orders-service.');
  } else {
    appendChaosLog(`RBAC denied chaos control (HTTP ${res.status}): ${res.data.error}`);
  }
  await loadTelemetry();
});

$('btnBurstOrders').addEventListener('click', async () => {
  appendChaosLog('Sending 5 consecutive requests to /api/v1/orders to test Retry + Circuit Breaker...');
  for (let i = 1; i <= 5; i++) {
    const res = await apiFetch('/api/v1/orders?limit=5');
    appendChaosLog(
      `Req #${i}: HTTP ${res.status} | Circuit=${res.data.circuitState || 'N/A'} | Degraded=${Boolean(res.data.degraded)}`
    );
  }
  await loadTelemetry();
});

$('btnRecover').addEventListener('click', async () => {
  const res = await apiFetch('/api/v1/system/chaos', {
    method: 'POST',
    body: JSON.stringify({ failRate: 0, extraLatencyMs: 0, resetCircuit: true }),
  });
  if (res.ok) {
    appendChaosLog('Fault cleared (failRate=0) and Circuit Breaker reset to CLOSED.');
  } else {
    appendChaosLog(`RBAC denied recovery (HTTP ${res.status}): ${res.data.error}`);
  }
  await refreshAll();
});

(async function init() {
  await loginAs('admin');
  await refreshAll();
  setInterval(loadTelemetry, 8000);
})();
