import { describe, expect, it, vi } from 'vitest';
import { ScopedAnalysisCache, type AnalysisCacheKey } from './analysis-cache.js';

const key = (overrides: Partial<AnalysisCacheKey> = {}): AnalysisCacheKey => ({
  sessionScope: 'session-scope-00000001',
  request: 'Build a site for a local bookstore.',
  model: 'gemini-3.5-flash-lite',
  promptVersion: 'analysis-v1',
  schemaVersion: 'analysis-schema-v1',
  knowledgeBaseVersion: 'knowledge-v1',
  ...overrides,
});

describe('scoped analysis cache', () => {
  it('deduplicates concurrent requests within the same session even when caching is disabled', async () => {
    const cache = new ScopedAnalysisCache<string>();
    let release!: (value: string) => void;
    const loader = vi.fn(() => new Promise<string>((resolve) => { release = resolve; }));

    const first = cache.execute(key(), false, loader);
    const second = cache.execute(key(), false, loader);
    await Promise.resolve();
    release('analysis');

    const results = await Promise.all([first, second]);
    expect(loader).toHaveBeenCalledTimes(1);
    expect(results.map((result) => result.value)).toEqual(['analysis', 'analysis']);
    expect(results.map((result) => result.source)).toEqual(['miss', 'deduplicated']);
  });

  it('keeps a shared request alive until every waiting caller cancels', async () => {
    const cache = new ScopedAnalysisCache<string>();
    let release!: (value: string) => void;
    let upstreamSignal!: AbortSignal;
    const loader = vi.fn((signal: AbortSignal) => {
      upstreamSignal = signal;
      return new Promise<string>((resolve) => { release = resolve; });
    });
    const firstController = new AbortController();
    const first = cache.execute(key(), false, loader, firstController.signal);
    const second = cache.execute(key(), false, loader);
    await Promise.resolve();

    firstController.abort();
    expect(upstreamSignal.aborted).toBe(false);
    release('analysis');

    await expect(first).rejects.toMatchObject({ name: 'AbortError' });
    await expect(second).resolves.toMatchObject({ value: 'analysis', source: 'deduplicated' });
    expect(loader).toHaveBeenCalledTimes(1);
  });

  it('caches successful results only when explicitly enabled', async () => {
    const cache = new ScopedAnalysisCache<string>();
    const loader = vi.fn().mockResolvedValue('analysis');

    await cache.execute(key(), false, loader);
    await cache.execute(key(), false, loader);
    expect(loader).toHaveBeenCalledTimes(2);

    await cache.execute(key(), true, loader);
    const result = await cache.execute(key(), true, loader);
    expect(loader).toHaveBeenCalledTimes(3);
    expect(result).toEqual({ value: 'analysis', source: 'cache' });
  });

  it('isolates sessions and invalidates when input or versioned context changes', async () => {
    const cache = new ScopedAnalysisCache<string>();
    const loader = vi.fn().mockImplementation(async () => `result-${loader.mock.calls.length}`);

    await cache.execute(key(), true, loader);
    await cache.execute(key({ sessionScope: 'session-scope-00000002' }), true, loader);
    await cache.execute(key({ request: 'Build a booking site.' }), true, loader);
    await cache.execute(key({ promptVersion: 'analysis-v2' }), true, loader);

    expect(loader).toHaveBeenCalledTimes(4);
  });

  it('expires entries and clears the affected session on invalidation', async () => {
    let now = 100;
    const cache = new ScopedAnalysisCache<string>(50, 16, () => now);
    const loader = vi.fn().mockResolvedValue('analysis');

    await cache.execute(key(), true, loader);
    cache.invalidateScope(key().sessionScope);
    await cache.execute(key(), true, loader);
    now += 51;
    await cache.execute(key(), true, loader);

    expect(loader).toHaveBeenCalledTimes(3);
  });

  it('does not cache failed or oversized results', async () => {
    const cache = new ScopedAnalysisCache<string>();
    const failure = vi.fn().mockRejectedValue(new Error('failed'));
    await expect(cache.execute(key(), true, failure)).rejects.toThrow('failed');

    const tooLarge = vi.fn().mockResolvedValue('x'.repeat(512 * 1024 + 1));
    await cache.execute(key(), true, tooLarge);
    await cache.execute(key(), true, tooLarge);

    expect(failure).toHaveBeenCalledTimes(1);
    expect(tooLarge).toHaveBeenCalledTimes(2);
  });
});
