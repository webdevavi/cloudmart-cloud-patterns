# CloudMart — Cloud-Native E-Commerce Prototype

Prototype built for **IHC Cloud Architecture (Modular Assignment 4 / Assignment No. 6 — Cloud Design Patterns)** by **Avinash Kumar**.

CloudMart replaces a legacy single-process e-commerce monolith with containerised microservices, an API gateway, CQRS read/write separation, JWT role-based access control, retry and circuit-breaker fault handling, and a managed PaaS PostgreSQL backend.

- **Live PaaS Deployment (Vercel + Neon Lakebase Postgres):** https://cloudmart-cloud-patterns.vercel.app
- **Source Repository:** https://github.com/webdevavi/cloudmart-cloud-patterns

## Architecture

![CloudMart Reference Cloud Architecture](docs/screenshots/01-architecture-diagram.png)

### Pattern Mapping

| Design Pattern | Where It Lives | What It Solves |
| --- | --- | --- |
| Microservices | `services/catalogue-service`, `services/orders-service`, `services/gateway` | Isolates read-heavy product browsing from transactional order processing so each tier deploys and scales independently. |
| API Gateway | `services/gateway/server.js`, `api/index.js`, `infra/nginx/nginx.conf` | Single entry point for routing, TLS termination, sliding-window rate limiting, JWT verification, and request telemetry. |
| CQRS | `shared/domain.js`, `infra/sql/schema.sql` | Order writes validate stock and update normalized `orders`; dashboard queries read denormalized `order_read_projection` with zero JOINs, while catalogue reads use a 5-second TTL cache. |
| Retry with Backoff | `shared/resilience.js` (`withRetry`) | Retries transient 5xx and network failures up to 3 times with exponential backoff and random jitter while leaving 4xx client errors untouched. |
| Circuit Breaker | `shared/resilience.js` (`CircuitBreaker`) | Transitions `CLOSED -> OPEN -> HALF_OPEN` after 4 consecutive upstream faults, serving fallback responses (HTTP 202 queued orders / degraded reads) until cooldown elapses. |
| Load Balancing & Auto-Scaling | `infra/nginx/nginx.conf`, `services/gateway/server.js`, `infra/aws/autoscaling-policy.json`, Vercel Fluid Compute | Distributes requests across healthy replicas and scales out from 4 to 8 replicas under load (or dynamically across serverless instances on Vercel). |
| Security (RBAC & Container Isolation) | `shared/auth.js`, `services/*/Dockerfile`, `docker-compose.yml`, `infra/aws/iam-policies.json` | Enforces HMAC-SHA256 JWT roles (`customer`, `operator`, `admin`) with audit logging; Docker images run as non-root `appuser` with `cap_drop: [ALL]` and `no-new-privileges`. |

## Datasets Integrated

All three datasets from the brief are loaded into **Lakebase Postgres (PostgreSQL 18 on Neon, `aws-ap-southeast-1`)** using pooled connections (`-pooler`) for app traffic and direct connections for schema migrations:

1. **Product Catalogue CSV** (`data/product_catalogue.csv`): 30 SKUs across 5 categories and 3 warehouses (`BLR-WH1`, `DEL-WH2`, `MUM-WH3`), ingested via `POST /api/v1/catalogue/ingest` or `npm run ingest`.
2. **Customer Orders REST API** (`POST /api/v1/orders`): Real-time order creation with stock validation, inventory deduction, and synchronous CQRS projection updates.
3. **User Behaviour Logs JSON** (`data/user_behaviour_logs.json`): 40 clickstream events (`page_view`, `search`, `add_to_cart`, `checkout`) ingested via `POST /api/v1/analytics/ingest-logs` to compute funnel conversion rates (68.8% cart rate, 50.0% checkout rate).

## Running Locally

```bash
npm install
cp .env.example .env      # optional: set DATABASE_URL for Neon/Postgres; omit for SQLite fallback
npm run ingest            # creates tables and loads CSV + JSON datasets + seed orders
npm start                 # boots API Gateway (:3000) + 2x catalogue + 2x orders replicas
```

Open `http://localhost:3000` for the operations console.

### Running with Docker Compose

```bash
docker compose up --build
```

Nginx Application Load Balancer listens on `http://localhost:8080`, forwarding traffic to `gateway` and 4 isolated backend containers (`catalogue-1`, `catalogue-2`, `orders-1`, `orders-2`) backed by `postgres:16-alpine`.

## Testing & Load Benchmarking

```bash
npm test                                               # integration suite: RBAC, CQRS, LB, Retry, Circuit Breaker
npm run loadtest                                       # concurrent HTTP load test (defaults to http://127.0.0.1:3000)
LOAD_TARGET=https://cloudmart-cloud-patterns.vercel.app node scripts/load-test.js
locust -f scripts/locustfile.py --host=http://127.0.0.1:3000
```

### Measured Benchmark Summary

| Environment | Requests | Throughput | Error Rate | p50 | p95 | Scaling Observed |
| --- | --- | --- | --- | --- | --- | --- |
| Live PaaS (Vercel `sin1` + Neon `aws-ap-southeast-1`) | 150 (12 VUs) | 10.86 RPS (peak 70) | 0.00% | 113 ms | 5,398 ms (cold tail) | 7 concurrent serverless instances |
| Multi-Replica Local Cluster (Gateway + Auto-Scaler) | 8,061 (12 VUs) | 648.51 RPS (peak 789) | 0.00% | 12 ms | 26 ms | Auto-scaled 4 → 6 → 8 replicas |

Moving Vercel compute from `iad1` (US East) to `sin1` (Singapore, co-located with Neon `aws-ap-southeast-1`) cut live median latency from 4,900 ms to 113 ms.

## Key Files

- `services/catalogue-service/` — Catalogue microservice + non-root `Dockerfile`
- `services/orders-service/` — Orders & Analytics microservice + chaos fault hook + `Dockerfile`
- `services/gateway/` — API Gateway, round-robin load balancer, auto-scaler + `Dockerfile`
- `api/index.js` & `vercel.json` — Vercel PaaS serverless entry point pinned to `sin1`
- `public/` — Front-end operations and monitoring dashboard
- `infra/nginx/nginx.conf` — Nginx load balancer and rate limiter
- `infra/aws/` & `Dockerrun.aws.json` — IAM least-privilege policies, ASG target tracking, Elastic Beanstalk manifest
- `.github/workflows/ci-cd.yml` — Automated CI/CD testing, multi-image Docker build, and Compose smoke tests
- `docs/Avinash_Kumar_IHC_Modular_Assignment4.pdf` — Submission report
