import {
  clarificationResponseSchema,
  type ClarificationRequest,
  type ClarificationResponse,
} from '../shared/clarification';
import { getAnalysisCacheScope } from './analysis-api';

export class ClarificationApiError extends Error {
  constructor(message: string, readonly code: string) {
    super(message);
    this.name = 'ClarificationApiError';
  }
}

export async function submitClarification(
  request: ClarificationRequest,
): Promise<ClarificationResponse> {
  let response: Response;
  try {
    response = await fetch('/api/clarify', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Analysis-Cache-Scope': getAnalysisCacheScope(),
      },
      body: JSON.stringify(request),
    });
  } catch {
    throw new ClarificationApiError(
      'Could not reach the ScopeTwin API. Ensure the backend is running on port 3001.',
      'API_CONNECTION_ERROR',
    );
  }

  let body: unknown;
  try {
    body = await response.json();
  } catch {
    throw new ClarificationApiError(
      'The clarification API returned an invalid response. Restart both services with npm run dev:runtime.',
      'INVALID_API_RESPONSE',
    );
  }

  if (!response.ok) {
    const error =
      typeof body === 'object' && body !== null && 'error' in body ? body.error : undefined;
    const code =
      typeof error === 'object' && error !== null && 'code' in error && typeof error.code === 'string'
        ? error.code
        : 'CLARIFICATION_FAILED';
    const message =
      typeof error === 'object' &&
      error !== null &&
      'message' in error &&
      typeof error.message === 'string'
        ? error.message
        : `Clarification failed with HTTP ${response.status}.`;
    throw new ClarificationApiError(message, code);
  }

  const parsed = clarificationResponseSchema.safeParse(body);
  if (!parsed.success) {
    throw new ClarificationApiError(
      'The clarification API response did not match the expected schema.',
      'INVALID_API_RESPONSE',
    );
  }
  return parsed.data;
}
