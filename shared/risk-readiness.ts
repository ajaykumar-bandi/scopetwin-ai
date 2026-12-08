import { z } from 'zod';
import {
  type EvidenceStatus,
  type RequirementCategory,
  type RequirementStatus,
} from './analysis.js';
import {
  applyClarificationAnswers,
  type DependencyGraph,
} from './dependency-graph.js';

export const readinessDimensionIds = [
  'objective',
  'coreFunctionality',
  'projectScope',
  'budget',
  'timeline',
  'responsibilities',
  'technicalConstraints',
  'acceptanceCriteria',
] as const;

export const readinessStatuses = ['Confirmed', 'Unclear', 'Missing', 'Not applicable'] as const;
export const riskLevels = ['Critical', 'High', 'Medium', 'Low'] as const;

export const readinessDimensionSchema = z.object({
  id: z.enum(readinessDimensionIds),
  label: z.string().min(1),
  status: z.enum(readinessStatuses),
  weight: z.number().nonnegative(),
  score: z.number().min(0).max(100),
  applicable: z.boolean(),
  resolutionKey: z.string().min(1),
  requirementSummaries: z.array(z.string()),
  ambiguityNotes: z.array(z.string()),
  conflictNotes: z.array(z.string()),
  dependencyCount: z.number().int().nonnegative(),
  affectedRequirementIds: z.array(z.string()),
  resolvedByAnswer: z.boolean(),
  explanation: z.string().min(1),
});

export const readinessRiskSchema = z.object({
  id: z.string().min(1),
  title: z.string().min(1),
  level: z.enum(riskLevels),
  explanation: z.string().min(1),
  recommendedResolution: z.string().min(1),
  dimensionId: z.enum(readinessDimensionIds).nullable(),
  affectedRequirementIds: z.array(z.string()),
});

export const prioritizedReadinessQuestionSchema = z.object({
  id: z.string().min(1),
  question: z.string().min(1),
  reason: z.string().min(1),
  priority: z.enum(riskLevels),
  priorityScore: z.number().nonnegative(),
  dimensionId: z.enum(readinessDimensionIds),
});

export const riskReadinessResultSchema = z.object({
  projectCategoryId: z.string().min(1),
  projectCategoryName: z.string().min(1),
  overallScore: z.number().int().min(0).max(100),
  readinessLabel: z.string().min(1),
  effectiveWeight: z.number().nonnegative(),
  confirmedCount: z.number().int().nonnegative(),
  unclearCount: z.number().int().nonnegative(),
  missingCount: z.number().int().nonnegative(),
  notApplicableCount: z.number().int().nonnegative(),
  dimensions: z.array(readinessDimensionSchema).length(readinessDimensionIds.length),
  risks: z.array(readinessRiskSchema),
  clarificationQuestions: z.array(prioritizedReadinessQuestionSchema),
  hasDependencyCycles: z.boolean(),
});

export type ReadinessDimensionId = (typeof readinessDimensionIds)[number];
export type ReadinessStatus = (typeof readinessStatuses)[number];
export type RiskLevel = (typeof riskLevels)[number];
export type ReadinessRequirement = {
  category: RequirementCategory;
  status: RequirementStatus;
  summary: string;
  evidence: string | null;
  reason: string;
  evidenceStatus?: EvidenceStatus;
  validationIssues?: string[];
  clarificationEvidence?: { superseded: boolean }[];
};
export type ReadinessDimension = z.infer<typeof readinessDimensionSchema>;
export type ReadinessRisk = z.infer<typeof readinessRiskSchema>;
export type PrioritizedReadinessQuestion = z.infer<typeof prioritizedReadinessQuestionSchema>;
export type RiskReadinessResult = z.infer<typeof riskReadinessResultSchema>;
export type AmbiguousWording = { term: string; evidence: string; explanation: string };

type DimensionDefinition = {
  id: ReadinessDimensionId;
  label: string;
  resolutionKey: string;
  question: string;
};

const dimensionDefinitions: DimensionDefinition[] = [
  {
    id: 'objective',
    label: 'Project objective',
    resolutionKey: 'scope',
    question: 'What measurable outcome should the project achieve?',
  },
  {
    id: 'coreFunctionality',
    label: 'Core functionality',
    resolutionKey: 'workflow',
    question: 'Which core user actions and workflows are required?',
  },
  {
    id: 'projectScope',
    label: 'Project scope',
    resolutionKey: 'scope',
    question: 'Which pages, deliverables, and features are in the initial scope?',
  },
  {
    id: 'budget',
    label: 'Budget',
    resolutionKey: 'budget',
    question: 'What budget range has the client approved?',
  },
  {
    id: 'timeline',
    label: 'Timeline',
    resolutionKey: 'deadline',
    question: 'What dates or milestones are required?',
  },
  {
    id: 'responsibilities',
    label: 'Responsibilities',
    resolutionKey: 'content',
    question: 'Who supplies content, assets, access, and approvals?',
  },
  {
    id: 'technicalConstraints',
    label: 'Technical constraints',
    resolutionKey: 'technical',
    question: 'Are there required platforms, integrations, security, or performance constraints?',
  },
  {
    id: 'acceptanceCriteria',
    label: 'Acceptance criteria',
    resolutionKey: 'acceptance',
    question: 'What observable checks mean the work is accepted?',
  },
];

const baseWeights: Record<ReadinessDimensionId, number> = {
  objective: 10,
  coreFunctionality: 20,
  projectScope: 15,
  budget: 10,
  timeline: 15,
  responsibilities: 10,
  technicalConstraints: 10,
  acceptanceCriteria: 10,
};

const categoryWeightOverrides: Partial<Record<string, Partial<Record<ReadinessDimensionId, number>>>> = {
  ecommerce: { coreFunctionality: 24, projectScope: 16, timeline: 12, technicalConstraints: 12, acceptanceCriteria: 11 },
  education: { coreFunctionality: 20, timeline: 12, responsibilities: 12, technicalConstraints: 13 },
  healthcare: { coreFunctionality: 16, budget: 8, timeline: 10, technicalConstraints: 22, acceptanceCriteria: 14 },
  restaurant: { coreFunctionality: 23, projectScope: 15, timeline: 12, acceptanceCriteria: 11 },
  portfolio: { objective: 12, coreFunctionality: 15, projectScope: 18, timeline: 12, technicalConstraints: 8 },
  saas: { coreFunctionality: 20, projectScope: 15, timeline: 12, responsibilities: 8, technicalConstraints: 17 },
  agriculture: { coreFunctionality: 20, timeline: 12, responsibilities: 12, technicalConstraints: 13 },
  finance: { coreFunctionality: 17, budget: 8, timeline: 10, technicalConstraints: 22, acceptanceCriteria: 13 },
  'mobile-applications': { coreFunctionality: 22, timeline: 12, responsibilities: 8, technicalConstraints: 15 },
  'ai-applications': { coreFunctionality: 19, projectScope: 15, timeline: 10, technicalConstraints: 20, acceptanceCriteria: 13 },
  'inventory-management': { coreFunctionality: 23, projectScope: 15, timeline: 12, technicalConstraints: 13 },
};

const categoryNames: Record<string, string> = {
  ecommerce: 'E-commerce',
  education: 'Education',
  healthcare: 'Healthcare',
  restaurant: 'Restaurant',
  portfolio: 'Portfolio',
  saas: 'SaaS',
  agriculture: 'Agriculture',
  finance: 'Finance',
  'mobile-applications': 'Mobile applications',
  'ai-applications': 'AI applications',
  'inventory-management': 'Inventory management',
  'general-websites': 'General websites',
};

const technicalTerms =
  /\b(technical|technology|platform|browser|security|performance|integration|api|database|stack|language|accessibility|hosting|device|mobile|offline|encryption|privacy|compliance|infrastructure|framework)\b/i;
const acceptanceTerms =
  /\b(acceptance|criterion|criteria|test|testing|success|complete|done|approve|approval|sign.?off|demonstrate|quality|measurable|pass|validation)\b/i;

const nonApplicableAliases: Record<ReadinessDimensionId, string[]> = {
  objective: ['objective', 'project objective', 'goal'],
  coreFunctionality: ['functionality', 'core functionality', 'features', 'workflow'],
  projectScope: ['scope', 'deliverables', 'project scope'],
  budget: ['budget', 'project cost', 'spending'],
  timeline: ['timeline', 'deadline', 'schedule', 'delivery date'],
  responsibilities: ['responsibilities', 'content', 'assets', 'client inputs'],
  technicalConstraints: ['technical constraints', 'technical requirements', 'technology requirements'],
  acceptanceCriteria: ['acceptance criteria', 'acceptance tests', 'success criteria'],
};

const answerResolutionKeys: Record<string, string[]> = {
  objective: ['scope'],
  coreFunctionality: ['workflow'],
  projectScope: ['scope'],
  budget: ['budget'],
  timeline: ['deadline'],
  responsibilities: ['content'],
  technicalConstraints: ['technical'],
  acceptanceCriteria: ['acceptance'],
};

function getWeights(categoryId: string): Record<ReadinessDimensionId, number> {
  const weights = { ...baseWeights, ...categoryWeightOverrides[categoryId] };
  const total = Object.values(weights).reduce((sum, weight) => sum + weight, 0);
  if (total !== 100) {
    return Object.fromEntries(
      Object.entries(weights).map(([id, weight]) => [id, (weight * 100) / total]),
    ) as Record<ReadinessDimensionId, number>;
  }
  return weights;
}

function normalizeRequirementStatus(requirement: ReadinessRequirement): RequirementStatus {
  const clarifiedByClient = requirement.clarificationEvidence?.some((item) => !item.superseded) ?? false;
  if (
    requirement.status === 'Confirmed' &&
    requirement.evidenceStatus === 'Unsupported' &&
    !clarifiedByClient
  ) {
    return 'Unclear';
  }
  return requirement.status;
}

function requirementText(requirement: ReadinessRequirement): string {
  return [
    requirement.summary,
    requirement.evidence ?? '',
    requirement.reason,
    ...(requirement.validationIssues ?? []),
  ].join(' ');
}

function belongsToDimension(
  requirement: ReadinessRequirement,
  dimensionId: ReadinessDimensionId,
): boolean {
  if (requirement.category === 'Constraint') {
    if (normalizeRequirementStatus(requirement) === 'Missing') return false;
    const text = requirementText(requirement);
    if (acceptanceTerms.test(text)) return dimensionId === 'acceptanceCriteria';
    if (technicalTerms.test(text)) return dimensionId === 'technicalConstraints';
    return dimensionId === 'projectScope';
  }

  const categoryByDimension: Partial<Record<ReadinessDimensionId, RequirementCategory>> = {
    objective: 'Objective',
    coreFunctionality: 'Feature',
    projectScope: 'Deliverable',
    budget: 'Budget',
    timeline: 'Deadline',
    responsibilities: 'Responsibility',
  };
  return categoryByDimension[dimensionId] === requirement.category;
}

function isExplicitlyNotApplicable(source: string, dimensionId: ReadinessDimensionId): boolean {
  const aliases = nonApplicableAliases[dimensionId]
    .map((alias) => alias.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))
    .join('|');
  const nonApplicable = '(?:not applicable|not relevant|not needed|not required|does not apply|doesn.t apply)';
  const after = new RegExp(`\\b(?:${aliases})\\b.{0,35}\\b${nonApplicable}\\b`, 'i');
  const before = new RegExp(`\\b${nonApplicable}\\b.{0,35}\\b(?:${aliases})\\b`, 'i');
  return after.test(source) || before.test(source);
}

function dimensionForCategory(category?: string, label = ''): ReadinessDimensionId | undefined {
  if (!category) return undefined;
  if (category === 'Objective') return 'objective';
  if (category === 'Feature') return 'coreFunctionality';
  if (category === 'Deliverable') return 'projectScope';
  if (category === 'Budget') return 'budget';
  if (category === 'Deadline') return 'timeline';
  if (category === 'Responsibility') return 'responsibilities';
  if (category === 'Constraint') {
    if (acceptanceTerms.test(label)) return 'acceptanceCriteria';
    if (technicalTerms.test(label)) return 'technicalConstraints';
    return 'projectScope';
  }
  return undefined;
}

function ambiguousDimension(ambiguous: AmbiguousWording): ReadinessDimensionId {
  const text = `${ambiguous.term} ${ambiguous.evidence}`.toLowerCase();
  if (/\b(budget|affordable|cost|price)\b/.test(text)) return 'budget';
  if (/\b(deadline|timeline|quickly|asap|soon|fast)\b/.test(text)) return 'timeline';
  if (/\b(security|performance|technical|platform|integration)\b/.test(text)) return 'technicalConstraints';
  if (/\b(feature|workflow|order|purchase|functionality)\b/.test(text)) return 'coreFunctionality';
  return 'projectScope';
}

function priorityLevel(score: number): RiskLevel {
  if (score >= 50) return 'Critical';
  if (score >= 35) return 'High';
  if (score >= 20) return 'Medium';
  return 'Low';
}

function readinessName(score: number): string {
  if (score >= 80) return 'High completeness';
  if (score >= 60) return 'Moderate completeness';
  if (score >= 40) return 'Low completeness';
  return 'Very low completeness';
}

function deduplicateRisks(risks: ReadinessRisk[]): ReadinessRisk[] {
  const unique = new Map<string, ReadinessRisk>();
  for (const risk of risks) {
    const key = `${risk.dimensionId ?? 'global'}:${risk.title.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim()}`;
    if (!unique.has(key)) unique.set(key, risk);
  }
  return [...unique.values()].sort((left, right) => {
    const order = riskLevels.indexOf(left.level) - riskLevels.indexOf(right.level);
    return order || left.title.localeCompare(right.title);
  });
}

function finalizeReadiness(
  projectCategoryId: string,
  dimensions: ReadinessDimension[],
  graph?: DependencyGraph | null,
): RiskReadinessResult {
  const applicable = dimensions.filter((dimension) => dimension.applicable);
  const effectiveWeight = applicable.reduce((sum, dimension) => sum + dimension.weight, 0);
  const overallScore = effectiveWeight
    ? Math.round(
        applicable.reduce((sum, dimension) => sum + dimension.score * dimension.weight, 0) /
          effectiveWeight,
      )
    : 0;
  const risks: ReadinessRisk[] = [];
  const questions: PrioritizedReadinessQuestion[] = [];

  for (const dimension of dimensions) {
    if (!dimension.applicable) continue;
    const hasGap =
      dimension.status !== 'Confirmed' ||
      dimension.ambiguityNotes.length > 0 ||
      dimension.conflictNotes.length > 0 ||
      dimension.dependencyCount > 0;
    if (!hasGap) continue;

    let level: RiskLevel = 'Low';
    if (
      dimension.dependencyCount >= 3 ||
      (dimension.conflictNotes.length > 0 && dimension.dependencyCount >= 2)
    ) {
      level = 'Critical';
    } else if (
      dimension.status === 'Missing' ||
      dimension.conflictNotes.length > 0 ||
      dimension.dependencyCount >= 2
    ) {
      level = 'High';
    } else if (
      dimension.status === 'Unclear' ||
      dimension.ambiguityNotes.length > 0 ||
      dimension.dependencyCount === 1
    ) {
      level = 'Medium';
    }

    const details = [
      `${dimension.label} is ${dimension.status.toLowerCase()}.`,
      dimension.ambiguityNotes.length
        ? `Ambiguous wording: ${dimension.ambiguityNotes.join('; ')}.`
        : '',
      dimension.conflictNotes.length
        ? `Conflicting requirements: ${dimension.conflictNotes.join('; ')}.`
        : '',
      dimension.dependencyCount
        ? `${dimension.dependencyCount} downstream requirement(s) may be affected.`
        : '',
    ].filter(Boolean);
    const recommendation =
      dimension.status === 'Missing'
        ? `Ask the client to confirm ${dimension.label.toLowerCase()} before committing scope.`
        : dimension.conflictNotes.length
          ? 'Show the conflicting source statements to the client and record which one governs.'
          : dimension.ambiguityNotes.length
            ? 'Ask for a measurable definition and record the client’s answer.'
            : 'Resolve the linked decision and review the affected requirements.';

    risks.push({
      id: `risk-${dimension.id}`,
      title: `${dimension.label}: ${dimension.status}`,
      level,
      explanation: details.join(' '),
      recommendedResolution: recommendation,
      dimensionId: dimension.id,
      affectedRequirementIds: dimension.affectedRequirementIds,
    });

    const ambiguityPoints = dimension.ambiguityNotes.length ? 5 : 0;
    const conflictPoints = dimension.conflictNotes.length ? 15 : 0;
    const priorityScore =
      dimension.weight +
      (dimension.status === 'Missing' ? 20 : dimension.status === 'Unclear' ? 10 : 0) +
      dimension.dependencyCount * 10 +
      ambiguityPoints +
      conflictPoints;
    questions.push({
      id: `question-${dimension.id}`,
      question: dimension.ambiguityNotes.length
        ? `${dimensionDefinitions.find((definition) => definition.id === dimension.id)!.question} Clarify: ${dimension.ambiguityNotes[0]}`
        : dimensionDefinitions.find((definition) => definition.id === dimension.id)!.question,
      reason: `${dimension.weight} importance points + ${dimension.dependencyCount * 10} dependency impact points + ${ambiguityPoints} ambiguity points + ${conflictPoints} conflict points.`,
      priority: priorityLevel(priorityScore),
      priorityScore,
      dimensionId: dimension.id,
    });
  }

  if (graph?.cycles.length) {
    risks.push({
      id: 'risk-dependency-cycle',
      title: 'Circular dependency',
      level: 'Critical',
      explanation: `The dependency graph contains ${graph.cycles.length} cycle(s), so the current resolution order is not valid.`,
      recommendedResolution: 'Review each cycle with the client and establish an explicit order or remove an unsupported dependency.',
      dimensionId: null,
      affectedRequirementIds: [...new Set(graph.cycles.flat())],
    });
  }

  const cycleQuestion = graph?.cycles.length
    ? [{
        id: 'question-dependency-cycle',
        question: 'Which dependency should be resolved first to break the circular decision chain?',
        reason: 'The graph has a cycle and cannot provide a valid topological order.',
        priority: 'Critical' as const,
        priorityScore: 100,
        dimensionId: 'projectScope' as const,
      }]
    : [];
  const orderedQuestions = [...questions, ...cycleQuestion].sort(
    (left, right) => right.priorityScore - left.priorityScore || left.question.localeCompare(right.question),
  );
  const confirmedCount = applicable.filter((dimension) => dimension.status === 'Confirmed').length;
  const unclearCount = applicable.filter((dimension) => dimension.status === 'Unclear').length;
  const missingCount = applicable.filter((dimension) => dimension.status === 'Missing').length;
  const notApplicableCount = dimensions.length - applicable.length;

  return riskReadinessResultSchema.parse({
    projectCategoryId,
    projectCategoryName: categoryNames[projectCategoryId] ?? projectCategoryId,
    overallScore,
    readinessLabel: readinessName(overallScore),
    effectiveWeight: Math.round(effectiveWeight * 100) / 100,
    confirmedCount,
    unclearCount,
    missingCount,
    notApplicableCount,
    dimensions,
    risks: deduplicateRisks(risks),
    clarificationQuestions: orderedQuestions,
    hasDependencyCycles: Boolean(graph?.cycles.length),
  });
}

export function calculateRiskReadiness(
  requirements: ReadinessRequirement[],
  projectCategoryId: string,
  graph: DependencyGraph | null | undefined,
  ambiguousTerms: AmbiguousWording[],
  source: string,
  answers: Record<string, string> = {},
): RiskReadinessResult {
  const resolvedGraph = graph
    ? applyClarificationAnswers(graph, answers, source)
    : undefined;
  const weights = getWeights(projectCategoryId);
  const dimensions: ReadinessDimension[] = dimensionDefinitions.map((definition) => {
    const applicable = !isExplicitlyNotApplicable(source, definition.id);
    const matched = requirements.filter((requirement) =>
      belongsToDimension(requirement, definition.id),
    );
    const scoreValues = matched.map((requirement) => {
      const status = normalizeRequirementStatus(requirement);
      return status === 'Confirmed' ? 100 : status === 'Unclear' ? 50 : 0;
    });
    const score = scoreValues.length
      ? Math.round(scoreValues.reduce<number>((sum, value) => sum + value, 0) / scoreValues.length)
      : 0;
    const status: ReadinessStatus = !applicable
      ? 'Not applicable'
      : !matched.length || matched.every((requirement) => normalizeRequirementStatus(requirement) === 'Missing')
        ? 'Missing'
        : matched.every((requirement) => normalizeRequirementStatus(requirement) === 'Confirmed')
          ? 'Confirmed'
          : 'Unclear';
    const ambiguityNotes = ambiguousTerms
      .filter((term) => ambiguousDimension(term) === definition.id)
      .map((term) => `${term.evidence} (${term.explanation})`);
    const conflictNotes = matched.flatMap((requirement) => {
      const issueMessages = [
        requirement.reason,
        ...(requirement.validationIssues ?? []),
      ];
      return issueMessages
        .flatMap((message) => message.match(/Conflicts with requirement \d+\./gi) ?? [])
        .map((message) => `${requirement.summary}: ${message}`);
    });
    const category = dimensionDefinitions.find((item) => item.id === definition.id)!;
    const decisionImpacts = resolvedGraph?.decisionImpacts.filter((impact) => {
      const decision = resolvedGraph.nodes.find((node) => node.id === impact.decisionId);
      return dimensionForCategory(decision?.requirementCategory, decision?.label) === definition.id && !impact.resolved;
    }) ?? [];
    const affectedRequirementIds = [...new Set(decisionImpacts.flatMap((impact) => impact.affectedRequirementIds))];
    const dependencyCount = affectedRequirementIds.length;
    const answerProvided = applicable && Boolean(answers[category.resolutionKey]?.trim());
    const resolved = answerProvided;

    return {
      id: definition.id,
      label: definition.label,
      status: resolved ? 'Confirmed' : status,
      weight: applicable ? weights[definition.id] : 0,
      score: resolved ? 100 : score,
      applicable,
      resolutionKey: definition.resolutionKey,
      requirementSummaries: matched.map((requirement) => requirement.summary),
      ambiguityNotes: resolved ? [] : [...new Set(ambiguityNotes)],
      conflictNotes: resolved ? [] : [...new Set(conflictNotes)],
      dependencyCount: resolved ? 0 : dependencyCount,
      affectedRequirementIds: resolved ? [] : affectedRequirementIds,
      resolvedByAnswer: resolved,
      explanation: resolved
        ? 'A client clarification has been recorded.'
        : !applicable
          ? 'The customer explicitly marked this decision as not applicable; it is excluded from scoring.'
          : `Status points: Confirmed 100, Unclear 50, Missing 0. ${matched.length} related requirement(s) were evaluated.`,
    };
  });

  return finalizeReadiness(projectCategoryId, dimensions, resolvedGraph);
}

export function recalculateRiskReadiness(
  result: RiskReadinessResult,
  answers: Record<string, string>,
  graph: DependencyGraph | null | undefined,
  source: string,
): RiskReadinessResult {
  const resolvedGraph = graph
    ? applyClarificationAnswers(graph, answers, source)
    : undefined;
  const updated = result.dimensions.map((dimension) => {
    const resolved = dimension.applicable && Boolean(answers[dimension.resolutionKey]?.trim());
    const decisionImpacts = resolvedGraph?.decisionImpacts.filter((impact) => {
      const decision = resolvedGraph.nodes.find((node) => node.id === impact.decisionId);
      return dimensionForCategory(decision?.requirementCategory, decision?.label) === dimension.id && !impact.resolved;
    }) ?? [];
    const affectedRequirementIds = [...new Set(decisionImpacts.flatMap((impact) => impact.affectedRequirementIds))];
    if (!resolved) {
      return {
        ...dimension,
        dependencyCount: affectedRequirementIds.length,
        affectedRequirementIds,
      };
    }
    return {
      ...dimension,
      status: 'Confirmed' as const,
      score: 100,
      ambiguityNotes: [],
      conflictNotes: [],
      dependencyCount: 0,
      affectedRequirementIds: [],
      resolvedByAnswer: true,
      explanation: 'A client clarification has been recorded.',
    };
  });

  return finalizeReadiness(result.projectCategoryId, updated, resolvedGraph);
}

export function riskReadinessWeights(categoryId: string): Record<ReadinessDimensionId, number> {
  return getWeights(categoryId);
}

export type ReadinessScenarioStatus = Exclude<ReadinessStatus, 'Not applicable'>;
export type ReadinessScenario = Partial<Record<ReadinessDimensionId, ReadinessScenarioStatus>>;

export type ReadinessSimulation = {
  baselineScore: number;
  simulatedScore: number;
  delta: number;
  effectiveWeight: number;
  changedDimensions: Array<{
    id: ReadinessDimensionId;
    label: string;
    from: ReadinessStatus;
    to: ReadinessScenarioStatus;
    score: number;
  }>;
};

export function simulateRiskReadiness(
  result: RiskReadinessResult,
  scenario: ReadinessScenario,
): ReadinessSimulation {
  const applicable = result.dimensions.filter((dimension) => dimension.applicable);
  const effectiveWeight = applicable.reduce((sum, dimension) => sum + dimension.weight, 0);
  const scoreForStatus: Record<ReadinessScenarioStatus, number> = {
    Confirmed: 100,
    Unclear: 50,
    Missing: 0,
  };
  const changedDimensions = applicable.flatMap((dimension) => {
    const status = scenario[dimension.id];
    if (!status || status === dimension.status) return [];
    return [{
      id: dimension.id,
      label: dimension.label,
      from: dimension.status,
      to: status,
      score: scoreForStatus[status],
    }];
  });
  const simulatedScore = effectiveWeight
    ? Math.round(
        applicable.reduce((sum, dimension) => {
          const change = changedDimensions.find((item) => item.id === dimension.id);
          return sum + (change?.score ?? dimension.score) * dimension.weight;
        }, 0) / effectiveWeight,
      )
    : 0;

  return {
    baselineScore: result.overallScore,
    simulatedScore,
    delta: simulatedScore - result.overallScore,
    effectiveWeight: Math.round(effectiveWeight * 100) / 100,
    changedDimensions,
  };
}
