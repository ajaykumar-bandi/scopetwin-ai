import {
  AnalysisValidationError,
  parseGroundedAnalysis,
  validateAnalysisEvidence,
} from '../shared/analysis';
import type { ValidatedAnalysisResponse } from '../shared/analysis';
import { domainKnowledgeResultSchema, type DomainKnowledgeResult } from '../shared/knowledge';
import {
  createDependencyGraph,
  dependencyGraphSchema,
  type DependencyGraph,
} from '../shared/dependency-graph';
import {
  riskReadinessResultSchema,
  type RiskReadinessResult,
} from '../shared/risk-readiness';
import {
  rawScopeTwinsSchema,
  validateScopeTwins,
  type ScopeTwinResult,
} from '../shared/scope-twins';

export type AnalysisApiResponse = ValidatedAnalysisResponse &
  ScopeTwinResult & {
    domainKnowledge: DomainKnowledgeResult;
    dependencyGraph: DependencyGraph;
    riskReadiness: RiskReadinessResult;
  };

export class AnalysisApiError extends Error {
  constructor(
    message: string,
    readonly code: string,
  ) {
    super(message);
    this.name = 'AnalysisApiError';
  }
}

const ANALYSIS_CACHE_SCOPE_KEY = 'scopetwin-analysis-cache-scope';
let fallbackCacheScope: string | undefined;

export function getAnalysisCacheScope(): string {
  try {
    const saved = sessionStorage.getItem(ANALYSIS_CACHE_SCOPE_KEY);
    if (saved && /^[a-zA-Z0-9._-]{16,80}$/.test(saved)) return saved;
    const scope = globalThis.crypto?.randomUUID?.() ??
      `${Date.now()}-${Math.random().toString(36).slice(2)}-${Math.random().toString(36).slice(2)}`;
    sessionStorage.setItem(ANALYSIS_CACHE_SCOPE_KEY, scope);
    return scope;
  } catch {
    fallbackCacheScope ??= globalThis.crypto?.randomUUID?.() ??
      `${Date.now()}-${Math.random().toString(36).slice(2)}-${Math.random().toString(36).slice(2)}`;
    return fallbackCacheScope;
  }
}

export type AnalyzeRequestOptions = {
  signal?: AbortSignal;
  cacheConsent?: boolean;
};

function isAbort(error: unknown, signal?: AbortSignal): boolean {
  return signal?.aborted === true || (error instanceof Error && error.name === 'AbortError');
}

export async function analyzeRequest(
  request: string,
  options: AnalyzeRequestOptions = {},
): Promise<AnalysisApiResponse> {
  let response: Response;
  try {
    response = await fetch('/api/analyze', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Analysis-Cache-Scope': getAnalysisCacheScope(),
        'X-Analysis-Cache-Consent': options.cacheConsent ? 'true' : 'false',
      },
      body: JSON.stringify({ request }),
      signal: options.signal,
    });
  } catch (error) {
    if (isAbort(error, options.signal)) {
      throw new AnalysisApiError('Analysis was canceled.', 'ANALYSIS_CANCELED');
    }
    throw new AnalysisApiError(
      'Could not reach the ScopeTwin API. Ensure the backend is running on port 3001.',
      'API_CONNECTION_ERROR',
    );
  }

  const contentType = response.headers.get('content-type') ?? '';
  let rawBody: string;
  try {
    rawBody = await response.text();
  } catch (error) {
    if (isAbort(error, options.signal)) {
      throw new AnalysisApiError('Analysis was canceled.', 'ANALYSIS_CANCELED');
    }
    throw new AnalysisApiError(
      'Could not read the ScopeTwin API response. Restart the backend with npm run dev:runtime.',
      'API_SERVER_UNAVAILABLE',
    );
  }

  let body: unknown;
  try {
    body = JSON.parse(rawBody);
  } catch {
    if (!contentType.includes('application/json') || response.status >= 500) {
      throw new AnalysisApiError(
        'The ScopeTwin backend did not return JSON. Start both the frontend and backend with npm run dev:runtime from the project directory.',
        'API_SERVER_UNAVAILABLE',
      );
    }
    throw new AnalysisApiError(
      'The ScopeTwin API returned malformed JSON. Restart the backend with npm run dev:runtime.',
      'INVALID_API_RESPONSE',
    );
  }

  if (!response.ok) {
    const error =
      typeof body === 'object' && body !== null && 'error' in body ? body.error : undefined;
    const code =
      typeof error === 'object' && error !== null && 'code' in error && typeof error.code === 'string'
        ? error.code
        : 'ANALYSIS_FAILED';
    const message =
      typeof error === 'object' &&
      error !== null &&
      'message' in error &&
      typeof error.message === 'string'
        ? error.message
        : `Analysis failed with HTTP ${response.status}.`;

    throw new AnalysisApiError(message, code);
  }

  try {
    const responseObject = typeof body === 'object' && body !== null ? body : undefined;
    const knowledgeValue =
      responseObject && 'domainKnowledge' in responseObject
        ? responseObject.domainKnowledge
        : undefined;
    const parsedKnowledge = domainKnowledgeResultSchema.safeParse(knowledgeValue);
    if (!parsedKnowledge.success) {
      throw new AnalysisValidationError('The API response did not include valid domain knowledge.');
    }
    const rawTwinsValue =
      responseObject && 'scopeTwins' in responseObject
        ? responseObject.scopeTwins
        : undefined;
    const parsedRawTwins = rawScopeTwinsSchema.safeParse(rawTwinsValue);
    if (!parsedRawTwins.success) {
      throw new AnalysisValidationError('The API response did not include valid Scope Twins.');
    }
    const graphValue = responseObject && 'dependencyGraph' in responseObject
      ? dependencyGraphSchema.safeParse(responseObject.dependencyGraph)
      : undefined;
    if (!graphValue?.success) {
      throw new AnalysisValidationError('The API response did not include a valid dependency graph.');
    }
    const readinessValue = responseObject && 'riskReadiness' in responseObject
      ? riskReadinessResultSchema.safeParse(responseObject.riskReadiness)
      : undefined;
    if (!readinessValue?.success) {
      throw new AnalysisValidationError('The API response did not include valid readiness and risk results.');
    }
    if (readinessValue.data.projectCategoryId !== parsedKnowledge.data.categoryId) {
      throw new AnalysisValidationError('The readiness results use a different project category than the retrieved knowledge.');
    }

    const analysis = validateAnalysisEvidence(
      parseGroundedAnalysis(JSON.stringify(body), request),
      request,
    );
    const scopeTwinResult = validateScopeTwins(
      parsedRawTwins.data,
      analysis,
      request,
      parsedKnowledge.data,
    );
    const dependencyGraph = createDependencyGraph(
      graphValue.data.nodes,
      graphValue.data.edges,
      request,
      graphValue.data.rejectedDependencies,
    );
    return {
      ...analysis,
      domainKnowledge: parsedKnowledge.data,
      ...scopeTwinResult,
      dependencyGraph,
      riskReadiness: readinessValue.data,
      requirements: analysis.requirements.map((requirement, index) => {
        const evidenceSummary = `${requirement.evidenceStatus}. ${requirement.validationIssues.join(' ')} ${requirement.reason}`;
        if (index !== 0) return { ...requirement, reason: evidenceSummary.slice(0, 500) };

        const domainNotes = [
          `Retrieved domain knowledge (suggestions only; not customer evidence, ${parsedKnowledge.data.categoryName}):`,
          parsedKnowledge.data.retrievedEntries[0]?.text.slice(0, 100),
          `Clarification questions (not confirmed requirements): ${parsedKnowledge.data.clarificationQuestions
            .slice(0, 2)
            .map((question) => question.length > 80 ? `${question.slice(0, 77)}...` : question)
            .join(' | ')}`,
        ]
          .filter(Boolean)
          .join(' ');

        return {
          ...requirement,
          reason: `${evidenceSummary.slice(0, 90)} ${domainNotes}`.slice(0, 500),
        };
      }),
    };
  } catch (error) {
    if (error instanceof AnalysisValidationError) {
      throw new AnalysisApiError(
        'The API analysis did not pass source-evidence validation. Please retry.',
        'INVALID_ANALYSIS_RESPONSE',
      );
    }
    throw error;
  }
}
