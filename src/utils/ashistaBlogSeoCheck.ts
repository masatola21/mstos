export interface AshistaSeoCheckInput {
  id?: string;
  title: string;
  slug: string;
  effectiveSlug?: string;
  keywordsText: string;
  description: string;
  eyecatchImage: string;
  videoUrl: string;
  existingArticles?: Array<{ id: string; slug: string; title?: string }>;
}

export const ASHISTA_SLUG_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

export function validateAshistaSlug(
  rawSlug?: string | null,
): { ok: true; slug: string } | { ok: false; error: string } {
  const trimmed = String(rawSlug || '').trim();
  if (!trimmed) {
    return { ok: false, error: 'スラッグは必須です（英小文字・数字・ハイフンのみ）。' };
  }
  if (!ASHISTA_SLUG_PATTERN.test(trimmed)) {
    return {
      ok: false,
      error: 'スラッグは英小文字・数字・ハイフン（-）のみ使用できます（先頭・末尾・連続ハイフン不可）。',
    };
  }
  return { ok: true, slug: trimmed };
}

export interface AshistaSeoCheckWarning {
  code:
    | 'title_missing'
    | 'title_too_long'
    | 'description_missing'
    | 'description_too_long'
    | 'keywords_missing'
    | 'slug_missing'
    | 'slug_invalid'
    | 'slug_duplicate'
    | 'media_missing';
  label: string;
  message: string;
}

export interface AshistaSeoCheckResult {
  warnings: AshistaSeoCheckWarning[];
  ok: boolean;
}

export const ASHISTA_TITLE_MAX_LENGTH = 60;
export const ASHISTA_DESCRIPTION_MAX_LENGTH = 160;

export const ASHISTA_BLOG_AREA_TAGS = {
  default: '【大垣市】',
  mizuhoHozumi: '【瑞穂市・穂積】',
} as const;

export type AshistaBlogAreaTag =
  (typeof ASHISTA_BLOG_AREA_TAGS)[keyof typeof ASHISTA_BLOG_AREA_TAGS];

export function applyAshistaBlogTitleAreaTag(
  rawTitle: string,
  areaTag: AshistaBlogAreaTag = ASHISTA_BLOG_AREA_TAGS.default,
): string {
  const trimmed = String(rawTitle || '').trim();
  if (!trimmed) return '';
  const withoutExisting = trimmed.replace(/(?:【(?:大垣市|瑞穂市・穂積)】)+$/g, '').trim();
  return `${withoutExisting}${areaTag}`;
}

export function evaluateAshistaBlogSeo(input: AshistaSeoCheckInput): AshistaSeoCheckResult {
  const warnings: AshistaSeoCheckWarning[] = [];
  const title = String(input.title || '').trim();
  const description = String(input.description || '').trim();
  const rawSlug = String(input.slug || '').trim();
  const resolvedSlug = (rawSlug || String(input.effectiveSlug || '').trim()).toLowerCase();
  const keywords = String(input.keywordsText || '')
    .split(/[,、\n]/)
    .map((s) => s.trim())
    .filter(Boolean);
  const eyecatch = String(input.eyecatchImage || '').trim();
  const videoUrl = String(input.videoUrl || '').trim();

  if (!title) {
    warnings.push({
      code: 'title_missing',
      label: 'タイトル未入力',
      message: '記事タイトルが未入力です。',
    });
  } else if (title.length > ASHISTA_TITLE_MAX_LENGTH) {
    warnings.push({
      code: 'title_too_long',
      label: 'タイトル長すぎ',
      message: `記事タイトルが長めです（現在${title.length}文字／目安${ASHISTA_TITLE_MAX_LENGTH}文字以内）。`,
    });
  }

  if (!description) {
    warnings.push({
      code: 'description_missing',
      label: '要約未入力',
      message: '要約・メタディスクリプションが未入力です（100〜140文字程度推奨）。',
    });
  } else if (description.length > ASHISTA_DESCRIPTION_MAX_LENGTH) {
    warnings.push({
      code: 'description_too_long',
      label: '要約長すぎ',
      message: `要約が長めです（現在${description.length}文字／目安${ASHISTA_DESCRIPTION_MAX_LENGTH}文字以内）。`,
    });
  }

  if (keywords.length === 0) {
    warnings.push({
      code: 'keywords_missing',
      label: 'キーワード未入力',
      message: 'SEOキーワードが未入力です。',
    });
  }

  if (!rawSlug) {
    warnings.push({
      code: 'slug_missing',
      label: 'スラッグ未入力',
      message: 'スラッグ（英小文字・数字・ハイフンのみ）を入力してください。',
    });
  } else if (!ASHISTA_SLUG_PATTERN.test(rawSlug)) {
    warnings.push({
      code: 'slug_invalid',
      label: 'スラッグ形式エラー',
      message: '英小文字・数字・ハイフン（-）のみ使用できます（大文字・記号・先頭/末尾/連続ハイフン不可）。',
    });
  }

  if (resolvedSlug && Array.isArray(input.existingArticles)) {
    const duplicate = input.existingArticles.find(
      (art) =>
        art.id !== (input.id || '') &&
        String(art.slug || '').trim().toLowerCase() === resolvedSlug,
    );
    if (duplicate) {
      warnings.push({
        code: 'slug_duplicate',
        label: 'スラッグ重複',
        message: `スラッグ「${resolvedSlug}」が既存記事（${duplicate.title || duplicate.id}）と重複しています。別のスラッグを指定してください。`,
      });
    }
  }

  if (!eyecatch && !videoUrl) {
    warnings.push({
      code: 'media_missing',
      label: 'アイキャッチ・YouTube未設定',
      message: 'アイキャッチ画像・YouTubeともに未設定です（OGPはサイト共通画像が使われます）。',
    });
  }

  return {
    warnings,
    ok: warnings.length === 0,
  };
}
