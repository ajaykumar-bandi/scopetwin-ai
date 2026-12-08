import { afterEach, describe, expect, it, vi } from 'vitest';
import { analyzeRequest, AnalysisApiError } from './analysis-api';
import { requirementCategories } from '../shared/analysis';
import { calculateRiskReadiness } from '../shared/risk-readiness';

afterEach(() => {
  vi.unstubAllGlobals();
});

function validResponse(request: string) {
  const requirements = requirementCategories.map((category) => ({
    category,
    status: category === 'Objective' ? 'Confirmed' as const : 'Missing' as const,
    summary: category === 'Objective' ? 'Build a website' : 'To be confirmed',
    evidence: category === 'Objective' ? 'Build a website' : null,
    reason:
      category === 'Objective'
        ? 'The customer explicitly asks for a website.'
        : 'This category is not stated.',
  }));
  const riskReadiness = calculateRiskReadiness(
    requirements,
    'general-websites',
    null,
    [],
    request,
  );
  return {
    source: request,
    model: 'gemini-3.5-flash-lite',
    categories: requirementCategories,
    domainKnowledge: {
      categoryId: 'general-websites',
      categoryName: 'General websites',
      confidence: 0.62,
      usedFallback: false,
      retrievedEntries: [
        {
          categoryId: 'general-websites',
          categoryName: 'General websites',
          section: 'commonRequirements',
          text: 'Define the audience and primary visitor action.',
          relevance: 2.4,
        },
      ],
      clarificationQuestions: ['Who is the target audience?'],
    },
    scopeTwins: [
      {
        title: 'Business profile website',
        description: 'A focused site that explains the bookstore and how to contact it.',
        rationale: 'The request names a website for a local bookstore without specifying online sales.',
        sourceEvidence: 'local bookstore',
        proposedFeatures: ['Business information', 'Contact details'],
        assumptions: ['The store wants a basic informational launch.'],
        unresolvedDecisions: ['Which store information should be shown?'],
        dependencies: ['Approved store details and contact information.'],
        relativeComplexity: 'Low',
        potentialRisks: ['Missing content may delay approval.'],
      },
      {
        title: 'Book catalogue website',
        description: 'A site that helps visitors browse the bookstore catalog.',
        rationale: 'A bookstore website could focus on helping visitors discover books.',
        sourceEvidence: 'website for a local bookstore',
        proposedFeatures: ['Book catalog', 'Book search', 'Contact details'],
        assumptions: ['Book descriptions and availability can be supplied.'],
        unresolvedDecisions: ['Should visitors be able to reserve or purchase books?'],
        dependencies: ['Book descriptions and catalog data.'],
        relativeComplexity: 'Moderate',
        potentialRisks: ['Unclear catalog ownership may lead to stale information.'],
      },
    ],
    dependencyGraph: {
      nodes: [
        {
          id: 'requirement-1',
          kind: 'requirement',
          label: 'Objective: Build a website',
          status: 'confirmed',
          requirementCategory: 'Objective',
          sourceEvidence: 'Build a website',
        },
        {
          id: 'decision-2',
          kind: 'decision',
          label: 'Resolve Feature: To be confirmed',
          status: 'missing',
          requirementCategory: 'Feature',
          resolutionKey: 'workflow',
        },
      ],
      edges: [
        {
          from: 'decision-2',
          to: 'requirement-1',
          status: 'hypothetical',
          label: 'Potential feature impact',
        },
      ],
      adjacencyList: { 'requirement-1': [], 'decision-2': ['requirement-1'] },
      cycles: [],
      topologicalOrder: ['decision-2', 'requirement-1'],
      decisionImpacts: [
        {
          decisionId: 'decision-2',
          label: 'Resolve Feature: To be confirmed',
          affectedRequirementIds: ['requirement-1'],
          downstreamCount: 1,
          priority: 'Moderate',
          criticalBlocker: false,
          resolved: false,
          hypothetical: false,
        },
      ],
      rejectedDependencies: [],
    },
    riskReadiness,
    requirements,
    ambiguousTerms: [],
  };
}

describe('analyzeRequest', () => {
  it('posts the request to the backend and returns validated categories', async () => {
    const request = 'Build a website for a local bookstore.';
    const fetchMock = vi.fn().mockResolvedValue(Response.json(validResponse(request)));
    vi.stubGlobal('fetch', fetchMock);

    const result = await analyzeRequest(request);

    expect(fetchMock).toHaveBeenCalledWith(
      '/api/analyze',
      expect.objectContaining({
        method: 'POST',
        body: JSON.stringify({ request }),
      }),
    );
    expect(result.requirements).toHaveLength(requirementCategories.length);
    expect(result.requirements[0]).toMatchObject({
      status: 'Confirmed',
      evidence: 'Build a website',
    });
    expect(result.domainKnowledge.categoryName).toBe('General websites');
    expect(result.scopeTwins).toHaveLength(2);
    expect(result.scopeTwins[0]?.preservedRequirements).toHaveLength(1);
    expect(result.requirements[0]?.reason).toContain(
      'Retrieved domain knowledge (suggestions only; not customer evidence',
    );
    expect(result.requirements[0]?.reason).toContain('Clarification questions');
  });

  it('surfaces server errors without pretending an analysis succeeded', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(
        Response.json(
          { error: { code: 'GEMINI_QUOTA_EXCEEDED', message: 'Gemini quota reached.' } },
          { status: 429 },
        ),
      ),
    );

    await expect(analyzeRequest('Build a website for a local bookstore.')).rejects.toMatchObject({
      name: 'AnalysisApiError',
      code: 'GEMINI_QUOTA_EXCEEDED',
      message: 'Gemini quota reached.',
    });
  });

  it('demotes server requirements whose evidence is not an exact source quotation', async () => {
    const request = 'Build a website for a local bookstore.';
    const response = validResponse(request);
    response.requirements[0].evidence = 'Create a website';
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(Response.json(response)));

    const result = await analyzeRequest(request);

    expect(result.requirements[0]).toMatchObject({
      status: 'Unclear',
      evidenceStatus: 'Unsupported',
      sourcePositions: [],
    });
  });

  it('reports backend connectivity failures', async () => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new TypeError('fetch failed')));

    await expect(analyzeRequest('Build a website for a local bookstore.')).rejects.toMatchObject({
      code: 'API_CONNECTION_ERROR',
    });
  });

  it('sends a per-tab cache scope and only opts into caching on explicit consent', async () => {
    const request = 'Build a website for a local bookstore.';
    const fetchMock = vi.fn().mockResolvedValue(Response.json(validResponse(request)));
    vi.stubGlobal('fetch', fetchMock);

    await analyzeRequest(request);
    const options = fetchMock.mock.calls[0]?.[1] as RequestInit;
    const headers = new Headers(options.headers);

    expect(headers.get('X-Analysis-Cache-Scope')).toMatch(/^[a-zA-Z0-9._-]{16,80}$/);
    expect(headers.get('X-Analysis-Cache-Consent')).toBe('false');
    expect(options.body).toBe(JSON.stringify({ request }));
  });

  it('reports canceled analysis instead of a connection error', async () => {
    const controller = new AbortController();
    controller.abort();
    vi.stubGlobal(
      'fetch',
      vi.fn().mockRejectedValue(Object.assign(new Error('aborted'), { name: 'AbortError' })),
    );

    await expect(analyzeRequest('Build a website for a local bookstore.', {
      signal: controller.signal,
      cacheConsent: true,
    })).rejects.toMatchObject({
      name: 'AnalysisApiError',
      code: 'ANALYSIS_CANCELED',
    });
  });

  it('explains when a development proxy returns HTML because the backend is not running', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(
        new Response('<!doctype html><title>Proxy error</title>', {
          status: 500,
          headers: { 'Content-Type': 'text/html' },
        }),
      ),
    );

    await expect(analyzeRequest('Build a website for a local bookstore.')).rejects.toMatchObject({
      name: 'AnalysisApiError',
      code: 'API_SERVER_UNAVAILABLE',
      message: expect.stringContaining('npm run dev:runtime'),
    });
  });

  it('reports malformed JSON separately from a backend connection failure', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(
        new Response('{not json', {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        }),
      ),
    );

    await expect(analyzeRequest('Build a website for a local bookstore.')).rejects.toMatchObject({
      code: 'INVALID_API_RESPONSE',
    });
  });
});
