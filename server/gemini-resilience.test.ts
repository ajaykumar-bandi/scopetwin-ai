import { describe, expect, it, vi } from 'vitest';
import { parseRetryAfter, withGeminiRetry } from './gemini-resilience.js';

describe('Gemini retry policy', () => {
  it('retries temporary server failures with bounded exponential jitter', async () => {
    const operation = vi.fn()
      .mockRejectedValueOnce(Object.assign(new Error('temporarily unavailable'), { status: 503 }))
      .mockResolvedValue('ok');
    const wait = vi.fn().mockResolvedValue(undefined);

    await expect(withGeminiRetry(operation, { random: () => 0.5, wait })).resolves.toBe('ok');

    expect(operation).toHaveBeenCalledTimes(2);
    expect(wait).toHaveBeenCalledWith(188, undefined);
  });

  it('honors short Retry-After values for transient 429 responses', async () => {
    const operation = vi.fn()
      .mockRejectedValueOnce(Object.assign(new Error('rate limit'), { status: 429 }))
      .mockResolvedValue('ok');
    const wait = vi.fn().mockResolvedValue(undefined);

    await withGeminiRetry(operation, { retryAfter: () => '1', wait });

    expect(wait).toHaveBeenCalledWith(1000, undefined);
  });

  it.each([
    Object.assign(new Error('daily quota exhausted'), { status: 429 }),
    Object.assign(new Error('bad key'), { status: 401 }),
    Object.assign(new Error('invalid request'), { status: 400 }),
    Object.assign(new Error('slow rate limit'), { status: 429 }),
  ])('does not retry non-transient or exhausted-quota errors', async (error) => {
    const operation = vi.fn().mockRejectedValue(error);
    const wait = vi.fn();

    await expect(withGeminiRetry(operation, {
      retryAfter: () => error.message === 'slow rate limit' ? '30' : '1',
      wait,
    })).rejects.toBe(error);
    expect(operation).toHaveBeenCalledTimes(1);
    expect(wait).not.toHaveBeenCalled();
  });

  it('parses both seconds and HTTP-date Retry-After values', () => {
    const now = Date.parse('Wed, 21 Oct 2015 07:27:00 GMT');
    expect(parseRetryAfter('1.5', now)).toBe(1500);
    expect(parseRetryAfter('Wed, 21 Oct 2015 07:27:02 GMT', now)).toBe(2000);
    expect(parseRetryAfter('invalid', now)).toBeUndefined();
  });
});
