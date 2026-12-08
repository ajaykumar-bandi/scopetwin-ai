import { beforeEach, describe, expect, it, vi } from 'vitest';
import { requirementCategories } from '../shared/analysis.js';

const mocks = vi.hoisted(() => ({
  generateContent: vi.fn(),
}));

vi.mock('./gemini.js', () => ({
  createGeminiClient: () => ({ models: { generateContent: mocks.generateContent } }),
  getConfiguredGeminiModel: () => 'gemini-3.5-flash-lite',
}));

import { analyzeProjectRequest } from './analyze.js';

beforeEach(() => {
  mocks.generateContent.mockReset();
});

describe('analyzeProjectRequest domain knowledge', () => {
  it('injects local retrieved context into the single Gemini analysis call', async () => {
    const source = 'Build an online store with a product catalog and shopping cart.';
    const modelResponse = {
      requirements: requirementCategories.map((category) => ({
        category,
        status: category === 'Objective' ? 'Confirmed' : 'Missing',
        summary: category === 'Objective' ? 'Online store' : 'To be confirmed',
        evidence: category === 'Objective' ? 'online store' : null,
        reason: category === 'Objective' ? 'Explicitly requested.' : 'Not stated.',
      })),
      ambiguousTerms: [],
      scopeTwins: [
        {
          title: 'Product catalogue',
          description: 'A focused store experience for browsing a product catalog.',
          rationale: 'The request asks for an online store and product catalog without explicitly defining checkout.',
          sourceEvidence: 'online store',
          proposedFeatures: ['Product catalog', 'Product categories'],
          assumptions: ['Customers can contact the seller to purchase.'],
          unresolvedDecisions: ['How should customers place an order?'],
          dependencies: ['Product descriptions and prices.'],
          relativeComplexity: 'Low',
          potentialRisks: ['A contact-based order process may need manual follow-up.'],
        },
        {
          title: 'Shopping cart store',
          description: 'A store experience that includes cart-based product selection.',
          rationale: 'The wording mentions a shopping cart, which could indicate a more complete checkout flow.',
          sourceEvidence: 'shopping cart',
          proposedFeatures: ['Product catalog', 'Shopping cart', 'Checkout'],
          assumptions: ['The store owner can provide checkout and payment rules.'],
          unresolvedDecisions: ['Which payment and fulfillment options should be supported?'],
          dependencies: ['Product catalog and approved checkout rules.'],
          relativeComplexity: 'Moderate',
          potentialRisks: ['Unclear payment and fulfillment rules can block checkout acceptance.'],
        },
      ],
    };
    mocks.generateContent.mockResolvedValueOnce({ text: JSON.stringify(modelResponse) });

    const result = await analyzeProjectRequest(source);
    const args = mocks.generateContent.mock.calls[0]?.[0] as { contents: string };

    expect(mocks.generateContent).toHaveBeenCalledTimes(1);
    expect(args.contents).toContain('LOCAL DOMAIN KNOWLEDGE');
    expect(args.contents).toContain('Never classify these suggestions as Confirmed');
    expect(args.contents).toContain('Generate 2 or 3 materially different');
    expect(result.domainKnowledge.categoryId).toBe('ecommerce');
    expect(result.domainKnowledge.retrievedEntries.length).toBeGreaterThan(0);
    expect(result.scopeTwins).toHaveLength(2);
    expect(result.scopeTwins.every((twin) => twin.preservedRequirements.length === 1)).toBe(true);
    expect(result.dependencyGraph.nodes.some((node) => node.kind === 'decision')).toBe(true);
    expect(result.dependencyGraph.nodes.some((node) => node.kind === 'requirement')).toBe(true);
    expect(result.dependencyGraph.decisionImpacts.length).toBeGreaterThan(0);
    expect(result.riskReadiness.overallScore).toBeGreaterThanOrEqual(0);
    expect(result.riskReadiness.dimensions).toHaveLength(8);
    expect(result.requirements.find((requirement) => requirement.category === 'Objective')?.status).toBe(
      'Confirmed',
    );
  });
});
