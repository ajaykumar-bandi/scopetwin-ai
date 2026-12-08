import { z } from 'zod';

export const knowledgeSections = [
  'commonRequirements',
  'importantDecisions',
  'constraints',
  'dependencies',
  'potentialRisks',
  'acceptanceCriteria',
] as const;

export const retrievedKnowledgeSchema = z.object({
  categoryId: z.string().min(1),
  categoryName: z.string().min(1),
  section: z.enum(knowledgeSections),
  text: z.string().min(1),
  relevance: z.number().nonnegative(),
});

export const domainKnowledgeResultSchema = z.object({
  categoryId: z.string().min(1),
  categoryName: z.string().min(1),
  confidence: z.number().min(0).max(1),
  usedFallback: z.boolean(),
  retrievedEntries: z.array(retrievedKnowledgeSchema).max(8),
  clarificationQuestions: z.array(z.string().min(1)).max(4),
});

export type KnowledgeSection = (typeof knowledgeSections)[number];
export type RetrievedKnowledge = z.infer<typeof retrievedKnowledgeSchema>;
export type DomainKnowledgeResult = z.infer<typeof domainKnowledgeResultSchema>;
