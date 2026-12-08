import {
  clarificationRequestSchema,
  processClarificationRequest,
} from '../shared/clarification.js';

export class ClarificationRequestError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ClarificationRequestError';
  }
}

export function clarifyProjectRequest(body: unknown) {
  const parsed = clarificationRequestSchema.safeParse(body);
  if (!parsed.success) {
    throw new ClarificationRequestError('Clarification request did not match the required schema.');
  }
  try {
    return processClarificationRequest(parsed.data);
  } catch (error) {
    if (error instanceof Error) throw new ClarificationRequestError(error.message);
    throw error;
  }
}
