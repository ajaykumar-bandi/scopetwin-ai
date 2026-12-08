import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { z } from 'zod';
import type { DomainKnowledgeResult, KnowledgeSection, RetrievedKnowledge } from '../shared/knowledge.js';

const keywordSchema = z.object({
  term: z.string().min(1),
  weight: z.number().positive(),
});
const knowledgeTextListSchema = z.array(z.string().min(1)).min(1);

const knowledgeCategorySchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  keywords: z.array(keywordSchema).min(1),
  commonRequirements: knowledgeTextListSchema,
  importantDecisions: knowledgeTextListSchema,
  constraints: knowledgeTextListSchema,
  dependencies: knowledgeTextListSchema,
  potentialRisks: knowledgeTextListSchema,
  acceptanceCriteria: knowledgeTextListSchema,
  clarificationQuestions: knowledgeTextListSchema,
});

const fallbackChecklistSchema = z.object({
  commonRequirements: knowledgeTextListSchema,
  importantDecisions: knowledgeTextListSchema,
  constraints: knowledgeTextListSchema,
  dependencies: knowledgeTextListSchema,
  potentialRisks: knowledgeTextListSchema,
  acceptanceCriteria: knowledgeTextListSchema,
  clarificationQuestions: knowledgeTextListSchema,
});

const knowledgeBaseSchema = z
  .object({
    categories: z.array(knowledgeCategorySchema).min(2),
    fallbackChecklist: fallbackChecklistSchema,
  })
  .refine(
    (knowledge) => knowledge.categories.some((category) => category.id === 'general-websites'),
    { message: 'Project knowledge base must include the general-websites category.' },
  );

type KnowledgeCategory = z.infer<typeof knowledgeCategorySchema>;
type KnowledgeReference = Pick<KnowledgeCategory, 'id' | 'name'>;
type CategoryDetection = {
  categoryId: string;
  categoryName: string;
  confidence: number;
  usedFallback: boolean;
};
type KnowledgeDocument = {
  category: KnowledgeReference;
  section: KnowledgeSection | 'clarificationQuestions';
  text: string;
};

const knowledgeBaseText = readFileSync(new URL('./project-knowledge.json', import.meta.url), 'utf8');
export const KNOWLEDGE_BASE_VERSION = createHash('sha256')
  .update(knowledgeBaseText)
  .digest('hex');
const knowledgeBase = knowledgeBaseSchema.parse(JSON.parse(knowledgeBaseText));
const fallbackCategory: KnowledgeReference = {
  id: 'general-fallback',
  name: 'General-purpose project checklist',
};

const categoryDocuments: KnowledgeDocument[] = knowledgeBase.categories.flatMap((category) =>
  ([
    'commonRequirements',
    'importantDecisions',
    'constraints',
    'dependencies',
    'potentialRisks',
    'acceptanceCriteria',
  ] as const).flatMap((section) =>
    category[section].map((text) => ({ category, section, text })),
  ),
);
const allDocuments: KnowledgeDocument[] = [
  ...categoryDocuments,
  ...knowledgeBase.categories.flatMap((category) =>
    category.clarificationQuestions.map((text) => ({
      category,
      section: 'clarificationQuestions' as const,
      text,
    })),
  ),
  ...([
    'commonRequirements',
    'importantDecisions',
    'constraints',
    'dependencies',
    'potentialRisks',
    'acceptanceCriteria',
    'clarificationQuestions',
  ] as const).flatMap((section) =>
    knowledgeBase.fallbackChecklist[section].map((text) => ({
      category: fallbackCategory,
      section,
      text,
    })),
  ),
];

const stopWords = new Set([
  'a', 'an', 'and', 'are', 'as', 'at', 'be', 'by', 'for', 'from', 'how', 'i', 'in',
  'is', 'it', 'me', 'my', 'of', 'on', 'or', 'our', 'should', 'the', 'their', 'this',
  'to', 'we', 'what', 'which', 'who', 'with', 'you', 'your',
]);

function normalizeText(text: string): string {
  return text.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim().replace(/\s+/g, ' ');
}

function tokenize(text: string): Set<string> {
  return new Set(
    normalizeText(text)
      .split(' ')
      .filter((token) => token.length > 2 && !stopWords.has(token)),
  );
}

function keywordScore(
  normalizedSource: string,
  sourceTokens: Set<string>,
  category: KnowledgeCategory,
): number {
  return category.keywords.reduce((score, keyword) => {
    const term = normalizeText(keyword.term);
    if (normalizedSource.includes(` ${term} `)) return score + keyword.weight;
    if (term.includes(' ')) return score;
    return sourceTokens.has(term) ? score + keyword.weight * 0.6 : score;
  }, 0);
}

export function detectProjectCategory(source: string): CategoryDetection {
  const normalizedSource = ` ${normalizeText(source)} `;
  const sourceTokens = tokenize(source);
  const ranked = knowledgeBase.categories
    .map((category) => ({ category, score: keywordScore(normalizedSource, sourceTokens, category) }))
    .sort((left, right) => right.score - left.score || left.category.id.localeCompare(right.category.id));
  const winner = ranked[0];
  if (!winner) throw new Error('Project knowledge base contains no categories.');

  const usedFallback = winner.score === 0;
  const category = usedFallback ? fallbackCategory : winner.category;
  const score = usedFallback ? 0 : winner.score;
  const secondScore = ranked.find((entry) => entry.category.id !== category.id)?.score ?? 0;

  return {
    categoryId: category.id,
    categoryName: category.name,
    confidence: score > 0 ? Math.round((score / (score + secondScore + 1)) * 100) / 100 : 0,
    usedFallback,
  };
}

const tokensByText = new Map<string, Set<string>>();
function tokensFor(text: string): Set<string> {
  const cached = tokensByText.get(text);
  if (cached) return cached;
  const tokens = tokenize(text);
  tokensByText.set(text, tokens);
  return tokens;
}

const documentFrequency = new Map<string, number>();
for (const document of allDocuments) {
  for (const token of tokensFor(document.text)) {
    documentFrequency.set(token, (documentFrequency.get(token) ?? 0) + 1);
  }
}

function relevanceScore(
  sourceTokens: Set<string>,
  document: KnowledgeDocument,
  selectedCategoryId: string,
  fallback: boolean,
): number {
  const documentTokens = tokensFor(document.text);
  let overlap = 0;
  let weightedOverlap = 0;
  for (const token of sourceTokens) {
    if (!documentTokens.has(token)) continue;
    overlap += 1;
    const frequency = documentFrequency.get(token) ?? 0;
    weightedOverlap += Math.log1p(allDocuments.length / (frequency + 1));
  }
  const unionSize = sourceTokens.size + documentTokens.size - overlap;
  const textSimilarity = unionSize ? overlap / unionSize : 0;
  const categoryBoost = document.category.id === selectedCategoryId
    ? fallback ? 2 : 1.25
    : 0;

  return weightedOverlap + textSimilarity * 3 + categoryBoost;
}

function sortKnowledge(
  source: string,
  documents: KnowledgeDocument[],
  categoryId: string,
  fallback: boolean,
): Array<{ document: KnowledgeDocument; relevance: number }> {
  const sourceTokens = tokenize(source);
  return documents
    .map((document) => ({
      document,
      relevance: relevanceScore(sourceTokens, document, categoryId, fallback),
    }))
    .filter(({ document, relevance }) =>
      relevance > 0 &&
      (fallback || document.category.id === categoryId ||
        [...sourceTokens].some((token) => tokensFor(document.text).has(token))),
    )
    .sort((left, right) =>
      right.relevance - left.relevance ||
      left.document.category.id.localeCompare(right.document.category.id) ||
      left.document.section.localeCompare(right.document.section) ||
      left.document.text.localeCompare(right.document.text),
    );
}

export function retrieveProjectKnowledge(source: string): DomainKnowledgeResult {
  const detection = detectProjectCategory(source);
  const categoryData = detection.usedFallback
    ? undefined
    : knowledgeBase.categories.find((candidate) => candidate.id === detection.categoryId);
  if (!detection.usedFallback && !categoryData) {
    throw new Error(`Unknown knowledge category "${detection.categoryId}".`);
  }
  const category: KnowledgeReference = categoryData ?? fallbackCategory;

  const documents = detection.usedFallback
    ? allDocuments.filter(
        (document) =>
          document.category.id === fallbackCategory.id &&
          document.section !== 'clarificationQuestions',
      )
    : categoryDocuments;

  const entries = sortKnowledge(
    source,
    documents,
    category.id,
    detection.usedFallback,
  ).slice(0, 6);

  const questions = detection.usedFallback
    ? knowledgeBase.fallbackChecklist.clarificationQuestions
    : categoryData?.clarificationQuestions ?? [];
  const questionDocuments = questions.map((text) => ({
    category,
    section: 'clarificationQuestions' as const,
    text,
  }));
  const clarificationQuestions = sortKnowledge(
    source,
    questionDocuments,
    category.id,
    detection.usedFallback,
  )
    .slice(0, 3)
    .map(({ document }) => document.text);

  const retrievedEntries: RetrievedKnowledge[] = entries.flatMap(({ document, relevance }) => {
    if (document.section === 'clarificationQuestions') return [];
    return [{
      categoryId: document.category.id,
      categoryName: document.category.name,
      section: document.section,
      text: document.text,
      relevance: Math.round(relevance * 1000) / 1000,
    }];
  });

  return {
    ...detection,
    retrievedEntries,
    clarificationQuestions,
  };
}

export function formatKnowledgeForPrompt(knowledge: DomainKnowledgeResult): string {
  const retrieved = knowledge.retrievedEntries
    .map((entry) => `- [${entry.section}] ${entry.text}`)
    .join('\n');
  const questions = knowledge.clarificationQuestions.map((question) => `- ${question}`).join('\n');

  return [
    'LOCAL DOMAIN KNOWLEDGE (suggestions only; NOT evidence from the customer request):',
    `Detected category: ${knowledge.categoryName} (confidence ${knowledge.confidence}).`,
    knowledge.usedFallback ? 'Use the general-purpose fallback checklist.' : '',
    'Relevant considerations:',
    retrieved || '- No matching domain entries; use the fallback checklist.',
    'Possible clarification questions (ask only when relevant):',
    questions || '- Ask the customer to define the key scope, users, constraints, and acceptance criteria.',
    'Never classify these suggestions as Confirmed requirements. Never use them as supporting quotations or customer evidence. Use them only to notice potentially missing decisions and to guide Unclear or Missing items.',
  ].filter(Boolean).join('\n');
}
