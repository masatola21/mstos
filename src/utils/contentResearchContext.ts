import type { KnowledgeItem } from '../types/ai-president';
import type { MarketingAsset } from '../services/marketingAssetService';

export interface ResearchProduct {
  id: string;
  product_name: string;
  description?: string | null;
  summary?: string | null;
  features?: string | null;
  product_type?: string | null;
  initial_fee?: number | null;
  monthly_fee?: number | null;
}

export interface ResearchReference {
  id: string;
  kind: 'knowledge' | 'asset' | 'article' | 'product' | 'sns';
  title: string;
  summary?: string;
}

export const RESEARCH_KIND_LABELS: Record<string, string> = {
  knowledge: '社内ナレッジ',
  asset: '登録資料',
  article: '公開記事',
  product: '商品情報',
  sns: 'SNSアカウント',
};

export function buildAutoContentContext(input: {
  theme?: string;
  angle?: string;
  knowledgeItems?: KnowledgeItem[];
  assets?: MarketingAsset[];
  products?: ResearchProduct[];
  articles?: Array<{ id: string; title: string; payload?: Record<string, any> }>;
  snsAccounts?: Array<{ id: string; label: string; latestPostTitle?: string }>;
  maxRefs?: number;
}): {
  inputContext: string;
  knowledgeContext: string;
  contextText: string;
  references: ResearchReference[];
  usedFallback: boolean;
  excludedKnowledgeCount: number;
} {
  const themeLower = String(input.theme || '').trim().toLowerCase();
  const references: ResearchReference[] = [];
  const knowledgeChunks: string[] = [];
  const contextChunks: string[] = [];

  if (input.theme) {
    contextChunks.push(`テーマ: ${input.theme}`);
  }
  if (input.angle) {
    contextChunks.push(`切り口・補足: ${input.angle}`);
  }

  const allKnowledge = input.knowledgeItems || [];
  const allowedKnowledge = allKnowledge.filter((k) => {
    const scope = (k as any).visibilityScope || (k as any).visibility || 'all';
    return scope !== 'private' && scope !== 'ai_only_excluded';
  });
  const excludedKnowledgeCount = allKnowledge.length - allowedKnowledge.length;

  const scoredKnowledge = allowedKnowledge
    .map((k) => {
      const text = `${k.title} ${k.content || ''} ${(k.tags || []).join(' ')}`.toLowerCase();
      const score = themeLower && text.includes(themeLower) ? 2 : 1;
      return { k, score };
    })
    .sort((a, b) => b.score - a.score);

  const usedFallback = scoredKnowledge.length > 0 && Boolean(themeLower) && scoredKnowledge[0].score === 1;

  for (const { k } of scoredKnowledge.slice(0, 4)) {
    references.push({
      id: k.id,
      kind: 'knowledge',
      title: k.title,
      summary: (k.content || '').slice(0, 120),
    });
    const block = `【社内ナレッジ: ${k.title}】\n${(k.content || '').slice(0, 600)}`;
    knowledgeChunks.push(block);
    contextChunks.push(block);
  }

  for (const p of (input.products || []).slice(0, 3)) {
    references.push({
      id: p.id,
      kind: 'product',
      title: p.product_name,
      summary: (p.description || p.summary || '').slice(0, 100),
    });
    contextChunks.push(`【商品・サービス: ${p.product_name}】\n${p.description || p.summary || p.features || ''}`);
  }

  for (const a of (input.assets || []).slice(0, 2)) {
    references.push({
      id: a.id,
      kind: 'asset',
      title: a.title,
      summary: a.notes || '',
    });
    contextChunks.push(`【資料: ${a.title}】\n${a.content_text ? a.content_text.slice(0, 300) : a.notes || a.external_url || ''}`);
  }

  const contextText = contextChunks.join('\n\n');
  return {
    inputContext: contextText,
    knowledgeContext: knowledgeChunks.join('\n\n'),
    contextText,
    references: references.slice(0, input.maxRefs || 8),
    usedFallback,
    excludedKnowledgeCount,
  };
}
