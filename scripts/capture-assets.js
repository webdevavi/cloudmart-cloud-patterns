'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

const CHROMIUM = '/snap/bin/chromium';
const DOCS_DIR = path.resolve(__dirname, '../docs');
const SHOT_DIR = path.join(DOCS_DIR, 'screenshots');
fs.mkdirSync(SHOT_DIR, { recursive: true });

function renderHtmlToPng(htmlFilePath, pngOutPath, width = 1360, height = 900) {
  execFileSync(
    CHROMIUM,
    [
      '--headless',
      '--disable-gpu',
      '--no-sandbox',
      `--window-size=${width},${height}`,
      '--virtual-time-budget=6000',
      `--screenshot=${pngOutPath}`,
      `file://${htmlFilePath}`,
    ],
    { stdio: 'pipe' }
  );
}

function captureUrlToPng(url, pngOutPath, width = 1400, height = 1080) {
  execFileSync(
    CHROMIUM,
    [
      '--headless',
      '--disable-gpu',
      '--no-sandbox',
      `--window-size=${width},${height}`,
      '--virtual-time-budget=9000',
      `--screenshot=${pngOutPath}`,
      url,
    ],
    { stdio: 'pipe' }
  );
}

function buildLoadTestChartsSvg(cloudData, localData) {
  const timeline = localData.timeline || [];
  const maxRps = Math.max(10, ...timeline.map((t) => t.rps));
  const maxRep = Math.max(8, ...timeline.map((t) => t.activeReplicas || 4));

  // Chart 1: Auto-scaling timeline (RPS bars + Active Replicas line)
  const c1X = 70, c1Y = 95, c1W = 540, c1H = 220;
  const stepX = timeline.length > 1 ? c1W / timeline.length : 40;
  const rpsBars = timeline
    .map((pt, i) => {
      const barH = Math.round((pt.rps / maxRps) * (c1H - 20));
      const x = c1X + i * stepX + 4;
      const y = c1Y + c1H - barH;
      const w = Math.max(12, stepX - 8);
      return `<rect x="${x.toFixed(1)}" y="${y}" width="${w.toFixed(1)}" height="${barH}" rx="3" fill="#93c5fd"/>
              <text x="${(x + w / 2).toFixed(1)}" y="${c1Y + c1H + 16}" text-anchor="middle" font-size="10" fill="#64748b">${pt.sec}s</text>`;
    })
    .join('\n');

  const repPoints = timeline
    .map((pt, i) => {
      const x = c1X + i * stepX + stepX / 2;
      const y = c1Y + c1H - Math.round(((pt.activeReplicas || 4) / maxRep) * (c1H - 20));
      return `${x.toFixed(1)},${y}`;
    })
    .join(' ');

  const repDots = timeline
    .map((pt, i) => {
      const x = c1X + i * stepX + stepX / 2;
      const y = c1Y + c1H - Math.round(((pt.activeReplicas || 4) / maxRep) * (c1H - 20));
      return `<circle cx="${x.toFixed(1)}" cy="${y}" r="4.5" fill="#0f766e" stroke="#fff" stroke-width="1.5"/>
              <text x="${x.toFixed(1)}" y="${y - 9}" text-anchor="middle" font-size="9.5" font-weight="700" fill="#0f766e">${pt.activeReplicas || 4}</text>`;
    })
    .join('\n');

  // Chart 2: Per-Replica Round-Robin Distribution
  const distEntries = Object.entries(localData.instanceDistribution || {})
    .filter(([k]) => k.startsWith('cat-') || k.startsWith('ord-'))
    .sort((a, b) => a[0].localeCompare(b[0]));
  const maxDist = Math.max(1, ...distEntries.map(([, v]) => v));
  const c2X = 710, c2Y = 100, c2W = 500;
  const distBars = distEntries
    .map(([name, count], idx) => {
      const y = c2Y + idx * 28;
      const barW = Math.round((count / maxDist) * (c2W - 140));
      const fill = name.startsWith('cat-') ? '#1d4ed8' : '#d97706';
      return `<text x="${c2X}" y="${y + 14}" font-size="11.5" font-family="monospace" fill="#0f172a">${name}</text>
              <rect x="${c2X + 75}" y="${y + 2}" width="${barW}" height="17" rx="3" fill="${fill}"/>
              <text x="${c2X + 82 + barW}" y="${y + 14}" font-size="11" font-weight="600" fill="#334155">${count} reqs</text>`;
    })
    .join('\n');

  // Chart 3: Cloud PaaS (Vercel + Neon) vs Local Multi-Replica Latency Comparison
  const metricsRows = [
    { label: 'p50 Latency', cloud: cloudData.latencyMs.p50, local: localData.latencyMs.p50 },
    { label: 'Avg Latency', cloud: cloudData.latencyMs.avg, local: localData.latencyMs.avg },
    { label: 'p95 Latency', cloud: cloudData.latencyMs.p95, local: localData.latencyMs.p95 },
    { label: 'p99 Latency', cloud: cloudData.latencyMs.p99, local: localData.latencyMs.p99 },
  ];

  const c3X = 70, c3Y = 425;
  const latCards = metricsRows
    .map((m, idx) => {
      const x = c3X + idx * 290;
      return `<rect x="${x}" y="${c3Y}" width="268" height="92" rx="8" fill="#f8fafc" stroke="#cbd5e1"/>
              <text x="${x + 14}" y="${c3Y + 22}" font-size="11.5" font-weight="700" fill="#475569">${m.label}</text>
              <text x="${x + 14}" y="${c3Y + 50}" font-size="15" font-weight="700" fill="#1d4ed8">Cloud PaaS: ${m.cloud} ms</text>
              <text x="${x + 14}" y="${c3Y + 74}" font-size="13" font-weight="600" fill="#0f766e">Multi-Replica LB: ${m.local} ms</text>`;
    })
    .join('\n');

  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1280 560" width="1280" height="560" font-family="Inter, -apple-system, Segoe UI, Roboto, sans-serif">
  <rect width="1280" height="560" fill="#ffffff"/>
  <rect x="0" y="0" width="1280" height="58" fill="#0f172a"/>
  <text x="28" y="27" fill="#ffffff" font-size="17" font-weight="700">CloudMart Load Testing, Round-Robin Balancing &amp; Auto-Scaling Telemetry</text>
  <text x="28" y="46" fill="#94a3b8" font-size="11.5">Cloud PaaS (Vercel + Neon): ${cloudData.totalRequests} reqs @ ${cloudData.throughputRps} RPS (${cloudData.errorRatePct}% err)  |  Local Auto-Scaling Cluster: ${localData.totalRequests} reqs @ ${localData.throughputRps} RPS (${localData.errorRatePct}% err)</text>

  <!-- Panel 1 -->
  <rect x="24" y="72" width="615" height="295" rx="10" fill="#ffffff" stroke="#e2e8f0"/>
  <text x="42" y="96" font-size="13.5" font-weight="700" fill="#0f172a">Auto-Scaling Timeline (RPS &amp; Active Replicas)</text>
  <rect x="405" y="84" width="11" height="10" rx="2" fill="#93c5fd"/><text x="421" y="93" font-size="10.5" fill="#475569">Requests / sec</text>
  <circle cx="526" cy="89" r="4.5" fill="#0f766e"/><text x="536" y="93" font-size="10.5" fill="#475569">Active Replicas</text>
  <line x1="${c1X}" y1="${c1Y + c1H}" x2="${c1X + c1W}" y2="${c1Y + c1H}" stroke="#94a3b8"/>
  <line x1="${c1X}" y1="${c1Y + 15}" x2="${c1X}" y2="${c1Y + c1H}" stroke="#94a3b8"/>
  ${rpsBars}
  <polyline fill="none" stroke="#0f766e" stroke-width="2.6" points="${repPoints}"/>
  ${repDots}
  <text x="42" y="354" font-size="10.5" fill="#475569">Peak RPS: ${maxRps} req/s · Scale-out events recorded: ${(localData.scaleEvents || []).length}</text>

  <!-- Panel 2 -->
  <rect x="658" y="72" width="598" height="295" rx="10" fill="#ffffff" stroke="#e2e8f0"/>
  <text x="676" y="96" font-size="13.5" font-weight="700" fill="#0f172a">Load Balancer Traffic Split Across Microservice Replicas</text>
  ${distBars}
  <rect x="676" y="338" width="12" height="10" rx="2" fill="#1d4ed8"/><text x="694" y="347" font-size="10.5" fill="#475569">Catalogue Replicas (CQRS Read)</text>
  <rect x="896" y="338" width="12" height="10" rx="2" fill="#d97706"/><text x="914" y="347" font-size="10.5" fill="#475569">Orders Replicas (CQRS Write/Proj)</text>

  <!-- Panel 3 -->
  <text x="70" y="408" font-size="13.5" font-weight="700" fill="#0f172a">End-to-End Latency Distribution (Live Vercel + Neon PaaS vs Local Multi-Replica Cluster)</text>
  ${latCards}
</svg>`;
}

function main() {
  // 1. Render Architecture Diagram SVG -> PNG
  const archHtml = path.join(DOCS_DIR, '_arch_render.html');
  const archSvg = fs.readFileSync(path.join(DOCS_DIR, 'architecture-diagram.svg'), 'utf8');
  fs.writeFileSync(
    archHtml,
    `<!DOCTYPE html><html><body style="margin:0;background:#f8fafc;display:grid;place-items:center;">${archSvg}</body></html>`
  );
  renderHtmlToPng(archHtml, path.join(SHOT_DIR, '01-architecture-diagram.png'), 1280, 780);
  fs.unlinkSync(archHtml);
  console.log('Rendered 01-architecture-diagram.png');

  // 2. Render Load Testing Charts SVG -> PNG
  const cloudData = JSON.parse(fs.readFileSync(path.join(DOCS_DIR, 'load-test-results.json'), 'utf8'));
  const localData = JSON.parse(fs.readFileSync(path.join(DOCS_DIR, 'load-test-local-autoscale.json'), 'utf8'));
  const chartSvg = buildLoadTestChartsSvg(cloudData, localData);
  fs.writeFileSync(path.join(DOCS_DIR, 'load-test-charts.svg'), chartSvg);
  const chartHtml = path.join(DOCS_DIR, '_chart_render.html');
  fs.writeFileSync(
    chartHtml,
    `<!DOCTYPE html><html><body style="margin:0;overflow:hidden;background:#ffffff;">${chartSvg}</body></html>`
  );
  renderHtmlToPng(chartHtml, path.join(SHOT_DIR, '04-load-test-scaling-chart.png'), 1280, 560);
  fs.unlinkSync(chartHtml);
  console.log('Rendered 04-load-test-scaling-chart.png');

  // 3. Capture Live Deployed Vercel PaaS Dashboard Screenshot
  captureUrlToPng(
    'https://cloudmart-cloud-patterns.vercel.app/',
    path.join(SHOT_DIR, '02-live-dashboard-vercel.png'),
    1440,
    1120
  );
  console.log('Captured 02-live-dashboard-vercel.png');
}

main();
