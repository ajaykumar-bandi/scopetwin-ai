import {
  briefGenerationRequestSchema,
  projectBriefSchema,
  type BriefGenerationRequest,
  type ProjectBrief,
} from '../shared/brief';

export class BriefApiError extends Error {
  constructor(message: string, readonly code: string) {
    super(message);
    this.name = 'BriefApiError';
  }
}

export async function generateBrief(
  input: BriefGenerationRequest,
): Promise<ProjectBrief> {
  const request = briefGenerationRequestSchema.parse(input);
  let response: Response;
  try {
    response = await fetch('/api/brief', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(request),
    });
  } catch {
    throw new BriefApiError(
      'Could not reach the ScopeTwin API. Ensure the backend is running on port 3001.',
      'API_CONNECTION_ERROR',
    );
  }

  let body: unknown;
  try {
    body = await response.json();
  } catch {
    throw new BriefApiError(
      'The project brief API returned an invalid response. Restart both services with npm run dev:runtime.',
      'INVALID_API_RESPONSE',
    );
  }
  if (!response.ok) {
    const error =
      typeof body === 'object' && body !== null && 'error' in body ? body.error : undefined;
    const code =
      typeof error === 'object' && error !== null && 'code' in error && typeof error.code === 'string'
        ? error.code
        : 'BRIEF_GENERATION_FAILED';
    const message =
      typeof error === 'object' &&
      error !== null &&
      'message' in error &&
      typeof error.message === 'string'
        ? error.message
        : `Brief generation failed with HTTP ${response.status}.`;
    throw new BriefApiError(message, code);
  }

  const parsed = projectBriefSchema.safeParse(body);
  if (!parsed.success) {
    throw new BriefApiError(
      'The project brief API response did not match the expected schema.',
      'INVALID_API_RESPONSE',
    );
  }
  return parsed.data;
}
