import { performance } from 'node:perf_hooks';
import {
  requirementCategories,
  type AnalysisRequirement,
} from '../shared/analysis.js';
import { buildRequirementDependencyGraph } from '../shared/dependency-graph.js';
import { retrieveProjectKnowledge } from '../server/knowledge.js';
import { calculateRiskReadiness } from '../shared/risk-readiness.js';
import { validateLocalAnalysis } from '../src/local-analysis.js';

const source =
  'Build an online store with a product catalog, shopping cart, and checkout. Customers should pay online.';
const candidates: AnalysisRequirement[] = requirementCategories.map((category) => ({
  category,
  status: category === 'Objective' || category === 'Feature' ? 'Confirmed' : 'Missing',
  summary: category === 'Objective' ? 'Online store' : category === 'Feature' ? 'Cart and checkout' : 'To be confirmed',
  evidence: category === 'Objective' ? 'online store' : category === 'Feature' ? 'shopping cart, and checkout' : null,
  reason: category === 'Objective' || category === 'Feature' ? 'Explicitly stated.' : 'Not stated in the request.',
}));
const ambiguousTerms = [{
  term: 'online',
  evidence: 'pay online',
  explanation: 'Payment provider and payment methods are unspecified.',
}];
const analysis = validateLocalAnalysis(candidates, ambiguousTerms, source);
const knowledge = retrieveProjectKnowledge(source);
const graph = buildRequirementDependencyGraph(analysis, [], source);

function measure(name: string, operation: () => unknown, iterations = 1000) {
  for (let index = 0; index < 50; index += 1) operation();
  const samples: number[] = [];
  for (let index = 0; index < iterations; index += 1) {
    const start = performance.now();
    operation();
    samples.push(performance.now() - start);
  }
  samples.sort((left, right) => left - right);
  const mean = samples.reduce((sum, sample) => sum + sample, 0) / samples.length;
  return {
    engine: name,
    iterations,
    meanMs: Number(mean.toFixed(5)),
    p50Ms: Number(samples[Math.floor(samples.length * 0.5)]?.toFixed(5) ?? 0),
    p95Ms: Number(samples[Math.floor(samples.length * 0.95)]?.toFixed(5) ?? 0),
  };
}

const results = [
  measure('knowledge-retrieval', () => retrieveProjectKnowledge(source)),
  measure('dependency-graph', () => buildRequirementDependencyGraph(analysis, [], source)),
  measure('risk-readiness', () =>
    calculateRiskReadiness(
      analysis.requirements,
      knowledge.categoryId,
      graph,
      analysis.ambiguousTerms,
      source,
    )),
  measure('deterministic-pipeline', () => {
    const retrieved = retrieveProjectKnowledge(source);
    const resolvedGraph = buildRequirementDependencyGraph(analysis, [], source);
    return calculateRiskReadiness(
      analysis.requirements,
      retrieved.categoryId,
      resolvedGraph,
      analysis.ambiguousTerms,
      source,
    );
  }),
];

console.log(JSON.stringify({
  fixture: 'fixed e-commerce request; no Gemini calls',
  knowledgeEntries: knowledge.retrievedEntries.length,
  promptContextCharacters: knowledge.retrievedEntries.reduce((total, entry) => total + entry.text.length, 0),
  results,
}, null, 2));
