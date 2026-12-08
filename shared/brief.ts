import { z } from 'zod';
import {
  analysisResponseSchema,
  requirementCategories,
  sourcePositionSchema,
  validateAnalysisEvidence,
  validatedAnalysisResponseSchema,
  type RequirementCategory,
  type ValidatedRequirement,
} from './analysis.js';
import { dependencyGraphSchema } from './dependency-graph.js';
import { riskReadinessResultSchema } from './risk-readiness.js';
import { scopeTwinSchema } from './scope-twins.js';
import { clarificationHistoryEntrySchema } from './clarification.js';

export const briefSectionIds = [
  'project-overview',
  'objectives',
  'confirmed-requirements',
  'deliverables',
  'scope',
  'constraints',
  'budget',
  'timeline',
  'responsibilities',
  'dependencies',
  'acceptance-criteria',
  'unresolved-decisions',
  'assumptions',
  'potential-risks',
  'critical-blockers',
] as const;

export const briefItemStatuses = [
  'confirmed',
  'unresolved',
  'hypothetical',
  'risk',
  'note',
  'manual-edit',
] as const;

export const briefEvidenceReferenceSchema = z.object({
  id: z.string().min(1).max(200),
  kind: z.enum(['original-request', 'client-clarification', 'confirmed-dependency']),
  label: z.string().min(1).max(160),
  text: z.string().min(1).max(1000),
  answerId: z.string().min(1).nullable(),
  questionId: z.string().min(1).nullable(),
  sourcePositions: z.array(sourcePositionSchema).max(20),
});

export const briefItemSchema = z.object({
  id: z.string().min(1).max(240),
  text: z.string().min(1).max(8000),
  status: z.enum(briefItemStatuses),
  sourceStatus: z.enum(briefItemStatuses).nullable(),
  references: z.array(briefEvidenceReferenceSchema).max(20),
  requirementId: z.string().min(1).nullable(),
  actionable: z.boolean(),
  conflict: z.boolean(),
});

export const briefSectionSchema = z.object({
  id: z.enum(briefSectionIds),
  title: z.string().min(1).max(160),
  description: z.string().max(500),
  items: z.array(briefItemSchema).min(1).max(120),
});

export const deliverableChecklistItemSchema = z.object({
  id: z.string().min(1).max(240),
  text: z.string().min(1).max(1000),
  requirementId: z.string().min(1),
  status: z.enum(['confirmed', 'manual-edit']),
  sourceStatus: z.enum(briefItemStatuses).nullable(),
  references: z.array(briefEvidenceReferenceSchema).max(20),
});

export const projectBriefSchema = z.object({
  title: z.string().min(1).max(200),
  source: z.string().min(20).max(8000),
  generatedAt: z.string().datetime(),
  inputFingerprint: z.string().regex(/^[a-f0-9]{8}$/),
  projectCategoryId: z.string().min(1).max(80),
  sections: z.array(briefSectionSchema).length(briefSectionIds.length),
  deliverables: z.array(deliverableChecklistItemSchema).max(120),
});

export const briefGenerationRequestSchema = z.object({
  source: z.string().trim().min(20).max(8000),
  analysis: validatedAnalysisResponseSchema,
  clarificationHistory: z.array(clarificationHistoryEntrySchema).max(500).default([]),
  dependencyGraph: dependencyGraphSchema.nullable().default(null),
  riskReadiness: riskReadinessResultSchema.nullable().default(null),
  scopeTwins: z.array(scopeTwinSchema).max(3).default([]),
  selectedTwinId: z.string().nullable().default(null),
  projectCategoryId: z.string().min(1).max(80).default('general-websites'),
});

export const briefManualEditSchema = z.object({
  itemId: z.string().min(1).max(240),
  sectionId: z.enum(briefSectionIds),
  baseText: z.string().min(1).max(8000),
  text: z.string().min(1).max(8000),
  baseStatus: z.enum(briefItemStatuses),
  references: z.array(briefEvidenceReferenceSchema).max(20),
  updatedAt: z.string().datetime(),
});

export const briefManualEditEventSchema = z.object({
  id: z.string().min(1).max(240),
  itemId: z.string().min(1).max(240),
  sectionId: z.enum(briefSectionIds),
  before: z.string().max(8000),
  after: z.string().max(8000),
  timestamp: z.string().datetime(),
});

export const briefHandoffSchema = z.object({
  projectBrief: z.string(),
  deliverables: z.string(),
  technicalConsiderations: z.string(),
  developerPrompt: z.string(),
});

export const briefWorkspaceStateSchema = z.object({
  generationInputKey: z.string().regex(/^[a-f0-9]{8}$/).nullable(),
  generatedBrief: projectBriefSchema.nullable(),
  previousVersion: projectBriefSchema.nullable(),
  manualEdits: z.array(briefManualEditSchema).max(500),
  manualEditHistory: z.array(briefManualEditEventSchema).max(1000),
  checkedDeliverableIds: z.array(z.string().min(1).max(240)).max(120),
  approvedAt: z.string().datetime().nullable(),
  blockersAcknowledged: z.boolean(),
});

export const briefReviewExportSchema = z.object({
  brief: projectBriefSchema,
  manualEdits: z.array(briefManualEditSchema).max(500),
  manualEditHistory: z.array(briefManualEditEventSchema).max(1000),
  checkedDeliverableIds: z.array(z.string().min(1).max(240)).max(120),
  approval: z.object({
    approvedAt: z.string().datetime().nullable(),
    blockersAcknowledged: z.boolean(),
  }),
});

export type BriefEvidenceReference = z.infer<typeof briefEvidenceReferenceSchema>;
export type BriefItem = z.infer<typeof briefItemSchema>;
export type BriefSection = z.infer<typeof briefSectionSchema>;
export type DeliverableChecklistItem = z.infer<typeof deliverableChecklistItemSchema>;
export type ProjectBrief = z.infer<typeof projectBriefSchema>;
export type BriefGenerationRequest = z.infer<typeof briefGenerationRequestSchema>;
export type BriefManualEdit = z.infer<typeof briefManualEditSchema>;
export type BriefManualEditEvent = z.infer<typeof briefManualEditEventSchema>;
export type BriefWorkspaceState = z.infer<typeof briefWorkspaceStateSchema>;
export type BriefHandoff = z.infer<typeof briefHandoffSchema>;

const sectionTitles: Record<(typeof briefSectionIds)[number], string> = {
  'project-overview': 'Project overview',
  objectives: 'Objectives',
  'confirmed-requirements': 'Confirmed requirements',
  deliverables: 'Deliverables',
  scope: 'Scope',
  constraints: 'Constraints',
  budget: 'Budget',
  timeline: 'Timeline',
  responsibilities: 'Responsibilities',
  dependencies: 'Dependencies',
  'acceptance-criteria': 'Acceptance criteria',
  'unresolved-decisions': 'Unresolved decisions',
  assumptions: 'Assumptions',
  'potential-risks': 'Potential risks',
  'critical-blockers': 'Critical blockers',
};

const acceptanceTerms = /\b(acceptance|criterion|criteria|test|testing|success|complete|done|approve|approval|sign.?off|demonstrate|quality|measurable|pass|validation)\b/i;
const technicalTerms = /\b(technical|technology|platform|browser|security|performance|integration|api|database|stack|language|accessibility|hosting|device|mobile|offline|encryption|privacy|compliance|infrastructure|framework)\b/i;

function findSourcePositions(source: string, quotation: string) {
  const positions: Array<{ start: number; end: number }> = [];
  let start = source.indexOf(quotation);
  while (start >= 0 && positions.length < 20) {
    positions.push({ start, end: start + quotation.length });
    start = source.indexOf(quotation, start + quotation.length);
  }
  return positions;
}

function hashText(value: string): string {
  let hash = 2166136261;
  for (let index = 0; index < value.length; index += 1) {
    hash ^= value.charCodeAt(index);
    hash = Math.imul(hash, 16777619);
  }
  return (hash >>> 0).toString(16).padStart(8, '0');
}

function categoryLabel(category: RequirementCategory): string {
  return category.toLowerCase();
}

function makeItem(
  id: string,
  text: string,
  status: BriefItem['status'],
  options: Partial<Pick<BriefItem, 'references' | 'requirementId' | 'actionable'>> = {},
): BriefItem {
  return briefItemSchema.parse({
    id,
    text,
    status,
    sourceStatus: null,
    references: options.references ?? [],
    requirementId: options.requirementId ?? null,
    actionable: options.actionable ?? false,
    conflict: false,
  });
}

function placeholder(id: string): BriefItem {
  return makeItem(id, 'To be confirmed', 'unresolved');
}

function isAcceptedClarification(
  evidence: NonNullable<ValidatedRequirement['clarificationEvidence']>[number],
  request: BriefGenerationRequest,
): boolean {
  return !evidence.superseded && request.clarificationHistory.some((entry) =>
    entry.questionId === evidence.questionId &&
    entry.value === evidence.answer &&
    (entry.action === 'answered' || entry.action === 'edited'),
  );
}

function validateRequirements(request: BriefGenerationRequest): ValidatedRequirement[] {
  const rawAnalysis = analysisResponseSchema.parse({
    requirements: request.analysis.requirements.map((requirement) => ({
      category: requirement.category,
      status: requirement.status,
      summary: requirement.summary,
      evidence: requirement.evidence,
      reason: requirement.reason,
    })),
    ambiguousTerms: request.analysis.ambiguousTerms.map(({ term, evidence, explanation }) => ({
      term,
      evidence,
      explanation,
    })),
  });
  const presentCategories = new Set(rawAnalysis.requirements.map((requirement) => requirement.category));
  if (requirementCategories.some((category) => !presentCategories.has(category))) {
    throw new Error('Brief generation requires a validated requirement for every project category.');
  }
  const grounded = validateAnalysisEvidence(rawAnalysis, request.source);
  return grounded.requirements.map((requirement, index) => {
    const submitted = request.analysis.requirements[index]!;
    const clarificationEvidence = (submitted.clarificationEvidence ?? [])
      .filter((entry) => isAcceptedClarification(entry, request));
    const clientConfirmed = clarificationEvidence.length > 0;
    const status = requirement.status === 'Confirmed' || clientConfirmed
      ? 'Confirmed'
      : requirement.status;
    return {
      ...requirement,
      status,
      evidenceStatus: clientConfirmed && requirement.status !== 'Confirmed'
        ? 'Needs Review'
        : requirement.evidenceStatus,
      reason: clientConfirmed && requirement.status !== 'Confirmed'
        ? `Confirmed by explicit client clarification ${clarificationEvidence.at(-1)!.answerId}.`
        : requirement.reason,
      clarificationEvidence,
    };
  });
}

function referencesForRequirement(
  requirement: ValidatedRequirement,
  index: number,
  source: string,
): BriefEvidenceReference[] {
  const references: BriefEvidenceReference[] = [];
  if (requirement.evidence && requirement.sourcePositions.length) {
    references.push(briefEvidenceReferenceSchema.parse({
      id: `source-${index + 1}`,
      kind: 'original-request',
      label: 'Original request quotation',
      text: requirement.evidence,
      answerId: null,
      questionId: null,
      sourcePositions: requirement.sourcePositions.filter((position) =>
        source.slice(position.start, position.end) === requirement.evidence,
      ),
    }));
  }
  for (const entry of requirement.clarificationEvidence ?? []) {
    if (entry.superseded) continue;
    references.push(briefEvidenceReferenceSchema.parse({
      id: entry.answerId,
      kind: 'client-clarification',
      label: `Client clarification · ${entry.answerId}`,
      text: entry.answer,
      answerId: entry.answerId,
      questionId: entry.questionId,
      sourcePositions: [],
    }));
  }
  return references;
}

function isConfirmed(requirement: ValidatedRequirement): boolean {
  return requirement.status === 'Confirmed' &&
    (requirement.evidenceStatus === 'Verified Quote' ||
      (requirement.clarificationEvidence ?? []).some((entry) => !entry.superseded));
}

function requirementItem(
  requirement: ValidatedRequirement,
  index: number,
  source: string,
): BriefItem {
  const confirmed = isConfirmed(requirement);
  const alreadyLabeled = /^(objective|feature|deliverable|constraint|budget|deadline|responsibility|delivery date):/i
    .test(requirement.summary);
  const text = alreadyLabeled
    ? requirement.summary
    : `${requirement.category}: ${requirement.summary}`;
  return makeItem(
    `requirement-${index + 1}`,
    text,
    confirmed ? 'confirmed' : 'unresolved',
    {
      references: referencesForRequirement(requirement, index, source),
      requirementId: `requirement-${index + 1}`,
      actionable: confirmed && ['Feature', 'Deliverable'].includes(requirement.category),
    },
  );
}

function requirementItems(
  requirements: ValidatedRequirement[],
  source: string,
  filter: (requirement: ValidatedRequirement) => boolean,
): BriefItem[] {
  return requirements.flatMap((requirement, index) =>
    filter(requirement) ? [requirementItem(requirement, index, source)] : [],
  );
}

function categoryItems(
  requirements: ValidatedRequirement[],
  source: string,
  category: RequirementCategory,
): BriefItem[] {
  const items = requirementItems(
    requirements,
    source,
    (requirement) => requirement.category === category && isConfirmed(requirement),
  );
  return items.length ? items : [placeholder(`${categoryLabel(category)}-to-confirm`)];
}

function requirementIndexMap(requirements: ValidatedRequirement[]): Map<string, number> {
  return new Map(requirements.map((_requirement, index) => [`requirement-${index + 1}`, index]));
}

function generatedSections(
  request: BriefGenerationRequest,
  requirements: ValidatedRequirement[],
): BriefSection[] {
  const supportedTwins = request.scopeTwins.filter((twin) =>
    findSourcePositions(request.source, twin.sourceEvidence).length > 0,
  );
  const indices = requirementIndexMap(requirements);
  const section = (id: (typeof briefSectionIds)[number], items: BriefItem[], description = '') =>
    briefSectionSchema.parse({ id, title: sectionTitles[id], description, items: items.length ? items : [placeholder(`${id}-to-confirm`)] });

  const confirmedObjectives = requirementItems(
    requirements,
    request.source,
    (requirement) => requirement.category === 'Objective' && isConfirmed(requirement),
  );
  const overviewItems = confirmedObjectives.length
    ? confirmedObjectives.map((item) => ({ ...item, id: `overview-${item.id}` }))
    : [placeholder('overview-to-confirm')];
  if (request.riskReadiness) {
    overviewItems.push(makeItem(
      'working-category',
      `Working category: ${request.riskReadiness.projectCategoryName}. Used for readiness weighting; not a customer-confirmed requirement.`,
      'note',
    ));
  }

  const confirmedRequirements = requirementItems(requirements, request.source, isConfirmed);
  const deliveryRequirements = requirementItems(
    requirements,
    request.source,
    (requirement) =>
      isConfirmed(requirement) &&
      (requirement.category === 'Feature' || requirement.category === 'Deliverable'),
  );
  const confirmedConstraints = requirementItems(
    requirements,
    request.source,
    (requirement) => requirement.category === 'Constraint' && isConfirmed(requirement),
  );
  const confirmedAcceptance = requirementItems(
    requirements,
    request.source,
    (requirement) =>
      requirement.category === 'Constraint' &&
      isConfirmed(requirement) &&
      acceptanceTerms.test(`${requirement.summary} ${requirement.evidence ?? ''}`),
  );
  const confirmedTechnical = requirements.flatMap((requirement, index) =>
    requirement.category === 'Constraint' &&
    isConfirmed(requirement) &&
    technicalTerms.test(`${requirement.summary} ${requirement.evidence ?? ''}`)
      ? [requirementItem(requirement, index, request.source)]
      : [],
  );

  const dependencyItems: BriefItem[] = [];
  const unresolvedDependencyItems: BriefItem[] = [];
  const hypotheticalDependencyItems: BriefItem[] = [];
  const graph = request.dependencyGraph;
  if (graph) {
    const nodes = new Map(graph.nodes.map((node) => [node.id, node]));
    graph.edges.forEach((edge, index) => {
      const from = nodes.get(edge.from);
      const to = nodes.get(edge.to);
      if (!from || !to) return;
      const quote = edge.sourceEvidence;
      const positions = quote ? findSourcePositions(request.source, quote) : [];
      const text = `${from.label} depends on ${to.label}.`;
      if (edge.status === 'hypothetical') {
        hypotheticalDependencyItems.push(makeItem(
          `hypothetical-dependency-${index + 1}`,
          `Proposed dependency (unconfirmed): ${text}`,
          'hypothetical',
        ));
      } else if (quote && positions.length) {
        dependencyItems.push(makeItem(
          `confirmed-dependency-${index + 1}`,
          text,
          'confirmed',
          {
            references: [{
              id: `dependency-source-${index + 1}`,
              kind: 'confirmed-dependency',
              label: 'Dependency evidence in original request',
              text: quote,
              answerId: null,
              questionId: null,
              sourcePositions: positions,
            }],
          },
        ));
      } else {
        unresolvedDependencyItems.push(makeItem(
          `unresolved-dependency-${index + 1}`,
          `Dependency needs client review: ${text}`,
          'unresolved',
        ));
      }
    });
  }

  const unresolvedRequirements = requirementItems(
    requirements,
    request.source,
    (requirement) => !isConfirmed(requirement),
  );
  const scopeTwinItems: BriefItem[] = [];
  const assumptions: BriefItem[] = [];
  const selectedTwin = supportedTwins.find((twin) => twin.id === request.selectedTwinId);
  const twinsToDescribe = selectedTwin ? [selectedTwin] : supportedTwins;
  for (const twin of twinsToDescribe) {
    for (const [index, assumption] of twin.assumptions.entries()) {
      assumptions.push(makeItem(
        `twin-${twin.id}-assumption-${index + 1}`,
        `${twin.title} · hypothetical, not client-approved: ${assumption}`,
        'hypothetical',
      ));
    }
    for (const [index, decision] of twin.unresolvedDecisions.entries()) {
      scopeTwinItems.push(makeItem(
        `twin-${twin.id}-decision-${index + 1}`,
        `Possible clarification from ${twin.title} (not stated by the client): ${decision}`,
        'hypothetical',
      ));
    }
  }
  assumptions.push(...hypotheticalDependencyItems);

  const unresolvedImpactItems = graph?.decisionImpacts.flatMap((impact) => {
    if (impact.resolved || impact.hypothetical) return [];
    return [makeItem(
      `unresolved-impact-${impact.decisionId}`,
      `${impact.label}: ${impact.downstreamCount} downstream decision(s) affected.`,
      'unresolved',
    )];
  }) ?? [];
  const riskItems = request.riskReadiness?.risks.map((risk, index) => {
    const linked = [...new Set(risk.affectedRequirementIds)]
      .map((id) => indices.get(id))
      .filter((index): index is number => index !== undefined)
      .flatMap((index) => {
        const requirement = requirements[index];
        return requirement ? referencesForRequirement(requirement, index, request.source) : [];
      });
    return makeItem(
      `risk-${risk.id || index + 1}`,
      `${risk.level} · ${risk.title}: ${risk.explanation} Recommended resolution: ${risk.recommendedResolution}`,
      'risk',
      { references: linked },
    );
  }) ?? [];
  for (const twin of twinsToDescribe) {
    for (const [index, risk] of twin.potentialRisks.entries()) {
      riskItems.push(makeItem(
        `twin-${twin.id}-risk-${index + 1}`,
        `Potential risk proposed by ${twin.title} · not verified: ${risk}`,
        'hypothetical',
      ));
    }
  }
  const blockers: BriefItem[] = [];
  for (const risk of request.riskReadiness?.risks ?? []) {
    if (risk.level === 'Critical') {
      blockers.push(makeItem(
        `critical-risk-${risk.id}`,
        `${risk.title}: ${risk.recommendedResolution}`,
        'risk',
      ));
    }
  }
  for (const impact of graph?.decisionImpacts ?? []) {
    if (impact.criticalBlocker && !impact.resolved && !impact.hypothetical) {
      blockers.push(makeItem(
        `critical-impact-${impact.decisionId}`,
        `${impact.label} blocks ${impact.downstreamCount} downstream requirement(s).`,
        'unresolved',
      ));
    }
  }
  if (!blockers.length) {
    blockers.push(makeItem(
      'no-critical-blockers',
      'No unresolved critical blockers are identified by the deterministic readiness engine.',
      'note',
    ));
  }

  return [
    section('project-overview', overviewItems),
    section('objectives', confirmedObjectives),
    section('confirmed-requirements', confirmedRequirements),
    section('deliverables', deliveryRequirements, 'Only confirmed features and deliverables are included.'),
    section('scope', deliveryRequirements),
    section('constraints', confirmedConstraints),
    section('budget', categoryItems(requirements, request.source, 'Budget')),
    section('timeline', categoryItems(requirements, request.source, 'Deadline')),
    section('responsibilities', categoryItems(requirements, request.source, 'Responsibility')),
    section('dependencies', dependencyItems.concat(unresolvedDependencyItems)),
    section('acceptance-criteria', confirmedAcceptance),
    section('unresolved-decisions', [...unresolvedRequirements, ...unresolvedImpactItems, ...scopeTwinItems]),
    section('assumptions', assumptions, 'Scope Twin proposals and inferred relationships remain hypothetical until explicitly confirmed.'),
    section('potential-risks', riskItems),
    section('critical-blockers', blockers),
  ];
}

export function generateProjectBrief(
  input: BriefGenerationRequest,
  generatedAt = new Date().toISOString(),
): ProjectBrief {
  const request = briefGenerationRequestSchema.parse(input);
  const requirements = validateRequirements(request);
  const sections = generatedSections(request, requirements);
  const deliverables = sections.find((item) => item.id === 'deliverables')!.items
    .filter((item) => item.actionable && item.status === 'confirmed' && item.requirementId)
    .map((item) => deliverableChecklistItemSchema.parse({
      id: `check-${item.id}`,
      text: item.text,
      requirementId: item.requirementId,
      status: 'confirmed',
      sourceStatus: null,
      references: item.references,
    }));
  const uniqueDeliverables = deliverables.filter((deliverable, index) =>
    deliverables.findIndex((other) => other.requirementId === deliverable.requirementId) === index,
  );
  return projectBriefSchema.parse({
    title: 'ScopeTwin Project Brief',
    source: request.source,
    generatedAt,
    inputFingerprint: hashText(JSON.stringify(request)),
    projectCategoryId: request.projectCategoryId,
    sections,
    deliverables: uniqueDeliverables,
  });
}

export function applyBriefManualEdits(
  brief: ProjectBrief,
  edits: BriefManualEdit[],
): ProjectBrief {
  const parsedEdits = edits.map((edit) => briefManualEditSchema.parse(edit));
  const editsByKey = new Map(parsedEdits.map((edit) => [`${edit.sectionId}:${edit.itemId}`, edit]));
  const found = new Set<string>();
  const sections = brief.sections.map((section) => {
    const items = section.items.map((item) => {
      const key = `${section.id}:${item.id}`;
      const edit = editsByKey.get(key);
      if (!edit) return item;
      found.add(key);
      return briefItemSchema.parse({
        ...item,
        text: edit.text,
        status: 'manual-edit',
        sourceStatus: edit.baseStatus,
        conflict: item.text !== edit.baseText || item.status !== edit.baseStatus,
      });
    });
    const preservedOrphans = parsedEdits
      .filter((edit) => edit.sectionId === section.id && !found.has(`${edit.sectionId}:${edit.itemId}`))
      .map((edit) => briefItemSchema.parse({
        id: edit.itemId,
        text: edit.text,
        status: 'manual-edit',
        sourceStatus: edit.baseStatus,
        references: edit.references,
        requirementId: null,
        actionable: false,
        conflict: true,
      }));
    return briefSectionSchema.parse({ ...section, items: [...items, ...preservedOrphans] });
  });
  const deliverablesSection = sections.find((section) => section.id === 'deliverables');
  const deliverables = brief.deliverables.map((deliverable) => {
    const item = deliverablesSection?.items.find((candidate) =>
      candidate.requirementId === deliverable.requirementId,
    );
    if (!item || item.status !== 'manual-edit') return deliverable;
    return deliverableChecklistItemSchema.parse({
      ...deliverable,
      text: item.text,
      status: 'manual-edit',
      sourceStatus: item.sourceStatus,
      references: item.references,
    });
  });
  return projectBriefSchema.parse({ ...brief, sections, deliverables });
}

function statusLabel(item: BriefItem): string {
  if (item.status === 'manual-edit') {
    return `Manual edit · reviewer-authored; not customer evidence${item.sourceStatus ? ` · original status: ${item.sourceStatus}` : ''}`;
  }
  if (item.status === 'confirmed') return 'Confirmed';
  if (item.status === 'unresolved') return 'Unresolved · To be confirmed';
  if (item.status === 'hypothetical') return 'Hypothetical · not client-approved';
  if (item.status === 'risk') return 'Rule-based risk';
  return 'Working note';
}

function sectionMarkdown(section: BriefSection): string {
  return [
    `## ${section.title}`,
    section.description ? `_${section.description}_` : '',
    ...section.items.map((item) => {
      const references = item.references.map((reference) => {
        const prefix = reference.kind === 'original-request'
          ? 'Original request'
          : reference.kind === 'client-clarification'
            ? `Client clarification ${reference.answerId}`
            : 'Dependency evidence';
        return `  - ${prefix}: “${reference.text}”`;
      });
      return [
        `- ${item.text} **[${statusLabel(item)}]**`,
        ...references,
      ].join('\n');
    }),
  ].filter(Boolean).join('\n\n');
}

export function serializeBriefSectionMarkdown(section: BriefSection): string {
  return sectionMarkdown(briefSectionSchema.parse(section));
}

export function serializeBriefMarkdown(brief: ProjectBrief, checkedIds: string[] = []): string {
  return [
    `# ${brief.title}`,
    `Generated: ${brief.generatedAt}`,
    '',
    ...brief.sections.map(sectionMarkdown),
    '',
    '## Deliverables checklist',
    ...(brief.deliverables.length
      ? brief.deliverables.map((item) =>
        `- [${checkedIds.includes(item.id) ? 'x' : ' '}] ${item.text}${item.status === 'manual-edit' ? ' [Manual edit · reviewer-authored]' : ''}`,
      )
      : ['- To be confirmed']),
  ].join('\n\n');
}

export function serializeBriefText(brief: ProjectBrief, checkedIds: string[] = []): string {
  return serializeBriefMarkdown(brief, checkedIds)
    .replace(/^#{1,6}\s+/gm, '')
    .replace(/\*\*/g, '')
    .replace(/_/g, '')
    .replace(/“|”/g, '"');
}

export function serializeBriefJson(brief: ProjectBrief): string {
  return JSON.stringify(projectBriefSchema.parse(brief), null, 2);
}

export function serializeBriefReviewJson(
  state: Omit<BriefWorkspaceState, 'generationInputKey' | 'generatedBrief' | 'previousVersion'> & {
    brief: ProjectBrief;
  },
): string {
  return JSON.stringify(briefReviewExportSchema.parse({
    brief: state.brief,
    manualEdits: state.manualEdits,
    manualEditHistory: state.manualEditHistory,
    checkedDeliverableIds: state.checkedDeliverableIds,
    approval: {
      approvedAt: state.approvedAt,
      blockersAcknowledged: state.blockersAcknowledged,
    },
  }), null, 2);
}

export function createDeveloperHandoff(
  brief: ProjectBrief,
  checkedDeliverables: string[],
): BriefHandoff {
  const unresolved = brief.sections.find((section) => section.id === 'unresolved-decisions')!;
  const constraints = brief.sections.find((section) => section.id === 'constraints')!;
  const dependencies = brief.sections.find((section) => section.id === 'dependencies')!;
  const risks = brief.sections.find((section) => section.id === 'potential-risks')!;
  const deliverables = brief.deliverables.length
    ? brief.deliverables.map((item) =>
      `- [${checkedDeliverables.includes(item.id) ? 'x' : ' '}] ${item.text}${item.status === 'manual-edit' ? ' [Manual edit · reviewer-authored]' : ''}`,
    ).join('\n')
    : '- To be confirmed; no confirmed deliverables are available.';
  const technicalConsiderations = [
    '## Confirmed constraints',
    ...constraints.items.map((item) => `- ${item.text} [${statusLabel(item)}]`),
    '',
    '## Dependencies',
    ...dependencies.items.map((item) => `- ${item.text} [${statusLabel(item)}]`),
    '',
    '## Potential risks',
    ...risks.items.map((item) => `- ${item.text}`),
  ].join('\n');
  const developerPrompt = [
    'Use the reviewed project brief below as the single source of scope.',
    'Implement only requirements marked Confirmed and retain their evidence references.',
    'Do not implement hypothetical assumptions, Scope Twin suggestions, or unresolved decisions.',
    'Treat manual edits as reviewer-authored notes, not as customer evidence or approval.',
    'Do not invent features, budget, dates, integrations, technical choices, or acceptance criteria.',
    'If an unresolved decision blocks implementation, ask the client before proceeding.',
    'This prompt is a handoff artifact only; do not generate or deploy the customer application from ScopeTwin.',
    '',
    serializeBriefMarkdown(brief),
  ].join('\n');
  return briefHandoffSchema.parse({
    projectBrief: serializeBriefMarkdown(brief),
    deliverables,
    technicalConsiderations,
    developerPrompt,
  });
}

export function briefSectionTitle(sectionId: (typeof briefSectionIds)[number]): string {
  return sectionTitles[sectionId];
}
