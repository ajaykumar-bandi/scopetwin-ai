import { ApiError, GoogleGenAI, type Model } from '@google/genai';
import { AnalysisValidationError } from '../shared/analysis.js';

export const DEFAULT_GEMINI_MODEL = 'gemini-3.5-flash-lite';
export const FREE_TIER_MODEL_PREFERENCE = [
  DEFAULT_GEMINI_MODEL,
  'gemini-3.1-flash-lite',
  'gemini-2.5-flash-lite',
  'gemini-flash-lite-latest',
  'gemini-2.5-flash',
];

export type GeminiFailure = {
  status: number;
  code: string;
  message: string;
};

export type GeminiCallContext = {
  signal?: AbortSignal;
  retryAfter?: string;
};

export class GeminiConfigurationError extends Error {
  constructor() {
    super('GEMINI_API_KEY is missing. Add it to the project root .env file.');
    this.name = 'GeminiConfigurationError';
  }
}

export class GeminiModelConfigurationError extends Error {
  constructor() {
    super('GEMINI_MODEL must name a supported free-tier-compatible Gemini model.');
    this.name = 'GeminiModelConfigurationError';
  }
}

export function getConfiguredGeminiModel(): string {
  const model = process.env.GEMINI_MODEL?.trim() || DEFAULT_GEMINI_MODEL;
  if (!FREE_TIER_MODEL_PREFERENCE.includes(model)) {
    throw new GeminiModelConfigurationError();
  }
  return model;
}

export function createGeminiClient(context: GeminiCallContext = {}): GoogleGenAI {
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey) {
    throw new GeminiConfigurationError();
  }

  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      timeout: 45_000,
      retryOptions: { attempts: 1 },
      fetch: async (input, init) => {
        const signal = context.signal && init?.signal
          ? AbortSignal.any([context.signal, init.signal])
          : context.signal ?? init?.signal;
        const response = await globalThis.fetch(input, { ...init, signal });
        context.retryAfter = response.headers.get('retry-after') ?? undefined;
        return response;
      },
    },
  });
}

export function normalizeModelName(name: string | undefined): string | undefined {
  return name?.replace(/^models\//, '');
}

export async function listContentGenerationModels(client: GoogleGenAI): Promise<Model[]> {
  const models: Model[] = [];
  const pager = await client.models.list();

  for await (const model of pager) {
    if (model.supportedActions?.includes('generateContent')) {
      models.push(model);
    }
  }

  return models;
}

export function selectFreeTierModel(models: Model[], requestedModel?: string): string {
  const candidates = models
    .map((model) => normalizeModelName(model.name))
    .filter((name): name is string => Boolean(name));
  const preference = requestedModel ? [requestedModel] : FREE_TIER_MODEL_PREFERENCE;
  const selected = preference.find((name) => candidates.includes(name));

  if (!selected) {
    if (requestedModel) {
      throw new Error(
        `Configured Gemini model "${requestedModel}" is not available for content generation on this API key.`,
      );
    }
    throw new Error(
      'No preferred free-tier-compatible Gemini model supporting content generation is available for this API key.',
    );
  }

  return selected;
}

export function classifyGeminiError(error: unknown): GeminiFailure {
  if (error instanceof Error && error.name === 'TimeoutError') {
    return {
      status: 504,
      code: 'GEMINI_TIMEOUT',
      message: 'Gemini did not respond before the request timeout. Retry the analysis.',
    };
  }

  if (error instanceof Error && error.name === 'AbortError') {
    return {
      status: 408,
      code: 'GEMINI_REQUEST_ABORTED',
      message: 'The Gemini request was canceled.',
    };
  }

  if (error instanceof GeminiConfigurationError) {
    return {
      status: 503,
      code: 'GEMINI_API_KEY_MISSING',
      message: 'Gemini is not configured. Add GEMINI_API_KEY to the project root .env file.',
    };
  }

  if (error instanceof GeminiModelConfigurationError) {
    return {
      status: 503,
      code: 'GEMINI_MODEL_NOT_FREE_TIER',
      message: 'Configure GEMINI_MODEL to a supported free-tier-compatible model.',
    };
  }

  if (error instanceof AnalysisValidationError) {
    return {
      status: 502,
      code: 'GEMINI_INVALID_ANALYSIS',
      message: 'Gemini returned an analysis that failed schema or source-evidence validation. Retry the request.',
    };
  }

  const apiError = error instanceof ApiError ? error : undefined;
  const status = apiError?.status ?? getNumericStatus(error);
  const message = error instanceof Error ? error.message : String(error);

  if (/api[\s_-]?key.*(invalid|not valid)|invalid.*api[\s_-]?key|api_key_invalid/i.test(message)) {
    return {
      status: 401,
      code: 'GEMINI_INVALID_API_KEY',
      message: 'Gemini rejected the API key. Check GEMINI_API_KEY in the project root .env file.',
    };
  }

  if (status === 429 || /quota|rate.?limit|resource exhausted/i.test(message)) {
    return {
      status: 429,
      code: 'GEMINI_QUOTA_EXCEEDED',
      message: 'Gemini quota or rate limit reached. Check the API project limits and retry later.',
    };
  }

  if (
    status === 404 ||
    /model.{0,40}(not found|not available|unavailable|not supported)|no preferred free-tier-compatible model/i.test(
      message,
    )
  ) {
    return {
      status: 503,
      code: 'GEMINI_MODEL_UNAVAILABLE',
      message: 'The selected Gemini model is unavailable for this API key. Choose an available model.',
    };
  }

  if (status === 401 || status === 403) {
    return {
      status: 403,
      code: 'GEMINI_ACCESS_DENIED',
      message: 'Gemini denied access. Check the API key permissions and model availability.',
    };
  }

  if (isConnectionError(error)) {
    return {
      status: 503,
      code: 'GEMINI_CONNECTION_ERROR',
      message: 'Could not connect to Gemini. Check network connectivity and try again.',
    };
  }

  if (status !== undefined && status >= 500) {
    return {
      status: 503,
      code: 'GEMINI_SERVICE_UNAVAILABLE',
      message: 'Gemini is temporarily unavailable. Try again later.',
    };
  }

  return {
    status: 502,
    code: 'GEMINI_REQUEST_FAILED',
    message: 'The Gemini request failed. Check the request and API configuration.',
  };
}

function getNumericStatus(error: unknown): number | undefined {
  if (typeof error !== 'object' || error === null || !('status' in error)) {
    return undefined;
  }
  const status = error.status;
  return typeof status === 'number' ? status : undefined;
}

function isConnectionError(error: unknown): boolean {
  if (error instanceof TypeError && /fetch|network/i.test(error.message)) {
    return true;
  }

  if (typeof error !== 'object' || error === null) {
    return false;
  }

  const withCause = error as { cause?: unknown; code?: unknown };
  const code = typeof withCause.code === 'string' ? withCause.code : '';
  if (/^(ECONN|ENOTFOUND|EAI_AGAIN|ETIMEDOUT|UND_ERR)/.test(code)) {
    return true;
  }

  return withCause.cause !== undefined && isConnectionError(withCause.cause);
}
