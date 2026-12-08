import {
  briefGenerationRequestSchema,
  generateProjectBrief,
} from '../shared/brief.js';

export class BriefRequestError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'BriefRequestError';
  }
}

export function generateProjectBriefRequest(body: unknown) {
  const parsed = briefGenerationRequestSchema.safeParse(body);
  if (!parsed.success) {
    throw new BriefRequestError('Brief request did not match the required schema.');
  }
  try {
    return generateProjectBrief(parsed.data);
  } catch (error) {
    if (error instanceof Error) throw new BriefRequestError(error.message);
    throw error;
  }
}
