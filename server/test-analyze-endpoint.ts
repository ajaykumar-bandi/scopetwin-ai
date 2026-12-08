import 'dotenv/config';
import {
  parseGroundedAnalysis,
  validatedAnalysisResponseSchema,
} from '../shared/analysis.js';
import { domainKnowledgeResultSchema } from '../shared/knowledge.js';
import { dependencyGraphSchema } from '../shared/dependency-graph.js';
import { riskReadinessResultSchema } from '../shared/risk-readiness.js';
import { clarificationResponseSchema } from '../shared/clarification.js';
import { rawScopeTwinsSchema, validateScopeTwins } from '../shared/scope-twins.js';

const apiBaseUrl = process.env.API_BASE_URL || 'http://localhost:3001';
const request =
  'Build a modern website for a local bookstore. Customers need to browse books and buy them online. Deliver the first version ASAP within an affordable budget. The client supplies book descriptions.';

async function main(): Promise<void> {
  const response = await fetch(`${apiBaseUrl}/api/analyze`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ request }),
  });
  const body = await response.text();

  if (!response.ok) {
    throw new Error(`Analyze endpoint returned HTTP ${response.status}: ${body}`);
  }

  const parsedBody: unknown = JSON.parse(body);
  const validatedResponse = validatedAnalysisResponseSchema.safeParse(parsedBody);
  if (!validatedResponse.success) {
    throw new Error('Analyze endpoint did not return validated evidence metadata.');
  }
  const domainKnowledge =
    typeof parsedBody === 'object' &&
    parsedBody !== null &&
    'domainKnowledge' in parsedBody
      ? domainKnowledgeResultSchema.safeParse(parsedBody.domainKnowledge)
      : undefined;
  if (!domainKnowledge?.success) {
    throw new Error('Analyze endpoint did not return domain knowledge.');
  }
  if (
    domainKnowledge.data.categoryId !== 'general-websites' ||
    domainKnowledge.data.retrievedEntries.length === 0 ||
    domainKnowledge.data.clarificationQuestions.length === 0
  ) {
    throw new Error('Analyze endpoint did not retrieve the expected general website guidance.');
  }
  const rawTwinsValue =
    typeof parsedBody === 'object' &&
    parsedBody !== null &&
    'scopeTwins' in parsedBody
      ? rawScopeTwinsSchema.safeParse(parsedBody.scopeTwins)
      : undefined;
  if (!rawTwinsValue?.success) {
    throw new Error('Analyze endpoint did not return valid Scope Twins.');
  }
  const scopeTwinResult = validateScopeTwins(
    rawTwinsValue.data,
    validatedResponse.data,
    request,
    domainKnowledge.data,
  );
  const graph =
    typeof parsedBody === 'object' &&
    parsedBody !== null &&
    'dependencyGraph' in parsedBody
      ? dependencyGraphSchema.safeParse(parsedBody.dependencyGraph)
      : undefined;
  if (!graph?.success || graph.data.nodes.length < validatedResponse.data.requirements.length) {
    throw new Error('Analyze endpoint did not return a valid requirement dependency graph.');
  }
  if (
    graph.data.edges.some(
      (edge) =>
        !graph.data.nodes.some((node) => node.id === edge.from) ||
        !graph.data.nodes.some((node) => node.id === edge.to) ||
        edge.from === edge.to,
    )
  ) {
    throw new Error('Analyze endpoint returned an invalid dependency edge.');
  }
  if (graph.data.edges.some((edge) => edge.status === 'confirmed' && !request.includes(edge.sourceEvidence ?? ''))) {
    throw new Error('A confirmed dependency edge was not grounded in the customer request.');
  }
  const readiness =
  typeof parsedBody === 'object' &&
  parsedBody !== null &&
  'riskReadiness' in parsedBody
    ? riskReadinessResultSchema.safeParse(parsedBody.riskReadiness)
    : undefined;
  if (
  !readiness?.success ||
  readiness.data.projectCategoryId !== domainKnowledge.data.categoryId ||
  readiness.data.overallScore < 0 ||
  readiness.data.overallScore > 100
  ) {
  throw new Error('Analyze endpoint did not return valid category-based readiness results.');
  }
  const confirmedRequirements = validatedResponse.data.requirements.filter(
    (requirement) => requirement.status === 'Confirmed' && requirement.evidenceStatus === 'Verified Quote',
  );
  if (
    scopeTwinResult.scopeTwins.length < 2 ||
    scopeTwinResult.scopeTwins.some(
      (twin) => twin.preservedRequirements.length !== confirmedRequirements.length,
    ) ||
    scopeTwinResult.comparison.length !== scopeTwinResult.scopeTwins.length ||
    scopeTwinResult.clarificationQuestions.length === 0
  ) {
    throw new Error('Scope Twins did not preserve confirmed requirements or comparison details.');
  }

  const analysis = parseGroundedAnalysis(body, request);
  for (const [index, requirement] of validatedResponse.data.requirements.entries()) {
    if (requirement.status === 'Confirmed' && requirement.evidenceStatus !== 'Verified Quote') {
      throw new Error(`Confirmed requirement ${index + 1} has not passed evidence validation.`);
    }
    if (requirement.evidenceStatus === 'Unsupported' && requirement.status === 'Confirmed') {
      throw new Error(`Unsupported requirement ${index + 1} remained Confirmed.`);
    }
    if (requirement.status === 'Missing' && requirement.summary !== 'To be confirmed') {
      throw new Error(`Missing requirement ${index + 1} lacks the unresolved marker.`);
    }
    for (const position of requirement.sourcePositions) {
      if (
        !requirement.evidence ||
        request.slice(position.start, position.end) !== requirement.evidence
      ) {
        throw new Error(`Requirement ${index + 1} has an invalid source position.`);
      }
    }
  }

  const terms = new Set(analysis.ambiguousTerms.map(({ term }) => term.toLowerCase()));
  for (const term of ['modern', 'asap', 'affordable']) {
    if (!terms.has(term)) {
      throw new Error(`Analyze endpoint did not identify ambiguous wording: ${term}.`);
    }
  }

  const clarificationResponse = await fetch(`${apiBaseUrl}/api/clarify`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      source: request,
      requirements: validatedResponse.data.requirements,
      ambiguousTerms: validatedResponse.data.ambiguousTerms,
      scopeTwins: scopeTwinResult.scopeTwins,
      dependencyGraph: graph.data,
      projectCategoryId: domainKnowledge.data.categoryId,
      answers: {},
      history: [],
    }),
  });
  if (!clarificationResponse.ok) {
    throw new Error(`Clarify endpoint returned HTTP ${clarificationResponse.status}.`);
  }
  const rawClarification: unknown = await clarificationResponse.json();
  const clarification = clarificationResponseSchema.safeParse(rawClarification);
  if (!clarification.success || clarification.data.questions.length === 0) {
    throw new Error('Clarify endpoint did not return validated client questions.');
  }
  const budgetQuestion = clarification.data.questions.find((item) => item.resolutionKey === 'budget');
  if (!budgetQuestion) {
    throw new Error('Clarify endpoint did not prioritize the unresolved budget decision.');
  }
  const answerResponse = await fetch(`${apiBaseUrl}/api/clarify`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      source: request,
      requirements: validatedResponse.data.requirements,
      ambiguousTerms: validatedResponse.data.ambiguousTerms,
      scopeTwins: scopeTwinResult.scopeTwins,
      dependencyGraph: graph.data,
      projectCategoryId: domainKnowledge.data.categoryId,
      answers: clarification.data.answers,
      history: clarification.data.history,
      update: {
        questionId: budgetQuestion.id,
        action: 'answer',
        value: '1500',
      },
    }),
  });
  if (!answerResponse.ok) {
    throw new Error(`Clarify answer returned HTTP ${answerResponse.status}.`);
  }
  const rawAnswer: unknown = await answerResponse.json();
  const updatedClarification = clarificationResponseSchema.safeParse(rawAnswer);
  const clarifiedBudget = updatedClarification.success
    ? updatedClarification.data.requirements.find((requirement) => requirement.category === 'Budget')
    : undefined;
  if (
    !updatedClarification.success ||
    updatedClarification.data.questions.find((item) => item.id === budgetQuestion.id)?.status !== 'answered' ||
    clarifiedBudget?.status !== 'Confirmed' ||
    !clarifiedBudget.clarificationEvidence?.some((item) => item.answer === '1500')
  ) {
    throw new Error('Clarify endpoint did not validate and link the explicit client answer.');
  }

  console.log('ANALYZE_AND_CLARIFY_ENDPOINTS_OK');
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : 'Analyze endpoint validation failed.');
  process.exitCode = 1;
});
