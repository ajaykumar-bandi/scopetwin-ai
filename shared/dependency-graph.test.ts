import { describe, expect, it } from 'vitest';
import {
  applyClarificationAnswers,
  breadthFirstSearch,
  buildRequirementDependencyGraph,
  createDependencyGraph,
  depthFirstSearch,
  detectCycles,
  findDependencyChains,
  getAffectedRequirements,
  topologicalSort,
  type DependencyGraphEdge,
  type DependencyGraphNode,
} from './dependency-graph.js';
import {
  requirementCategories,
  validateAnalysisEvidence,
  type AnalysisResponse,
  type ValidatedAnalysisResponse,
} from './analysis.js';
import type { ScopeTwin } from './scope-twins.js';

const nodes: DependencyGraphNode[] = [
  { id: 'decision-budget', kind: 'decision', label: 'Confirm budget', status: 'missing', resolutionKey: 'budget' },
  { id: 'feature-catalog', kind: 'requirement', label: 'Feature: Product catalog', status: 'confirmed' },
  { id: 'deliverable-site', kind: 'requirement', label: 'Deliverable: Store website', status: 'confirmed' },
  { id: 'decision-deadline', kind: 'decision', label: 'Confirm deadline', status: 'missing' },
];

const edges: DependencyGraphEdge[] = [
  {
    from: 'decision-budget',
    to: 'feature-catalog',
    status: 'hypothetical',
    label: 'Potential budget impact',
  },
  {
    from: 'feature-catalog',
    to: 'deliverable-site',
    status: 'hypothetical',
    label: 'Possible implementation dependency',
  },
  {
    from: 'decision-deadline',
    to: 'deliverable-site',
    status: 'hypothetical',
    label: 'Potential schedule impact',
  },
];

function graphFrom(testEdges = edges) {
  return createDependencyGraph(nodes, testEdges);
}

function analysisFixture(): ValidatedAnalysisResponse {
  const source = 'Build a product catalog before launching the store website.';
  const requirements: AnalysisResponse['requirements'] = requirementCategories.map((category) => ({
    category,
    status: 'Missing' as const,
    summary: 'To be confirmed',
    evidence: null,
    reason: 'Not stated in the request.',
  }));
  requirements[0] = {
    category: 'Objective',
    status: 'Confirmed',
    summary: 'Build a product catalog',
    evidence: 'product catalog',
    reason: 'Explicitly requested.',
  };
  requirements[2] = {
    category: 'Deliverable',
    status: 'Confirmed',
    summary: 'Launch the store website',
    evidence: 'store website',
    reason: 'Explicitly requested.',
  };
  return validateAnalysisEvidence(
    { requirements, ambiguousTerms: [] },
    source,
  );
}

function twinFixture(): ScopeTwin[] {
  return [
    {
      id: 'twin-1',
      title: 'Catalog-first',
      description: 'A focused catalog.',
      rationale: 'The request mentions a product catalog.',
      sourceEvidence: 'product catalog',
      sourceEvidencePositions: [{ start: 10, end: 24 }],
      proposedFeatures: ['Browse products'],
      assumptions: [],
      unresolvedDecisions: ['Which products should be listed?'],
      dependencies: ['Product catalog'],
      relativeComplexity: 'Low',
      potentialRisks: [],
      preservedRequirements: [],
      comparison: {
        twinId: 'twin-1',
        title: 'Catalog-first',
        proposedFeatures: ['Browse products'],
        uniqueFeatures: ['Browse products'],
        sharedFeatures: [],
        relativeComplexity: 'Low',
        scopeDifference: 'Catalog-first compared with other options.',
      },
    },
    {
      id: 'twin-2',
      title: 'Store launch',
      description: 'A store launch.',
      rationale: 'The request names a store website.',
      sourceEvidence: 'store website',
      sourceEvidencePositions: [{ start: 39, end: 52 }],
      proposedFeatures: ['Launch website'],
      assumptions: [],
      unresolvedDecisions: [],
      dependencies: ['Unmatched concept from a hypothetical idea'],
      relativeComplexity: 'Moderate',
      potentialRisks: [],
      preservedRequirements: [],
      comparison: {
        twinId: 'twin-2',
        title: 'Store launch',
        proposedFeatures: ['Launch website'],
        uniqueFeatures: ['Launch website'],
        sharedFeatures: [],
        relativeComplexity: 'Moderate',
        scopeDifference: 'Store launch compared with other options.',
      },
    },
  ];
}

describe('dependency graph algorithms', () => {
  it('uses BFS to return all reachable downstream nodes in breadth-first order', () => {
    const graph = graphFrom();
    expect(breadthFirstSearch(graph, 'decision-budget')).toEqual([
      'decision-budget',
      'feature-catalog',
      'deliverable-site',
    ]);
    expect(getAffectedRequirements(graph, 'decision-budget').map((node) => node.id)).toEqual([
      'feature-catalog',
      'deliverable-site',
    ]);
  });

  it('uses DFS to walk dependency chains and enumerate root-to-leaf paths', () => {
    const graph = graphFrom();
    expect(depthFirstSearch(graph, 'decision-budget')).toEqual([
      'decision-budget',
      'feature-catalog',
      'deliverable-site',
    ]);
    expect(findDependencyChains(graph, 'decision-budget')).toEqual([
      ['decision-budget', 'feature-catalog', 'deliverable-site'],
    ]);
  });

  it('detects cycles and refuses to produce an invalid topological order', () => {
    const cyclicEdges = [
      ...edges,
      {
        from: 'deliverable-site',
        to: 'feature-catalog',
        status: 'hypothetical' as const,
        label: 'Cycle edge',
      },
    ];
    const graph = graphFrom(cyclicEdges);
    expect(detectCycles(graph)).toHaveLength(1);
    expect(graph.cycles).toHaveLength(1);
    expect(graph.topologicalOrder).toEqual([]);
    expect(() => topologicalSort(graph)).toThrow(/cyclic dependency/i);
  });

  it('topologically sorts acyclic graphs so every dependency precedes its dependent', () => {
    const graph = graphFrom();
    const order = topologicalSort(graph);
    expect(order.indexOf('feature-catalog')).toBeLessThan(order.indexOf('deliverable-site'));
    expect(graph.cycles).toEqual([]);
  });

  it('calculates downstream impact, ranks blockers, and recalculates after clarification', () => {
    const graph = graphFrom();
    const budget = graph.decisionImpacts.find((impact) => impact.decisionId === 'decision-budget');
    expect(budget).toMatchObject({
      downstreamCount: 2,
      priority: 'High',
      criticalBlocker: false,
      resolved: false,
    });

    const resolved = applyClarificationAnswers(graph, { budget: 'The client confirmed a budget.' }, '');
    expect(resolved.decisionImpacts.find((impact) => impact.decisionId === 'decision-budget')).toMatchObject({
      downstreamCount: 0,
      priority: 'Low',
      criticalBlocker: false,
      resolved: true,
    });
  });

  it('marks decisions with at least three downstream requirements as critical blockers', () => {
    const criticalNodes: DependencyGraphNode[] = [
      { id: 'decision', kind: 'decision', label: 'Resolve scope', status: 'missing' },
      ...['req-a', 'req-b', 'req-c'].map((id) => ({
        id,
        kind: 'requirement' as const,
        label: id,
        status: 'confirmed' as const,
      })),
    ];
    const criticalEdges: DependencyGraphEdge[] = criticalNodes.slice(1).map((node) => ({
      from: 'decision',
      to: node.id,
      status: 'hypothetical',
      label: 'Potential impact',
    }));
    const criticalGraph = createDependencyGraph(criticalNodes, criticalEdges);
    expect(criticalGraph.decisionImpacts[0]).toMatchObject({
      downstreamCount: 3,
      priority: 'Critical',
      criticalBlocker: true,
    });
  });

  it('rejects unknown node references, duplicate edges, and self-loops', () => {
    expect(() =>
      createDependencyGraph(nodes, [
        { from: 'decision-budget', to: 'missing-node', status: 'hypothetical', label: 'Invalid' },
      ]),
    ).toThrow(/unknown node/i);
    expect(() => createDependencyGraph(nodes, [edges[0]!, edges[0]!])).toThrow(/duplicate dependency edge/i);
    expect(() =>
      createDependencyGraph(nodes, [
        { from: 'decision-budget', to: 'decision-budget', status: 'hypothetical', label: 'Self loop' },
      ]),
    ).toThrow(/self-loop/i);
  });

  it('requires exact customer evidence for confirmed edges', () => {
    const confirmedEdge: DependencyGraphEdge = {
      from: 'feature-catalog',
      to: 'deliverable-site',
      status: 'confirmed',
      label: 'Explicit dependency',
      sourceEvidence: 'catalog before the store',
    };
    expect(() => createDependencyGraph(nodes, [confirmedEdge], 'The catalog comes before the store.')).toThrow(
      /exact quotation/i,
    );
    expect(() =>
      createDependencyGraph(nodes, [confirmedEdge], 'catalog before the store'),
    ).not.toThrow();
  });

  it('builds evidence-backed and hypothetical dependencies without promoting Scope Twin ideas', () => {
    const source = 'Build a product catalog before launching the store website.';
    const graph = buildRequirementDependencyGraph(analysisFixture(), twinFixture(), source);
    expect(graph.edges.some((edge) => edge.status === 'confirmed')).toBe(true);
    expect(graph.edges.some((edge) => edge.status === 'hypothetical')).toBe(true);
    expect(graph.nodes.filter((node) => node.kind === 'hypothesis').every(
      (node) => node.status === 'hypothetical',
    )).toBe(true);
    expect(graph.rejectedDependencies.some((item) => item.source.startsWith('Unmatched concept'))).toBe(true);
  });
});
