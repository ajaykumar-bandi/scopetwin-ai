import { describe, expect, it } from 'vitest';
import {
  requirementCategories,
  validateAnalysisEvidence,
  type AnalysisResponse,
} from './analysis.js';

function analysisWith(
  requirements: AnalysisResponse['requirements'] = [],
  ambiguousTerms: AnalysisResponse['ambiguousTerms'] = [],
): AnalysisResponse {
  const categories = new Set(requirements.map((requirement) => requirement.category));
  const completeRequirements = [
    ...requirements,
    ...requirementCategories
      .filter((category) => !categories.has(category))
      .map((category) => ({
        category,
        status: 'Missing' as const,
        summary: 'To be confirmed',
        evidence: null,
        reason: 'This category is not stated.',
      })),
  ];
  return { requirements: completeRequirements, ambiguousTerms };
}

function requirement(
  category: AnalysisResponse['requirements'][number]['category'],
  summary: string,
  evidence: string | null,
  status: AnalysisResponse['requirements'][number]['status'] = 'Confirmed',
) {
  return {
    category,
    status,
    summary,
    evidence,
    reason: 'The request states this information.',
  };
}

describe('validateAnalysisEvidence', () => {
  it('marks exact, grounded quotations as verified and records every source position', () => {
    const source = 'Build a website. Build a website.';
    const validated = validateAnalysisEvidence(
      analysisWith([requirement('Objective', 'Build a website', 'Build a website')]),
      source,
    );

    expect(validated.requirements[0]).toMatchObject({
      status: 'Confirmed',
      evidenceStatus: 'Verified Quote',
      sourcePositions: [
        { start: 0, end: 15 },
        { start: 17, end: 32 },
      ],
    });
  });

  it('demotes fabricated quotations and summaries from Confirmed to Unclear', () => {
    const validated = validateAnalysisEvidence(
      analysisWith([requirement('Objective', 'Build a mobile app', 'Create a mobile app')]),
      'Build a website for a local bookstore.',
    );

    expect(validated.requirements[0]).toMatchObject({
      status: 'Unclear',
      evidenceStatus: 'Unsupported',
      sourcePositions: [],
    });
    expect(validated.requirements[0]?.validationIssues).toContain(
      'The supporting quotation is not present in the original request.',
    );
  });

  it('rejects a fabricated summary even when it cites a real quotation', () => {
    const validated = validateAnalysisEvidence(
      analysisWith([requirement('Objective', 'Build a mobile app', 'Build a website')]),
      'Build a website for a local bookstore.',
    );

    expect(validated.requirements[0]).toMatchObject({
      status: 'Unclear',
      evidenceStatus: 'Unsupported',
    });
    expect(validated.requirements[0]?.validationIssues).toContain(
      'The summary contains claims not supported by its quotation.',
    );
  });

  it('flags duplicate requirements for human review', () => {
    const validated = validateAnalysisEvidence(
      analysisWith([
        requirement('Objective', 'Build a website', 'Build a website'),
        requirement('Objective', 'Build a website', 'Build a website'),
      ]),
      'Build a website.',
    );

    expect(validated.requirements.slice(0, 2).map((item) => item.evidenceStatus)).toEqual([
      'Needs Review',
      'Needs Review',
    ]);
    expect(validated.requirements[1]?.validationIssues).toContain(
      'Duplicate requirement; human review is required.',
    );
  });

  it('detects ambiguous wording in the source and marks affected requirements for review', () => {
    const validated = validateAnalysisEvidence(
      analysisWith([requirement('Objective', 'Website for a shop', 'modern website for a shop')]),
      'Build a modern website for a shop.',
    );

    expect(validated.requirements[0]).toMatchObject({
      status: 'Unclear',
      evidenceStatus: 'Needs Review',
    });
    expect(validated.ambiguousTerms[0]).toMatchObject({
      term: 'modern',
      evidence: 'modern',
      sourcePositions: [{ start: 8, end: 14 }],
    });
  });

  it('detects contradictory requirements with opposite polarity', () => {
    const validated = validateAnalysisEvidence(
      analysisWith([
        requirement('Feature', 'Include online ordering', 'Must include online ordering'),
        requirement('Feature', 'Must not include online ordering', 'Must not include online ordering'),
      ]),
      'Must include online ordering. Must not include online ordering.',
    );

    expect(validated.requirements.slice(0, 2).map((item) => item.evidenceStatus)).toEqual([
      'Needs Review',
      'Needs Review',
    ]);
    expect(validated.requirements[0]?.validationIssues).toContain('Conflicts with requirement 2.');
  });

  it('preserves the explicit To be confirmed marker for missing information', () => {
    const validated = validateAnalysisEvidence(analysisWith(), 'Build a website for a shop.');

    expect(validated.requirements[0]).toMatchObject({
      status: 'Missing',
      summary: 'To be confirmed',
      evidence: null,
      evidenceStatus: 'Needs Review',
    });
  });
});
