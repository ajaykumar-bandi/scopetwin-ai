import { z } from 'zod';
import {
  requirementCategories,
  type RequirementCategory,
  type ValidatedAnalysisResponse,
} from './analysis.js';
import type { ScopeTwin } from './scope-twins.js';

export const dependencyNodeKinds = ['requirement', 'decision', 'hypothesis'] as const;
export const dependencyNodeStatuses = [
  'confirmed',
  'unclear',
  'missing',
  'needs-review',
  'resolved',
  'hypothetical',
] as const;
export const dependencyPriorities = ['Critical', 'High', 'Moderate', 'Low'] as const;

export const dependencyGraphNodeSchema = z.object({
  id: z.string().min(1),
  kind: z.enum(dependencyNodeKinds),
  label: z.string().min(1),
  status: z.enum(dependencyNodeStatuses),
  description: z.string().optional(),
  requirementCategory: z.enum(requirementCategories).optional(),
  sourceEvidence: z.string().nullable().optional(),
  resolutionKey: z.string().optional(),
  sourceTwin: z.string().optional(),
});

export const dependencyGraphEdgeSchema = z.object({
  from: z.string().min(1),
  to: z.string().min(1),
  status: z.enum(['confirmed', 'hypothetical']),
  label: z.string().min(1),
  sourceEvidence: z.string().nullable().optional(),
});

export const rejectedDependencySchema = z.object({
  source: z.string().min(1),
  reason: z.string().min(1),
});

export const dependencyImpactSchema = z.object({
  decisionId: z.string().min(1),
  label: z.string().min(1),
  affectedRequirementIds: z.array(z.string()),
  downstreamCount: z.number().int().nonnegative(),
  priority: z.enum(dependencyPriorities),
  criticalBlocker: z.boolean(),
  resolved: z.boolean(),
  hypothetical: z.boolean(),
});

export const dependencyGraphSchema = z.object({
  nodes: z.array(dependencyGraphNodeSchema),
  edges: z.array(dependencyGraphEdgeSchema),
  adjacencyList: z.record(z.string(), z.array(z.string())),
  cycles: z.array(z.array(z.string())),
  topologicalOrder: z.array(z.string()),
  decisionImpacts: z.array(dependencyImpactSchema),
  rejectedDependencies: z.array(rejectedDependencySchema),
});

export type DependencyGraphNode = z.infer<typeof dependencyGraphNodeSchema>;
export type DependencyGraphEdge = z.infer<typeof dependencyGraphEdgeSchema>;
export type DependencyImpact = z.infer<typeof dependencyImpactSchema>;
export type RejectedDependency = z.infer<typeof rejectedDependencySchema>;
export type DependencyGraph = z.infer<typeof dependencyGraphSchema>;

export class DependencyGraphValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'DependencyGraphValidationError';
  }
}

const stopWords = new Set([
  'a', 'an', 'and', 'are', 'as', 'at', 'be', 'by', 'for', 'from', 'in', 'into',
  'is', 'it', 'of', 'on', 'or', 'the', 'to', 'with', 'without', 'will', 'would',
  'should', 'must', 'need', 'needs', 'client', 'customer', 'project', 'requirement',
  'requirements', 'confirmed', 'unconfirmed', 'include', 'including', 'support',
  'provide', 'build', 'create', 'develop', 'website', 'system', 'application',
]);

const decisionResolutionKeys: Record<RequirementCategory, string> = {
  Objective: 'scope',
  Feature: 'workflow',
  Deliverable: 'scope',
  Constraint: 'acceptance',
  Budget: 'budget',
  Deadline: 'deadline',
  Responsibility: 'content',
};

const impactCategories: Record<RequirementCategory, RequirementCategory[]> = {
  Objective: ['Feature', 'Deliverable'],
  Feature: ['Objective', 'Deliverable', 'Constraint'],
  Deliverable: ['Objective', 'Feature', 'Constraint'],
  Constraint: ['Feature', 'Deliverable'],
  Budget: ['Objective', 'Feature', 'Deliverable', 'Constraint'],
  Deadline: ['Feature', 'Deliverable', 'Constraint'],
  Responsibility: ['Feature', 'Deliverable', 'Constraint'],
};

function tokens(value: string): Set<string> {
  return new Set(
    value
      .toLowerCase()
      .match(/[a-z0-9]+/g)
      ?.filter((token) => token.length > 2 && !stopWords.has(token)) ?? [],
  );
}

function requirementNodeId(index: number): string {
  return `requirement-${index + 1}`;
}

function decisionNodeId(index: number): string {
  return `decision-${index + 1}`;
}

function priorityFor(downstreamCount: number): (typeof dependencyPriorities)[number] {
  if (downstreamCount >= 3) return 'Critical';
  if (downstreamCount === 2) return 'High';
  if (downstreamCount === 1) return 'Moderate';
  return 'Low';
}

export function breadthFirstSearch(graph: Pick<DependencyGraph, 'adjacencyList'>, startId: string): string[] {
  if (!(startId in graph.adjacencyList)) {
    throw new DependencyGraphValidationError(`Unknown start node "${startId}".`);
  }

  const visited = new Set<string>([startId]);
  const queue = [startId];
  const order: string[] = [];

  for (let head = 0; head < queue.length; head += 1) {
    const current = queue[head]!;
    order.push(current);
    for (const neighbor of graph.adjacencyList[current] ?? []) {
      if (!visited.has(neighbor)) {
        visited.add(neighbor);
        queue.push(neighbor);
      }
    }
  }

  return order;
}

export function depthFirstSearch(graph: Pick<DependencyGraph, 'adjacencyList'>, startId: string): string[] {
  if (!(startId in graph.adjacencyList)) {
    throw new DependencyGraphValidationError(`Unknown start node "${startId}".`);
  }

  const visited = new Set<string>();
  const order: string[] = [];
  const visit = (nodeId: string) => {
    if (visited.has(nodeId)) return;
    visited.add(nodeId);
    order.push(nodeId);
    for (const neighbor of graph.adjacencyList[nodeId] ?? []) visit(neighbor);
  };
  visit(startId);
  return order;
}

export function findDependencyChains(
  graph: Pick<DependencyGraph, 'adjacencyList'>,
  startId: string,
  maximumChains = 100,
): string[][] {
  if (!(startId in graph.adjacencyList)) {
    throw new DependencyGraphValidationError(`Unknown start node "${startId}".`);
  }

  const chains: string[][] = [];
  const visit = (nodeId: string, path: string[]) => {
    if (chains.length >= maximumChains) return;
    const nextPath = [...path, nodeId];
    const neighbors = (graph.adjacencyList[nodeId] ?? []).filter((id) => !path.includes(id));
    if (!neighbors.length) {
      chains.push(nextPath);
      return;
    }
    for (const neighbor of neighbors) visit(neighbor, nextPath);
  };
  visit(startId, []);
  return chains;
}

export function detectCycles(graph: Pick<DependencyGraph, 'adjacencyList'>): string[][] {
  const state = new Map<string, 0 | 1 | 2>();
  const stack: string[] = [];
  const cycles: string[][] = [];
  const seen = new Set<string>();

  const visit = (nodeId: string) => {
    state.set(nodeId, 1);
    stack.push(nodeId);
    for (const neighbor of graph.adjacencyList[nodeId] ?? []) {
      const neighborState = state.get(neighbor) ?? 0;
      if (neighborState === 0) {
        visit(neighbor);
      } else if (neighborState === 1) {
        const start = stack.lastIndexOf(neighbor);
        const cycle = [...stack.slice(start), neighbor];
        const key = cycle.slice(0, -1).sort().join('|');
        if (!seen.has(key)) {
          seen.add(key);
          cycles.push(cycle);
        }
      }
    }
    stack.pop();
    state.set(nodeId, 2);
  };

  for (const nodeId of Object.keys(graph.adjacencyList)) {
    if (!state.has(nodeId)) visit(nodeId);
  }
  return cycles;
}

export function topologicalSort(graph: Pick<DependencyGraph, 'adjacencyList'>): string[] {
  const indegree = new Map(Object.keys(graph.adjacencyList).map((id) => [id, 0]));
  for (const neighbors of Object.values(graph.adjacencyList)) {
    for (const neighbor of neighbors) indegree.set(neighbor, (indegree.get(neighbor) ?? 0) + 1);
  }

  const queue = [...indegree]
    .filter(([, degree]) => degree === 0)
    .map(([id]) => id)
    .sort();
  const order: string[] = [];
  let queueHead = 0;

  while (queueHead < queue.length) {
    const current = queue[queueHead++]!;
    order.push(current);
    for (const neighbor of graph.adjacencyList[current] ?? []) {
      const degree = (indegree.get(neighbor) ?? 0) - 1;
      indegree.set(neighbor, degree);
      if (degree === 0) {
        let low = queueHead;
        let high = queue.length;
        while (low < high) {
          const middle = Math.floor((low + high) / 2);
          if (queue[middle]! <= neighbor) low = middle + 1;
          else high = middle;
        }
        queue.splice(low, 0, neighbor);
      }
    }
  }

  if (order.length !== indegree.size) {
    throw new DependencyGraphValidationError('A cyclic dependency graph has no valid topological order.');
  }
  return order;
}

function computeAdjacencyList(
  nodes: DependencyGraphNode[],
  edges: DependencyGraphEdge[],
): Record<string, string[]> {
  const adjacencyList = Object.fromEntries(nodes.map((node) => [node.id, [] as string[]]));
  for (const edge of edges) adjacencyList[edge.from]!.push(edge.to);
  for (const neighbors of Object.values(adjacencyList)) neighbors.sort();
  return adjacencyList;
}

function computeDecisionImpacts(
  nodes: DependencyGraphNode[],
  adjacencyList: Record<string, string[]>,
): DependencyImpact[] {
  const nodesById = new Map(nodes.map((node) => [node.id, node]));
  return nodes
    .filter((node) => node.kind === 'decision')
    .map((decision) => {
      const resolved = decision.status === 'resolved';
      const affectedRequirementIds = resolved
        ? []
        : breadthFirstSearch({ adjacencyList }, decision.id)
            .slice(1)
            .filter((id) => nodesById.get(id)?.kind === 'requirement');
      const downstreamCount = affectedRequirementIds.length;
      return {
        decisionId: decision.id,
        label: decision.label,
        affectedRequirementIds,
        downstreamCount,
        priority: priorityFor(downstreamCount),
        criticalBlocker: !resolved && downstreamCount >= 3,
        resolved,
        hypothetical: decision.status === 'hypothetical',
      };
    })
    .sort((left, right) => right.downstreamCount - left.downstreamCount || left.label.localeCompare(right.label));
}

export function createDependencyGraph(
  rawNodes: DependencyGraphNode[],
  rawEdges: DependencyGraphEdge[],
  source = '',
  rejectedDependencies: RejectedDependency[] = [],
): DependencyGraph {
  const parsedNodes = z.array(dependencyGraphNodeSchema).safeParse(rawNodes);
  const parsedEdges = z.array(dependencyGraphEdgeSchema).safeParse(rawEdges);
  if (!parsedNodes.success || !parsedEdges.success) {
    throw new DependencyGraphValidationError('Dependency graph nodes or edges do not match the schema.');
  }

  const nodes = parsedNodes.data;
  const edges = parsedEdges.data;
  const nodeIds = new Set<string>();
  for (const node of nodes) {
    if (nodeIds.has(node.id)) {
      throw new DependencyGraphValidationError(`Duplicate node id "${node.id}".`);
    }
    nodeIds.add(node.id);
  }

  const edgeKeys = new Set<string>();
  for (const edge of edges) {
    if (!nodeIds.has(edge.from) || !nodeIds.has(edge.to)) {
      throw new DependencyGraphValidationError(
        `Dependency edge references an unknown node: "${edge.from}" -> "${edge.to}".`,
      );
    }
    if (edge.from === edge.to) {
      throw new DependencyGraphValidationError(`Self-loop on node "${edge.from}" is not allowed.`);
    }
    const key = `${edge.from}\u0000${edge.to}`;
    if (edgeKeys.has(key)) {
      throw new DependencyGraphValidationError(`Duplicate dependency edge "${edge.from}" -> "${edge.to}".`);
    }
    edgeKeys.add(key);
    if (edge.status === 'confirmed' && (!edge.sourceEvidence || !source.includes(edge.sourceEvidence))) {
      throw new DependencyGraphValidationError(
        'Confirmed dependency edges require an exact quotation from the original request.',
      );
    }
  }

  const adjacencyList = computeAdjacencyList(nodes, edges);
  const cycles = detectCycles({ adjacencyList });
  let orderedNodes: string[] = [];
  if (!cycles.length) orderedNodes = topologicalSort({ adjacencyList });
  return dependencyGraphSchema.parse({
    nodes,
    edges,
    adjacencyList,
    cycles,
    topologicalOrder: orderedNodes,
    decisionImpacts: computeDecisionImpacts(nodes, adjacencyList),
    rejectedDependencies,
  });
}

function resolveRequirement(text: string, analysis: ValidatedAnalysisResponse): number | undefined {
  const candidates = analysis.requirements
    .map((requirement, index) => {
      const summaryTokens = tokens(requirement.summary);
      const inputTokens = tokens(text);
      const shared = [...summaryTokens].filter((token) => inputTokens.has(token)).length;
      return {
        index,
        score: summaryTokens.size ? shared / summaryTokens.size : 0,
        shared,
      };
    })
    .filter((candidate) => candidate.shared > 0 && candidate.score >= 0.5)
    .sort((left, right) => right.score - left.score || left.index - right.index);
  if (!candidates.length || (candidates[1] && candidates[0]!.score === candidates[1].score)) {
    return undefined;
  }
  return candidates[0]!.index;
}

function explicitRequirementDependencies(
  analysis: ValidatedAnalysisResponse,
  source: string,
): DependencyGraphEdge[] {
  const edges: DependencyGraphEdge[] = [];
  const relation = /\b(depends on|is dependent on|requires|must be completed before|before|prior to|after|following)\b/i;
  const sentences = source.match(/[^.!?\n]+[.!?\n]?/g) ?? [];

  for (const sentence of sentences) {
    const match = sentence.match(
      /(.+?)\s+(depends on|is dependent on|requires|must be completed before|before|prior to|after|following)\s+(.+?)[.!?\n]?$/i,
    );
    if (!match || !relation.test(match[2] ?? '')) continue;
    const leftIndex = resolveRequirement(match[1]!.trim(), analysis);
    const rightIndex = resolveRequirement(match[3]!.trim(), analysis);
    if (leftIndex === undefined || rightIndex === undefined || leftIndex === rightIndex) continue;

    const relationText = (match[2] ?? '').toLowerCase();
    const fromIndex = ['before', 'prior to', 'must be completed before'].includes(relationText)
      ? leftIndex
      : rightIndex;
    const toIndex = fromIndex === leftIndex ? rightIndex : leftIndex;
    const evidence = sentence.trim();
    if (!source.includes(evidence)) continue;
    edges.push({
      from: requirementNodeId(fromIndex),
      to: requirementNodeId(toIndex),
      status: 'confirmed',
      label: 'Explicit dependency in customer wording',
      sourceEvidence: evidence,
    });
  }
  return edges;
}

function addCandidateEdge(
  edges: DependencyGraphEdge[],
  edge: DependencyGraphEdge,
  rejected: RejectedDependency[],
  sourceDescription: string,
): void {
  if (edge.from === edge.to) {
    rejected.push({ source: sourceDescription, reason: 'Self-referential dependency was rejected.' });
    return;
  }
  if (edges.some((candidate) => candidate.from === edge.from && candidate.to === edge.to)) {
    rejected.push({ source: sourceDescription, reason: 'Duplicate dependency edge was rejected.' });
    return;
  }
  edges.push(edge);
}

export function buildRequirementDependencyGraph(
  analysis: ValidatedAnalysisResponse,
  twins: ScopeTwin[],
  source: string,
): DependencyGraph {
  const nodes: DependencyGraphNode[] = [];
  const edges = explicitRequirementDependencies(analysis, source);
  const rejectedDependencies: RejectedDependency[] = [];
  const requirements = analysis.requirements;

  requirements.forEach((requirement, index) => {
    const id = requirementNodeId(index);
    const status =
      requirement.status === 'Confirmed' && requirement.evidenceStatus === 'Verified Quote'
        ? 'confirmed'
        : requirement.status === 'Missing'
          ? 'missing'
          : requirement.evidenceStatus === 'Unsupported'
            ? 'needs-review'
            : 'unclear';
    nodes.push({
      id,
      kind: 'requirement',
      label: `${requirement.category}: ${requirement.summary}`,
      status,
      requirementCategory: requirement.category,
      sourceEvidence: requirement.evidence,
      description: requirement.reason,
    });

    if (status === 'confirmed') return;
    const decisionId = decisionNodeId(index);
    nodes.push({
      id: decisionId,
      kind: 'decision',
      label: `Resolve ${requirement.category.toLowerCase()}: ${requirement.summary}`,
      status,
      requirementCategory: requirement.category,
      resolutionKey: decisionResolutionKeys[requirement.category],
      description: requirement.reason,
    });

    addCandidateEdge(
      edges,
      {
        from: decisionId,
        to: id,
        status: 'hypothetical',
        label: 'Resolving this decision may unblock the requirement',
      },
      rejectedDependencies,
      requirement.summary,
    );
    const affectedCategories = impactCategories[requirement.category];
    for (const [targetIndex, target] of requirements.entries()) {
      if (
        targetIndex === index ||
        !affectedCategories.includes(target.category) ||
        target.status === 'Missing' ||
        target.status === 'Confirmed'
      ) {
        continue;
      }
      addCandidateEdge(
        edges,
        {
          from: decisionId,
          to: requirementNodeId(targetIndex),
          status: 'hypothetical',
          label: `Potential ${requirement.category.toLowerCase()} impact`,
        },
        rejectedDependencies,
        requirement.summary,
      );
    }
  });

  twins.forEach((twin, twinIndex) => {
    twin.unresolvedDecisions.forEach((decision, decisionIndex) => {
      const id = `twin-${twinIndex + 1}-decision-${decisionIndex + 1}`;
      nodes.push({
        id,
        kind: 'decision',
        label: decision,
        status: 'hypothetical',
        description: 'Unresolved decision suggested by a Scope Twin; not confirmed by the client.',
        sourceTwin: twin.title,
      });

      const targetIndex = resolveRequirement(decision, analysis);
      if (targetIndex !== undefined) {
        addCandidateEdge(
          edges,
          {
            from: id,
            to: requirementNodeId(targetIndex),
            status: 'hypothetical',
            label: 'Possible impact from a Scope Twin decision',
          },
          rejectedDependencies,
          decision,
        );
      }
    });

    twin.dependencies.forEach((dependency, dependencyIndex) => {
      const targetIndex = resolveRequirement(dependency, analysis);
      if (targetIndex === undefined) {
        rejectedDependencies.push({
          source: dependency,
          reason: 'Hypothetical dependency did not map unambiguously to a validated requirement.',
        });
        return;
      }
      const id = `twin-${twinIndex + 1}-dependency-${dependencyIndex + 1}`;
      nodes.push({
        id,
        kind: 'hypothesis',
        label: dependency,
        status: 'hypothetical',
        description: 'Suggested dependency from a Scope Twin; it is not a confirmed customer requirement.',
        sourceTwin: twin.title,
      });
      addCandidateEdge(
        edges,
        {
          from: id,
          to: requirementNodeId(targetIndex),
          status: 'hypothetical',
          label: 'Hypothetical dependency suggested by a Scope Twin',
        },
        rejectedDependencies,
        dependency,
      );
    });
  });

  return createDependencyGraph(nodes, edges, source, rejectedDependencies);
}

export function applyClarificationAnswers(
  graph: DependencyGraph,
  answers: Record<string, string>,
  source: string,
): DependencyGraph {
  const nodes = graph.nodes.map((node) => {
    if (
      node.kind !== 'decision' ||
      node.status === 'hypothetical' ||
      !node.resolutionKey ||
      !answers[node.resolutionKey]?.trim()
    ) {
      return node;
    }
    return { ...node, status: 'resolved' as const };
  });
  return createDependencyGraph(nodes, graph.edges, source, graph.rejectedDependencies);
}

export function getAffectedRequirements(graph: DependencyGraph, nodeId: string): DependencyGraphNode[] {
  const nodeIds = breadthFirstSearch(graph, nodeId).slice(1);
  const nodesById = new Map(graph.nodes.map((node) => [node.id, node]));
  return nodeIds
    .map((id) => nodesById.get(id))
    .filter((node): node is DependencyGraphNode => node?.kind === 'requirement');
}
