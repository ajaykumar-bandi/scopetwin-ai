import { describe, expect, it } from 'vitest';
import {
  analysisResponseSchema,
  validateAnalysisEvidence,
  type AnalysisResponse,
} from './analysis.js';
import {
  buildRequirementDependencyGraph,
} from './dependency-graph.js';
import {
  clarificationRequestSchema,
  processClarificationRequest,
  type ClarificationRequest,
} from './clarification.js';
import { clarifyProjectRequest } from '../server/clarify.js';
import { validateScopeTwins, type RawScopeTwin } from './scope-twins.js';

const source =
  'Build a website for a local bookstore. Customers may order books online. The site may need a security control. The client will provide book descriptions.';

function createRequest(): ClarificationRequest {
  const rawAnalysis: AnalysisResponse = analysisResponseSchema.parse({
    requirements: [
      {
        category: 'Objective',
        status: 'Confirmed',
        summary: 'Build a website',
        evidence: 'Build a website',
        reason: 'The request explicitly asks for a website.',
      },
      {
        category: 'Feature',
        status: 'Unclear',
        summary: 'Order books online',
        evidence: 'order books online',
        reason: 'The ordering workflow needs a client decision.',
      },
      {
        category: 'Deliverable',
        status: 'Missing',
        summary: 'To be confirmed',
        evidence: null,
        reason: 'Pages and deliverables are not specified.',
      },
      {
        category: 'Constraint',
        status: 'Unclear',
        summary: 'Security control',
        evidence: 'security control',
        reason: 'The required control is not specified.',
      },
      {
        category: 'Budget',
        status: 'Missing',
        summary: 'To be confirmed',
        evidence: null,
        reason: 'No budget amount is stated.',
      },
      {
        category: 'Deadline',
        status: 'Missing',
        summary: 'To be confirmed',
        evidence: null,
        reason: 'No delivery date is stated.',
      },
      {
        category: 'Responsibility',
        status: 'Confirmed',
        summary: 'Client will provide book descriptions',
        evidence: 'client will provide book descriptions',
        reason: 'The request assigns the content responsibility to the client.',
      },
    ],
    ambiguousTerms: [],
  });
  const analysis = validateAnalysisEvidence(rawAnalysis, source);
  const rawTwins: RawScopeTwin[] = [
    {
      title: 'Book catalogue',
      description: 'A browsable catalogue for the bookstore.',
      rationale: 'A bookstore website can focus on book discovery.',
      sourceEvidence: 'website for a local bookstore',
      proposedFeatures: ['Book catalogue', 'Search books'],
      assumptions: ['The store provides book metadata.'],
      unresolvedDecisions: ['Which categories should be displayed?'],
      dependencies: [],
      relativeComplexity: 'Low',
      potentialRisks: ['The catalogue can be incomplete.'],
    },
    {
      title: 'Online ordering',
      description: 'A website that lets customers place online orders.',
      rationale: 'The wording mentions that customers may order online.',
      sourceEvidence: 'order books online',
      proposedFeatures: ['Order form', 'Order status'],
      assumptions: ['The client approves the order workflow.'],
      unresolvedDecisions: ['How should an order be fulfilled?'],
      dependencies: [],
      relativeComplexity: 'Moderate',
      potentialRisks: ['Fulfilment rules are not stated.'],
    },
  ];
  const twins = validateScopeTwins(rawTwins, analysis, source);
  const graph = buildRequirementDependencyGraph(analysis, twins.scopeTwins, source);
  return clarificationRequestSchema.parse({
    source,
    requirements: analysis.requirements,
    ambiguousTerms: analysis.ambiguousTerms,
    scopeTwins: twins.scopeTwins,
    dependencyGraph: graph,
    projectCategoryId: 'ecommerce',
    answers: {},
    history: [],
  });
}

function apply(
  input: ClarificationRequest,
  questionId: string,
  value: string,
  timestamp = '2026-12-06T10:00:00.000Z',
) {
  return processClarificationRequest({
    ...input,
    update: { questionId, action: 'answer', value, timestamp },
  });
}

describe('client clarification engine', () => {
  it('creates deduplicated questions with suitable input types and risk priorities', () => {
    const input = createRequest();
    const result = processClarificationRequest(input);
    const byId = new Map(result.questions.map((question) => [question.id, question]));

    expect(byId.get('readiness-budget')?.inputType).toBe('numeric');
    expect(byId.get('readiness-timeline')?.inputType).toBe('date');
    expect(byId.get('readiness-technicalConstraints')?.inputType).toBe('yes-no');
    expect(byId.get('scope-twin-selection')?.inputType).toBe('multiple-choice');
    expect(new Set(result.questions.map((question) => question.prompt.toLowerCase())).size)
      .toBe(result.questions.length);
    expect(result.questions.every((question) => ['Critical', 'High', 'Medium', 'Low'].includes(question.priority)))
      .toBe(true);
  });

  it('accepts a validated API payload and rejects a tampered original request', () => {
    const request = createRequest();
    const response = clarifyProjectRequest(request);
    expect(response.source).toBe(source);
    expect(response.questions.length).toBeGreaterThan(0);

    expect(() => clarifyProjectRequest({ ...request, source: 'Changed request text.' }))
      .toThrow();
  });

  it('validates numeric answers, links them as client evidence, and recalculates dependent engines', () => {
    const input = createRequest();
    const initial = processClarificationRequest(input);
    const updated = apply(input, 'readiness-budget', '1200');
    const budget = updated.requirements.find((requirement) => requirement.category === 'Budget');
    const budgetQuestion = updated.questions.find((question) => question.id === 'readiness-budget');

    expect(budget).toMatchObject({
      status: 'Confirmed',
      summary: 'Budget: 1200',
      evidence: null,
      clarificationEvidence: [{
        questionId: 'readiness-budget',
        answer: '1200',
        superseded: false,
      }],
    });
    expect(updated.effectiveAnswers.budget).toBe('1200');
    expect(updated.source).toBe(source);
    expect(updated.requirements[0]).toMatchObject({
      status: 'Confirmed',
      summary: 'Build a website',
      evidence: 'Build a website',
    });
    expect(updated.riskReadiness.overallScore).toBeGreaterThan(initial.riskReadiness.overallScore);
    expect(updated.dependencyGraph.decisionImpacts.some((impact) => impact.resolved)).toBe(true);
    expect(updated.scopeTwins[0]?.clarifiedRequirements?.[0]).toMatchObject({
      category: 'Budget',
      answer: '1200',
    });
    expect(budgetQuestion?.status).toBe('answered');
  });

  it('does not confirm skipped answers and preserves the skip history', () => {
    const input = createRequest();
    const result = processClarificationRequest({
      ...input,
      update: {
        questionId: 'readiness-budget',
        action: 'skip',
        timestamp: '2026-12-06T10:01:00.000Z',
      },
    });

    expect(result.questions.find((question) => question.id === 'readiness-budget')?.status).toBe('skipped');
    expect(result.requirements.find((requirement) => requirement.category === 'Budget')?.status).toBe('Missing');
    expect(result.effectiveAnswers.budget).toBeUndefined();
    expect(result.history.at(-1)).toMatchObject({ action: 'skipped', value: null });
  });

  it('generates follow-ups for insufficient answers and conflicts instead of confirming them', () => {
    const input = createRequest();
    const shortAnswer = apply(input, 'readiness-coreFunctionality', 'TBD');
    const incomplete = shortAnswer.questions.find((question) => question.id === 'readiness-coreFunctionality');
    expect(incomplete?.status).toBe('needs-follow-up');
    expect(incomplete?.followUp).toContain('specific detail');
    expect(shortAnswer.requirements.find((requirement) => requirement.category === 'Feature')?.status).toBe('Unclear');

    const conflict = apply(input, 'readiness-technicalConstraints', 'No');
    const securityQuestion = conflict.questions.find((question) => question.id === 'readiness-technicalConstraints');
    expect(securityQuestion?.status).toBe('needs-follow-up');
    expect(securityQuestion?.conflictNotes[0]).toContain('original statement');
    expect(conflict.requirements.find((requirement) => requirement.category === 'Constraint')?.status).toBe('Unclear');

    const invalidDate = apply(input, 'readiness-timeline', '2026-02-30');
    expect(invalidDate.questions.find((question) => question.id === 'readiness-timeline'))
      .toMatchObject({
        status: 'needs-follow-up',
        followUp: 'Enter a valid date in YYYY-MM-DD format.',
      });

    const insufficientChoice = apply(input, 'scope-twin-selection', 'Neither / unsure');
    expect(insufficientChoice.questions.find((question) => question.id === 'scope-twin-selection'))
      .toMatchObject({ status: 'needs-follow-up' });
    expect(insufficientChoice.questions.find((question) => question.id === 'follow-up:scope-twin-selection'))
      .toMatchObject({ inputType: 'text', status: 'pending' });
  });

  it('accepts a follow-up clarification without treating the selected interpretation as confirmed', () => {
    const input = createRequest();
    const initial = apply(input, 'scope-twin-selection', 'Neither / unsure');
    const followUp = processClarificationRequest({
      ...input,
      answers: initial.answers,
      history: initial.history,
      update: {
        questionId: 'follow-up:scope-twin-selection',
        action: 'answer',
        value: 'Include a book catalogue and online checkout for the local store.',
        timestamp: '2026-12-06T10:01:00.000Z',
      },
    });

    expect(followUp.questions.find((question) => question.id === 'follow-up:scope-twin-selection'))
      .toMatchObject({ status: 'answered' });
    expect(followUp.selectedTwinId).toBeNull();
    expect(followUp.requirements.find((requirement) => requirement.category === 'Deliverable'))
      .toMatchObject({
        status: 'Confirmed',
        summary: 'Include a book catalogue and online checkout for the local store.',
        clarificationEvidence: [{
          questionId: 'follow-up:scope-twin-selection',
          answer: 'Include a book catalogue and online checkout for the local store.',
        }],
      });
  });

  it('lets a client follow-up explicitly resolve an answer conflict', () => {
    const input = createRequest();
    const initial = apply(input, 'readiness-technicalConstraints', 'No');
    const followUpId = 'follow-up:readiness-technicalConstraints';
    expect(initial.questions.find((question) => question.id === followUpId)?.status).toBe('pending');
    const resolved = processClarificationRequest({
      ...input,
      answers: initial.answers,
      history: initial.history,
      update: {
        questionId: followUpId,
        action: 'answer',
        value: 'The client explicitly requests that no security control be included.',
        timestamp: '2026-12-06T10:01:00.000Z',
      },
    });

    expect(resolved.questions.find((question) => question.id === followUpId)?.status).toBe('answered');
    expect(resolved.requirements.find((requirement) => requirement.category === 'Constraint'))
      .toMatchObject({
        status: 'Confirmed',
        summary: 'The client explicitly requests that no security control be included.',
        clarificationEvidence: [{
          questionId: followUpId,
          answer: 'The client explicitly requests that no security control be included.',
        }],
      });
  });

  it('records a selected interpretation without confirming its hypothetical features', () => {
    const input = createRequest();
    const firstTwin = input.scopeTwins[0]!;
    const result = apply(input, 'scope-twin-selection', firstTwin.title);

    expect(result.selectedTwinId).toBe(firstTwin.id);
    expect(result.requirements.find((requirement) => requirement.category === 'Feature')?.status).toBe('Unclear');
    expect(result.scopeTwins[0]?.proposedFeatures).toEqual(firstTwin.proposedFeatures);
    expect(result.scopeTwins[0]?.clarifiedRequirements).toEqual([]);
  });

  it('supports edits and revisits while retaining prior clarification history', () => {
    const input = createRequest();
    const first = apply(input, 'readiness-budget', '1200');
    const edited = processClarificationRequest({
      ...input,
      answers: first.answers,
      history: first.history,
      update: {
        questionId: 'readiness-budget',
        action: 'answer',
        value: '1500',
        timestamp: '2026-12-06T10:02:00.000Z',
      },
    });

    expect(edited.history).toHaveLength(2);
    expect(edited.history[1]).toMatchObject({ action: 'edited', value: '1500' });
    expect(edited.requirements.find((requirement) => requirement.category === 'Budget')?.summary)
      .toBe('Budget: 1500');
    expect(edited.answers['readiness-budget']?.answerId).not.toBe(
      first.answers['readiness-budget']?.answerId,
    );
    const revisited = processClarificationRequest({
      ...input,
      answers: edited.answers,
      history: edited.history,
      update: {
        questionId: 'readiness-budget',
        action: 'revisit',
        timestamp: '2026-12-06T10:03:00.000Z',
      },
    });
    expect(revisited.history.at(-1)).toMatchObject({ action: 'revisited', value: '1500' });
    expect(revisited.questions.find((question) => question.id === 'readiness-budget')?.status)
      .toBe('answered');
  });
});
