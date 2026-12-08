import { z } from 'zod';
import {
  AnalysisValidationError,
  analysisResponseJsonSchema,
  analysisResponseSchema,
  parseGroundedAnalysis,
  sourcePositionSchema,
  validateAnalysisEvidence,
  type ValidatedAnalysisResponse,
} from './analysis.js';
import type { DomainKnowledgeResult } from './knowledge.js';

export const relativeComplexities = ['Low', 'Moderate', 'High'] as const;

const textListSchema = z.array(z.string().trim().min(1).max(240)).max(8);

export const rawScopeTwinSchema = z.object({
  title: z.string().trim().min(1).max(100),
  description: z.string().trim().min(1).max(500),
  rationale: z.string().trim().min(1).max(400),
  sourceEvidence: z.string().trim().min(1).max(300),
  proposedFeatures: textListSchema.min(1),
  assumptions: textListSchema,
  unresolvedDecisions: textListSchema,
  dependencies: textListSchema,
  relativeComplexity: z.enum(relativeComplexities),
  potentialRisks: textListSchema,
});

export const rawScopeTwinsSchema = z.array(rawScopeTwinSchema).min(2).max(3);

const preservedRequirementSchema = z.object({
  category: z.string().min(1),
  summary: z.string().min(1),
  evidence: z.string().min(1),
  sourcePositions: z.array(sourcePositionSchema),
});

const clarifiedRequirementSchema = z.object({
  category: z.string().min(1),
  summary: z.string().min(1),
  answerId: z.string().min(1),
  questionId: z.string().min(1),
  answer: z.string().trim().min(1).max(1000),
  answeredAt: z.string().datetime(),
});

export const scopeTwinComparisonSchema = z.object({
  twinId: z.string().min(1),
  title: z.string().min(1),
  proposedFeatures: z.array(z.string()),
  uniqueFeatures: z.array(z.string()),
  sharedFeatures: z.array(z.string()),
  relativeComplexity: z.enum(relativeComplexities),
  scopeDifference: z.string().min(1),
});

export const scopeTwinSchema = rawScopeTwinSchema.extend({
  id: z.string().min(1),
  sourceEvidencePositions: z.array(sourcePositionSchema).min(1),
  preservedRequirements: z.array(preservedRequirementSchema),
  clarifiedRequirements: z.array(clarifiedRequirementSchema).optional(),
  comparison: scopeTwinComparisonSchema,
});

export const scopeTwinResultSchema = z.object({
  scopeTwins: z.array(scopeTwinSchema).min(2).max(3),
  comparison: z.array(scopeTwinComparisonSchema).min(2).max(3),
  clarificationQuestions: z.array(z.string().min(1)).max(6),
});

export type RawScopeTwin = z.infer<typeof rawScopeTwinSchema>;
export type ScopeTwin = z.infer<typeof scopeTwinSchema>;
export type ScopeTwinComparison = z.infer<typeof scopeTwinComparisonSchema>;
export type ScopeTwinResult = z.infer<typeof scopeTwinResultSchema>;

const scopeTwinJsonSchema = {
  type: 'array',
  items: {
    type: 'object',
    properties: {
      title: { type: 'string' },
      description: { type: 'string' },
      rationale: { type: 'string' },
      sourceEvidence: { type: 'string' },
      proposedFeatures: { type: 'array', items: { type: 'string' } },
      assumptions: { type: 'array', items: { type: 'string' } },
      unresolvedDecisions: { type: 'array', items: { type: 'string' } },
      dependencies: { type: 'array', items: { type: 'string' } },
      relativeComplexity: { type: 'string', enum: relativeComplexities },
      potentialRisks: { type: 'array', items: { type: 'string' } },
    },
    required: [
      'title',
      'description',
      'rationale',
      'sourceEvidence',
      'proposedFeatures',
      'assumptions',
      'unresolvedDecisions',
      'dependencies',
      'relativeComplexity',
      'potentialRisks',
    ],
  },
};

export const analysisWithScopeTwinsSchema = analysisResponseSchema.extend({
  scopeTwins: rawScopeTwinsSchema,
});

export const analysisWithScopeTwinsJsonSchema = {
  type: 'object',
  properties: {
    ...analysisResponseJsonSchema.properties,
    scopeTwins: scopeTwinJsonSchema,
  },
  required: [...analysisResponseJsonSchema.required, 'scopeTwins'],
};

function findSourcePositions(source: string, quotation: string): z.infer<typeof sourcePositionSchema>[] {
  const positions: z.infer<typeof sourcePositionSchema>[] = [];
  let start = source.indexOf(quotation);
  while (start >= 0) {
    positions.push({ start, end: start + quotation.length });
    start = source.indexOf(quotation, start + 1);
  }
  return positions;
}

function normalizeFeature(feature: string): string {
  return feature.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim().replace(/\s+/g, ' ');
}

function createComparisons(twins: RawScopeTwin[]): ScopeTwinComparison[] {
  const featureSets = twins.map((twin) => new Set(twin.proposedFeatures.map(normalizeFeature)));
  const comparisons = twins.map((twin, index): ScopeTwinComparison => {
    const currentFeatures = twin.proposedFeatures;
    const otherSets = featureSets.filter((_features, otherIndex) => otherIndex !== index);
    const uniqueFeatures = currentFeatures.filter((feature) =>
      otherSets.every((features) => !features.has(normalizeFeature(feature))),
    );
    const sharedFeatures = currentFeatures.filter((feature) =>
      otherSets.every((features) => features.has(normalizeFeature(feature))),
    );
    const comparedTitles = twins
      .filter((_other, otherIndex) => otherIndex !== index)
      .map((other) => other.title);
    const scopeDifference = [
      `Compared with ${comparedTitles.join(' and ')}`,
      `unique functionality: ${uniqueFeatures.join(', ') || 'none'}`,
      `shared functionality: ${sharedFeatures.join(', ') || 'none'}`,
      `relative implementation complexity: ${twin.relativeComplexity}`,
    ].join('; ');

    return {
      twinId: `twin-${index + 1}`,
      title: twin.title,
      proposedFeatures: currentFeatures,
      uniqueFeatures,
      sharedFeatures,
      relativeComplexity: twin.relativeComplexity,
      scopeDifference,
    };
  });

  for (let first = 0; first < featureSets.length; first += 1) {
    for (let second = first + 1; second < featureSets.length; second += 1) {
      const left = featureSets[first] ?? new Set<string>();
      const right = featureSets[second] ?? new Set<string>();
      const intersection = [...left].filter((feature) => right.has(feature)).length;
      const union = new Set([...left, ...right]).size;
      if (union === 0 || intersection / union >= 0.9) {
        throw new AnalysisValidationError('Gemini returned Scope Twins that are not meaningfully different.');
      }
    }
  }

  if (comparisons.some((comparison) => comparison.uniqueFeatures.length === 0)) {
    throw new AnalysisValidationError('Each Scope Twin must have at least one distinguishing feature.');
  }

  return comparisons;
}

export function validateScopeTwins(
  rawTwins: RawScopeTwin[],
  analysis: ValidatedAnalysisResponse,
  source: string,
  domainKnowledge?: DomainKnowledgeResult,
): ScopeTwinResult {
  const parsedTwins = rawScopeTwinsSchema.safeParse(rawTwins);
  if (!parsedTwins.success) {
    throw new AnalysisValidationError('Gemini Scope Twins did not match the required schema.');
  }

  const titles = parsedTwins.data.map((twin) => normalizeFeature(twin.title));
  if (new Set(titles).size !== titles.length) {
    throw new AnalysisValidationError('Gemini returned duplicate Scope Twin titles.');
  }

  const comparisons = createComparisons(parsedTwins.data);
  const confirmedRequirements = analysis.requirements
    .filter((requirement) =>
      requirement.status === 'Confirmed' && requirement.evidenceStatus === 'Verified Quote',
    )
    .map((requirement) => ({
      category: requirement.category,
      summary: requirement.summary,
      evidence: requirement.evidence ?? '',
      sourcePositions: requirement.sourcePositions,
    }));

  const scopeTwins = parsedTwins.data.map((twin, index): ScopeTwin => {
    const sourceEvidencePositions = findSourcePositions(source, twin.sourceEvidence);
    if (!sourceEvidencePositions.length) {
      throw new AnalysisValidationError(
        `Scope Twin "${twin.title}" must explain its rationale with an exact customer quotation.`,
      );
    }

    return {
      ...twin,
      id: `twin-${index + 1}`,
      sourceEvidencePositions,
      preservedRequirements: confirmedRequirements,
      clarifiedRequirements: [],
      comparison: comparisons[index]!,
    };
  });

  const scopeQuestions = comparisons.flatMap((comparison) =>
    comparison.uniqueFeatures.map(
      (feature) =>
        `Should "${feature}" be included in the initial scope of "${comparison.title}", or deferred?`,
    ),
  );
  const questions = [
    ...scopeQuestions,
    ...(domainKnowledge?.clarificationQuestions ?? []),
  ];
  const clarificationQuestions = [...new Set(questions)].slice(0, 6);

  return scopeTwinResultSchema.parse({
    scopeTwins,
    comparison: comparisons,
    clarificationQuestions,
  });
}

export function parseAnalysisWithScopeTwins(
  jsonText: string,
  source: string,
  domainKnowledge?: DomainKnowledgeResult,
): ValidatedAnalysisResponse & ScopeTwinResult {
  let value: unknown;
  try {
    value = JSON.parse(jsonText);
  } catch {
    throw new AnalysisValidationError('Gemini returned invalid JSON.');
  }

  const parsed = analysisWithScopeTwinsSchema.safeParse(value);
  if (!parsed.success) {
    throw new AnalysisValidationError('Gemini response did not match the analysis and Scope Twins schema.');
  }

  const validatedAnalysis = validateAnalysisEvidence(
    parseGroundedAnalysis(jsonText, source),
    source,
  );
  const scopeTwinResult = validateScopeTwins(
    parsed.data.scopeTwins,
    validatedAnalysis,
    source,
    domainKnowledge,
  );

  return { ...validatedAnalysis, ...scopeTwinResult };
}
