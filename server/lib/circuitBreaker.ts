export interface CircuitBreakerSnapshot {
  name: string;
  open: boolean;
  failures: number;
  openedUntil: string | null;
  lastError: string | null;
}

export class CircuitBreaker {
  private readonly name: string;
  private readonly failureThreshold: number;
  private readonly cooldownMs: number;
  private consecutiveFailures = 0;
  private openedUntilMs = 0;
  private lastError: string | null = null;

  constructor(name: string, options?: { failureThreshold?: number; cooldownMs?: number }) {
    this.name = name;
    this.failureThreshold = options?.failureThreshold ?? 3;
    this.cooldownMs = options?.cooldownMs ?? 60_000;
  }

  canAttempt(now = Date.now()): boolean {
    if (this.openedUntilMs > now) {
      return false;
    }
    if (this.openedUntilMs > 0 && now >= this.openedUntilMs) {
      // Half-open: allow next probe attempt
      this.openedUntilMs = 0;
    }
    return true;
  }

  recordSuccess(): void {
    this.consecutiveFailures = 0;
    this.openedUntilMs = 0;
    this.lastError = null;
  }

  recordFailure(err?: unknown, now = Date.now()): void {
    this.consecutiveFailures += 1;
    this.lastError = err instanceof Error ? err.message.slice(0, 180) : err ? String(err).slice(0, 180) : 'Upstream error';
    if (this.consecutiveFailures >= this.failureThreshold) {
      this.openedUntilMs = now + this.cooldownMs;
    }
  }

  snapshot(now = Date.now()): CircuitBreakerSnapshot {
    return {
      name: this.name,
      open: this.openedUntilMs > now,
      failures: this.consecutiveFailures,
      openedUntil: this.openedUntilMs > now ? new Date(this.openedUntilMs).toISOString() : null,
      lastError: this.lastError,
    };
  }

  reset(): void {
    this.consecutiveFailures = 0;
    this.openedUntilMs = 0;
    this.lastError = null;
  }
}

export const rtCircuitBreaker = new CircuitBreaker('rotten_tomatoes', {
  failureThreshold: 3,
  cooldownMs: 60_000,
});

export const mcCircuitBreaker = new CircuitBreaker('metacritic', {
  failureThreshold: 3,
  cooldownMs: 60_000,
});

export const bomCircuitBreaker = new CircuitBreaker('box_office_mojo', {
  failureThreshold: 3,
  cooldownMs: 60_000,
});

export const omdbCircuitBreaker = new CircuitBreaker('omdb', {
  failureThreshold: 4,
  cooldownMs: 60_000,
});
