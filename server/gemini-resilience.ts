const DEFAULT_ATTEMPTS = 3;
const BASE_DELAY_MS = 250;
const MAX_DELAY_MS = 2000;

type RetryOptions = {
  signal?: AbortSignal;
  retryAfter?: () => string | undefined;
  attempts?: number;
  random?: () => number;
  wait?: (milliseconds: number, signal?: AbortSignal) => Promise<void>;
  onAttempt?: (attempt: number) => void;
};

function statusOf(error: unknown): number | undefined {
  if (typeof error !== 'object' || error === null || !('status' in error)) return undefined;
  return typeof error.status === 'number' ? error.status : undefined;
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function isConnectionError(error: unknown): boolean {
  if (typeof error !== 'object' || error === null) return false;
  const shaped = error as { cause?: unknown; code?: unknown };
  const code = typeof shaped.code === 'string' ? shaped.code : '';
  if (/^(ECONN|ENOTFOUND|EAI_AGAIN|ETIMEDOUT|UND_ERR)/.test(code)) return true;
  if (error instanceof TypeError && /fetch|network/i.test(error.message)) return true;
  return shaped.cause !== undefined && isConnectionError(shaped.cause);
}

function isDailyQuotaError(error: unknown): boolean {
  return /\b(daily|per day|requests per day|daily quota|daily limit)\b/i.test(messageOf(error));
}

function retryable(error: unknown): boolean {
  const status = statusOf(error);
  return status === 408 || status === 500 || status === 502 || status === 503 ||
    status === 504 || isConnectionError(error) ||
    (error instanceof Error && error.name === 'TimeoutError');
}

export function parseRetryAfter(value: string | undefined, now = Date.now()): number | undefined {
  if (!value?.trim()) return undefined;
  const seconds = Number(value);
  if (Number.isFinite(seconds)) return Math.max(0, seconds * 1000);
  const date = Date.parse(value);
  return Number.isNaN(date) ? undefined : Math.max(0, date - now);
}

function waitFor(milliseconds: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(signal.reason ?? new Error('Request aborted.'));
      return;
    }
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', abort);
      resolve();
    }, milliseconds);
    const abort = () => {
      clearTimeout(timer);
      signal?.removeEventListener('abort', abort);
      reject(signal?.reason ?? new Error('Request aborted.'));
    };
    signal?.addEventListener('abort', abort, { once: true });
  });
}

export async function withGeminiRetry<T>(
  operation: () => Promise<T>,
  options: RetryOptions = {},
): Promise<T> {
  const maxAttempts = options.attempts ?? DEFAULT_ATTEMPTS;
  const random = options.random ?? Math.random;
  const wait = options.wait ?? waitFor;

  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    if (options.signal?.aborted) {
      throw options.signal.reason ?? new Error('Request aborted.');
    }
    options.onAttempt?.(attempt);
    try {
      return await operation();
    } catch (error) {
      if (attempt === maxAttempts) throw error;

      const status = statusOf(error);
      const retryAfterMs = parseRetryAfter(options.retryAfter?.());
      const retryableRateLimit = status === 429 &&
        !isDailyQuotaError(error) &&
        /rate.?limit|too many requests/i.test(messageOf(error)) &&
        retryAfterMs !== undefined &&
        retryAfterMs <= MAX_DELAY_MS;

      if (!retryable(error) && !retryableRateLimit) throw error;
      if (status === 429 && !retryableRateLimit) throw error;
      if (retryAfterMs !== undefined && retryAfterMs > MAX_DELAY_MS) throw error;

      const exponentialDelay = Math.min(MAX_DELAY_MS, BASE_DELAY_MS * (2 ** (attempt - 1)));
      const delay = retryAfterMs ?? Math.round(exponentialDelay * (0.5 + Math.min(1, Math.max(0, random())) * 0.5));
      await wait(delay, options.signal);
    }
  }

  throw new Error('Gemini retry loop ended unexpectedly.');
}
