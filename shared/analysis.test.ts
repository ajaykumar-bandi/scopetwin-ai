import { describe, expect, it } from 'vitest';
import {
  parseGroundedAnalysis,
  requirementCategories,
  validateAnalysisEvidence,
} from './analysis.js';

function responseWithRequirements(
  overrides: Partial<Record<(typeof requirementCategories)[number], Record<string, unknown>>> = {},
): string {
  return JSON.stringify({
    requirements: requirementCategories.map((category) => ({
      category,
      status: category === 'Objective' ? 'Confirmed' : 'Missing',
      summary: category === 'Objective' ? 'Build a website' : 'To be confirmed',
      evidence: category === 'Objective' ? 'Build a website' : null,
      reason:
        category === 'Objective'
          ? 'The customer explicitly asks for a website.'
          : 'This category is not stated.',
      ...overrides[category],
    })),
    ambiguousTerms: [],
  });
}

describe('parseGroundedAnalysis', () => {
  it('accepts a complete analysis with exact quotations and explicit missing markers', () => {
    const parsed = parseGroundedAnalysis(responseWithRequirements(), 'Build a website');

    expect(parsed.requirements).toHaveLength(requirementCategories.length);
    expect(parsed.requirements.find((requirement) => requirement.category === 'Budget')).toMatchObject({
      status: 'Missing',
      summary: 'To be confirmed',
      evidence: null,
    });
  });

  it('keeps fabricated evidence available for deterministic validation instead of trusting it', () => {
    const parsed = parseGroundedAnalysis(
        responseWithRequirements({
          Objective: {
            status: 'Confirmed',
            summary: 'Build a site',
            evidence: 'Create a website',
          },
        }),
        'Build a website',
      );

    expect(parsed.requirements[0]?.evidence).toBe('Create a website');
  });

  it('rejects missing categories without the required unresolved marker', () => {
    expect(() =>
      parseGroundedAnalysis(
        responseWithRequirements({
          Budget: { summary: 'Affordable budget', evidence: 'budget' },
        }),
        'Build a website',
      ),
    ).toThrow('To be confirmed');
  });

  it('drops ambiguous terms that are not supported by the source', () => {
    const response = JSON.parse(responseWithRequirements()) as {
      requirements: unknown[];
      ambiguousTerms: unknown[];
    };
    response.ambiguousTerms = [
      { term: 'modern', evidence: 'modern design', explanation: 'Modern has no agreed definition.' },
    ];

    const parsed = parseGroundedAnalysis(JSON.stringify(response), 'Build a website');
    const validated = validateAnalysisEvidence(parsed, 'Build a website');

    expect(validated.ambiguousTerms).toEqual([]);
  });

  it('rejects responses that omit any required project category', () => {
    const response = JSON.parse(responseWithRequirements()) as {
      requirements: unknown[];
      ambiguousTerms: unknown[];
    };
    response.requirements.pop();

    expect(() => parseGroundedAnalysis(JSON.stringify(response), 'Build a website')).toThrow();
  });
});
