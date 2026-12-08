import { describe, expect, it } from 'vitest';
import {
  analysisResponseSchema,
  validateAnalysisEvidence,
  type AnalysisResponse,
} from './analysis.js';
import {
  applyBriefManualEdits,
  briefGenerationRequestSchema,
  createDeveloperHandoff,
  generateProjectBrief,
  projectBriefSchema,
  serializeBriefJson,
  serializeBriefMarkdown,
  serializeBriefReviewJson,
  serializeBriefText,
  type BriefGenerationRequest,
} from './brief.js';
import { scopeTwinSchema } from './scope-twins.js';
import { generateProjectBriefRequest } from '../server/brief.js';

const source =
  'Build a website for a local bookstore. Customers may order books online. The client will provide book descriptions.';

function createRequest(): BriefGenerationRequest {
  const raw: AnalysisResponse = analysisResponseSchema.parse({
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
        status: 'Missing',
        summary: 'To be confirmed',
        evidence: null,
        reason: 'Technical constraints are not specified.',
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
  const analysis = validateAnalysisEvidence(raw, source);
  return briefGenerationRequestSchema.parse({
    source,
    analysis,
    clarificationHistory: [],
    dependencyGraph: null,
    riskReadiness: null,
    scopeTwins: [],
    selectedTwinId: null,
    projectCategoryId: 'ecommerce',
  });
}

describe('dynamic project brief generation', () => {
  it('validates deterministic backend brief requests before generating', () => {
    expect(generateProjectBriefRequest(createRequest()).sections).toHaveLength(15);
    expect(() => generateProjectBriefRequest({ source: source })).toThrow(
      'Brief request did not match the required schema.',
    );
  });

  it('traces confirmed requirements to exact original request quotations', () => {
    const brief = generateProjectBrief(createRequest(), '2026-12-06T12:00:00.000Z');
    const confirmed = brief.sections.find((section) => section.id === 'confirmed-requirements')!;
    const objective = confirmed.items.find((item) => item.text.startsWith('Objective:'));
    const reference = objective?.references[0];

    expect(objective?.status).toBe('confirmed');
    expect(reference).toMatchObject({
      kind: 'original-request',
      text: 'Build a website',
    });
    expect(source.slice(reference!.sourcePositions[0]!.start, reference!.sourcePositions[0]!.end))
      .toBe(reference!.text);
  });

  it('keeps absent decisions marked To be confirmed and limits checklist to confirmed work', () => {
    const brief = generateProjectBrief(createRequest(), '2026-12-06T12:00:00.000Z');
    const budget = brief.sections.find((section) => section.id === 'budget')!;
    const timeline = brief.sections.find((section) => section.id === 'timeline')!;
    const unresolved = brief.sections.find((section) => section.id === 'unresolved-decisions')!;

    expect(budget.items[0]?.text).toBe('To be confirmed');
    expect(timeline.items[0]?.text).toBe('To be confirmed');
    expect(unresolved.items.some((item) => item.text.includes('To be confirmed'))).toBe(true);
    expect(brief.deliverables).toHaveLength(0);
    expect(brief.sections.find((section) => section.id === 'deliverables')?.items
      .every((item) => item.status !== 'hypothetical')).toBe(true);
  });

  it('does not promote a confirmed label whose supporting quote is absent from the source', () => {
    const input = createRequest();
    const featureIndex = input.analysis.requirements.findIndex((requirement) => requirement.category === 'Feature');
    input.analysis.requirements[featureIndex] = {
      ...input.analysis.requirements[featureIndex]!,
      status: 'Confirmed',
      summary: 'Free delivery',
      evidence: 'free delivery',
    };
    const brief = generateProjectBrief(input, '2026-12-06T12:00:00.000Z');

    expect(brief.sections.find((section) => section.id === 'confirmed-requirements')?.items
      .some((item) => item.text.includes('Free delivery'))).toBe(false);
    expect(brief.sections.find((section) => section.id === 'unresolved-decisions')?.items
      .some((item) => item.text.includes('Free delivery'))).toBe(true);
  });

  it('keeps Scope Twin assumptions hypothetical and outside confirmed requirements', () => {
    const input = createRequest();
    const twin = scopeTwinSchema.parse({
      id: 'twin-1',
      title: 'Bookstore checkout',
      description: 'A possible bookstore checkout scope.',
      rationale: 'The wording mentions customers ordering books online.',
      sourceEvidence: 'order books online',
      sourceEvidencePositions: [{
        start: source.indexOf('order books online'),
        end: source.indexOf('order books online') + 'order books online'.length,
      }],
      proposedFeatures: ['Checkout'],
      assumptions: ['The store has an approved payment provider.'],
      unresolvedDecisions: ['Which payment methods are supported?'],
      dependencies: [],
      relativeComplexity: 'Moderate',
      potentialRisks: ['Payment requirements are not stated.'],
      preservedRequirements: [],
      comparison: {
        twinId: 'twin-1',
        title: 'Bookstore checkout',
        proposedFeatures: ['Checkout'],
        uniqueFeatures: ['Checkout'],
        sharedFeatures: [],
        relativeComplexity: 'Moderate',
        scopeDifference: 'Adds a hypothetical checkout flow.',
      },
    });
    const brief = generateProjectBrief({ ...input, scopeTwins: [twin] }, '2026-12-06T12:00:00.000Z');
    const assumptions = brief.sections.find((section) => section.id === 'assumptions')!;

    expect(assumptions.items[0]?.status).toBe('hypothetical');
    expect(assumptions.items[0]?.text).toContain('not client-approved');
    expect(brief.sections.find((section) => section.id === 'confirmed-requirements')?.items
      .some((item) => item.text.includes('payment provider'))).toBe(false);
    expect(brief.deliverables.some((item) => item.text.includes('Checkout'))).toBe(false);
  });

  it('accepts traceable clarification answers as separate evidence', () => {
    const input = createRequest();
    const budget = input.analysis.requirements.find((requirement) => requirement.category === 'Budget')!;
    budget.status = 'Confirmed';
    budget.summary = 'Budget: 1200';
    budget.reason = 'Confirmed by explicit client clarification.';
    input.analysis.requirements[input.analysis.requirements.indexOf(budget)] = {
      ...budget,
      evidenceStatus: 'Needs Review',
      sourcePositions: [],
      validationIssues: [],
      clarificationEvidence: [{
        answerId: 'clarification-budget-1',
        questionId: 'readiness-budget',
        answer: '1200',
        answeredAt: '2026-12-06T12:00:00.000Z',
        superseded: false,
      }],
    };
    input.clarificationHistory = [{
      id: 'clarification-history-1',
      questionId: 'readiness-budget',
      action: 'answered',
      value: '1200',
      timestamp: '2026-12-06T12:00:00.000Z',
    }];
    const brief = generateProjectBrief(input, '2026-12-06T12:00:00.000Z');
    const budgetItem = brief.sections.find((section) => section.id === 'budget')!.items[0]!;

    expect(budgetItem.status).toBe('confirmed');
    expect(budgetItem.references).toEqual([expect.objectContaining({
      kind: 'client-clarification',
      answerId: 'clarification-budget-1',
      text: '1200',
    })]);
  });

  it('preserves manual wording and flags changes from regenerated source data', () => {
    const original = generateProjectBrief(createRequest(), '2026-12-06T12:00:00.000Z');
    const objectiveSection = original.sections.find((section) => section.id === 'confirmed-requirements')!;
    const objective = objectiveSection.items[0]!;
    const edit = {
      itemId: objective.id,
      sectionId: objectiveSection.id,
      baseText: objective.text,
      text: 'Reviewer wording for the confirmed objective.',
      baseStatus: objective.status,
      references: objective.references,
      updatedAt: '2026-12-06T12:01:00.000Z',
    };
    const edited = applyBriefManualEdits(original, [edit]);
    const changedGeneration = projectBriefSchema.parse({
      ...original,
      sections: original.sections.map((section) => section.id === objectiveSection.id
        ? {
          ...section,
          items: section.items.map((item) => item.id === objective.id
            ? { ...item, text: 'Objective: Create a bookstore website' }
            : item),
        }
        : section),
    });
    const reconciled = applyBriefManualEdits(changedGeneration, [edit]);
    const reconciledObjective = reconciled.sections
      .find((section) => section.id === objectiveSection.id)!.items[0]!;

    expect(edited.sections.find((section) => section.id === objectiveSection.id)?.items[0])
      .toMatchObject({ status: 'manual-edit', text: edit.text, sourceStatus: 'confirmed' });
    expect(reconciledObjective).toMatchObject({
      status: 'manual-edit',
      text: edit.text,
      conflict: true,
    });
    expect(reconciledObjective.references).toEqual(objective.references);
  });

  it('keeps checklist edits separate from client-confirmed deliverable evidence', () => {
    const input = createRequest();
    input.source += ' Include a book catalogue.';
    const deliverableIndex = input.analysis.requirements.findIndex((requirement) => requirement.category === 'Deliverable');
    input.analysis.requirements[deliverableIndex] = {
      ...input.analysis.requirements[deliverableIndex]!,
      status: 'Confirmed',
      summary: 'Book catalogue',
      evidence: 'book catalogue',
    };
    const generated = generateProjectBrief(input, '2026-12-06T12:00:00.000Z');
    const deliverable = generated.sections.find((section) => section.id === 'deliverables')!.items[0]!;
    const edited = applyBriefManualEdits(generated, [{
      itemId: deliverable.id,
      sectionId: 'deliverables',
      baseText: deliverable.text,
      text: 'Reviewer task: prepare the book catalogue.',
      baseStatus: deliverable.status,
      references: deliverable.references,
      updatedAt: '2026-12-06T12:01:00.000Z',
    }]);

    expect(edited.deliverables[0]).toMatchObject({
      status: 'manual-edit',
      sourceStatus: 'confirmed',
      text: 'Reviewer task: prepare the book catalogue.',
    });
    expect(edited.deliverables[0]?.references).toEqual(deliverable.references);
  });

  it('exports valid JSON, Markdown, plain text, and a safe developer handoff prompt', () => {
    const brief = generateProjectBrief(createRequest(), '2026-12-06T12:00:00.000Z');
    const json = serializeBriefJson(brief);
    const handoff = createDeveloperHandoff(brief, []);

    expect(projectBriefSchema.parse(JSON.parse(json)).sections).toHaveLength(15);
    expect(serializeBriefMarkdown(brief)).toContain('## Unresolved decisions');
    expect(serializeBriefText(brief)).toContain('To be confirmed');
    const reviewJson = serializeBriefReviewJson({
      brief,
      manualEdits: [],
      manualEditHistory: [],
      checkedDeliverableIds: [],
      approvedAt: null,
      blockersAcknowledged: false,
    });
    expect(JSON.parse(reviewJson)).toMatchObject({
      brief: { title: 'ScopeTwin Project Brief' },
      approval: { approvedAt: null, blockersAcknowledged: false },
    });
    expect(handoff.developerPrompt).toContain('Do not implement hypothetical assumptions');
    expect(handoff.developerPrompt).toContain('do not generate or deploy the customer application');
  });
});
