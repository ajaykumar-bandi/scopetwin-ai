import {
  analysisResponseSchema,
  requirementCategories,
  validateAnalysisEvidence,
  type AnalysisRequirement,
  type ValidatedAnalysisResponse,
} from '../shared/analysis';

type AmbiguousTerm = {
  term: string;
  evidence: string;
  explanation: string;
};

export function validateLocalAnalysis(
  candidates: AnalysisRequirement[],
  ambiguousTerms: AmbiguousTerm[],
  source: string,
): ValidatedAnalysisResponse {
  const requirements = candidates.map((requirement) => (
    requirement.status === 'Missing'
      ? { ...requirement, summary: 'To be confirmed', evidence: null }
      : requirement
  ));
  for (const category of requirementCategories) {
    if (requirements.some((requirement) => requirement.category === category)) continue;
    requirements.push({
      category,
      status: 'Missing',
      summary: 'To be confirmed',
      evidence: null,
      reason: 'This category is not stated in the request.',
    });
  }
  const parsed = analysisResponseSchema.parse({ requirements, ambiguousTerms });
  return validateAnalysisEvidence(parsed, source);
}
