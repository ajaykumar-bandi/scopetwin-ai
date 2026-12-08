import { describe, expect, it } from 'vitest';
import {
  requirementCategories,
  validateAnalysisEvidence,
  type AnalysisResponse,
} from './analysis.js';
import {
  parseAnalysisWithScopeTwins,
  rawScopeTwinsSchema,
  validateScopeTwins,
  type RawScopeTwin,
} from './scope-twins.js';

const source = 'Build a restaurant website with a menu. Customers should order food online.';

function requirements(): AnalysisResponse['requirements'] {
  return requirementCategories.map((category) => ({
    category,
    status: category === 'Objective' || category === 'Feature' ? 'Confirmed' : 'Missing',
    summary:
      category === 'Objective'
        ? 'Restaurant website'
        : category === 'Feature'
          ? 'Online food ordering'
          : 'To be confirmed',
    evidence:
      category === 'Objective'
        ? 'Build a restaurant website'
        : category === 'Feature'
          ? 'order food online'
          : null,
    reason: category === 'Objective' || category === 'Feature' ? 'Explicitly stated.' : 'Not stated.',
  }));
}

function twins(): RawScopeTwin[] {
  return [
    {
      title: 'Menu and contact website',
      description: 'A focused restaurant site for presenting the menu and helping visitors contact the restaurant.',
      rationale: 'The request asks for a restaurant website and menu but does not explicitly require an ordering workflow.',
      sourceEvidence: 'Build a restaurant website with a menu.',
      proposedFeatures: ['Menu pages', 'Contact details'],
      assumptions: ['The restaurant only needs an informational site for its first release.'],
      unresolvedDecisions: ['Which menu categories and details should be displayed?'],
      dependencies: ['Approved menu content and contact details.'],
      relativeComplexity: 'Low',
      potentialRisks: ['Unclear menu ownership could delay content approval.'],
    },
    {
      title: 'Online ordering website',
      description: 'A restaurant site that presents the menu and supports a basic online order flow.',
      rationale: 'The request says customers should order food online, which could mean placing orders on the site.',
      sourceEvidence: 'Customers should order food online.',
      proposedFeatures: ['Menu pages', 'Online ordering', 'Pickup management'],
      assumptions: ['Pickup is an acceptable fulfillment option.'],
      unresolvedDecisions: ['Should customers pay online or at pickup?'],
      dependencies: ['Approved menu, order workflow, and payment decision.'],
      relativeComplexity: 'Moderate',
      potentialRisks: ['Unclear fulfillment rules could create incomplete orders.'],
    },
  ];
}

describe('Scope Twins validation', () => {
  it('requires two or three well-formed interpretations', () => {
    expect(rawScopeTwinsSchema.safeParse(twins()).success).toBe(true);
    expect(rawScopeTwinsSchema.safeParse(twins().slice(0, 1)).success).toBe(false);
    expect(rawScopeTwinsSchema.safeParse([...twins(), ...twins()]).success).toBe(false);
  });

  it('creates materially different comparison details and questions from scope differences', () => {
    const analysis = validateAnalysisEvidence(
      { requirements: requirements(), ambiguousTerms: [] },
      source,
    );
    const result = validateScopeTwins(twins(), analysis, source);

    expect(result.comparison[0]?.uniqueFeatures).toEqual(['Contact details']);
    expect(result.comparison[1]?.uniqueFeatures).toContain('Online ordering');
    expect(result.comparison[0]?.scopeDifference).toContain('relative implementation complexity: Low');
    expect(result.clarificationQuestions.some((question) => question.includes('Online ordering'))).toBe(true);
  });

  it('preserves every verified confirmed requirement in each interpretation', () => {
    const result = parseAnalysisWithScopeTwins(
      JSON.stringify({
        requirements: requirements(),
        ambiguousTerms: [],
        scopeTwins: twins(),
      }),
      source,
    );
    const confirmed = result.requirements.filter((requirement) => requirement.status === 'Confirmed');

    expect(confirmed).toHaveLength(2);
    for (const twin of result.scopeTwins) {
      expect(twin.preservedRequirements.map((requirement) => requirement.evidence)).toEqual(
        confirmed.map((requirement) => requirement.evidence),
      );
    }
  });

  it('keeps hypothetical features and assumptions separate from confirmed evidence', () => {
    const result = parseAnalysisWithScopeTwins(
      JSON.stringify({
        requirements: requirements(),
        ambiguousTerms: [],
        scopeTwins: twins(),
      }),
      source,
    );
    const orderingTwin = result.scopeTwins.find((twin) => twin.title === 'Online ordering website');

    expect(orderingTwin?.assumptions).toContain('Pickup is an acceptable fulfillment option.');
    expect(orderingTwin?.preservedRequirements.some((requirement) =>
      requirement.summary.includes('Pickup'),
    )).toBe(false);
    expect(result.requirements.find((requirement) => requirement.category === 'Feature')?.status).toBe(
      'Confirmed',
    );
  });

  it('rejects interpretation rationales that do not quote the original request', () => {
    const invalidTwins = twins();
    invalidTwins[0]!.sourceEvidence = 'The customer requires online payment.';
    const analysis = validateAnalysisEvidence(
      { requirements: requirements(), ambiguousTerms: [] },
      source,
    );

    expect(() => validateScopeTwins(invalidTwins, analysis, source)).toThrow(
      'exact customer quotation',
    );
  });
});
