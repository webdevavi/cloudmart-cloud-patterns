'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

const CHROMIUM = '/snap/bin/chromium';
const DOCS_DIR = path.resolve(__dirname, '../docs');
const SHOT_DIR = path.join(DOCS_DIR, 'screenshots');

function imgDataUri(filename) {
  const b64 = fs.readFileSync(path.join(SHOT_DIR, filename)).toString('base64');
  return `data:image/png;base64,${b64}`;
}

const html = `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <title>IHC Modular Assignment 4 — Cloud Design Patterns (Avinash Kumar)</title>
  <style>
    @page {
      size: A4;
      margin: 11mm 12mm 12mm 12mm;
    }
    * { box-sizing: border-box; }
    body {
      margin: 0;
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Inter, Arial, sans-serif;
      color: #162235;
      font-size: 9.6pt;
      line-height: 1.46;
      background: #ffffff;
    }
    .cover-header {
      background: #0f172a;
      color: #ffffff;
      padding: 22px 24px;
      border-radius: 10px;
      margin-bottom: 16px;
    }
    .cover-kicker {
      font-size: 8.5pt;
      text-transform: uppercase;
      letter-spacing: 0.08em;
      color: #93c5fd;
      font-weight: 700;
      margin-bottom: 6px;
    }
    .cover-header h1 {
      margin: 0 0 6px;
      font-size: 18pt;
      line-height: 1.25;
      font-weight: 700;
    }
    .cover-sub {
      margin: 0 0 14px;
      font-size: 10pt;
      color: #cbd5e1;
    }
    .meta-grid {
      display: grid;
      grid-template-columns: repeat(2, 1fr);
      gap: 6px 18px;
      border-top: 1px solid #334155;
      padding-top: 10px;
      font-size: 9pt;
    }
    .meta-grid div strong { color: #e2e8f0; }
    .meta-grid a { color: #93c5fd; text-decoration: none; }

    h2 {
      font-size: 12.5pt;
      color: #0f172a;
      border-bottom: 2px solid #2563eb;
      padding-bottom: 4px;
      margin: 18px 0 9px;
      page-break-after: avoid;
    }
    h3 {
      font-size: 10.5pt;
      color: #1e3a8a;
      margin: 12px 0 5px;
      page-break-after: avoid;
    }
    p { margin: 0 0 8px; }
    ul { margin: 4px 0 10px 18px; padding: 0; }
    li { margin-bottom: 4px; }

    table {
      width: 100%;
      border-collapse: collapse;
      margin: 8px 0 12px;
      font-size: 8.8pt;
      page-break-inside: avoid;
    }
    th, td {
      border: 1px solid #cbd5e1;
      padding: 6px 8px;
      text-align: left;
      vertical-align: top;
    }
    th {
      background: #f1f5f9;
      color: #0f172a;
      font-weight: 700;
    }
    code {
      font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
      font-size: 8.5pt;
      background: #f1f5f9;
      padding: 1px 4px;
      border-radius: 3px;
      color: #0f172a;
    }
    pre {
      background: #0f172a;
      color: #e2e8f0;
      padding: 10px 12px;
      border-radius: 7px;
      font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
      font-size: 8pt;
      line-height: 1.4;
      overflow-x: auto;
      margin: 6px 0 12px;
      page-break-inside: avoid;
    }
    .figure {
      margin: 10px 0 14px;
      border: 1px solid #cbd5e1;
      border-radius: 8px;
      padding: 8px;
      background: #f8fafc;
      page-break-inside: avoid;
    }
    .figure img {
      width: 100%;
      max-height: 98mm;
      object-fit: contain;
      height: auto;
      display: block;
      margin: 0 auto;
      border-radius: 5px;
    }
    .caption {
      font-size: 8.4pt;
      color: #475569;
      margin-top: 6px;
      text-align: center;
    }
    .callout {
      background: #eff6ff;
      border-left: 4px solid #2563eb;
      padding: 9px 12px;
      border-radius: 0 6px 6px 0;
      margin: 8px 0 12px;
      font-size: 9.2pt;
      page-break-inside: avoid;
    }
    .kpi-strip {
      display: grid;
      grid-template-columns: repeat(4, 1fr);
      gap: 8px;
      margin: 10px 0 14px;
      page-break-inside: avoid;
    }
    .kpi-box {
      border: 1px solid #cbd5e1;
      border-radius: 7px;
      padding: 8px 10px;
      background: #f8fafc;
    }
    .kpi-box .lbl { font-size: 7.8pt; color: #64748b; text-transform: uppercase; font-weight: 700; }
    .kpi-box .val { font-size: 13pt; font-weight: 700; color: #0f172a; margin-top: 2px; }
    .kpi-box .sub { font-size: 7.8pt; color: #475569; }
    .page-break { page-break-before: always; }
  </style>
</head>
<body>

  <div class="cover-header">
    <div class="cover-kicker">IHC — Cloud Architecture (CA) · Modular Assignment 4 / Assignment No. 6</div>
    <h1>CloudMart: Monolith-to-Microservices Cloud Modernisation Prototype</h1>
    <p class="cover-sub">Cloud Design Patterns, Containerised Deployment, PaaS Data Integration, Auto-Scaling, RBAC Security, and Cost Analysis</p>
    <div class="meta-grid">
      <div><strong>Student:</strong> Avinash Kumar</div>
      <div><strong>Submission Date:</strong> 16 December 2026</div>
      <div><strong>Live PaaS Prototype:</strong> <a href="https://cloudmart-cloud-patterns.vercel.app">https://cloudmart-cloud-patterns.vercel.app</a></div>
      <div><strong>GitHub Repository:</strong> <a href="https://github.com/webdevavi/cloudmart-cloud-patterns">https://github.com/webdevavi/cloudmart-cloud-patterns</a></div>
      <div><strong>Compute PaaS:</strong> Vercel Serverless (sin1) + Docker Compose</div>
      <div><strong>Data PaaS:</strong> Lakebase Postgres 18 on Neon (aws-ap-southeast-1)</div>
    </div>
  </div>

  <div class="kpi-strip">
    <div class="kpi-box">
      <div class="lbl">Datasets Integrated</div>
      <div class="val">3 / 3</div>
      <div class="sub">30 SKUs CSV, Orders API, 40 JSON Logs</div>
    </div>
    <div class="kpi-box">
      <div class="lbl">Live Cloud Latency</div>
      <div class="val">113 ms p50</div>
      <div class="sub">Co-located sin1 ↔ Neon SG (0% err)</div>
    </div>
    <div class="kpi-box">
      <div class="lbl">Cluster Throughput</div>
      <div class="val">648.5 RPS</div>
      <div class="sub">8,061 reqs, scaled 4 → 8 replicas</div>
    </div>
    <div class="kpi-box">
      <div class="lbl">Integration Suite</div>
      <div class="val">6 / 6 Pass</div>
      <div class="sub">CQRS, RBAC, LB, Retry, Circuit Breaker</div>
    </div>
  </div>

  <h2>1. Problem Scope &amp; Reference Cloud Architecture</h2>
  <p>
    CloudMart is a mid-sized e-commerce platform moving off a single tightly coupled server where product browsing, order checkout, and clickstream analytics compete for the same CPU and database connections. During flash sales, slow reporting queries starve checkout writes and a downstream payment or inventory timeout drags down the entire storefront.
  </p>
  <p>
    The target design splits the application into stateless microservices behind an API Gateway and Application Load Balancer, backed by a managed PaaS PostgreSQL database. Every service follows 12-Factor App practices: externalized environment configuration (<code>.env.example</code>), explicit port binding, stateless processes, graceful <code>SIGTERM</code> shutdown, and structured JSON logs on stdout.
  </p>

  <div class="figure">
    <img src="${imgDataUri('01-architecture-diagram.png')}" alt="CloudMart Reference Cloud Architecture Diagram" />
    <div class="caption">Figure 1: Reference cloud architecture diagram with labelled patterns across Edge, Microservices, PaaS Data, and CI/CD tiers.</div>
  </div>

  <table>
    <thead>
      <tr>
        <th style="width:20%;">Design Pattern</th>
        <th style="width:28%;">Implementation Artifact</th>
        <th>Architectural Purpose in CloudMart</th>
      </tr>
    </thead>
    <tbody>
      <tr>
        <td><strong>Microservices</strong></td>
        <td><code>services/catalogue-service</code>, <code>services/orders-service</code>, <code>services/gateway</code></td>
        <td>Separates read-heavy catalogue queries from write-heavy order transactions so each tier scales independently and isolates faults.</td>
      </tr>
      <tr>
        <td><strong>API Gateway</strong></td>
        <td><code>services/gateway/server.js</code>, <code>api/index.js</code>, <code>infra/nginx/nginx.conf</code></td>
        <td>Centralizes URL routing (<code>/api/v1/*</code>), TLS headers, sliding-window rate limiting, JWT RBAC checks, and request telemetry.</td>
      </tr>
      <tr>
        <td><strong>CQRS &amp; Cache-Aside</strong></td>
        <td><code>shared/domain.js</code>, <code>infra/sql/schema.sql</code></td>
        <td>Commands validate stock, decrement <code>products</code>, and insert into normalized <code>orders</code>. Dashboard queries read denormalized <code>order_read_projection</code> without JOINs; catalogue reads hit a 5-second TTL cache.</td>
      </tr>
      <tr>
        <td><strong>Retry with Backoff</strong></td>
        <td><code>shared/resilience.js</code> (<code>withRetry</code>)</td>
        <td>Retries transient 5xx and network timeouts up to 3 attempts using exponential backoff plus random jitter, skipping 4xx client errors.</td>
      </tr>
      <tr>
        <td><strong>Circuit Breaker</strong></td>
        <td><code>shared/resilience.js</code> (<code>CircuitBreaker</code>)</td>
        <td>Trips from <code>CLOSED</code> to <code>OPEN</code> after 4 consecutive upstream faults, returning degraded reads or HTTP 202 queued orders during a 12-second cooldown before probing via <code>HALF_OPEN</code>.</td>
      </tr>
      <tr>
        <td><strong>Load Balancing &amp; Auto-Scaling</strong></td>
        <td><code>infra/nginx/nginx.conf</code>, <code>services/gateway/server.js</code>, <code>infra/aws/autoscaling-policy.json</code></td>
        <td>Distributes load across healthy instances via round-robin / least-connections and scales replicas between 2 and 4 per service based on rolling RPS, or across concurrent serverless instances on Vercel.</td>
      </tr>
      <tr>
        <td><strong>RBAC &amp; Isolation</strong></td>
        <td><code>shared/auth.js</code>, <code>services/*/Dockerfile</code>, <code>infra/aws/iam-policies.json</code></td>
        <td>Enforces signed JWT permissions for <code>customer</code>, <code>operator</code>, and <code>admin</code> roles; containers run non-root with Linux capabilities dropped.</td>
      </tr>
    </tbody>
  </table>


  <h2>2. PaaS Service Configuration &amp; Multi-Dataset Integration</h2>
  <p>
    Rather than operating a self-managed database server, CloudMart uses managed <strong>Lakebase Postgres (PostgreSQL 18) on Neon</strong> (project <code>orange-brook-24814226</code>, region <code>aws-ap-southeast-1</code>). Application traffic connects through Neon's connection pooler (<code>-pooler</code> hostname) with Vercel Fluid Compute pool attachment (<code>@vercel/functions</code>), while DDL schema migrations run over the direct unpooled endpoint (<code>DATABASE_URL_UNPOOLED</code>). For local CI testing without external network access, <code>shared/db.js</code> falls back cleanly to SQLite in WAL mode.
  </p>

  <h3>Integrated Datasets (All Three Brief Sources)</h3>
  <ul>
    <li><strong>Dataset 1 — On-Premises Product Catalogue CSV (<code>data/product_catalogue.csv</code>):</strong> 30 products spanning Electronics, Home, Apparel, Accessories, and Fitness across 3 regional warehouses (<code>BLR-WH1</code>, <code>DEL-WH2</code>, <code>MUM-WH3</code>). Loaded idempotently via <code>ON CONFLICT (sku) DO UPDATE</code> through <code>scripts/ingest-data.js</code> or <code>POST /api/v1/catalogue/ingest</code>.</li>
    <li><strong>Dataset 2 — Customer Orders REST API (<code>POST /api/v1/orders</code>):</strong> Real-time transactional order endpoint that verifies inventory, deducts stock, persists to <code>orders</code>, and projects denormalized rows into <code>order_read_projection</code>.</li>
    <li><strong>Dataset 3 — User Behaviour JSON Logs (<code>data/user_behaviour_logs.json</code>):</strong> 40 simulated cloud-storage clickstream events (<code>page_view</code>, <code>search</code>, <code>add_to_cart</code>, <code>checkout</code>) across web (24 events) and mobile (16 events). Aggregated queries produce live funnel conversion metrics: 68.8% cart conversion and 50.0% checkout conversion.</li>
  </ul>

  <div class="figure">
    <img src="${imgDataUri('05-paas-neon-vercel-proof.png')}" alt="Live PaaS Neon Lakebase Postgres and Vercel Verification" />
    <div class="caption">Figure 2: Live Vercel PaaS health output (sin1), Neon Lakebase Postgres branch metadata, live row counts across all 5 tables, and automated integration test verification.</div>
  </div>

  <h2>3. Docker-Based Microservice Deployment &amp; CI/CD</h2>
  <p>
    Each microservice has a dedicated two-stage Alpine <code>Dockerfile</code> (<code>services/catalogue-service/Dockerfile</code>, <code>services/orders-service/Dockerfile</code>, and <code>services/gateway/Dockerfile</code>). Dependencies install in the builder stage (<code>npm ci --omit=dev</code>), and the runtime image drops root privileges by switching to <code>appuser</code> before starting Node.js, accompanied by an HTTP <code>HEALTHCHECK</code> probe.
  </p>

  <pre># Excerpt from services/orders-service/Dockerfile
FROM node:22-alpine AS runtime
WORKDIR /app
ENV NODE_ENV=production PORT=5001
RUN addgroup -S appgroup &amp;&amp; adduser -S appuser -G appgroup
COPY --from=deps /app/node_modules ./node_modules
COPY shared ./shared
COPY infra/sql ./infra/sql
COPY services/orders-service ./services/orders-service
RUN chown -R appuser:appgroup /app
USER appuser
EXPOSE 5001
HEALTHCHECK --interval=15s --timeout=3s --retries=3 CMD wget -qO- http://127.0.0.1:5001/health || exit 1
CMD ["node", "services/orders-service/server.js"]</pre>

  <p>
    For multi-container orchestration, <code>docker-compose.yml</code> runs <code>nginx-lb</code> on an external <code>edge-net</code> bridge while placing <code>gateway</code>, two <code>catalogue</code> containers, two <code>orders</code> containers, and <code>postgres:16-alpine</code> on an isolated <code>internal: true</code> <code>backend-net</code> network. Every backend container sets <code>no-new-privileges:true</code>, <code>cap_drop: [ALL]</code>, and strict resource caps (<code>0.50 CPU</code>, <code>256 MB RAM</code>). For AWS PaaS portability, <code>Dockerrun.aws.json</code> defines the matching Elastic Beanstalk multi-container topology, and <code>infra/ci/github-actions-ci-cd.yml</code> specifies the automated test, Docker build, and Compose smoke-test pipeline.
  </p>


  <h2>4. Load Balancing, Auto-Scaling &amp; Empirical Load Test Results</h2>
  <p>
    Traffic distribution works at two layers. In container deployments, Nginx (<code>infra/nginx/nginx.conf</code>) balances incoming requests using <code>least_conn</code> and applies a 20 req/sec per-IP rate limit (burst 40), while the API Gateway round-robins across healthy microservice replicas and runs active 5-second health checks. In the live cloud deployment, Vercel Edge distributes requests across concurrent serverless function instances in <code>sin1</code>, while Neon Lakebase Postgres autoscales compute (0.25–2 CU) and scales to zero when idle.
  </p>
  <p>
    We validated scaling and latency using <code>scripts/load-test.js</code> (with a matching <code>scripts/locustfile.py</code> for Locust) running a mixed e-commerce workload: 60% catalogue reads, 22% order summaries, 12% funnel analytics, and 6% authenticated order writes across 12 concurrent virtual users.
  </p>

  <div class="callout">
    <strong>Region Co-Location Finding:</strong> Our first live cloud test ran Vercel functions in the default <code>iad1</code> (US East) region while querying Neon Postgres in <code>aws-ap-southeast-1</code> (Singapore). Cross-continent round trips pushed median latency to 4,900 ms (1.98 RPS). Pinning <code>vercel.json</code> to <code>"regions": ["sin1"]</code> and removing per-cold-start DDL checks cut median latency from <strong>4,900 ms down to 113 ms</strong> (43x faster) and increased throughput to <strong>10.86 RPS</strong> (peak 70 RPS) with zero errors.
  </div>

  <table>
    <thead>
      <tr>
        <th>Benchmark Run</th>
        <th>Total Reqs</th>
        <th>Throughput</th>
        <th>Errors</th>
        <th>p50 / p95 / p99</th>
        <th>Observed Scaling Behaviour</th>
      </tr>
    </thead>
    <tbody>
      <tr>
        <td>Vercel <code>iad1</code> → Neon SG (Baseline)</td>
        <td>38</td>
        <td>1.98 RPS</td>
        <td>0.00%</td>
        <td>4,900 / 10,999 / 11,831 ms</td>
        <td>9 serverless instances spawned; network RTT bottleneck</td>
      </tr>
      <tr>
        <td><strong>Vercel <code>sin1</code> → Neon SG (Optimised)</strong></td>
        <td><strong>150</strong></td>
        <td><strong>10.86 RPS</strong> (peak 70)</td>
        <td><strong>0.00%</strong></td>
        <td><strong>113 / 5,398 / 6,178 ms</strong></td>
        <td><strong>7 concurrent <code>sin1</code> instances; 140 HTTP 200 + 10 HTTP 201</strong></td>
      </tr>
      <tr>
        <td><strong>Multi-Replica Auto-Scaler Cluster</strong></td>
        <td><strong>8,061</strong></td>
        <td><strong>648.51 RPS</strong> (peak 789)</td>
        <td><strong>0.00%</strong></td>
        <td><strong>12 / 26 / 174 ms</strong></td>
        <td><strong>Auto-scaled 4 → 6 (at 211.9 RPS) → 8 replicas (at 634.2 RPS)</strong></td>
      </tr>
    </tbody>
  </table>

  <div class="figure">
    <img src="${imgDataUri('04-load-test-scaling-chart.png')}" alt="Load Testing and Auto-Scaling Telemetry Charts" />
    <div class="caption">Figure 3: Measured auto-scaling progression (4 → 6 → 8 replicas), round-robin request split across cat-1..4 and ord-1..4, and latency comparison.</div>
  </div>

  <p>
    During the local multi-replica run, p95 latency started at 47 ms on 4 replicas (<code>t=1s</code>), dropped to 20–24 ms after scaling to 6 replicas (<code>t=4..9s</code>), and stayed at 19–20 ms at 789 RPS after scaling to 8 replicas (<code>t=10..12s</code>). Request counts balanced evenly between initial peers (<code>cat-1: 1,735</code> vs <code>cat-2: 1,736</code>; <code>ord-1: 1,176</code> vs <code>ord-2: 1,158</code>) before offloading burst traffic onto newly spawned <code>cat-3/4</code> and <code>ord-3/4</code>.
  </p>


  <h2>5. Security, Role-Based Access Control &amp; Fault Verification</h2>
  <p>
    Access control operates at both the application and infrastructure layers. The gateway signs and verifies HMAC-SHA256 JWTs with constant-time signature comparison (<code>crypto.timingSafeEqual</code>) and enforces role permissions before forwarding privileged requests. Every allow and deny decision writes a row to <code>audit_logs</code>.
  </p>

  <table>
    <thead>
      <tr>
        <th>Role</th>
        <th>Permitted Actions</th>
        <th>Blocked Actions (HTTP 403)</th>
      </tr>
    </thead>
    <tbody>
      <tr>
        <td><code>customer</code></td>
        <td>Browse catalogue, place orders, read own orders, view funnel summary</td>
        <td>CSV catalogue ingestion, JSON log ingestion, chaos fault injection, replica scaling, audit log reads</td>
      </tr>
      <tr>
        <td><code>operator</code></td>
        <td>All customer actions plus CSV/JSON ingestion, order status updates, chaos testing, system metrics</td>
        <td>Manual auto-scaler overrides, security audit administration</td>
      </tr>
      <tr>
        <td><code>admin</code></td>
        <td>Full administrative scope including scaling controls and audit log inspection</td>
        <td>None (all actions logged in <code>audit_logs</code>)</td>
      </tr>
    </tbody>
  </table>

  <p>
    For cloud infrastructure IAM parity, <code>infra/aws/iam-policies.json</code> restricts <code>CatalogueServiceRole</code> to read-only access on the catalogue object-storage prefix, <code>OrdersServiceRole</code> to the behaviour-logs prefix and order dead-letter queue, and <code>GatewayExecutionRole</code> to reading only the JWT signing secret from Secrets Manager.
  </p>

  <div class="figure">
    <img src="${imgDataUri('03-api-rbac-resilience-proof.png')}" alt="Live RBAC and Circuit Breaker API Verification" />
    <div class="caption">Figure 4: Live HTTP verification against https://cloudmart-cloud-patterns.vercel.app showing 401/403 RBAC blocks, 201 CQRS order creation, and circuit breaker opening on fault #4 followed by clean recovery.</div>
  </div>

  <h2>6. Front-End Operations Dashboard</h2>
  <p>
    The live console at <code>https://cloudmart-cloud-patterns.vercel.app</code> connects directly to the gateway endpoints without a heavyweight frontend framework. Reviewers can switch active JWT roles from the top bar, filter the 30-SKU catalogue by category or search term, place live orders that update Neon Postgres and the CQRS projection immediately, inspect JSON behaviour funnel conversion bars, trigger CSV/JSON re-syncs (observing HTTP 403 when logged in as <code>customer</code>), and inject 100% transient faults into the Orders tier to watch the circuit breaker trip to <code>OPEN</code> and reset cleanly.
  </p>

  <div class="figure">
    <img src="${imgDataUri('02-live-dashboard-vercel.png')}" alt="CloudMart Live Operations Dashboard on Vercel" />
    <div class="caption">Figure 5: Live CloudMart operations dashboard rendered from the deployed Vercel + Neon PaaS environment.</div>
  </div>


  <h2>7. Resilience Strategy &amp; Cost-Optimisation Analysis</h2>

  <h3>Resilience Failure-Mode Matrix</h3>
  <table>
    <thead>
      <tr>
        <th>Failure Scenario</th>
        <th>Mitigating Pattern</th>
        <th>Observed System Behaviour</th>
      </tr>
    </thead>
    <tbody>
      <tr>
        <td>Transient upstream 503 or brief packet loss</td>
        <td>Retry with Exponential Backoff + Jitter</td>
        <td>Gateway retries up to 3 times (120 ms → 240 ms + jitter) across healthy replicas; callers succeed transparently.</td>
      </tr>
      <tr>
        <td>Sustained Orders service outage</td>
        <td>Circuit Breaker + Graceful Fallback</td>
        <td>After 4 consecutive failures, breaker opens for 12 seconds. Read requests degrade gracefully; order writes return HTTP 202 queued fallback instead of hanging threads.</td>
      </tr>
      <tr>
        <td>Traffic spike or abusive client</td>
        <td>Rate Limiter + Target-Tracking Auto-Scaler</td>
        <td>Sliding-window limiter sheds excess per-IP bursts (HTTP 429) while health probes stay exempt; auto-scaler adds replicas up to 4 per service.</td>
      </tr>
      <tr>
        <td>Container compromise or memory leak</td>
        <td>Non-root Alpine + Resource Caps + Healthchecks</td>
        <td>Processes run without root or Linux capabilities, capped at 256 MB RAM; unhealthy containers restart automatically without affecting sibling replicas.</td>
      </tr>
    </tbody>
  </table>

  <h3>Monthly Cost Analysis: Legacy Monolith vs Cloud-Native PaaS</h3>
  <p>
    The table below compares a traditional always-on monolith deployment (oversized for peak traffic) against our implemented serverless PaaS stack (Vercel + Neon) and an equivalent container PaaS production setup on AWS (Elastic Beanstalk + RDS Postgres) for a mid-sized e-commerce workload (~1.5M monthly requests, 5 GB relational data).
  </p>

  <table>
    <thead>
      <tr>
        <th>Architecture Option</th>
        <th>Compute Tier</th>
        <th>Database &amp; Storage</th>
        <th>Load Balancing &amp; Logs</th>
        <th>Est. Monthly Cost</th>
      </tr>
    </thead>
    <tbody>
      <tr>
        <td><strong>Legacy Monolith (Always-On Peak Sized)</strong></td>
        <td>2 × m5.xlarge VMs (4 vCPU, 16 GB) for HA (~$280/mo)</td>
        <td>Self-managed Postgres VM + EBS snapshots (~$110/mo)</td>
        <td>Hardware/managed LB + manual log storage (~$45/mo)</td>
        <td><strong>~$435 / month</strong></td>
      </tr>
      <tr>
        <td><strong>AWS PaaS Container Stack (Elastic Beanstalk + RDS)</strong></td>
        <td>ASG 2–4 × t4g.small (Graviton ARM, Spot burst) (~$32/mo)</td>
        <td>RDS db.t4g.micro Multi-AZ + S3 20 GB (~$30/mo)</td>
        <td>ALB + CloudWatch logs (~$24/mo)</td>
        <td><strong>~$86 / month</strong> (80% lower)</td>
      </tr>
      <tr>
        <td><strong>Implemented Prototype (Vercel Hobby + Neon Free)</strong></td>
        <td>Vercel Serverless Functions (100 GB bandwidth, Fluid Compute) ($0)</td>
        <td>Neon Lakebase Postgres (0.5 GB storage, 100 CU-hr, scale-to-zero) ($0)</td>
        <td>Built-in Edge TLS, routing &amp; telemetry ($0)</td>
        <td><strong>$0 / month</strong> (Prototype)</td>
      </tr>
      <tr>
        <td><strong>Production Scale-Up (Vercel Pro + Neon Launch)</strong></td>
        <td>Vercel Pro ($20/mo base + usage)</td>
        <td>Neon Launch usage-based compute + storage (~$19/mo)</td>
        <td>Built-in Edge CDN + Neon monitoring (~$5/mo)</td>
        <td><strong>~$44 / month</strong> (90% lower)</td>
      </tr>
    </tbody>
  </table>

  <h3>Key Cost-Optimisation Controls Applied</h3>
  <ul>
    <li><strong>Scale-to-zero database compute:</strong> Neon Lakebase Postgres suspends idle compute automatically after inactivity, cutting off-peak database spend to zero during low-traffic night windows while retaining instant cold wake-up.</li>
    <li><strong>CQRS read caching &amp; denormalized projections:</strong> Serving catalogue queries from a 5-second cache (<code>s-maxage=5, stale-while-revalidate=15</code>) and reading pre-joined rows from <code>order_read_projection</code> cuts database CPU and egress transfer on repeat storefront browsing.</li>
    <li><strong>Co-located compute and storage:</strong> Running Vercel compute in <code>sin1</code> alongside Neon in <code>aws-ap-southeast-1</code> eliminates cross-region data transfer charges and lowers billable function execution duration by 43x on median requests.</li>
    <li><strong>Right-sized containers &amp; ARM readiness:</strong> Multi-stage Node 22 Alpine images keep container memory under 256 MB, allowing high bin-packing density on low-cost ARM instances (such as AWS Graviton <code>t4g</code>) when deploying via Docker Compose or Elastic Beanstalk.</li>
  </ul>

</body>
</html>`;

const htmlPath = path.join(DOCS_DIR, 'submission-report.html');
const pdfPath = path.join(DOCS_DIR, 'Avinash_Kumar_IHC_Modular_Assignment4.pdf');

fs.writeFileSync(htmlPath, html);

execFileSync(
  CHROMIUM,
  [
    '--headless',
    '--disable-gpu',
    '--no-sandbox',
    '--no-pdf-header-footer',
    `--print-to-pdf=${pdfPath}`,
    `file://${htmlPath}`,
  ],
  { stdio: 'pipe' }
);

const sizeKb = (fs.statSync(pdfPath).size / 1024).toFixed(1);
console.log(`Generated ${pdfPath} (${sizeKb} KB)`);
