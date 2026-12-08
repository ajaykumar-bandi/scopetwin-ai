import { describe, expect, it } from 'vitest';
import {
  requirementCategories,
  validateAnalysisEvidence,
  type AnalysisResponse,
} from '../shared/analysis.js';
import { detectProjectCategory, retrieveProjectKnowledge } from './knowledge.js';

describe('project knowledge retrieval', () => {
  it.each([
    { request: 'Build an online store with a product catalog and shopping cart.', categoryId: 'ecommerce' },
    { request: 'Create a learning management system for school courses.', categoryId: 'education' },
    { request: 'Create a patient portal for a clinic.', categoryId: 'healthcare' },
    { request: 'Build a restaurant menu and table reservation site.', categoryId: 'restaurant' },
    { request: 'Create a creative portfolio website with case studies.', categoryId: 'portfolio' },
    { request: 'Build multi-tenant subscription software.', categoryId: 'saas' },
    { request: 'Create farm management and crop monitoring software.', categoryId: 'agriculture' },
    { request: 'Build a banking and financial dashboard.', categoryId: 'finance' },
    { request: 'Create an Android app with push notifications.', categoryId: 'mobile-applications' },
    { request: 'Build an AI assistant using a large language model.', categoryId: 'ai-applications' },
    { request: 'Create warehouse management with SKU tracking.', categoryId: 'inventory-management' },
    { request: 'Create a company website for a local service.', categoryId: 'general-websites' },
  ])('detects $categoryId from project keywords', ({ request, categoryId }) => {
    expect(detectProjectCategory(request)).toMatchObject({
      categoryId,
      usedFallback: false,
    });
  });

  it('ranks relevant restaurant guidance above unrelated domain entries', () => {
    const result = retrieveProjectKnowledge(
      'Restaurant online ordering with a menu, pickup, delivery, and opening hours.',
    );

    expect(result.categoryId).toBe('restaurant');
    expect(result.retrievedEntries.length).toBeGreaterThan(0);
    expect(result.retrievedEntries.length).toBeLessThanOrEqual(6);
    expect(result.retrievedEntries.some((entry) => /menu|pickup|order/i.test(entry.text))).toBe(true);
    expect(result.clarificationQuestions.some((question) => /menu|order|pickup|delivery/i.test(question))).toBe(true);
  });

  it('uses the general-purpose fallback checklist for an unfamiliar project category', () => {
    const result = retrieveProjectKnowledge(
      'Plan a custom kiln firing calendar for ceramic glazes and firing logs.',
    );

    expect(result).toMatchObject({
      categoryId: 'general-fallback',
      usedFallback: true,
    });
    expect(result.retrievedEntries.length).toBeGreaterThan(0);
    expect(result.clarificationQuestions.length).toBeGreaterThan(0);
  });

  it('never promotes domain suggestions without matching customer evidence', () => {
    const requirements: AnalysisResponse['requirements'] = requirementCategories.map((category) => ({
      category,
      status: category === 'Feature' ? 'Confirmed' : 'Missing',
      summary: category === 'Feature' ? 'Online ordering' : 'To be confirmed',
      evidence: category === 'Feature' ? 'Online ordering' : null,
      reason: 'Considered based on retrieved domain knowledge.',
    }));
    const validated = validateAnalysisEvidence(
      { requirements, ambiguousTerms: [] },
      'Build a restaurant website with a menu.',
    );
    const feature = validated.requirements.find((requirement) => requirement.category === 'Feature');

    expect(feature).toMatchObject({
      status: 'Unclear',
      evidenceStatus: 'Unsupported',
    });
  });
});
