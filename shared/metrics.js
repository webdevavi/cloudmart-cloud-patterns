'use strict';

class MetricsCollector {
  constructor(serviceName) {
    this.serviceName = serviceName;
    this.startedAt = Date.now();
    this.totalRequests = 0;
    this.totalErrors = 0;
    this.statusCounts = {};
    this.instanceHits = {};
    this.latencies = [];
    this.recentTimestamps = [];
    this.scaleEvents = [];
  }

  record({ statusCode, latencyMs, instanceId }) {
    const now = Date.now();
    this.totalRequests += 1;
    if (statusCode >= 500) this.totalErrors += 1;
    const bucket = String(statusCode || 200);
    this.statusCounts[bucket] = (this.statusCounts[bucket] || 0) + 1;
    if (instanceId) {
      this.instanceHits[instanceId] = (this.instanceHits[instanceId] || 0) + 1;
    }
    this.latencies.push(latencyMs);
    if (this.latencies.length > 500) this.latencies.shift();
    this.recentTimestamps.push(now);
    this._pruneTimestamps(now);
  }

  _pruneTimestamps(now = Date.now()) {
    const cutoff = now - 10000;
    while (this.recentTimestamps.length && this.recentTimestamps[0] < cutoff) {
      this.recentTimestamps.shift();
    }
  }

  getRollingRps() {
    this._pruneTimestamps();
    return Number((this.recentTimestamps.length / 10).toFixed(2));
  }

  recordScaleEvent(event) {
    this.scaleEvents.unshift({ ...event, at: new Date().toISOString() });
    if (this.scaleEvents.length > 20) this.scaleEvents.pop();
  }

  percentile(p) {
    if (!this.latencies.length) return 0;
    const sorted = [...this.latencies].sort((a, b) => a - b);
    const idx = Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1));
    return Number(sorted[idx].toFixed(1));
  }

  snapshot() {
    const avg = this.latencies.length
      ? Number((this.latencies.reduce((a, b) => a + b, 0) / this.latencies.length).toFixed(1))
      : 0;
    return {
      service: this.serviceName,
      uptimeSec: Math.floor((Date.now() - this.startedAt) / 1000),
      totalRequests: this.totalRequests,
      totalErrors: this.totalErrors,
      errorRatePct: this.totalRequests ? Number(((this.totalErrors / this.totalRequests) * 100).toFixed(2)) : 0,
      rollingRps10s: this.getRollingRps(),
      latencyMs: {
        avg,
        p50: this.percentile(50),
        p95: this.percentile(95),
        p99: this.percentile(99),
      },
      statusCounts: { ...this.statusCounts },
      instanceHits: { ...this.instanceHits },
      scaleEvents: this.scaleEvents.slice(0, 10),
    };
  }
}

module.exports = { MetricsCollector };
