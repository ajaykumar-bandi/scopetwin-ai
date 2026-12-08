import { describe, expect, it } from 'vitest';
import {
  calculateRiskReadiness,
  recalculateRiskReadiness,
  riskReadinessWeights,
  simulateRiskReadiness,
  type ReadinessRequirement,
} from './risk-readiness.js';
import { createDependencyGraph, type DependencyGraphNode } from './dependency-graph.js';
import { requirementCategories } from './analysis.js';

function missingRequirements(): ReadinessRequirement[] {
  return requirementCategories.map((category) => ({
    category,
    status: 'Missing',
    summary: 'To be confirmed',
    evidence: null,
    reason: 'Not stated in the customer request.',
  }));
}

function graphWithBudgetImpact() {
  const nodes: DependencyGraphNode[] = [
    {
      id: 'decision-budget',
      kind: 'decision',
      label: 'Confirm budget',
      status: 'missing',
      requirementCategory: 'Budget',
      resolutionKey: 'budget',
    },
    ...['objective', 'feature', 'deliverable'].map((id) => ({
      id,
      kind: 'requirement' as const,
      label: id,
      status: 'confirmed' as const,
    })),
  ];
  return createDependencyGraph(
    nodes,
    nodes.slice(1).map((node) => ({
      from: 'decision-budget',
      to: node.id,
      status: 'hypothetical' as const,
      label: 'Potential budget impact',
    })),
  );
}

describe('risk and readiness scoring', () => {
  it('uses deterministic status points and the general-project weighted formula', () => {
    const requirements = missingRequirements();
    requirements[0] = {
      category: 'Objective',
      status: 'Confirmed',
      summary: 'Build a shop',
      evidence: 'Build a shop',
      reason: 'Explicit customer wording.',
    };
    requirements[1] = {
      category: 'Feature',
      status: 'Unclear',
      summary: 'Online ordering',
      evidence: 'online ordering',
      reason: 'Ordering workflow is underspecified.',
    };

    const result = calculateRiskReadiness(requirements, 'general-websites', null, [], '');
    expect(result.overallScore).toBe(20);
    expect(result.dimensions.find((item) => item.id === 'objective')).toMatchObject({
      weight: 10,
      status: 'Confirmed',
      score: 100,
    });
    expect(result.dimensions.find((item) => item.id === 'coreFunctionality')).toMatchObject({
      weight: 20,
      status: 'Unclear',
      score: 50,
    });
    expect(result.readinessLabel).toBe('Very low completeness');
  });

  it('scores missing information as zero and explains the recommended clarification', () => {
    const result = calculateRiskReadiness(missingRequirements(), 'general-websites', null, [], '');
    const budget = result.dimensions.find((item) => item.id === 'budget');
    const budgetRisk = result.risks.find((risk) => risk.dimensionId === 'budget');

    expect(budget).toMatchObject({ status: 'Missing', score: 0 });
    expect(budgetRisk).toMatchObject({
      level: 'High',
      recommendedResolution: expect.stringContaining('confirm budget'),
    });
    expect(result.clarificationQuestions[0]?.priorityScore).toBeGreaterThan(0);
  });

  it('excludes only explicitly non-applicable decisions and renormalizes active weights', () => {
    const result = calculateRiskReadiness(
      missingRequirements(),
      'general-websites',
      null,
      [],
      'The client states that budget is not applicable.',
    );
    const budget = result.dimensions.find((item) => item.id === 'budget');

    expect(budget).toMatchObject({ status: 'Not applicable', applicable: false, weight: 0 });
    expect(result.notApplicableCount).toBe(1);
    expect(result.effectiveWeight).toBe(90);
  });

  it('uses project-category weights and keeps each profile normalized to 100', () => {
    const general = riskReadinessWeights('general-websites');
    const healthcare = riskReadinessWeights('healthcare');

    expect(healthcare.technicalConstraints).toBeGreaterThan(general.technicalConstraints);
    expect(Object.values(healthcare).reduce((sum, weight) => sum + weight, 0)).toBeCloseTo(100);
    expect(Object.values(riskReadinessWeights('ecommerce')).reduce((sum, weight) => sum + weight, 0)).toBeCloseTo(100);
  });

  it('identifies ambiguity and conflicts without duplicating dimension risks', () => {
    const requirements = missingRequirements();
    requirements[3] = {
      category: 'Budget',
      status: 'Unclear',
      summary: 'Affordable budget',
      evidence: 'affordable budget',
      reason: 'Conflicts with requirement 5.',
    };
    const result = calculateRiskReadiness(
      requirements,
      'general-websites',
      null,
      [{ term: 'affordable', evidence: 'affordable', explanation: 'Subjective cost wording.' }],
      'The project should fit an affordable budget.',
    );
    const budgetRisks = result.risks.filter((risk) => risk.dimensionId === 'budget');

    expect(result.dimensions.find((item) => item.id === 'budget')?.conflictNotes.length).toBe(1);
    expect(result.dimensions.find((item) => item.id === 'budget')?.ambiguityNotes.length).toBe(1);
    expect(budgetRisks).toHaveLength(1);
    expect(budgetRisks[0]?.level).toBe('High');
  });

  it('promotes dependency impact to a critical blocker and prioritizes its clarification', () => {
    const result = calculateRiskReadiness(
      missingRequirements(),
      'general-websites',
      graphWithBudgetImpact(),
      [],
      '',
    );
    const budget = result.dimensions.find((item) => item.id === 'budget');
    const risk = result.risks.find((item) => item.dimensionId === 'budget');
    const question = result.clarificationQuestions.find((item) => item.dimensionId === 'budget');

    expect(budget?.dependencyCount).toBe(3);
    expect(risk?.level).toBe('Critical');
    expect(question?.priority).toBe('Critical');
  });

  it('recalculates readiness and dependency impact after a client answer', () => {
    const graph = graphWithBudgetImpact();
    const initial = calculateRiskReadiness(missingRequirements(), 'general-websites', graph, [], '');
    const updated = recalculateRiskReadiness(
      initial,
      { budget: 'The client confirmed the budget range.' },
      graph,
      '',
    );
    const budget = updated.dimensions.find((item) => item.id === 'budget');

    expect(updated.overallScore).toBeGreaterThan(initial.overallScore);
    expect(budget).toMatchObject({
      status: 'Confirmed',
      score: 100,
      dependencyCount: 0,
      resolvedByAnswer: true,
    });
    expect(updated.risks.some((risk) => risk.dimensionId === 'budget')).toBe(false);
  });

  it('simulates hypothetical status changes using the weighted scoring formula without mutating readiness', () => {
    const result = calculateRiskReadiness(missingRequirements(), 'general-websites', null, [], '');
    const simulation = simulateRiskReadiness(result, {
      objective: 'Confirmed',
      budget: 'Unclear',
    });

    expect(simulation).toMatchObject({
      baselineScore: 0,
      simulatedScore: 15,
      delta: 15,
      effectiveWeight: 100,
    });
    expect(simulation.changedDimensions.map((item) => item.id)).toEqual(['objective', 'budget']);
    expect(result.overallScore).toBe(0);
    expect(result.dimensions.find((item) => item.id === 'objective')?.status).toBe('Missing');
  });

  it('does not score hypothetical changes to non-applicable dimensions', () => {
    const result = calculateRiskReadiness(
      missingRequirements(),
      'general-websites',
      null,
      [],
      'The client states that budget is not applicable.',
    );
    const simulation = simulateRiskReadiness(result, { budget: 'Confirmed' });

    expect(simulation.simulatedScore).toBe(result.overallScore);
    expect(simulation.changedDimensions).toEqual([]);
    expect(simulation.effectiveWeight).toBe(90);
  });

  it('routes technical and acceptance constraints to separate readiness dimensions', () => {
    const requirements = missingRequirements();
    requirements[3] = {
      category: 'Constraint',
      status: 'Confirmed',
      summary: 'Use encrypted storage',
      evidence: 'encrypted storage',
      reason: 'A technical constraint is stated.',
    };
    requirements[4] = {
      category: 'Constraint',
      status: 'Confirmed',
      summary: 'Pass accessibility tests',
      evidence: 'accessibility tests',
      reason: 'Acceptance testing is stated.',
    };

    const result = calculateRiskReadiness(requirements, 'general-websites', null, [], '');
    expect(result.dimensions.find((item) => item.id === 'technicalConstraints')).toMatchObject({
      status: 'Confirmed',
      score: 100,
    });
    expect(result.dimensions.find((item) => item.id === 'acceptanceCriteria')).toMatchObject({
      status: 'Confirmed',
      score: 100,
    });
  });
});
