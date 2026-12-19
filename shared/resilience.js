'use strict';

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function isRetryableError(err) {
  if (!err) return false;
  if (err.retryable === false) return false;
  if (err.statusCode && err.statusCode >= 400 && err.statusCode < 500) return false;
  return true;
}

async function withRetry(fn, options = {}) {
  const maxAttempts = Number(options.maxAttempts || process.env.RETRY_MAX_ATTEMPTS || 3);
  const baseDelayMs = Number(options.baseDelayMs || process.env.RETRY_BASE_DELAY_MS || 120);
  const maxDelayMs = Number(options.maxDelayMs || 1500);
  const onRetry = typeof options.onRetry === 'function' ? options.onRetry : null;

  let lastError;
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      const value = await fn(attempt);
      return { value, attempts: attempt };
    } catch (err) {
      lastError = err;
      if (attempt >= maxAttempts || !isRetryableError(err)) {
        err.attempts = attempt;
        throw err;
      }
      const expDelay = Math.min(maxDelayMs, baseDelayMs * Math.pow(2, attempt - 1));
      const jitter = Math.floor(Math.random() * Math.max(20, expDelay * 0.3));
      const waitMs = expDelay + jitter;
      if (onRetry) onRetry({ attempt, waitMs, error: err.message });
      await sleep(waitMs);
    }
  }
  throw lastError;
}

class CircuitBreaker {
  constructor(name, options = {}) {
    this.name = name;
    this.failureThreshold = Number(options.failureThreshold || process.env.CB_FAILURE_THRESHOLD || 4);
    this.cooldownMs = Number(options.cooldownMs || process.env.CB_COOLDOWN_MS || 12000);
    this.state = 'CLOSED';
    this.consecutiveFailures = 0;
    this.openedAt = null;
    this.stats = {
      totalCalls: 0,
      succeeded: 0,
      failed: 0,
      shortCircuited: 0,
      retriesTriggered: 0,
      lastTransitionAt: new Date().toISOString(),
    };
    this.transitions = [];
  }

  _transition(nextState, reason) {
    if (this.state === nextState) return;
    const prev = this.state;
    this.state = nextState;
    const now = new Date().toISOString();
    this.stats.lastTransitionAt = now;
    this.transitions.unshift({ from: prev, to: nextState, reason, at: now });
    if (this.transitions.length > 15) this.transitions.pop();
  }

  getState() {
    if (this.state === 'OPEN' && this.openedAt && Date.now() - this.openedAt >= this.cooldownMs) {
      this._transition('HALF_OPEN', 'Cooldown elapsed; probing upstream');
    }
    return this.state;
  }

  async execute(fn, fallbackFn = null) {
    this.stats.totalCalls += 1;
    const current = this.getState();

    if (current === 'OPEN') {
      this.stats.shortCircuited += 1;
      if (typeof fallbackFn === 'function') {
        return { fallback: true, circuitState: 'OPEN', data: await fallbackFn() };
      }
      const err = new Error(`Circuit breaker '${this.name}' is OPEN`);
      err.statusCode = 503;
      err.circuitOpen = true;
      throw err;
    }

    try {
      const result = await fn();
      this.consecutiveFailures = 0;
      this.stats.succeeded += 1;
      if (this.state === 'HALF_OPEN') {
        this._transition('CLOSED', 'Probe call succeeded');
      }
      return { fallback: false, circuitState: this.state, data: result };
    } catch (err) {
      this.consecutiveFailures += 1;
      this.stats.failed += 1;
      if (this.state === 'HALF_OPEN' || this.consecutiveFailures >= this.failureThreshold) {
        this.openedAt = Date.now();
        this._transition('OPEN', `Reached ${this.consecutiveFailures} consecutive failures: ${err.message}`);
      }
      if (typeof fallbackFn === 'function') {
        return { fallback: true, circuitState: this.state, error: err.message, data: await fallbackFn() };
      }
      throw err;
    }
  }

  recordRetry() {
    this.stats.retriesTriggered += 1;
  }

  reset() {
    this.consecutiveFailures = 0;
    this.openedAt = null;
    this._transition('CLOSED', 'Manual reset');
  }

  snapshot() {
    const state = this.getState();
    const remainingCooldownMs =
      state === 'OPEN' && this.openedAt
        ? Math.max(0, this.cooldownMs - (Date.now() - this.openedAt))
        : 0;
    return {
      name: this.name,
      state,
      failureThreshold: this.failureThreshold,
      consecutiveFailures: this.consecutiveFailures,
      cooldownMs: this.cooldownMs,
      remainingCooldownMs,
      stats: { ...this.stats },
      transitions: this.transitions.slice(0, 8),
    };
  }
}

module.exports = { withRetry, CircuitBreaker, sleep };
