import { scopeTwinAuth } from './scopetwin-auth.mjs';
import { randomUUID } from 'node:crypto';
import { performance } from 'node:perf_hooks';
import 'dotenv/config';
import express, { type ErrorRequestHandler } from 'express';
import helmet from 'helmet';
import { requirementCategories } from '../shared/analysis.js';
import {
  ANALYSIS_PROMPT_VERSION,
  ANALYSIS_SCHEMA_VERSION,
  analyzeProjectRequest,
  type ProjectAnalysisResponse,
} from './analyze.js';
import { isValidAnalysisCacheScope, ScopedAnalysisCache } from './analysis-cache.js';
import { BriefRequestError, generateProjectBriefRequest } from './brief.js';
import { clarifyProjectRequest, ClarificationRequestError } from './clarify.js';
import {
  DEFAULT_GEMINI_MODEL,
  classifyGeminiError,
  createGeminiClient,
  getConfiguredGeminiModel,
} from './gemini.js';
import { KNOWLEDGE_BASE_VERSION } from './knowledge.js';
import { withGeminiRetry } from './gemini-resilience.js';

const app = express();;
app.use(scopeTwinAuth.middleware);

const analysisCache = new ScopedAnalysisCache<ProjectAnalysisResponse>();
const port = Number(process.env.PORT) || 3001;
const model = process.env.GEMINI_MODEL?.trim() || DEFAULT_GEMINI_MODEL;

app.use(helmet());
app.use(express.json({ limit: '1mb' }));

app.get('/api/health', (_request, response) => {
  response.json({
    status: 'ok',
    service: 'scopetwin-api',
    geminiConfigured: Boolean(process.env.GEMINI_API_KEY?.trim()),
    model,
  });
});

app.post('/api/analyze', async (request, response) => {
  const body: unknown = request.body;
  if (
    typeof body !== 'object' ||
    body === null ||
    !('request' in body) ||
    typeof body.request !== 'string' ||
    !body.request.trim()
  ) {
    response.status(400).json({
      error: {
        code: 'INVALID_REQUEST',
        message: 'Provide a non-empty customer request in the JSON field "request".',
      },
    });
    return;
  }

  const source = body.request.trim();
  if (source.length < 20 || source.length > 8000) {
    response.status(400).json({
      error: {
        code: 'INVALID_REQUEST_LENGTH',
        message: 'Customer request must be between 20 and 8,000 characters.',
      },
    });
    return;
  }

  const requestedScope = request.get('x-analysis-cache-scope');
  const hasValidScope = isValidAnalysisCacheScope(requestedScope);
  const sessionScope = hasValidScope ? requestedScope : randomUUID();
  const cacheEnabled = hasValidScope && request.get('x-analysis-cache-consent') === 'true';
  const abortController = new AbortController();
  const startedAt = performance.now();
  response.on('close', () => {
    if (!response.writableEnded) abortController.abort();
  });

  try {
    const execution = await analysisCache.execute({
      sessionScope,
      request: source,
      model,
      promptVersion: ANALYSIS_PROMPT_VERSION,
      schemaVersion: ANALYSIS_SCHEMA_VERSION,
      knowledgeBaseVersion: KNOWLEDGE_BASE_VERSION,
    }, cacheEnabled, (signal) => analyzeProjectRequest(source, signal), abortController.signal);
    if (process.env.NODE_ENV === 'development') {
      console.info('[performance] /api/analyze completed', {
        cache: execution.source,
        requestCharacters: source.length,
        durationMs: Math.round(performance.now() - startedAt),
      });
    }
    response.json({
      source,
      categories: requirementCategories,
      model,
      ...execution.value,
    });
  } catch (error) {
    if (response.destroyed || abortController.signal.aborted) return;
    const failure = classifyGeminiError(error);
    console.error('Gemini analysis failed:', failure.code, failure.status);
    response.status(failure.status).json({
      error: {
        code: failure.code,
        message: failure.message,
      },
    });
  }
});

app.post('/api/clarify', (request, response) => {
  try {
    const result = clarifyProjectRequest(request.body);
    const cacheScope = request.get('x-analysis-cache-scope');
    if (isValidAnalysisCacheScope(cacheScope)) analysisCache.invalidateScope(cacheScope);
    response.json(result);
  } catch (error) {
    if (error instanceof ClarificationRequestError) {
      response.status(400).json({
        error: {
          code: 'INVALID_CLARIFICATION',
          message: error.message,
        },
      });
      return;
    }
    console.error('Clarification processing failed.');
    response.status(500).json({
      error: {
        code: 'CLARIFICATION_FAILED',
        message: 'The clarification request could not be processed.',
      },
    });
  }
});

app.post('/api/brief', (request, response) => {
  try {
    response.json(generateProjectBriefRequest(request.body));
  } catch (error) {
    if (error instanceof BriefRequestError) {
      response.status(400).json({
        error: {
          code: 'INVALID_BRIEF_REQUEST',
          message: error.message,
        },
      });
      return;
    }
    console.error('Project brief generation failed.');
    response.status(500).json({
      error: {
        code: 'BRIEF_GENERATION_FAILED',
        message: 'The project brief could not be generated.',
      },
    });
  }
});

app.post('/api/generate', async (request, response) => {
  const body: unknown = request.body;
  if (
    typeof body !== 'object' ||
    body === null ||
    !('prompt' in body) ||
    typeof body.prompt !== 'string' ||
    !body.prompt.trim()
  ) {
    response.status(400).json({
      error: {
        code: 'INVALID_PROMPT',
        message: 'Provide a non-empty string prompt in the JSON request body.',
      },
    });
    return;
  }

  const prompt = body.prompt.trim();
  if (prompt.length > 20000) {
    response.status(413).json({
      error: {
        code: 'PROMPT_TOO_LARGE',
        message: 'Prompt must be 20,000 characters or fewer.',
      },
    });
    return;
  }

  try {
    const abortController = new AbortController();
    response.on('close', () => {
      if (!response.writableEnded) abortController.abort();
    });
    const context = { signal: abortController.signal, retryAfter: undefined as string | undefined };
    const client = createGeminiClient(context);
    let attempts = 0;
    const startedAt = performance.now();
    const result = await withGeminiRetry(
      () => client.models.generateContent({
        model: getConfiguredGeminiModel(),
        contents: prompt,
      }),
      {
        signal: abortController.signal,
        retryAfter: () => context.retryAfter,
        onAttempt: (attempt) => { attempts = attempt; },
      },
    );
    if (process.env.NODE_ENV === 'development') {
      console.info('[performance] /api/generate completed', {
        attempts,
        promptCharacters: prompt.length,
        durationMs: Math.round(performance.now() - startedAt),
      });
    }
    response.json({ model, text: result.text ?? '' });
  } catch (error) {
    if (response.destroyed) return;
    const failure = classifyGeminiError(error);
    console.error('Gemini request failed:', failure.code, failure.status);
    response.status(failure.status).json({
      error: {
        code: failure.code,
        message: failure.message,
      },
    });
  }
});

const errorHandler: ErrorRequestHandler = (error, _request, response, _next) => {
  if (error instanceof SyntaxError && 'body' in error) {
    response.status(400).json({
      error: {
        code: 'INVALID_JSON',
        message: 'Request body must contain valid JSON.',
      },
    });
    return;
  }

  console.error('Unhandled API request error.');
  response.status(500).json({
    error: {
      code: 'INTERNAL_SERVER_ERROR',
      message: 'The API request could not be completed.',
    },
  });
};

// ScopeTwin JSON API fallback
app.use('/api', (_req, res) => { res.status(404).json({message:'API route not found'}); });
app.use(errorHandler);
if (!process.env.VERCEL) {
  app.listen(port, () => {
    console.log(
      `ScopeTwin API server listening on http://localhost:${port}`
    );
  });
}

export default app;