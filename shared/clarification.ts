import { z } from 'zod';
import {
  analysisResponseSchema,
  clarificationEvidenceSchema,
  validateAnalysisEvidence,
  type ClarificationEvidence,
  type ValidatedRequirement,
} from './analysis.js';
import {
  applyClarificationAnswers,
  createDependencyGraph,
  dependencyGraphSchema,
  type DependencyGraph,
} from './dependency-graph.js';
import {
  calculateRiskReadiness,
  riskLevels,
  riskReadinessResultSchema,
  type RiskReadinessResult,
  type AmbiguousWording,
} from './risk-readiness.js';
import {
  rawScopeTwinsSchema,
  scopeTwinSchema,
  validateScopeTwins,
  type ScopeTwin,
} from './scope-twins.js';

export const clarificationInputTypes = [
  'multiple-choice',
  'text',
  'numeric',
  'date',
  'yes-no',
] as const;
export const clarificationQuestionStates = [
  'pending',
  'answered',
  'skipped',
  'needs-follow-up',
] as const;
export const clarificationHistoryActions = [
  'answered',
  'edited',
  'skipped',
  'revisited',
] as const;

export const clarificationAnswerStateSchema = z.object({
  status: z.enum(clarificationQuestionStates),
  value: z.string().max(1000).nullable(),
  answerId: z.string().min(1).nullable(),
  answeredAt: z.string().datetime().nullable(),
  followUp: z.string().max(500).nullable(),
  conflictNotes: z.array(z.string().max(300)).max(8),
});

export const clarificationHistoryEntrySchema = z.object({
  id: z.string().min(1).max(120),
  questionId: z.string().min(1).max(120),
  action: z.enum(clarificationHistoryActions),
  value: z.string().max(1000).nullable(),
  timestamp: z.string().datetime(),
});

export const clarificationQuestionSchema = z.object({
  id: z.string().min(1),
  dimensionId: z.string().nullable(),
  resolutionKey: z.string().nullable(),
  prompt: z.string().min(1).max(500),
  priority: z.enum(riskLevels),
  inputType: z.enum(clarificationInputTypes),
  options: z.array(z.string().min(1).max(160)).max(8),
  context: z.string().max(1000),
  sourceEvidence: z.array(z.string().max(300)).max(8),
  requirementIndexes: z.array(z.number().int().nonnegative()),
  relatedRequirementIndexes: z.array(z.number().int().nonnegative()),
  status: z.enum(clarificationQuestionStates),
  answer: z.string().max(1000).nullable(),
  answerId: z.string().min(1).nullable(),
  answeredAt: z.string().datetime().nullable(),
  followUp: z.string().max(500).nullable(),
  conflictNotes: z.array(z.string().max(300)).max(8),
});

export const clarificationRequestSchema = z.object({
  source: z.string().trim().min(20).max(8000),
  requirements: z.array(
    z.object({
      category: analysisResponseSchema.shape.requirements.element.shape.category,
      status: analysisResponseSchema.shape.requirements.element.shape.status,
      summary: z.string().trim().min(1).max(240),
      evidence: z.string().nullable(),
      reason: z.string().trim().min(1).max(500),
      evidenceStatus: z.enum(['Verified Quote', 'Needs Review', 'Unsupported']),
      sourcePositions: z.array(z.object({
        start: z.number().int().nonnegative(),
        end: z.number().int().positive(),
      })),
      validationIssues: z.array(z.string()),
      clarificationEvidence: z.array(clarificationEvidenceSchema).optional(),
    }),
  ).min(7).max(80),
  ambiguousTerms: z.array(z.object({
    term: z.string().trim().min(1).max(100),
    evidence: z.string().trim().min(1).max(300),
    explanation: z.string().trim().min(1).max(300),
    sourcePositions: z.array(z.object({
      start: z.number().int().nonnegative(),
      end: z.number().int().positive(),
    })),
  })).max(40),
  scopeTwins: z.array(scopeTwinSchema).max(3),
  dependencyGraph: dependencyGraphSchema,
  projectCategoryId: z.string().min(1).max(80),
  answers: z.record(z.string(), clarificationAnswerStateSchema).default({}),
  history: z.array(clarificationHistoryEntrySchema).max(500).default([]),
  update: z.object({
    questionId: z.string().min(1).max(120),
    action: z.enum(['answer', 'skip', 'revisit']),
    value: z.string().max(1000).optional(),
    timestamp: z.string().datetime().optional(),
  }).optional(),
});

export const clarificationResponseSchema = z.object({
  source: z.string(),
  requirements: z.array(clarificationRequestSchema.shape.requirements.element),
  questions: z.array(clarificationQuestionSchema),
  answers: z.record(z.string(), clarificationAnswerStateSchema),
  effectiveAnswers: z.record(z.string(), z.string()),
  history: z.array(clarificationHistoryEntrySchema),
  scopeTwins: z.array(scopeTwinSchema).max(3),
  dependencyGraph: dependencyGraphSchema,
  riskReadiness: riskReadinessResultSchema,
  selectedTwinId: z.string().nullable(),
});

export type ClarificationAnswerState = z.infer<typeof clarificationAnswerStateSchema>;
export type ClarificationHistoryEntry = z.infer<typeof clarificationHistoryEntrySchema>;
export type ClarificationQuestion = z.infer<typeof clarificationQuestionSchema>;
export type ClarificationRequest = z.infer<typeof clarificationRequestSchema>;
export type ClarificationResponse = z.infer<typeof clarificationResponseSchema>;

const dimensionDetails: Record<string, { prompt: string; inputType: (typeof clarificationInputTypes)[number] }> = {
  objective: {
    prompt: 'What measurable outcome should the project achieve?',
    inputType: 'text',
  },
  coreFunctionality: {
    prompt: 'Which core user actions and workflows are required?',
    inputType: 'text',
  },
  projectScope: {
    prompt: 'Which pages, deliverables, and features belong in the initial scope?',
    inputType: 'text',
  },
  budget: {
    prompt: 'What budget amount or range has the client approved?',
    inputType: 'numeric',
  },
  timeline: {
    prompt: 'What delivery date or milestone should the team plan around?',
    inputType: 'date',
  },
  responsibilities: {
    prompt: 'Who will provide content, assets, access, and approvals?',
    inputType: 'text',
  },
  technicalConstraints: {
    prompt: 'Which platforms, integrations, security, or performance constraints are required?',
    inputType: 'text',
  },
  acceptanceCriteria: {
    prompt: 'What observable checks mean the work is accepted?',
    inputType: 'text',
  },
};

const technicalTerms =
  /\b(technical|technology|platform|browser|security|performance|integration|api|database|stack|language|accessibility|hosting|device|mobile|offline|encryption|privacy|compliance|infrastructure|framework)\b/i;
const acceptanceTerms =
  /\b(acceptance|criterion|criteria|test|testing|success|complete|done|approve|approval|sign.?off|demonstrate|quality|measurable|pass|validation)\b/i;

function dimensionForRequirement(requirement: ValidatedRequirement): string | undefined {
  if (requirement.category === 'Objective') return 'objective';
  if (requirement.category === 'Feature') return 'coreFunctionality';
  if (requirement.category === 'Deliverable') return 'projectScope';
  if (requirement.category === 'Budget') return 'budget';
  if (requirement.category === 'Deadline') return 'timeline';
  if (requirement.category === 'Responsibility') return 'responsibilities';
  if (requirement.category === 'Constraint') {
    const text = `${requirement.summary} ${requirement.evidence ?? ''} ${requirement.reason}`;
    if (acceptanceTerms.test(text)) return 'acceptanceCriteria';
    if (technicalTerms.test(text)) return 'technicalConstraints';
    return 'projectScope';
  }
  return undefined;
}

function questionContext(
  indexes: number[],
  requirements: ValidatedRequirement[],
): { context: string; sourceEvidence: string[] } {
  const related = indexes
    .map((index) => requirements[index])
    .filter((requirement): requirement is ValidatedRequirement => Boolean(requirement));
  const context = related
    .map((requirement) => `${requirement.status}: ${requirement.summary}. ${requirement.reason}`)
    .join(' ')
    .slice(0, 1000);
  const sourceEvidence = [...new Set(
    related.map((requirement) => requirement.evidence).filter((evidence): evidence is string => Boolean(evidence)),
  )].slice(0, 8);
  return { context, sourceEvidence };
}

function decorateQuestion(
  question: Omit<ClarificationQuestion, 'status' | 'answer' | 'answerId' | 'answeredAt' | 'followUp' | 'conflictNotes'>,
  answers: Record<string, ClarificationAnswerState>,
): ClarificationQuestion {
  const state = answers[question.id];
  return {
    ...question,
    status: state?.status ?? 'pending',
    answer: state?.value ?? null,
    answerId: state?.answerId ?? null,
    answeredAt: state?.answeredAt ?? null,
    followUp: state?.followUp ?? null,
    conflictNotes: state?.conflictNotes ?? [],
  };
}

function addFollowUpQuestions(
  questions: ClarificationQuestion[],
  answers: Record<string, ClarificationAnswerState>,
): ClarificationQuestion[] {
  const projectScopeQuestion = questions.find((question) => question.dimensionId === 'projectScope');
  const followUps = questions.flatMap((question) => {
    const state = answers[question.id];
    if (
      question.id.startsWith('follow-up:') ||
      state?.status !== 'needs-follow-up' ||
      !state.followUp
    ) {
      return [];
    }
    const scopeTwinFollowUp = question.id === 'scope-twin-selection';
    const parent = scopeTwinFollowUp ? projectScopeQuestion : question;
    const requirementIndexes = parent?.requirementIndexes ?? [];
    const relatedRequirementIndexes = parent?.relatedRequirementIndexes ?? [];
    return [decorateQuestion({
      id: `follow-up:${question.id}`,
      dimensionId: parent?.dimensionId ?? question.dimensionId,
      resolutionKey: parent?.resolutionKey ?? question.resolutionKey,
      prompt: state.followUp,
      priority: question.priority,
      inputType: 'text',
      options: [],
      context: `Follow-up to: ${question.prompt} ${state.conflictNotes.join(' ')}`.trim(),
      sourceEvidence: question.sourceEvidence,
      requirementIndexes,
      relatedRequirementIndexes,
    }, answers)];
  });
  const combined = [...questions, ...followUps];
  const seen = new Set<string>();
  return combined.filter((question) => {
    const key = question.prompt.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

export function generateClarificationQuestions(
  requirements: ValidatedRequirement[],
  scopeTwins: ScopeTwin[],
  graph: DependencyGraph,
  categoryId: string,
  source: string,
  ambiguousTerms: AmbiguousWording[],
  answers: Record<string, ClarificationAnswerState> = {},
): { questions: ClarificationQuestion[]; riskReadiness: RiskReadinessResult } {
  const riskReadiness = calculateRiskReadiness(
    requirements,
    categoryId,
    graph,
    ambiguousTerms,
    source,
  );
  const questions: ClarificationQuestion[] = [];

  for (const prioritized of riskReadiness.clarificationQuestions) {
    const definition = dimensionDetails[prioritized.dimensionId];
    if (!definition) continue;
    const dimension = riskReadiness.dimensions.find((item) => item.id === prioritized.dimensionId);
    if (!dimension?.applicable) continue;
    const relatedRequirementIndexes = requirements.flatMap((requirement, index) =>
      dimensionForRequirement(requirement) === prioritized.dimensionId ? [index] : [],
    );
    const requirementIndexes = relatedRequirementIndexes.filter(
      (index) => requirements[index]?.status !== 'Confirmed',
    );
    const contextData = questionContext(relatedRequirementIndexes, requirements);
    const unclearRequirement = relatedRequirementIndexes
      .map((index) => requirements[index])
      .find((requirement) => requirement?.status === 'Unclear');
    let prompt = unclearRequirement?.summary
      ? `Please clarify "${unclearRequirement.summary}" with a specific, client-approved decision.`
      : definition.prompt;
    if (dimension.conflictNotes.length > 0) {
      prompt = `Which client-approved decision resolves these conflicting statements about ${dimension.label.toLowerCase()}?`;
    }

    const unresolvedConstraint = unclearRequirement?.category === 'Constraint';
    const inputType = unresolvedConstraint ? 'yes-no' : definition.inputType;
    questions.push(decorateQuestion({
      id: `readiness-${prioritized.dimensionId}`,
      dimensionId: prioritized.dimensionId,
      resolutionKey: dimension.resolutionKey,
      prompt,
      priority: prioritized.priority,
      inputType,
      options: inputType === 'yes-no' ? ['Yes', 'No'] : [],
      context: contextData.context || dimension.explanation,
      sourceEvidence: contextData.sourceEvidence,
      requirementIndexes,
      relatedRequirementIndexes,
    }, answers));
  }

  if (scopeTwins.length > 1) {
    questions.push(decorateQuestion({
      id: 'scope-twin-selection',
      dimensionId: null,
      resolutionKey: null,
      prompt: 'Which interpretation is closest to the client’s intended scope?',
      priority: riskReadiness.risks.some((risk) => risk.level === 'Critical')
        ? 'Critical'
        : riskReadiness.risks.some((risk) => risk.level === 'High')
          ? 'High'
          : 'Medium',
      inputType: 'multiple-choice',
      options: [...scopeTwins.map((twin) => twin.title), 'Neither / unsure'],
      context: 'Choosing an interpretation records a client preference only. Its hypothetical features and assumptions are not automatically confirmed.',
      sourceEvidence: [],
      requirementIndexes: [],
      relatedRequirementIndexes: [],
    }, answers));
  }

  const seen = new Set<string>();
  const uniqueQuestions = questions.filter((question) => {
    const key = question.prompt.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
  return { questions: uniqueQuestions, riskReadiness };
}

function isUncertainText(value: string): boolean {
  return /^(?:not sure|unsure|tbd|to be decided|unknown|n\/a|maybe|i don't know)\b.*$/i.test(value.trim());
}

function isValidDate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const parsed = new Date(`${value}T00:00:00Z`);
  return Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
}

function significantWords(value: string): Set<string> {
  const stop = new Set([
    'about', 'after', 'also', 'and', 'are', 'but', 'for', 'from', 'have', 'into',
    'must', 'need', 'not', 'only', 'should', 'that', 'the', 'their', 'this', 'with',
    'will', 'would', 'yes', 'no', 'include', 'includes', 'required', 'require',
  ]);
  return new Set(
    value.toLowerCase().match(/[a-z0-9]+/g)?.filter((word) => word.length > 3 && !stop.has(word)) ?? [],
  );
}

function isNegative(value: string): boolean {
  return /\b(?:no|not|never|without|cannot|can't|don't|doesn't|won't|exclude|omit|remove)\b/i.test(value);
}

function findAnswerConflicts(
  question: ClarificationQuestion,
  value: string,
  requirements: ValidatedRequirement[],
  answers: Record<string, ClarificationAnswerState>,
  questions: ClarificationQuestion[],
): string[] {
  const conflicts: string[] = [];
  const answerWords = significantWords(value);
  const answerNegative = isNegative(value);

  for (const index of question.relatedRequirementIndexes) {
    const requirement = requirements[index];
    if (!requirement) continue;
    const reference = `${requirement.summary} ${requirement.evidence ?? ''}`;
    const overlap = [...answerWords].filter((word) => significantWords(reference).has(word));
    const explicitlyContradicts =
      (requirement.status === 'Confirmed' || requirement.sourcePositions.length > 0) &&
      overlap.length > 0 &&
      answerNegative !== isNegative(reference) &&
      !requirement.validationIssues.some((issue) => /conflicts with requirement/i.test(issue));
    const noContradictsConfirmedYesNo =
      question.inputType === 'yes-no' &&
      value.toLowerCase() === 'no' &&
      (requirement.status === 'Confirmed' ||
        (requirement.sourcePositions.length > 0 && !isNegative(reference)));
    if (explicitlyContradicts || noContradictsConfirmedYesNo) {
      conflicts.push(`The answer conflicts with the original statement "${reference.trim()}".`);
    }
  }

  for (const other of questions) {
    if (other.id === question.id || answers[other.id]?.status !== 'answered' || !answers[other.id]?.value) {
      continue;
    }
    const otherWords = significantWords(`${other.prompt} ${other.context}`);
    const overlap = [...answerWords].filter((word) => otherWords.has(word));
    if (overlap.length && answerNegative !== isNegative(answers[other.id]!.value!)) {
      conflicts.push(`The answer may conflict with the earlier response to "${other.prompt}".`);
    }
  }
  return [...new Set(conflicts)].slice(0, 8);
}

function validateAnswer(
  question: ClarificationQuestion,
  value: string,
  requirements: ValidatedRequirement[],
  answers: Record<string, ClarificationAnswerState>,
  questions: ClarificationQuestion[],
): { status: 'answered' | 'needs-follow-up'; followUp: string | null; conflictNotes: string[] } {
  const trimmed = value.trim();
  if (!trimmed) {
    return {
      status: 'needs-follow-up',
      followUp: 'Enter a client-approved answer, or skip this question for now.',
      conflictNotes: [],
    };
  }
  if (question.inputType === 'multiple-choice' && !question.options.includes(trimmed)) {
    return {
      status: 'needs-follow-up',
      followUp: 'Choose one of the listed options, or select “Neither / unsure” and describe what is different.',
      conflictNotes: [],
    };
  }
  if (question.inputType === 'numeric' && (!Number.isFinite(Number(trimmed)) || Number(trimmed) < 0)) {
    return {
      status: 'needs-follow-up',
      followUp: 'Enter a non-negative numeric amount. Include the currency or unit in the notes if needed.',
      conflictNotes: [],
    };
  }
  if (question.inputType === 'date' && !isValidDate(trimmed)) {
    return {
      status: 'needs-follow-up',
      followUp: 'Enter a valid date in YYYY-MM-DD format.',
      conflictNotes: [],
    };
  }
  if (question.inputType === 'yes-no' && !['yes', 'no'].includes(trimmed.toLowerCase())) {
    return {
      status: 'needs-follow-up',
      followUp: 'Answer Yes or No, or add a short explanation in the clarification notes.',
      conflictNotes: [],
    };
  }
  if (question.inputType === 'text' && (trimmed.length < 6 || isUncertainText(trimmed))) {
    return {
      status: 'needs-follow-up',
      followUp: `Please add a specific detail for: ${question.prompt}`,
      conflictNotes: [],
    };
  }
  if (question.id.startsWith('follow-up:')) {
    return { status: 'answered', followUp: null, conflictNotes: [] };
  }
  if (question.id === 'scope-twin-selection' && trimmed === 'Neither / unsure') {
    return {
      status: 'needs-follow-up',
      followUp: 'Describe the intended scope that is different from the listed interpretations.',
      conflictNotes: [],
    };
  }

  const conflictNotes = findAnswerConflicts(question, trimmed, requirements, answers, questions);
  if (conflictNotes.length) {
    return {
      status: 'needs-follow-up',
      followUp: 'Confirm which statement the client wants to keep, and whether the original request should be amended.',
      conflictNotes,
    };
  }
  return { status: 'answered', followUp: null, conflictNotes: [] };
}

function appendHistory(
  history: ClarificationHistoryEntry[],
  questionId: string,
  action: ClarificationHistoryEntry['action'],
  value: string | null,
  timestamp: string,
): ClarificationHistoryEntry[] {
  const last = history[history.length - 1];
  if (last?.questionId === questionId && last.action === action && last.value === value) return history;
  const nextIndex = history.reduce((maximum, entry) => {
    const match = /^clarification-history-(\d+)$/.exec(entry.id);
    return Math.max(maximum, match ? Number(match[1]) : 0);
  }, 0) + 1;
  const next = [...history, {
    id: `clarification-history-${nextIndex}`,
    questionId,
    action,
    value,
    timestamp,
  }];
  return next.slice(-500);
}

function createAnsweredRequirements(
  baseRequirements: ValidatedRequirement[],
  questions: ClarificationQuestion[],
  answers: Record<string, ClarificationAnswerState>,
): ValidatedRequirement[] {
  const updated = baseRequirements.map((requirement) => ({
    ...requirement,
    clarificationEvidence: (requirement.clarificationEvidence ?? []).map((item) => ({ ...item })),
  }));
  for (const question of questions) {
    const state = answers[question.id];
    if (state?.status !== 'answered' || !state.value || !state.answerId || !state.answeredAt) continue;
    if (question.id === 'scope-twin-selection') continue;
    for (const index of question.requirementIndexes) {
      const current = updated[index];
      if (!current) continue;
      const evidence: ClarificationEvidence = {
        answerId: state.answerId,
        questionId: question.id,
        answer: state.value,
        answeredAt: state.answeredAt,
        superseded: false,
      };
      const clarificationEvidence = [
        ...(current.clarificationEvidence ?? []).map((item) => ({
          ...item,
          superseded: item.questionId === question.id,
        })),
        evidence,
      ];
      const summary =
        question.inputType === 'yes-no'
          ? state.value.toLowerCase() === 'no'
            ? `Not required: ${current.summary}`
            : current.summary
          : question.inputType === 'numeric'
            ? `${current.category}: ${state.value}`
            : question.inputType === 'date'
              ? `Delivery date: ${state.value}`
              : question.id === 'scope-twin-selection'
                ? current.summary
                : state.value.slice(0, 240);
      updated[index] = {
        ...current,
        status: 'Confirmed',
        summary,
        reason: `Confirmed by explicit client clarification ${state.answerId}.`,
        clarificationEvidence,
      };
    }
  }
  return updated;
}

export function processClarificationRequest(
  input: ClarificationRequest,
): ClarificationResponse {
  const sourceAnalysis = analysisResponseSchema.parse({
    requirements: input.requirements.map(({ category, status, summary, evidence, reason }) => ({
      category,
      status,
      summary,
      evidence,
      reason,
    })),
    ambiguousTerms: input.ambiguousTerms.map(({ term, evidence, explanation }) => ({
      term,
      evidence,
      explanation,
    })),
  });
  const baseAnalysis = validateAnalysisEvidence(sourceAnalysis, input.source);
  const twins = input.scopeTwins.length > 1
    ? validateScopeTwins(
        rawScopeTwinsSchema.parse(input.scopeTwins),
        baseAnalysis,
        input.source,
      )
    : { scopeTwins: [] as ScopeTwin[], comparison: [], clarificationQuestions: [] };
  const baseGraph = createDependencyGraph(
    input.dependencyGraph.nodes,
    input.dependencyGraph.edges,
    input.source,
    input.dependencyGraph.rejectedDependencies,
  );
  const baseRequirements = baseAnalysis.requirements;
  const generated = generateClarificationQuestions(
    baseRequirements,
    twins.scopeTwins,
    baseGraph,
    input.projectCategoryId,
    input.source,
    baseAnalysis.ambiguousTerms,
  );
  const startingQuestions = addFollowUpQuestions(generated.questions, input.answers);
  const questionsById = new Map(startingQuestions.map((question) => [question.id, question]));
  const answers: Record<string, ClarificationAnswerState> = {};

  for (const question of startingQuestions) {
    const previous = input.answers[question.id];
    if (!previous) continue;
    if (previous.status === 'skipped') {
      answers[question.id] = {
        status: 'skipped',
        value: null,
        answerId: null,
        answeredAt: null,
        followUp: null,
        conflictNotes: [],
      };
      continue;
    }
    if (!previous.value) continue;
    const validation = validateAnswer(
      question,
      previous.value,
      baseRequirements,
      answers,
      startingQuestions,
    );
    const accepted = previous.status === 'answered' && validation.status === 'answered';
    answers[question.id] = {
      status: accepted ? 'answered' : 'needs-follow-up',
      value: previous.value,
      answerId: accepted ? previous.answerId : null,
      answeredAt: accepted ? previous.answeredAt : null,
      followUp: validation.followUp,
      conflictNotes: validation.conflictNotes,
    };
  }

  const history = [...input.history];
  if (input.update) {
    const question = questionsById.get(input.update.questionId);
    if (!question) throw new Error('The clarification question is not valid for this analysis.');
    const timestamp = input.update.timestamp ?? new Date().toISOString();
    const previous = answers[question.id];
    if (input.update.action === 'revisit') {
      history.splice(0, history.length, ...appendHistory(history, question.id, 'revisited', previous?.value ?? null, timestamp));
    } else if (input.update.action === 'skip') {
      answers[question.id] = {
        status: 'skipped',
        value: null,
        answerId: null,
        answeredAt: null,
        followUp: null,
        conflictNotes: [],
      };
      history.splice(0, history.length, ...appendHistory(history, question.id, 'skipped', null, timestamp));
    } else {
      const value = input.update.value ?? '';
      const validation = validateAnswer(
        question,
        value,
        baseRequirements,
        answers,
        startingQuestions,
      );
      if (validation.status === 'answered') {
        const answerId = `clarification-${question.id}-${history.reduce((maximum, entry) => {
          const match = /^clarification-history-(\d+)$/.exec(entry.id);
          return Math.max(maximum, match ? Number(match[1]) : 0);
        }, 0) + 1}`;
        answers[question.id] = {
          status: 'answered',
          value: value.trim(),
          answerId,
          answeredAt: timestamp,
          followUp: null,
          conflictNotes: [],
        };
        history.splice(0, history.length, ...appendHistory(
          history,
          question.id,
          previous?.status === 'answered' ? 'edited' : 'answered',
          value.trim(),
          timestamp,
        ));
      } else {
        answers[question.id] = {
          status: 'needs-follow-up',
          value: value.trim(),
          answerId: null,
          answeredAt: null,
          followUp: validation.followUp,
          conflictNotes: validation.conflictNotes,
        };
        history.splice(0, history.length, ...appendHistory(history, question.id, 'answered', value.trim(), timestamp));
      }
    }
  }

  const questionsWithFollowUps = addFollowUpQuestions(generated.questions, answers);
  const effectiveAnswers: Record<string, string> = {};
  for (const question of questionsWithFollowUps) {
    const state = answers[question.id];
    if (question.resolutionKey && state?.status === 'answered' && state.value) {
      effectiveAnswers[question.resolutionKey] = state.value;
    }
  }
  const answeredRequirements = createAnsweredRequirements(baseRequirements, questionsWithFollowUps, answers);
  const resolvedGraph = applyClarificationAnswers(baseGraph, effectiveAnswers, input.source);
  const riskReadiness = calculateRiskReadiness(
    answeredRequirements,
    input.projectCategoryId,
    resolvedGraph,
    baseAnalysis.ambiguousTerms,
    input.source,
    effectiveAnswers,
  );
  const updatedScopeTwins = twins.scopeTwins.map((twin) => ({
    ...twin,
    clarifiedRequirements: answeredRequirements.flatMap((requirement) =>
      (requirement.clarificationEvidence ?? [])
        .filter((item) => !item.superseded)
        .map((item) => ({
          category: requirement.category,
          summary: requirement.summary,
          answerId: item.answerId,
          questionId: item.questionId,
          answer: item.answer,
          answeredAt: item.answeredAt,
        })),
    ),
  }));
  const questions = questionsWithFollowUps.map((question) => decorateQuestion(question, answers));
  const selectedTwinId = answers['scope-twin-selection']?.status === 'answered'
    ? twins.scopeTwins.find((twin) => twin.title === answers['scope-twin-selection']?.value)?.id ?? null
    : null;

  return clarificationResponseSchema.parse({
    source: input.source,
    requirements: answeredRequirements,
    questions,
    answers,
    effectiveAnswers,
    history,
    scopeTwins: updatedScopeTwins,
    dependencyGraph: resolvedGraph,
    riskReadiness,
    selectedTwinId,
  });
}
