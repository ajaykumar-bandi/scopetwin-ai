import { z } from 'zod';

export const requirementCategories = [
  'Objective',
  'Feature',
  'Deliverable',
  'Constraint',
  'Budget',
  'Deadline',
  'Responsibility',
] as const;

export const requirementStatuses = ['Confirmed', 'Unclear', 'Missing'] as const;
export const evidenceStatuses = ['Verified Quote', 'Needs Review', 'Unsupported'] as const;

export const requirementSchema = z.object({
  category: z.enum(requirementCategories),
  status: z.enum(requirementStatuses),
  summary: z.string().trim().min(1).max(240),
  evidence: z.string().nullable(),
  reason: z.string().trim().min(1).max(500),
});

export const ambiguousTermSchema = z.object({
  term: z.string().trim().min(1).max(100),
  evidence: z.string().trim().min(1).max(300),
  explanation: z.string().trim().min(1).max(300),
});

export const analysisResponseSchema = z.object({
  requirements: z.array(requirementSchema).min(requirementCategories.length).max(80),
  ambiguousTerms: z.array(ambiguousTermSchema).max(40),
});

export const sourcePositionSchema = z.object({
  start: z.number().int().nonnegative(),
  end: z.number().int().positive(),
});

export const validatedRequirementSchema = requirementSchema.extend({
  evidenceStatus: z.enum(evidenceStatuses),
  sourcePositions: z.array(sourcePositionSchema),
  validationIssues: z.array(z.string()),
});

export const validatedAmbiguousTermSchema = ambiguousTermSchema.extend({
  sourcePositions: z.array(sourcePositionSchema),
});

export const clarificationEvidenceSchema = z.object({
  answerId: z.string().min(1),
  questionId: z.string().min(1),
  answer: z.string().trim().min(1).max(1000),
  answeredAt: z.string().datetime(),
  superseded: z.boolean(),
});

export const validatedAnalysisResponseSchema = z.object({
  requirements: z.array(validatedRequirementSchema.extend({
    clarificationEvidence: z.array(clarificationEvidenceSchema).optional(),
  })).min(requirementCategories.length).max(80),
  ambiguousTerms: z.array(validatedAmbiguousTermSchema).max(40),
});

export type RequirementCategory = (typeof requirementCategories)[number];
export type RequirementStatus = (typeof requirementStatuses)[number];
export type EvidenceStatus = (typeof evidenceStatuses)[number];
export type SourcePosition = z.infer<typeof sourcePositionSchema>;
export type AnalysisRequirement = z.infer<typeof requirementSchema>;
export type AnalysisResponse = z.infer<typeof analysisResponseSchema>;
export type ClarificationEvidence = z.infer<typeof clarificationEvidenceSchema>;
export type ValidatedRequirement = z.infer<typeof validatedRequirementSchema> & {
  clarificationEvidence?: ClarificationEvidence[];
};
export type ValidatedAnalysisResponse = z.infer<typeof validatedAnalysisResponseSchema>;

export class AnalysisValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'AnalysisValidationError';
  }
}

export function parseGroundedAnalysis(jsonText: string, _source: string): AnalysisResponse {
  let value: unknown;
  try {
    value = JSON.parse(jsonText);
  } catch {
    throw new AnalysisValidationError('Gemini returned invalid JSON.');
  }

  const parsed = analysisResponseSchema.safeParse(value);
  if (!parsed.success) {
    throw new AnalysisValidationError('Gemini response did not match the analysis schema.');
  }

  for (const requirement of parsed.data.requirements) {
    if (requirement.status === 'Missing') {
      if (requirement.summary !== 'To be confirmed' || requirement.evidence !== null) {
        throw new AnalysisValidationError('Missing requirements must be marked To be confirmed.');
      }
    }
  }

  const presentCategories = new Set(parsed.data.requirements.map((requirement) => requirement.category));
  if (requirementCategories.some((category) => !presentCategories.has(category))) {
    throw new AnalysisValidationError('Gemini response must cover every required project category.');
  }

  return parsed.data;
}

const ambiguousVocabulary = [
  'modern',
  'simple',
  'affordable',
  'quickly',
  'ASAP',
  'soon',
  'fast',
  'easy',
  'user-friendly',
  'professional',
  'intuitive',
  'high-quality',
];

const summaryStopWords = new Set([
  'a', 'an', 'and', 'as', 'at', 'be', 'by', 'for', 'from', 'in', 'into', 'is', 'it',
  'of', 'on', 'or', 'the', 'to', 'with', 'without', 'build', 'create', 'develop',
  'provide', 'include', 'support', 'allow', 'need', 'needs', 'want', 'wants', 'must',
  'should', 'customer', 'client', 'project', 'requirement', 'requirements', 'request',
]);

function findSourcePositions(source: string, quotation: string | null): SourcePosition[] {
  if (!quotation) return [];
  const positions: SourcePosition[] = [];
  let start = source.indexOf(quotation);
  while (start >= 0) {
    positions.push({ start, end: start + quotation.length });
    start = source.indexOf(quotation, start + 1);
  }
  return positions;
}

function normalizeWord(word: string): string {
  let normalized = word.toLowerCase();
  if (normalized.endsWith('ies') && normalized.length > 4) normalized = `${normalized.slice(0, -3)}y`;
  else if (normalized.endsWith('ing') && normalized.length > 5) normalized = normalized.slice(0, -3);
  else if (normalized.endsWith('ed') && normalized.length > 4) normalized = normalized.slice(0, -2);
  else if (normalized.endsWith('s') && normalized.length > 3) normalized = normalized.slice(0, -1);
  if (normalized.endsWith('e') && normalized.length > 4) normalized = normalized.slice(0, -1);
  return normalized;
}

function summaryIsGrounded(summary: string, evidence: string): boolean {
  const evidenceWords = new Set(
    evidence.match(/[a-z0-9]+/gi)?.map(normalizeWord) ?? [],
  );
  const summaryWords = summary
    .match(/[a-z0-9]+/gi)
    ?.map(normalizeWord)
    .filter((word) => word.length > 2 && !summaryStopWords.has(word));

  return Boolean(summaryWords?.length) && summaryWords!.every((word) => evidenceWords.has(word));
}

function normalizeText(value: string): string {
  return value.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim().replace(/\s+/g, ' ');
}

function conflictSignature(value: string): { core: string; negative: boolean } {
  const negative = /\b(?:not|never|no|without|cannot|exclude|excluded|omit|omitted)\b/i.test(value);
  const stopWords = new Set([
    'a', 'an', 'and', 'are', 'be', 'by', 'can', 'cannot', 'do', 'does', 'for', 'from',
    'have', 'is', 'it', 'must', 'need', 'needs', 'not', 'no', 'never', 'of', 'on', 'or',
    'should', 'the', 'to', 'want', 'with', 'without', 'will', 'would', 'include',
    'includes', 'including', 'support', 'supports', 'allow', 'allows', 'exclude',
    'excluded', 'omit', 'omitted',
  ]);
  const words = value.match(/[a-z0-9]+/gi)?.map(normalizeWord) ?? [];
  return {
    core: words.filter((word) => word.length > 2 && !stopWords.has(word)).sort().join(' '),
    negative,
  };
}

function getValidatedAmbiguousTerms(
  source: string,
  terms: AnalysisResponse['ambiguousTerms'],
): ValidatedAnalysisResponse['ambiguousTerms'] {
  const found = new Map<string, ValidatedAnalysisResponse['ambiguousTerms'][number]>();
  const add = (term: string, evidence: string, explanation: string) => {
    const sourcePositions = findSourcePositions(source, evidence);
    if (!sourcePositions.length || !evidence.toLowerCase().includes(term.toLowerCase())) return;
    const key = term.toLowerCase();
    if (!found.has(key)) found.set(key, { term, evidence, explanation, sourcePositions });
  };

  for (const candidate of terms) add(candidate.term, candidate.evidence, candidate.explanation);

  for (const word of ambiguousVocabulary) {
    const expression = new RegExp(`\\b${word.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`, 'gi');
    for (const match of source.matchAll(expression)) {
      const evidence = match[0];
      add(
        evidence,
        evidence,
        `${evidence} is subjective or time-relative and needs a measurable definition.`,
      );
    }
  }

  return [...found.values()];
}

export function validateAnalysisEvidence(
  analysis: AnalysisResponse,
  source: string,
): ValidatedAnalysisResponse {
  const terms = getValidatedAmbiguousTerms(source, analysis.ambiguousTerms);
  const issuesByIndex = analysis.requirements.map(() => [] as string[]);
  const positionsByIndex = analysis.requirements.map((requirement) =>
    findSourcePositions(source, requirement.evidence),
  );
  const normalizedSummaries = analysis.requirements.map((requirement) =>
    normalizeText(requirement.summary),
  );

  const duplicateGroups = new Map<string, number[]>();
  analysis.requirements.forEach((requirement, index) => {
    if (requirement.status === 'Missing') return;
    const summaryKey = `${requirement.category}:${normalizedSummaries[index]}`;
    const evidenceKey = requirement.evidence
      ? `${requirement.category}:evidence:${normalizeText(requirement.evidence)}`
      : '';
    for (const key of [summaryKey, evidenceKey]) {
      if (!key || key.endsWith(':')) continue;
      const matches = duplicateGroups.get(key) ?? [];
      matches.push(index);
      duplicateGroups.set(key, matches);
    }
  });
  const duplicateIndices = new Set<number>();
  for (const indices of duplicateGroups.values()) {
    if (indices.length > 1) indices.forEach((index) => duplicateIndices.add(index));
  }

  const conflicts = new Map<number, string[]>();
  for (let first = 0; first < analysis.requirements.length; first += 1) {
    const left = analysis.requirements[first];
    if (!left || left.status === 'Missing' || !left.evidence || !positionsByIndex[first]?.length) continue;
    const leftSignature = conflictSignature(left.evidence);
    if (!leftSignature.core) continue;

    for (let second = first + 1; second < analysis.requirements.length; second += 1) {
      const right = analysis.requirements[second];
      if (
        !right ||
        right.status === 'Missing' ||
        left.category !== right.category ||
        !right.evidence ||
        !positionsByIndex[second]?.length
      ) continue;

      const rightSignature = conflictSignature(right.evidence);
      if (leftSignature.core === rightSignature.core && leftSignature.negative !== rightSignature.negative) {
        const firstIssue = `Conflicts with requirement ${second + 1}.`;
        const secondIssue = `Conflicts with requirement ${first + 1}.`;
        conflicts.set(first, [...(conflicts.get(first) ?? []), firstIssue]);
        conflicts.set(second, [...(conflicts.get(second) ?? []), secondIssue]);
      }
    }
  }

  const requirements = analysis.requirements.map((requirement, index): ValidatedRequirement => {
    const issues = issuesByIndex[index] ?? [];
    const sourcePositions = positionsByIndex[index] ?? [];
    let status = requirement.status;

    if (requirement.status === 'Missing') {
      issues.push('Missing information; To be confirmed.');
    } else if (!sourcePositions.length) {
      issues.push('The supporting quotation is not present in the original request.');
    } else if (!requirement.evidence || !summaryIsGrounded(requirement.summary, requirement.evidence)) {
      issues.push('The summary contains claims not supported by its quotation.');
    }

    if (duplicateIndices.has(index)) issues.push('Duplicate requirement; human review is required.');

    const ambiguity = terms.some((term) =>
      requirement.evidence?.toLowerCase().includes(term.term.toLowerCase()),
    );
    if (ambiguity) issues.push('Ambiguous wording requires clarification.');
    issues.push(...(conflicts.get(index) ?? []));

    const unsupported = requirement.status !== 'Missing' &&
      (!sourcePositions.length || issues.some((issue) => issue.startsWith('The summary contains')));
    const needsReview = issues.length > 0 || status === 'Unclear';
    if (requirement.status === 'Confirmed' && (unsupported || needsReview)) status = 'Unclear';

    return {
      ...requirement,
      status,
      evidenceStatus: unsupported ? 'Unsupported' : needsReview ? 'Needs Review' : 'Verified Quote',
      sourcePositions,
      validationIssues: issues,
      reason: requirement.reason,
    };
  });

  return { requirements, ambiguousTerms: terms };
}

export const analysisResponseJsonSchema = {
  type: 'object',
  properties: {
    requirements: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          category: { type: 'string', enum: requirementCategories },
          status: { type: 'string', enum: requirementStatuses },
          summary: { type: 'string' },
          evidence: { type: 'string', nullable: true },
          reason: { type: 'string' },
        },
        required: ['category', 'status', 'summary', 'evidence', 'reason'],
      },
    },
    ambiguousTerms: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          term: { type: 'string' },
          evidence: { type: 'string' },
          explanation: { type: 'string' },
        },
        required: ['term', 'evidence', 'explanation'],
      },
    },
  },
  required: ['requirements', 'ambiguousTerms'],
};
