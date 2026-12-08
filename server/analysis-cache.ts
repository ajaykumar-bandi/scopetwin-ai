import { createHash } from 'node:crypto';

export type AnalysisCacheKey = {
  sessionScope: string;
  request: string;
  model: string;
  promptVersion: string;
  schemaVersion: string;
  knowledgeBaseVersion: string;
};

export type AnalysisExecution<T> = {
  value: T;
  source: 'miss' | 'deduplicated' | 'cache';
};

type CacheEntry<T> = {
  sessionScope: string;
  expiresAt: number;
  value: T;
};

type PendingEntry<T> = {
  sessionScope: string;
  controller: AbortController;
  subscribers: number;
  settled: boolean;
  promise: Promise<T>;
};

const SESSION_SCOPE_PATTERN = /^[a-zA-Z0-9._-]{16,80}$/;
const DEFAULT_TTL_MS = 2 * 60 * 1000;
const DEFAULT_MAX_ENTRIES = 16;
const MAX_CACHE_ENTRY_BYTES = 512 * 1024;

export function isValidAnalysisCacheScope(value: string | undefined): value is string {
  return value !== undefined && SESSION_SCOPE_PATTERN.test(value);
}

function hashKey(key: AnalysisCacheKey, cacheEnabled: boolean): string {
  return createHash('sha256')
    .update(JSON.stringify({ ...key, cacheEnabled }))
    .digest('hex');
}

export class ScopedAnalysisCache<T> {
  private readonly entries = new Map<string, CacheEntry<T>>();
  private readonly pending = new Map<string, PendingEntry<T>>();
  private readonly generations = new Map<string, number>();

  constructor(
    private readonly ttlMs = DEFAULT_TTL_MS,
    private readonly maxEntries = DEFAULT_MAX_ENTRIES,
    private readonly now: () => number = Date.now,
  ) {}

  async execute(
    key: AnalysisCacheKey,
    cacheEnabled: boolean,
    load: (signal: AbortSignal) => Promise<T>,
    signal?: AbortSignal,
  ): Promise<AnalysisExecution<T>> {
    if (signal?.aborted) throw signal.reason ?? new Error('Request aborted.');
    this.removeExpired();
    const hashedKey = hashKey(key, cacheEnabled);

    if (cacheEnabled) {
      const cached = this.entries.get(hashedKey);
      if (cached) {
        this.entries.delete(hashedKey);
        this.entries.set(hashedKey, cached);
        return { value: cached.value, source: 'cache' };
      }
    }

    const pending = this.pending.get(hashedKey);
    if (pending) {
      return {
        value: await this.subscribe(hashedKey, pending, signal),
        source: 'deduplicated',
      };
    }

    const generation = this.generations.get(key.sessionScope) ?? 0;
    const entry: PendingEntry<T> = {
      sessionScope: key.sessionScope,
      controller: new AbortController(),
      subscribers: 0,
      settled: false,
      promise: Promise.resolve().then(() => load(entry.controller.signal)).then((value) => {
        entry.settled = true;
      if (cacheEnabled && generation === (this.generations.get(key.sessionScope) ?? 0)) {
        const bytes = Buffer.byteLength(JSON.stringify(value), 'utf8');
        if (bytes <= MAX_CACHE_ENTRY_BYTES) {
          this.entries.set(hashedKey, {
            sessionScope: key.sessionScope,
            expiresAt: this.now() + this.ttlMs,
            value,
          });
          this.trimToCapacity();
        }
      }
      return value;
      }, (error: unknown) => {
        entry.settled = true;
        throw error;
      }),
    };

    this.pending.set(hashedKey, entry);
    try {
      return { value: await this.subscribe(hashedKey, entry, signal), source: 'miss' };
    } finally {
      if (this.pending.get(hashedKey) === entry) {
        this.pending.delete(hashedKey);
      }
    }
  }

  invalidateScope(sessionScope: string): void {
    this.generations.set(sessionScope, (this.generations.get(sessionScope) ?? 0) + 1);
    for (const [key, entry] of this.entries) {
      if (entry.sessionScope === sessionScope) this.entries.delete(key);
    }
    for (const [key, entry] of this.pending) {
      if (entry.sessionScope === sessionScope) {
        entry.controller.abort();
        this.pending.delete(key);
      }
    }
  }

  private async subscribe(
    key: string,
    entry: PendingEntry<T>,
    signal?: AbortSignal,
  ): Promise<T> {
    if (signal?.aborted) throw signal.reason ?? new Error('Request aborted.');
    entry.subscribers += 1;
    let onAbort: (() => void) | undefined;
    try {
      if (!signal) return await entry.promise;
      const aborted = new Promise<never>((_resolve, reject) => {
        onAbort = () => reject(signal.reason ?? new Error('Request aborted.'));
        signal.addEventListener('abort', onAbort, { once: true });
      });
      return await Promise.race([entry.promise, aborted]);
    } finally {
      if (onAbort) signal?.removeEventListener('abort', onAbort);
      entry.subscribers -= 1;
      if (entry.subscribers === 0 && !entry.settled) {
        entry.controller.abort();
        if (this.pending.get(key) === entry) this.pending.delete(key);
      }
    }
  }

  private removeExpired(): void {
    const now = this.now();
    for (const [key, entry] of this.entries) {
      if (entry.expiresAt <= now) this.entries.delete(key);
    }
  }

  private trimToCapacity(): void {
    while (this.entries.size > this.maxEntries) {
      const oldest = this.entries.keys().next().value;
      if (oldest === undefined) return;
      this.entries.delete(oldest);
    }
  }
}
