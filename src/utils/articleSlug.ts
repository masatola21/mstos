import { SMALL_COMPANY_SEO_PRESETS, splitKeywordList } from './articleSeoPolicy.js';

export const SLUG_CATEGORY_PREFIX: Record<string, string> = {
  'IT・DX・AI活用': 'dx-ai',
  '業務改善・業務効率化': 'workflow',
  '経営改善・利益改善': 'management',
  'マーケティング・集客': 'marketing',
  '新規事業・事業づくり': 'new-business',
};

export function isTimestampLikeSlug(raw?: string | null): boolean {
  const s = String(raw || '').trim();
  if (!s) return true;
  return /^(?:article-)?\d{10,}(?:-[a-z0-9]+)?$/i.test(s) || /^\d{8,}$/.test(s);
}

export function buildReadableArticleSlug(input: {
  title?: string;
  slug?: string;
  existingId?: string;
  keyword?: string;
  keywords?: string[] | string;
  category?: string;
}): string {
  const rawSlug = String(input.slug || '').trim();
  let candidate = rawSlug;
  if (/^https?:\/\//i.test(candidate)) {
    try {
      const parsed = new URL(candidate);
      const segs = parsed.pathname.split('/').filter(Boolean);
      candidate = segs[segs.length - 1] || '';
    } catch {
      candidate = candidate.replace(/^https?:\/\/[^/]+/i, '');
    }
  }
  candidate = candidate
    .toLowerCase()
    .replace(/[^a-z0-9_-]/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-+|-+$/g, '');

  if (candidate && !isTimestampLikeSlug(candidate)) {
    return candidate;
  }

  const matchedPreset = SMALL_COMPANY_SEO_PRESETS.find(
    (p) =>
      String(input.title || '').includes(p.keyword) ||
      String(input.keyword || '').includes(p.keyword) ||
      splitKeywordList(input.keywords).includes(p.keyword),
  );
  const asciiTokens = String(input.title || '')
    .toLowerCase()
    .match(/[a-z0-9]{2,}/g);
  const catPrefix = SLUG_CATEGORY_PREFIX[String(input.category || '').trim()] || 'column';
  const titleSeed = String(input.title || input.existingId || 'article');
  let hash = 0;
  for (let i = 0; i < titleSeed.length; i += 1) {
    hash = ((hash << 5) - hash + titleSeed.charCodeAt(i)) | 0;
  }
  const shortCode = Math.abs(hash).toString(36).slice(0, 4).padStart(4, '0');

  if (matchedPreset) {
    return `${matchedPreset.suggestedSlug}-${shortCode}`;
  }
  if (asciiTokens && asciiTokens.length > 0) {
    return `${catPrefix}-${asciiTokens.slice(0, 3).join('-')}-${shortCode}`.slice(0, 64);
  }
  return `${catPrefix}-guide-${shortCode}`;
}
