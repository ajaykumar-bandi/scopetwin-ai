import { describe, expect, it } from 'vitest';
import { ApiError, type Model } from '@google/genai';
import {
  classifyGeminiError,
  getConfiguredGeminiModel,
  GeminiModelConfigurationError,
  selectFreeTierModel,
} from './gemini.js';

describe('Gemini error classification', () => {
  it('identifies invalid API keys', () => {
    const failure = classifyGeminiError(new ApiError({ status: 400, message: 'API key not valid' }));
    expect(failure.code).toBe('GEMINI_INVALID_API_KEY');
    expect(failure.status).toBe(401);
  });

  it('identifies quota and rate-limit failures', () => {
    const failure = classifyGeminiError(new ApiError({ status: 429, message: 'Resource exhausted' }));
    expect(failure.code).toBe('GEMINI_QUOTA_EXCEEDED');
    expect(failure.status).toBe(429);
  });

  it('identifies unavailable models', () => {
    const failure = classifyGeminiError(new ApiError({ status: 404, message: 'Model not found' }));
    expect(failure.code).toBe('GEMINI_MODEL_UNAVAILABLE');
    expect(failure.status).toBe(503);
  });

  it('identifies connection failures', () => {
    const failure = classifyGeminiError(new TypeError('fetch failed'));
    expect(failure.code).toBe('GEMINI_CONNECTION_ERROR');
    expect(failure.status).toBe(503);
  });
});

describe('free-tier model selection', () => {
  it('uses the free-tier-compatible default and rejects paid or unknown model overrides', () => {
    const original = process.env.GEMINI_MODEL;
    try {
      delete process.env.GEMINI_MODEL;
      expect(getConfiguredGeminiModel()).toBe('gemini-3.5-flash-lite');

      process.env.GEMINI_MODEL = 'gemini-4-carbon';
      expect(() => getConfiguredGeminiModel()).toThrow('free-tier-compatible');
      expect(
        classifyGeminiError(
          new GeminiModelConfigurationError(),
        ),
      ).toMatchObject({ code: 'GEMINI_MODEL_NOT_FREE_TIER', status: 503 });
    } finally {
      if (original === undefined) {
        delete process.env.GEMINI_MODEL;
      } else {
        process.env.GEMINI_MODEL = original;
      }
    }
  });

  it('prefers the configured default only when it is available', () => {
    const models: Model[] = [
      { name: 'models/gemini-3.1-flash-lite', supportedActions: ['generateContent'] },
      { name: 'models/gemini-3.5-flash-lite', supportedActions: ['generateContent'] },
    ];

    expect(selectFreeTierModel(models)).toBe('gemini-3.5-flash-lite');
  });

  it('does not silently use a different model when one is explicitly configured', () => {
    const models: Model[] = [
      { name: 'models/gemini-3.5-flash-lite', supportedActions: ['generateContent'] },
    ];

    expect(() => selectFreeTierModel(models, 'gemini-not-available')).toThrow(
      'not available for content generation',
    );
    expect(
      classifyGeminiError(new Error('Configured Gemini model "gemini-not-available" is not available')),
    ).toMatchObject({ code: 'GEMINI_MODEL_UNAVAILABLE', status: 503 });
  });
});
