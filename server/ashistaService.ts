import { createHmac, randomUUID, timingSafeEqual } from 'node:crypto';
import type { SupabaseClient } from '@supabase/supabase-js';
import { buildReadableArticleSlug } from '../src/utils/articleSlug.js';
import { splitKeywordList } from '../src/utils/articleSeoPolicy.js';
import {
  getRichMenuLayoutAreas,
  RICH_MENU_HEIGHT,
  RICH_MENU_WIDTH,
  type RichMenuActionItem,
} from '../src/utils/lineRichMenuLayouts.js';

export const ASHISTA_SITE_URL = 'https://ashista.mstcorp.info';
export const ASHISTA_ARTICLE_RECORD_TYPE = 'ashista_article';
export const ASHISTA_SETTINGS_RECORD_TYPE = 'ashista_settings';
export const ASHISTA_SETTINGS_RECORD_ID = 'ashista_site_settings';
export const ASHISTA_LINE_FALLBACK_RECORD_TYPE = 'ashista_line_config';
export const ASHISTA_LINE_FALLBACK_RECORD_ID = 'ashista_line_settings';

export const ASHISTA_SENDER_EMAIL = 'ashista@mstcorp.info';
export const ASHISTA_SENDER_DISPLAY = 'アシスタ大垣 <ashista@mstcorp.info>';

export const ASHISTA_BUSINESS_RULES = {
  brandName: 'アシスタ大垣',
  serviceName: '高齢者生活支援サービス',
  operatorName: '有限会社MST',
  address: '岐阜県大垣市桧町127番地',
  phone: '090-6807-3419',
  hours: '平日 9:00〜18:00',
  email: 'ashista@mstcorp.info',
  lineId: '@436zbvpf',
  lineUrl: 'https://line.me/R/ti/p/%40436zbvpf',
  areaSummary:
    '西濃全域（2市9町：大垣市・海津市・養老町・垂井町・関ケ原町・神戸町・輪之内町・安八町・揖斐川町・大野町・池田町）',
  pricingSummary: {
    regularPer30Min: 1400,
    regularMin60Min: 2800,
    regularWithTransportPer30Min: 1900,
    spotPer30Min: 1900,
    spotMin60Min: 3800,
    spotWithTransportPer30Min: 2800,
    nightEarlyMultiplier: 1.25,
    nightEarlyHours: '18:00〜翌8:00',
    minimumDuration: '最低60分（以降30分単位・30分未満切り上げ）',
    ogakiTravelFee: '大垣市内交通費無料（市外・遠方は要相談）',
    paymentMethod: '銀行振込（翌月20日まで）または自宅集金（集金手数料600円・税込）',
  },
  cancellationSummary: {
    before72h: '無料',
    between72And24h: '50%',
    within24hOrNoShow: '100%（無連絡キャンセル含む・電話またはLINE連絡）',
  },
} as const;

export const ASHISTA_ARTICLE_CATEGORIES = [
  '生前整理・実家の片付け',
  '介護保険外サービスの基礎',
  '利用事例・活用法',
  '制度解説',
  '大垣・西濃の暮らし情報',
  'お知らせ・活動報告',
] as const;

export type AshistaInquiryKind = 'care_manager' | 'recruit' | 'contact';
export type AshistaInquiryStatus = 'new' | 'in_progress' | 'done';

export interface AshistaArticleDto {
  id: string;
  title: string;
  slug: string;
  category: string;
  keyword: string;
  keywords: string[];
  description: string;
  bodyHtml: string;
  eyecatchImage: string;
  videoUrl: string;
  status: '公開' | '下書き';
  publishedAt: string;
  publishedUrl: string;
  createdAt: string;
  updatedAt: string;
}

export interface AshistaLineKeywordRule {
  id: string;
  keywords: string[];
  matchType: 'contains' | 'exact';
  replyMessage: string;
  enabled: boolean;
}

export interface AshistaRichMenuConfig {
  title: string;
  chatBarText: string;
  layout: 'grid-2x2';
  actions: RichMenuActionItem[];
}

export interface AshistaLineSettingsDto {
  botUserId: string | null;
  richMenuId: string | null;
  richMenuConfig: AshistaRichMenuConfig;
  greetingEnabled: boolean;
  greetingMessage: string;
  afterHoursEnabled: boolean;
  afterHoursMessage: string;
  keywordRules: AshistaLineKeywordRule[];
  updatedAt: string | null;
}

export interface AshistaInquiryReplyHistoryItem {
  id: string;
  subject: string;
  body: string;
  toEmail: string;
  sentAt: string;
}

export interface AshistaInquiryDto {
  id: string;
  kind: AshistaInquiryKind;
  name: string;
  organization: string;
  phone: string;
  email: string;
  message: string;
  status: AshistaInquiryStatus;
  memo: string;
  repliedAt: string | null;
  lastReplySubject: string | null;
  lastReplyBody: string | null;
  replyHistory: AshistaInquiryReplyHistoryItem[];
  createdAt: string;
  updatedAt: string;
}

export function isAshistaPublishedStatus(status?: unknown, publishStatus?: unknown): boolean {
  const s1 = String(status || '').trim();
  const s2 = String(publishStatus || '').trim();
  return ['公開', 'published', '公開済み'].includes(s1) || ['公開', 'published', '公開済み'].includes(s2);
}

export function sanitizeAshistaMediaUrl(raw?: unknown): string {
  const s = String(raw || '').trim();
  if (!s) return '';
  if (s.startsWith('/') && !s.startsWith('//')) {
    return s;
  }
  try {
    const parsed = new URL(s);
    if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
      return parsed.toString();
    }
  } catch {
    return '';
  }
  return '';
}

export function escapeHtml(str: string): string {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function normalizeBodyToSafeHtml(rawBody: string): string {
  const trimmed = String(rawBody || '').trim();
  if (!trimmed) return '';
  // If user pasted HTML tags, strip script/iframe event attributes lightly for safety while preserving structured prose tags
  if (/<(p|h2|h3|ul|ol|li|strong|br|div)\b/i.test(trimmed)) {
    return trimmed
      .replace(/<script\b[^<]*(?:(?!<\/script>)<[^<]*)*<\/script>/gi, '')
      .replace(/\son[a-z]+\s*=\s*(['"]).*?\1/gi, '')
      .replace(/javascript:/gi, '');
  }
  // Plain text paragraphs -> <p> / <h2>
  return trimmed
    .split(/\n{2,}|\r\n\r\n+/)
    .map((block) => block.trim())
    .filter(Boolean)
    .map((block) => {
      if (block.startsWith('## ')) {
        return `<h2>${escapeHtml(block.slice(3).trim())}</h2>`;
      }
      if (block.startsWith('### ')) {
        return `<h3>${escapeHtml(block.slice(4).trim())}</h3>`;
      }
      const lines = block.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
      if (lines.every((l) => l.startsWith('- ') || l.startsWith('・'))) {
        const items = lines
          .map((l) => `<li>${escapeHtml(l.replace(/^[-・]\s*/, ''))}</li>`)
          .join('');
        return `<ul>${items}</ul>`;
      }
      return `<p>${lines.map((l) => escapeHtml(l)).join('<br />')}</p>`;
    })
    .join('\n');
}

export function createDefaultAshistaRichMenuConfig(): AshistaRichMenuConfig {
  return {
    title: 'アシスタ大垣 公式メニュー',
    chatBarText: 'メニューを開く',
    layout: 'grid-2x2',
    actions: [
      {
        type: 'uri',
        label: '依頼一覧を見る',
        value: `${ASHISTA_SITE_URL}/services/?utm_source=line&utm_medium=richmenu`,
      },
      {
        type: 'uri',
        label: '料金・支払方法',
        value: `${ASHISTA_SITE_URL}/pricing/?utm_source=line&utm_medium=richmenu`,
      },
      {
        type: 'message',
        label: '利用相談・予約',
        value: '利用の相談をしたいです',
      },
      {
        type: 'uri',
        label: 'お問い合わせ・ケアマネ相談',
        value: `${ASHISTA_SITE_URL}/contact/?utm_source=line&utm_medium=richmenu`,
      },
    ],
  };
}

export function createDefaultAshistaGreetingMessage(): string {
  return [
    '友だち追加ありがとうございます。',
    '高齢者生活支援サービス「アシスタ大垣」（有限会社MST）です。',
    '',
    '介護保険では対応できない日常の困りごと（買い物代行・病院付き添い・家事・草刈り・生前整理・見守り等）を、大垣市・西濃全域（2市9町）でサポートしております。',
    '',
    '■ 料金目安（最低60分・以降30分単位）',
    '・定期／お試し：1,400円（税込）/30分（最低60分 2,800円〜）',
    '・スポット：1,900円（税込）/30分（最低60分 3,800円〜）',
    '※大垣市内交通費無料／18:00〜翌8:00は＋25%／送迎発生時は別料金',
    '',
    'ご相談内容・ご希望の日時・お住まいの地域をこのトークへそのままお送りください。',
    `お急ぎの場合はお電話（${ASHISTA_BUSINESS_RULES.phone}／${ASHISTA_BUSINESS_RULES.hours}）でも承ります。`,
  ].join('\n');
}

export function createDefaultAshistaAfterHoursMessage(): string {
  return [
    'お問い合わせありがとうございます。アシスタ大垣です。',
    '恐れ入りますが、現在は営業時間外（平日 18:00〜翌9:00・土日祝）のため、担当者がすぐにお返事できない時間帯となっております。',
    '',
    'メッセージをお送りいただいた場合は、翌営業日（平日 9:00〜18:00）に順次確認の上ご返信いたします。',
    '',
    '【サービス概要（大垣市・西濃2市9町）】',
    '・定期・お試し：1,400円/30分（最低60分 2,800円〜）',
    '・スポット：1,900円/30分（最低60分 3,800円〜）',
    `・料金詳細：${ASHISTA_SITE_URL}/pricing/`,
    `・お電話受付：${ASHISTA_BUSINESS_RULES.phone}（${ASHISTA_BUSINESS_RULES.hours}）`,
  ].join('\n');
}

export function createDefaultAshistaKeywordRules(): AshistaLineKeywordRule[] {
  return [
    {
      id: 'rule-pricing',
      keywords: ['料金', '費用', 'いくら', '価格'],
      matchType: 'contains',
      enabled: true,
      replyMessage: [
        '【アシスタ大垣 料金のご案内（税込・最低60分〜）】',
        '・定期サービス：1,400円/30分（60分 2,800円〜）※月2回以上',
        '・お試し（初回）：1,400円/30分（60分 2,800円〜）',
        '・スポット：1,900円/30分（60分 3,800円〜）',
        '※送迎発生時は定期1,900円/30分・スポット2,800円/30分となります。',
        '※18:00〜翌8:00は×1.25（＋25%）、30分未満切り上げ、大垣市内交通費無料。',
        '※お支払い：翌月20日までの銀行振込、または自宅集金（手数料600円）。',
        `詳しくはこちら：${ASHISTA_SITE_URL}/pricing/`,
      ].join('\n'),
    },
    {
      id: 'rule-area',
      keywords: ['エリア', '地域', '対応', '大垣', '西濃'],
      matchType: 'contains',
      enabled: true,
      replyMessage: [
        '【対応エリアのご案内】',
        ASHISTA_BUSINESS_RULES.areaSummary,
        '大垣市内は交通費無料です。市外・遠方もお気軽にご相談ください。',
      ].join('\n'),
    },
    {
      id: 'rule-cancel',
      keywords: ['キャンセル', '変更', '取消'],
      matchType: 'contains',
      enabled: true,
      replyMessage: [
        '【キャンセル規定のご案内】',
        '・ご利用開始72時間前まで：無料',
        '・72時間前〜24時間前まで：50%',
        '・24時間以内・当日・無連絡キャンセル：100%',
        '変更・キャンセルは LINE またはお電話（090-6807-3419）へご連絡ください。',
      ].join('\n'),
    },
    {
      id: 'rule-consult',
      keywords: ['相談', '予約', '依頼', '申し込み'],
      matchType: 'contains',
      enabled: true,
      replyMessage: [
        'ご相談ありがとうございます。担当者が確認いたしますので、よろしければ以下をお知らせください。',
        '① お名前（ご本人様／ご家族様／ケアマネ様）',
        '② お住まいの地域（大垣市〇〇町 など）',
        '③ ご希望のサポート内容と日時',
        `お電話でのご相談も承っております（${ASHISTA_BUSINESS_RULES.phone}／${ASHISTA_BUSINESS_RULES.hours}）。`,
      ].join('\n'),
    },
  ];
}

export function createDefaultAshistaLineSettings(): AshistaLineSettingsDto {
  return {
    botUserId: null,
    richMenuId: null,
    richMenuConfig: createDefaultAshistaRichMenuConfig(),
    greetingEnabled: true,
    greetingMessage: createDefaultAshistaGreetingMessage(),
    afterHoursEnabled: true,
    afterHoursMessage: createDefaultAshistaAfterHoursMessage(),
    keywordRules: createDefaultAshistaKeywordRules(),
    updatedAt: null,
  };
}

// =========================================================================
// Japanese Public Holidays & JST After-Hours Calculator (Weekday 18:00-09:00 + Sat/Sun/Holidays)
// =========================================================================

function calcVernalEquinoxDay(year: number): number {
  return Math.floor(20.8431 + 0.242194 * (year - 1980) - Math.floor((year - 1980) / 4));
}

function calcAutumnalEquinoxDay(year: number): number {
  return Math.floor(23.2488 + 0.242194 * (year - 1980) - Math.floor((year - 1980) / 4));
}

function nthMondayDay(year: number, month: number, nth: number): number {
  const firstDow = new Date(Date.UTC(year, month - 1, 1)).getUTCDay();
  const offset = (1 - firstDow + 7) % 7;
  return 1 + offset + (nth - 1) * 7;
}

function formatYmd(year: number, month: number, day: number): string {
  return `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

export function getJapanesePublicHolidaysForYear(year: number): Set<string> {
  const base = new Set<string>();
  const add = (m: number, d: number) => base.add(formatYmd(year, m, d));

  add(1, 1); // 元日
  add(1, nthMondayDay(year, 1, 2)); // 成人の日
  add(2, 11); // 建国記念の日
  if (year >= 2020) add(2, 23); // 天皇誕生日
  add(3, calcVernalEquinoxDay(year)); // 春分の日
  add(4, 29); // 昭和の日
  add(5, 3); // 憲法記念日
  add(5, 4); // みどりの日
  add(5, 5); // こどもの日
  add(7, nthMondayDay(year, 7, 3)); // 海の日
  if (year >= 2016) add(8, 11); // 山の日
  add(9, nthMondayDay(year, 9, 3)); // 敬老の日
  add(9, calcAutumnalEquinoxDay(year)); // 秋分の日
  add(10, nthMondayDay(year, 10, 2)); // スポーツの日
  add(11, 3); // 文化の日
  add(11, 23); // 勤労感謝の日

  // 振替休日 (Sunday holiday -> next non-holiday weekday)
  const withSubstitute = new Set(base);
  for (const dateStr of Array.from(base).sort()) {
    const [y, m, d] = dateStr.split('-').map((n) => parseInt(n, 10));
    const dt = new Date(Date.UTC(y, m - 1, d));
    if (dt.getUTCDay() === 0) {
      let next = new Date(dt.getTime() + 86400_000);
      while (base.has(formatYmd(next.getUTCFullYear(), next.getUTCMonth() + 1, next.getUTCDate()))) {
        next = new Date(next.getTime() + 86400_000);
      }
      withSubstitute.add(formatYmd(next.getUTCFullYear(), next.getUTCMonth() + 1, next.getUTCDate()));
    }
  }

  // 国民の休日 (weekday sandwiched between two holidays)
  const finalSet = new Set(withSubstitute);
  for (const dateStr of Array.from(withSubstitute)) {
    const [y, m, d] = dateStr.split('-').map((n) => parseInt(n, 10));
    const dt = new Date(Date.UTC(y, m - 1, d));
    const plus2 = new Date(dt.getTime() + 2 * 86400_000);
    const plus1 = new Date(dt.getTime() + 1 * 86400_000);
    const plus2Str = formatYmd(plus2.getUTCFullYear(), plus2.getUTCMonth() + 1, plus2.getUTCDate());
    const plus1Str = formatYmd(plus1.getUTCFullYear(), plus1.getUTCMonth() + 1, plus1.getUTCDate());
    if (withSubstitute.has(plus2Str) && plus1.getUTCDay() !== 0 && plus1.getUTCDay() !== 6) {
      finalSet.add(plus1Str);
    }
  }

  return finalSet;
}

export function isAshistaAfterHoursJst(dateInput: Date = new Date()): {
  isAfterHours: boolean;
  reason: 'weekend' | 'holiday' | 'after_hours' | 'business_hours';
  jstDate: string;
  jstHour: number;
} {
  // Shift UTC timestamp by +9h to inspect JST wall-clock time without timezone env dependencies
  const jstMs = dateInput.getTime() + 9 * 60 * 60 * 1000;
  const jst = new Date(jstMs);
  const year = jst.getUTCFullYear();
  const month = jst.getUTCMonth() + 1;
  const day = jst.getUTCDate();
  const dow = jst.getUTCDay(); // 0=Sun .. 6=Sat
  const hour = jst.getUTCHours();
  const jstDate = formatYmd(year, month, day);

  if (dow === 0 || dow === 6) {
    return { isAfterHours: true, reason: 'weekend', jstDate, jstHour: hour };
  }
  const holidays = getJapanesePublicHolidaysForYear(year);
  if (holidays.has(jstDate)) {
    return { isAfterHours: true, reason: 'holiday', jstDate, jstHour: hour };
  }
  if (hour < 9 || hour >= 18) {
    return { isAfterHours: true, reason: 'after_hours', jstDate, jstHour: hour };
  }
  return { isAfterHours: false, reason: 'business_hours', jstDate, jstHour: hour };
}

export function findMatchingAshistaKeywordRule(
  text: string,
  rules: AshistaLineKeywordRule[],
): AshistaLineKeywordRule | null {
  const normalized = String(text || '').trim().toLowerCase();
  if (!normalized) return null;
  for (const rule of rules) {
    if (!rule.enabled || !rule.replyMessage.trim()) continue;
    for (const rawKw of rule.keywords || []) {
      const kw = String(rawKw || '').trim().toLowerCase();
      if (!kw) continue;
      if (rule.matchType === 'exact') {
        if (normalized === kw) return rule;
      } else {
        if (normalized.includes(kw)) return rule;
      }
    }
  }
  return null;
}

// =========================================================================
// Blog & Cloudflare Pages Deploy Hook (Strictly record_type = 'ashista_article')
// =========================================================================

export function mapRowToAshistaArticle(row: any): AshistaArticleDto {
  const payload = row?.payload && typeof row.payload === 'object' ? row.payload : {};
  const published = isAshistaPublishedStatus(row?.status, payload.publishStatus);
  const keywords = splitKeywordList(payload.keywords ?? payload.keyword);
  const slug = String(
    payload.slug ||
      buildReadableArticleSlug({
        title: String(row?.title || payload.title || ''),
        existingId: String(row?.id || ''),
        keyword: payload.keyword,
        keywords,
        category: payload.category,
      }),
  ).trim();

  const publishedAt = String(
    payload.publishedDate ||
      payload.publishedAt ||
      String(row?.created_at || row?.updated_at || new Date().toISOString()).slice(0, 10),
  ).replace(/\./g, '-');

  return {
    id: String(row?.id || ''),
    title: String(row?.title || payload.metaTitle || '無題の記事'),
    slug,
    category: String(payload.category || ASHISTA_ARTICLE_CATEGORIES[0]),
    keyword: String(payload.keyword || keywords[0] || ''),
    keywords,
    description: String(payload.metaDescription || payload.description || payload.excerpt || ''),
    bodyHtml: String(payload.bodyHtml || payload.body || payload.content || ''),
    eyecatchImage: sanitizeAshistaMediaUrl(
      payload.eyecatchImage || payload.thumbnailUrl || payload.heroImage || payload.image,
    ),
    videoUrl: sanitizeAshistaMediaUrl(payload.videoUrl),
    status: published ? '公開' : '下書き',
    publishedAt,
    publishedUrl: `${ASHISTA_SITE_URL}/blog/${slug}/`,
    createdAt: String(row?.created_at || row?.updated_at || new Date().toISOString()),
    updatedAt: String(row?.updated_at || row?.created_at || new Date().toISOString()),
  };
}

export async function listAshistaArticles(db: SupabaseClient, ownerId: string): Promise<AshistaArticleDto[]> {
  const { data, error } = await db
    .from('mst_ai_acquisition_records')
    .select('id, title, status, payload, created_at, updated_at')
    .eq('user_id', ownerId)
    .eq('record_type', ASHISTA_ARTICLE_RECORD_TYPE)
    .order('updated_at', { ascending: false })
    .limit(200);
  if (error) throw error;
  return (Array.isArray(data) ? data : []).map(mapRowToAshistaArticle);
}

export async function listPublicAshistaArticles(db: SupabaseClient): Promise<AshistaArticleDto[]> {
  const { data, error } = await db
    .from('mst_ai_acquisition_records')
    .select('id, title, status, payload, created_at, updated_at')
    .eq('record_type', ASHISTA_ARTICLE_RECORD_TYPE)
    .order('updated_at', { ascending: false })
    .limit(200);
  if (error) throw error;
  return (Array.isArray(data) ? data : [])
    .filter((row: any) => isAshistaPublishedStatus(row?.status, row?.payload?.publishStatus))
    .map(mapRowToAshistaArticle);
}

export async function getAshistaDeployHookConfig(
  db: SupabaseClient,
  ownerId: string,
  env: Record<string, string | undefined> = process.env,
): Promise<{
  configured: boolean;
  source: 'db' | 'env' | 'none';
  hookUrlMasked: string | null;
  lastDeployAt: string | null;
  lastDeployStatus: string | null;
  rawUrl: string;
}> {
  let dbUrl = '';
  let lastDeployAt: string | null = null;
  let lastDeployStatus: string | null = null;

  try {
    const { data } = await db
      .from('mst_ai_acquisition_records')
      .select('payload')
      .eq('user_id', ownerId)
      .eq('record_type', ASHISTA_SETTINGS_RECORD_TYPE)
      .eq('id', ASHISTA_SETTINGS_RECORD_ID)
      .maybeSingle();

    if (data?.payload && typeof data.payload === 'object') {
      dbUrl = String(data.payload.cloudflareDeployHook || '').trim();
      lastDeployAt = data.payload.lastDeployAt ? String(data.payload.lastDeployAt) : null;
      lastDeployStatus = data.payload.lastDeployStatus ? String(data.payload.lastDeployStatus) : null;
    }
  } catch {
    // non-fatal
  }

  const envUrl = String(env.ASHISTA_CLOUDFLARE_DEPLOY_HOOK || '').trim();
  const effectiveUrl = dbUrl || envUrl;
  const source: 'db' | 'env' | 'none' = dbUrl ? 'db' : envUrl ? 'env' : 'none';
  const hookUrlMasked = effectiveUrl
    ? `${effectiveUrl.slice(0, 38)}...${effectiveUrl.slice(-6)}`
    : null;

  return {
    configured: Boolean(effectiveUrl),
    source,
    hookUrlMasked,
    lastDeployAt,
    lastDeployStatus,
    rawUrl: effectiveUrl,
  };
}

export async function saveAshistaDeployHookConfig(
  db: SupabaseClient,
  ownerId: string,
  deployHookUrl: string,
  isSafeHttpsChecker: (urlStr: string) => { safe: boolean; reason?: string },
): Promise<{ configured: boolean; hookUrlMasked: string | null }> {
  const trimmed = String(deployHookUrl || '').trim();
  if (trimmed) {
    const safety = isSafeHttpsChecker(trimmed);
    if (!safety.safe) {
      throw new Error(safety.reason || 'Deploy Hook URLが安全基準を満たしていません。');
    }
  }

  const { data: existing } = await db
    .from('mst_ai_acquisition_records')
    .select('payload')
    .eq('user_id', ownerId)
    .eq('record_type', ASHISTA_SETTINGS_RECORD_TYPE)
    .eq('id', ASHISTA_SETTINGS_RECORD_ID)
    .maybeSingle();

  const existingPayload = existing?.payload && typeof existing.payload === 'object' ? existing.payload : {};
  const nowIso = new Date().toISOString();

  const { error } = await db.from('mst_ai_acquisition_records').upsert(
    {
      user_id: ownerId,
      id: ASHISTA_SETTINGS_RECORD_ID,
      record_type: ASHISTA_SETTINGS_RECORD_TYPE,
      title: 'アシスタ大垣 Cloudflare Pages連携設定',
      status: 'active',
      payload: {
        ...existingPayload,
        cloudflareDeployHook: trimmed,
        updatedAt: nowIso,
      },
      updated_at: nowIso,
    },
    { onConflict: 'user_id,id' },
  );
  if (error) throw error;

  return {
    configured: Boolean(trimmed),
    hookUrlMasked: trimmed ? `${trimmed.slice(0, 38)}...${trimmed.slice(-6)}` : null,
  };
}

export async function triggerAshistaCloudflareDeploy(params: {
  db: SupabaseClient;
  ownerId: string;
  isSafeHttpsChecker: (urlStr: string) => { safe: boolean; reason?: string };
  env?: Record<string, string | undefined>;
}): Promise<{ triggered: boolean; status: string; reason?: string }> {
  const { db, ownerId, isSafeHttpsChecker, env = process.env } = params;
  const hook = await getAshistaDeployHookConfig(db, ownerId, env);
  if (!hook.rawUrl) {
    return { triggered: false, status: 'not_configured', reason: 'Cloudflare Deploy Hook URLが未設定です。' };
  }

  const safety = isSafeHttpsChecker(hook.rawUrl);
  if (!safety.safe) {
    return { triggered: false, status: 'blocked', reason: safety.reason };
  }

  const nowIso = new Date().toISOString();
  let statusText = 'triggered';
  let triggered = false;
  let failureReason = '';

  try {
    const resp = await fetch(hook.rawUrl, { method: 'POST' });
    triggered = resp.ok;
    statusText = resp.ok ? `success_${resp.status}` : `http_${resp.status}`;
    if (!resp.ok) {
      failureReason = `Cloudflare Deploy Hook応答エラー (HTTP ${resp.status})`;
    }
  } catch (err: any) {
    statusText = 'network_error';
    failureReason = err?.message || 'Cloudflare Deploy Hookへの送信に失敗しました。';
  }

  try {
    const { data: existing } = await db
      .from('mst_ai_acquisition_records')
      .select('payload')
      .eq('user_id', ownerId)
      .eq('record_type', ASHISTA_SETTINGS_RECORD_TYPE)
      .eq('id', ASHISTA_SETTINGS_RECORD_ID)
      .maybeSingle();

    const existingPayload = existing?.payload && typeof existing.payload === 'object' ? existing.payload : {};
    await db.from('mst_ai_acquisition_records').upsert(
      {
        user_id: ownerId,
        id: ASHISTA_SETTINGS_RECORD_ID,
        record_type: ASHISTA_SETTINGS_RECORD_TYPE,
        title: 'アシスタ大垣 Cloudflare Pages連携設定',
        status: 'active',
        payload: {
          ...existingPayload,
          lastDeployAt: nowIso,
          lastDeployStatus: statusText,
        },
        updated_at: nowIso,
      },
      { onConflict: 'user_id,id' },
    );
  } catch {
    // non-fatal
  }

  return {
    triggered,
    status: statusText,
    ...(failureReason ? { reason: failureReason } : {}),
  };
}

export async function upsertAshistaArticle(params: {
  db: SupabaseClient;
  ownerId: string;
  input: Record<string, any>;
  isSafeHttpsChecker: (urlStr: string) => { safe: boolean; reason?: string };
  env?: Record<string, string | undefined>;
  triggerDeployOnPublish?: boolean;
}): Promise<{ article: AshistaArticleDto; deploy: { triggered: boolean; status: string; reason?: string } | null }> {
  const { db, ownerId, input, isSafeHttpsChecker, env = process.env, triggerDeployOnPublish = true } = params;

  const title = String(input.title || '').trim();
  if (!title) {
    throw new Error('記事タイトルは必須です。');
  }

  const rawBody = String(input.bodyHtml ?? input.body ?? input.content ?? '').trim();
  if (!rawBody) {
    throw new Error('記事本文は必須です。');
  }

  const articleId = String(input.id || `ashista-article-${Date.now()}-${randomUUID().slice(0, 6)}`).trim();
  const { data: existing } = await db
    .from('mst_ai_acquisition_records')
    .select('id, status, payload, created_at')
    .eq('user_id', ownerId)
    .eq('id', articleId)
    .eq('record_type', ASHISTA_ARTICLE_RECORD_TYPE)
    .maybeSingle();

  const existingPayload = existing?.payload && typeof existing.payload === 'object' ? existing.payload : {};
  const category = String(input.category || existingPayload.category || ASHISTA_ARTICLE_CATEGORIES[0]).trim();
  const keywords = splitKeywordList(input.keywords ?? input.keyword ?? existingPayload.keywords ?? existingPayload.keyword);
  const keyword = String(input.keyword || keywords[0] || '').trim();
  const description = String(input.description ?? input.metaDescription ?? existingPayload.metaDescription ?? '').trim();
  const bodyHtml = normalizeBodyToSafeHtml(rawBody);
  const eyecatchImage = sanitizeAshistaMediaUrl(
    input.eyecatchImage ?? input.thumbnailUrl ?? existingPayload.eyecatchImage ?? existingPayload.thumbnailUrl,
  );
  const videoUrl = sanitizeAshistaMediaUrl(input.videoUrl ?? existingPayload.videoUrl);
  const statusInput = input.status ?? input.publishStatus ?? existing?.status ?? '下書き';
  const publish = isAshistaPublishedStatus(statusInput, statusInput);
  const normalizedStatus: '公開' | '下書き' = publish ? '公開' : '下書き';

  const cleanSlug = buildReadableArticleSlug({
    title,
    slug: typeof input.slug === 'string' && input.slug.trim() ? input.slug.trim() : existingPayload.slug,
    existingId: articleId,
    keyword,
    keywords,
    category,
  });

  const nowIso = new Date().toISOString();
  const publishedDate = String(
    input.publishedAt ||
      input.publishedDate ||
      existingPayload.publishedDate ||
      nowIso.slice(0, 10),
  ).replace(/\./g, '-');

  const payload = {
    ...existingPayload,
    brand: 'ashista',
    slug: cleanSlug,
    category,
    keyword,
    keywords: keywords.length > 0 ? keywords : keyword ? [keyword] : [],
    metaTitle: title,
    metaDescription: description,
    excerpt: description,
    bodyHtml,
    body: bodyHtml,
    content: bodyHtml,
    eyecatchImage,
    thumbnailUrl: eyecatchImage,
    heroImage: eyecatchImage,
    videoUrl,
    publishStatus: normalizedStatus,
    publishedDate,
    publishedAt: publishedDate,
    publishedUrl: `${ASHISTA_SITE_URL}/blog/${cleanSlug}/`,
  };

  const { error } = await db.from('mst_ai_acquisition_records').upsert(
    {
      user_id: ownerId,
      id: articleId,
      record_type: ASHISTA_ARTICLE_RECORD_TYPE,
      title,
      product_id: null,
      status: normalizedStatus,
      payload,
      updated_at: nowIso,
    },
    { onConflict: 'user_id,id' },
  );
  if (error) throw error;

  let deploy: { triggered: boolean; status: string; reason?: string } | null = null;
  if (triggerDeployOnPublish && normalizedStatus === '公開') {
    deploy = await triggerAshistaCloudflareDeploy({ db, ownerId, isSafeHttpsChecker, env });
  }

  return {
    article: mapRowToAshistaArticle({
      id: articleId,
      title,
      status: normalizedStatus,
      payload,
      created_at: existing?.created_at || nowIso,
      updated_at: nowIso,
    }),
    deploy,
  };
}

export async function deleteAshistaArticle(
  db: SupabaseClient,
  ownerId: string,
  articleId: string,
): Promise<{ deleted: boolean }> {
  const { error } = await db
    .from('mst_ai_acquisition_records')
    .delete()
    .eq('user_id', ownerId)
    .eq('record_type', ASHISTA_ARTICLE_RECORD_TYPE)
    .eq('id', articleId);
  if (error) throw error;
  return { deleted: true };
}

// =========================================================================
// Ashista Official LINE Settings & Webhook (@436zbvpf) — Strict Isolation
// =========================================================================

function isMissingTableError(error: any): boolean {
  const msg = String(error?.message || '').toLowerCase();
  const code = String(error?.code || '').toUpperCase();
  return code === '42P01' || code === 'PGRST205' || msg.includes('does not exist') || msg.includes('could not find the table');
}

function normalizeAshistaLineSettingsRow(row: any): AshistaLineSettingsDto {
  const def = createDefaultAshistaLineSettings();
  if (!row || typeof row !== 'object') return def;

  const rawRich = row.rich_menu_config && typeof row.rich_menu_config === 'object' ? row.rich_menu_config : {};
  const rawActions = Array.isArray(rawRich.actions) ? rawRich.actions : [];
  const actions: RichMenuActionItem[] = def.richMenuConfig.actions.map((fallback, idx) => {
    const candidate = rawActions[idx];
    if (!candidate || typeof candidate !== 'object') return fallback;
    const type = candidate.type === 'message' ? 'message' : 'uri';
    const label = String(candidate.label || fallback.label).trim().slice(0, 20) || fallback.label;
    const value = String(candidate.value || fallback.value).trim().slice(0, 1000) || fallback.value;
    return { type, label, value };
  });

  const rawRules = Array.isArray(row.keyword_rules) ? row.keyword_rules : [];
  const keywordRules: AshistaLineKeywordRule[] = rawRules.length > 0
    ? rawRules
        .map((r: any, idx: number) => ({
          id: String(r?.id || `rule-${idx + 1}`),
          keywords: Array.isArray(r?.keywords)
            ? r.keywords.map((k: any) => String(k || '').trim()).filter(Boolean)
            : splitKeywordList(r?.keywords),
          matchType: r?.matchType === 'exact' ? ('exact' as const) : ('contains' as const),
          replyMessage: String(r?.replyMessage || '').trim(),
          enabled: r?.enabled !== false,
        }))
        .filter((r: AshistaLineKeywordRule) => r.keywords.length > 0 || r.replyMessage)
    : def.keywordRules;

  return {
    botUserId: row.bot_user_id ? String(row.bot_user_id) : null,
    richMenuId: row.rich_menu_id ? String(row.rich_menu_id) : null,
    richMenuConfig: {
      title: String(rawRich.title || def.richMenuConfig.title).trim().slice(0, 300),
      chatBarText: String(rawRich.chatBarText || def.richMenuConfig.chatBarText).trim().slice(0, 14),
      layout: 'grid-2x2',
      actions,
    },
    greetingEnabled: row.greeting_enabled !== false,
    greetingMessage: typeof row.greeting_message === 'string' && row.greeting_message.trim()
      ? row.greeting_message
      : def.greetingMessage,
    afterHoursEnabled: row.after_hours_enabled !== false,
    afterHoursMessage: typeof row.after_hours_message === 'string' && row.after_hours_message.trim()
      ? row.after_hours_message
      : def.afterHoursMessage,
    keywordRules,
    updatedAt: row.updated_at ? String(row.updated_at) : null,
  };
}

export async function getAshistaLineSettings(db: SupabaseClient, ownerId?: string | null): Promise<AshistaLineSettingsDto> {
  if (ownerId) {
    const { data, error } = await db
      .from('ashista_line_settings')
      .select('*')
      .eq('owner_id', ownerId)
      .maybeSingle();

    if (!error) {
      if (data) return normalizeAshistaLineSettingsRow(data);
    } else if (!isMissingTableError(error)) {
      throw error;
    }
  } else {
    const { data, error } = await db
      .from('ashista_line_settings')
      .select('*')
      .limit(1)
      .maybeSingle();
    if (!error && data) return normalizeAshistaLineSettingsRow(data);
  }

  // Fallback to isolated mst_ai_acquisition_records config if migration wasn't applied yet
  let fbQuery = db
    .from('mst_ai_acquisition_records')
    .select('payload, updated_at')
    .eq('record_type', ASHISTA_LINE_FALLBACK_RECORD_TYPE)
    .eq('id', ASHISTA_LINE_FALLBACK_RECORD_ID)
    .limit(1);
  if (ownerId) {
    fbQuery = fbQuery.eq('user_id', ownerId);
  }
  const { data: fbRow } = await fbQuery.maybeSingle();
  if (fbRow?.payload) {
    return normalizeAshistaLineSettingsRow({
      ...fbRow.payload,
      updated_at: fbRow.updated_at,
    });
  }
  return createDefaultAshistaLineSettings();
}

async function persistAshistaLineSettings(
  db: SupabaseClient,
  ownerId: string,
  settings: AshistaLineSettingsDto,
): Promise<AshistaLineSettingsDto> {
  const nowIso = new Date().toISOString();
  const rowPayload = {
    owner_id: ownerId,
    bot_user_id: settings.botUserId,
    rich_menu_id: settings.richMenuId,
    rich_menu_config: settings.richMenuConfig,
    greeting_enabled: settings.greetingEnabled,
    greeting_message: settings.greetingMessage,
    after_hours_enabled: settings.afterHoursEnabled,
    after_hours_message: settings.afterHoursMessage,
    keyword_rules: settings.keywordRules,
    updated_at: nowIso,
  };

  const { data, error } = await db
    .from('ashista_line_settings')
    .upsert(rowPayload, { onConflict: 'owner_id' })
    .select('*')
    .single();

  if (!error && data) {
    return normalizeAshistaLineSettingsRow(data);
  }

  if (error && !isMissingTableError(error)) {
    throw error;
  }

  // Fallback persistence (strictly ashista_line_config record type)
  await db.from('mst_ai_acquisition_records').upsert(
    {
      user_id: ownerId,
      id: ASHISTA_LINE_FALLBACK_RECORD_ID,
      record_type: ASHISTA_LINE_FALLBACK_RECORD_TYPE,
      title: 'アシスタ公式LINE設定',
      status: 'active',
      payload: rowPayload,
      updated_at: nowIso,
    },
    { onConflict: 'user_id,id' },
  );

  return { ...settings, updatedAt: nowIso };
}

export async function saveAshistaLineAutoReplySettings(
  db: SupabaseClient,
  ownerId: string,
  input: {
    greetingEnabled?: boolean;
    greetingMessage?: string;
    afterHoursEnabled?: boolean;
    afterHoursMessage?: string;
    keywordRules?: AshistaLineKeywordRule[];
  },
): Promise<AshistaLineSettingsDto> {
  const current = await getAshistaLineSettings(db, ownerId);
  const nextRules = Array.isArray(input.keywordRules)
    ? input.keywordRules
        .map((r, idx) => ({
          id: String(r?.id || `rule-${idx + 1}`).trim(),
          keywords: Array.isArray(r?.keywords)
            ? r.keywords.map((k) => String(k || '').trim()).filter(Boolean)
            : splitKeywordList(r?.keywords),
          matchType: (r?.matchType === 'exact' ? 'exact' : 'contains') as 'exact' | 'contains',
          replyMessage: String(r?.replyMessage || '').trim(),
          enabled: r?.enabled !== false,
        }))
        .filter((r) => r.keywords.length > 0 && r.replyMessage.length > 0)
    : current.keywordRules;

  return persistAshistaLineSettings(db, ownerId, {
    ...current,
    greetingEnabled: input.greetingEnabled !== undefined ? Boolean(input.greetingEnabled) : current.greetingEnabled,
    greetingMessage:
      typeof input.greetingMessage === 'string' && input.greetingMessage.trim()
        ? input.greetingMessage.trim().slice(0, 4000)
        : current.greetingMessage,
    afterHoursEnabled:
      input.afterHoursEnabled !== undefined ? Boolean(input.afterHoursEnabled) : current.afterHoursEnabled,
    afterHoursMessage:
      typeof input.afterHoursMessage === 'string' && input.afterHoursMessage.trim()
        ? input.afterHoursMessage.trim().slice(0, 4000)
        : current.afterHoursMessage,
    keywordRules: nextRules,
  });
}

export async function saveAndDeployAshistaRichMenu(params: {
  db: SupabaseClient;
  ownerId: string;
  accessToken: string;
  title: string;
  chatBarText: string;
  actions: RichMenuActionItem[];
  imageBase64?: string;
  imageMimeType?: 'image/png' | 'image/jpeg' | '';
  deployToLineApi?: boolean;
}): Promise<{
  settings: AshistaLineSettingsDto;
  deployedToLine: boolean;
  richMenuId: string | null;
  warning?: string;
}> {
  const { db, ownerId, accessToken, deployToLineApi = true } = params;
  const title = String(params.title || '').trim().slice(0, 300);
  const chatBarText = String(params.chatBarText || '').trim().slice(0, 14);
  if (!title || !chatBarText) {
    throw new Error('リッチメニュー管理名と下部バー表示名（最大14文字）を入力してください。');
  }
  if (!Array.isArray(params.actions) || params.actions.length !== 4) {
    throw new Error('アシスタ公式LINEのリッチメニューは4枠（2×2）で設定してください。');
  }

  const layoutBounds = getRichMenuLayoutAreas('grid-2x2');
  const validatedActions: RichMenuActionItem[] = [];
  const areas = params.actions.map((action, index) => {
    const label = String(action?.label || '').trim();
    const value = String(action?.value || '').trim();
    if (!label || label.length > 20 || !value || value.length > 1000) {
      throw new Error(`枠${index + 1}のラベル（20文字以内）と設定値を入力してください。`);
    }
    const bounds = layoutBounds[index];
    if (action.type === 'uri') {
      let url: URL;
      try {
        url = new URL(value);
      } catch {
        throw new Error(`枠${index + 1}のURL形式が正しくありません。`);
      }
      if (url.protocol !== 'https:') {
        throw new Error(`枠${index + 1}のURLは https:// のみ指定できます。`);
      }
      validatedActions.push({ type: 'uri', label, value: url.toString() });
      return { bounds, action: { type: 'uri', label, uri: url.toString() } };
    }
    validatedActions.push({ type: 'message', label, value });
    return { bounds, action: { type: 'message', label, text: value } };
  });

  const current = await getAshistaLineSettings(db, ownerId);
  const updatedConfig: AshistaRichMenuConfig = {
    title,
    chatBarText,
    layout: 'grid-2x2',
    actions: validatedActions,
  };

  const hasImage = Boolean(params.imageBase64 && params.imageMimeType);
  if (!deployToLineApi || !accessToken) {
    const saved = await persistAshistaLineSettings(db, ownerId, {
      ...current,
      richMenuConfig: updatedConfig,
    });
    return {
      settings: saved,
      deployedToLine: false,
      richMenuId: saved.richMenuId,
      warning: !accessToken
        ? '設定内容を保存しました（LINE API反映には ASHISTA_LINE_CHANNEL_ACCESS_TOKEN の設定が必要です）。'
        : undefined,
    };
  }

  if (!hasImage) {
    throw new Error('LINE公式アカウントへ反映するには、2500×1686（1MB以下のPNGまたはJPEG）のメニュー画像を選択してください。');
  }

  const mime = params.imageMimeType === 'image/jpeg' ? 'image/jpeg' : 'image/png';
  const imageBuffer = Buffer.from(String(params.imageBase64), 'base64');
  const isPng = imageBuffer.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]));
  const isJpeg = imageBuffer[0] === 255 && imageBuffer[1] === 216 && imageBuffer[2] === 255;
  if (!imageBuffer.length || imageBuffer.length > 1024 * 1024 || (mime === 'image/png' && !isPng) || (mime === 'image/jpeg' && !isJpeg)) {
    throw new Error('リッチメニュー画像は1MB以下の有効なPNGまたはJPEGを指定してください。');
  }

  // 1. Create rich menu
  const createResp = await fetch('https://api.line.me/v2/bot/richmenu', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      size: { width: RICH_MENU_WIDTH, height: RICH_MENU_HEIGHT },
      selected: true,
      name: title,
      chatBarText,
      areas,
    }),
  });
  const createBody = (await createResp.json().catch(() => ({}))) as { richMenuId?: string; message?: string };
  if (!createResp.ok || !createBody.richMenuId) {
    throw new Error(createBody.message || `LINEリッチメニュー作成に失敗しました (HTTP ${createResp.status})`);
  }

  const newRichMenuId = createBody.richMenuId;

  // 2. Upload image
  const uploadResp = await fetch(
    `https://api-data.line.me/v2/bot/richmenu/${encodeURIComponent(newRichMenuId)}/content`,
    {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': mime,
      },
      body: imageBuffer,
    },
  );
  if (!uploadResp.ok) {
    const errText = await uploadResp.text().catch(() => '');
    await fetch(`https://api.line.me/v2/bot/richmenu/${encodeURIComponent(newRichMenuId)}`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${accessToken}` },
    }).catch(() => undefined);
    throw new Error(`リッチメニュー画像のアップロードに失敗しました (${uploadResp.status}): ${errText}`);
  }

  // 3. Set as default rich menu for all users
  const defaultResp = await fetch(
    `https://api.line.me/v2/bot/user/all/richmenu/${encodeURIComponent(newRichMenuId)}`,
    {
      method: 'POST',
      headers: { Authorization: `Bearer ${accessToken}` },
    },
  );
  if (!defaultResp.ok) {
    const errBody = (await defaultResp.json().catch(() => ({}))) as { message?: string };
    throw new Error(errBody.message || `デフォルトリッチメニューの適用に失敗しました (HTTP ${defaultResp.status})`);
  }

  // Cleanup previous rich menu if replaced
  if (current.richMenuId && current.richMenuId !== newRichMenuId) {
    await fetch(`https://api.line.me/v2/bot/richmenu/${encodeURIComponent(current.richMenuId)}`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${accessToken}` },
    }).catch(() => undefined);
  }

  const saved = await persistAshistaLineSettings(db, ownerId, {
    ...current,
    richMenuId: newRichMenuId,
    richMenuConfig: updatedConfig,
  });

  return {
    settings: saved,
    deployedToLine: true,
    richMenuId: newRichMenuId,
  };
}

export function verifyLineWebhookSignature(rawBody: Buffer, signatureHeader: string, channelSecret: string): boolean {
  if (!channelSecret || !signatureHeader || !Buffer.isBuffer(rawBody)) return false;
  const expected = createHmac('sha256', channelSecret).update(rawBody).digest();
  let received: Buffer;
  try {
    received = Buffer.from(signatureHeader, 'base64');
  } catch {
    return false;
  }
  if (received.length !== expected.length) return false;
  return timingSafeEqual(received, expected);
}

export async function processAshistaLineWebhookEvent(params: {
  event: any;
  settings: AshistaLineSettingsDto;
  accessToken: string;
  now?: Date;
}): Promise<{
  action: 'greeting' | 'keyword' | 'after_hours' | 'ignored';
  replied: boolean;
  ruleId?: string;
}> {
  const { event, settings, accessToken, now = new Date() } = params;
  const replyToken = typeof event?.replyToken === 'string' ? event.replyToken.trim() : '';
  if (!replyToken || replyToken === '00000000000000000000000000000000' || replyToken === 'ffffffffffffffffffffffffffffffff') {
    return { action: 'ignored', replied: false };
  }

  let replyText = '';
  let action: 'greeting' | 'keyword' | 'after_hours' | 'ignored' = 'ignored';
  let matchedRuleId: string | undefined;

  if (event?.type === 'follow') {
    if (settings.greetingEnabled && settings.greetingMessage.trim()) {
      replyText = settings.greetingMessage.trim();
      action = 'greeting';
    }
  } else if (event?.type === 'message' && event?.message?.type === 'text') {
    const incomingText = String(event.message.text || '');
    const matchedRule = findMatchingAshistaKeywordRule(incomingText, settings.keywordRules);
    if (matchedRule) {
      replyText = matchedRule.replyMessage;
      action = 'keyword';
      matchedRuleId = matchedRule.id;
    } else if (settings.afterHoursEnabled && settings.afterHoursMessage.trim()) {
      const afterHours = isAshistaAfterHoursJst(now);
      if (afterHours.isAfterHours) {
        replyText = settings.afterHoursMessage.trim();
        action = 'after_hours';
      }
    }
  }

  if (!replyText || !accessToken) {
    return { action, replied: false, ruleId: matchedRuleId };
  }

  const resp = await fetch('https://api.line.me/v2/bot/message/reply', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      replyToken,
      messages: [{ type: 'text', text: replyText.slice(0, 4900) }],
    }),
  });

  if (!resp.ok) {
    const errText = await resp.text().catch(() => '');
    throw new Error(`LINE reply failed (${resp.status}): ${errText}`);
  }

  return { action, replied: true, ruleId: matchedRuleId };
}

// =========================================================================
// Ashista Inquiries & Individual Resend Email Sending (Zero CRM/Inbox Mixing)
// =========================================================================

export function mapAshistaInquiryRow(row: any): AshistaInquiryDto {
  return {
    id: String(row.id),
    kind: (['care_manager', 'recruit', 'contact'].includes(row.kind) ? row.kind : 'contact') as AshistaInquiryKind,
    name: String(row.name || ''),
    organization: String(row.organization || ''),
    phone: String(row.phone || ''),
    email: String(row.email || ''),
    message: String(row.message || ''),
    status: (['new', 'in_progress', 'done'].includes(row.status) ? row.status : 'new') as AshistaInquiryStatus,
    memo: String(row.memo || ''),
    repliedAt: row.replied_at ? String(row.replied_at) : null,
    lastReplySubject: row.last_reply_subject ? String(row.last_reply_subject) : null,
    lastReplyBody: row.last_reply_body ? String(row.last_reply_body) : null,
    replyHistory: Array.isArray(row.reply_history) ? row.reply_history : [],
    createdAt: String(row.created_at || new Date().toISOString()),
    updatedAt: String(row.updated_at || row.created_at || new Date().toISOString()),
  };
}

function formatPlainTextToEmailHtml(bodyText: string): string {
  const escaped = escapeHtml(bodyText)
    .replace(/\r?\n/g, '<br />');
  return [
    '<!doctype html>',
    '<html lang="ja">',
    '<body style="margin:0;padding:24px;background:#faf8f5;font-family:\'Hiragino Sans\',\'Yu Gothic\',sans-serif;color:#241f1c;line-height:1.75;font-size:15px;">',
    '<div style="max-width:600px;margin:0 auto;background:#ffffff;border:1px solid #e7e2da;border-radius:12px;padding:28px;">',
    `<div style="white-space:normal;word-break:break-word;">${escaped}</div>`,
    '<hr style="border:none;border-top:1px solid #e7e2da;margin:24px 0 16px;" />',
    '<div style="font-size:12px;color:#57534e;line-height:1.6;">',
    '<strong>アシスタ大垣｜高齢者生活支援サービス（運営：有限会社MST）</strong><br />',
    '〒503-0981 岐阜県大垣市桧町127番地<br />',
    `電話：${ASHISTA_BUSINESS_RULES.phone}（${ASHISTA_BUSINESS_RULES.hours}）<br />`,
    `メール：${ASHISTA_SENDER_EMAIL} ／ Web：${ASHISTA_SITE_URL}/`,
    '</div>',
    '</div>',
    '</body>',
    '</html>',
  ].join('');
}

async function sendAshistaResendEmail(params: {
  resendApiKey: string;
  to: string[];
  subject: string;
  text: string;
}): Promise<{ ok: boolean; id?: string; error?: string }> {
  const cleanKey = String(params.resendApiKey || '').trim();
  if (!cleanKey) {
    return { ok: false, error: 'RESEND_API_KEY未設定' };
  }
  const resp = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${cleanKey}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      from: ASHISTA_SENDER_DISPLAY,
      to: params.to,
      reply_to: ASHISTA_SENDER_EMAIL,
      subject: params.subject,
      text: params.text,
      html: formatPlainTextToEmailHtml(params.text),
    }),
  });
  const body = (await resp.json().catch(() => ({}))) as { id?: string; message?: string };
  if (!resp.ok) {
    return { ok: false, error: body.message || `Resend HTTP ${resp.status}` };
  }
  return { ok: true, id: body.id };
}

function inquiryKindLabel(kind: AshistaInquiryKind): string {
  if (kind === 'care_manager') return 'ケアマネ・福祉事業者様からのご依頼・ご相談';
  if (kind === 'recruit') return 'メンバー応募・採用エントリー';
  return '一般のお問い合わせ・利用相談';
}

export async function createAshistaInquiry(params: {
  db: SupabaseClient;
  ownerId: string;
  input: Record<string, any>;
  env?: Record<string, string | undefined>;
}): Promise<{
  inquiry: AshistaInquiryDto;
  emailStatus: { applicantSent: boolean; adminSent: boolean; skippedReason?: string };
}> {
  const { db, ownerId, input, env = process.env } = params;
  const kind = (['care_manager', 'recruit', 'contact'].includes(String(input.kind || ''))
    ? String(input.kind)
    : 'contact') as AshistaInquiryKind;
  const name = String(input.name || '').trim().slice(0, 120);
  const organization = String(input.organization || '').trim().slice(0, 200);
  const phone = String(input.phone || '').trim().slice(0, 60);
  const email = String(input.email || '').trim().toLowerCase().slice(0, 200);
  const message = String(input.message || '').trim().slice(0, 8000);

  if (!name || !phone || !message) {
    throw new Error('お名前・お電話番号・お問い合わせ内容は必須です。');
  }
  if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    throw new Error('メールアドレスの形式が正しくありません。');
  }

  const { data: inserted, error } = await db
    .from('ashista_inquiries')
    .insert({
      owner_id: ownerId,
      kind,
      name,
      organization,
      phone,
      email,
      message,
      status: 'new',
      memo: '',
    })
    .select('*')
    .single();

  if (error || !inserted) {
    throw error || new Error('お問い合わせの保存に失敗しました。');
  }

  const inquiry = mapAshistaInquiryRow(inserted);
  const resendKey = String(env.RESEND_API_KEY || '').trim();
  const adminEmail = String(env.ASHISTA_ADMIN_EMAIL || ASHISTA_SENDER_EMAIL).trim();
  const kindLabel = inquiryKindLabel(kind);

  if (!resendKey) {
    return {
      inquiry,
      emailStatus: { applicantSent: false, adminSent: false, skippedReason: 'RESEND_API_KEY未設定' },
    };
  }

  let applicantSent = false;
  let adminSent = false;

  if (email) {
    const autoReplyText = [
      `${name} 様`,
      '',
      'この度は「アシスタ大垣」へお問い合わせいただき、誠にありがとうございます。',
      '以下の内容で受け付けいたしました。担当者にて確認の上、順次ご連絡いたします。',
      '',
      '----------------------------------------',
      `種別：${kindLabel}`,
      `お名前：${name}`,
      ...(organization ? [`ご所属・ご関係：${organization}`] : []),
      `お電話番号：${phone}`,
      `内容：\n${message}`,
      '----------------------------------------',
      '',
      `お急ぎの場合はお電話（${ASHISTA_BUSINESS_RULES.phone}／${ASHISTA_BUSINESS_RULES.hours}）または公式LINE（${ASHISTA_BUSINESS_RULES.lineUrl}）でも承っております。`,
      'なお、本メールへそのままご返信いただくことも可能です。',
    ].join('\n');

    const res1 = await sendAshistaResendEmail({
      resendApiKey: resendKey,
      to: [email],
      subject: `【アシスタ大垣】${kind === 'recruit' ? 'ご応募' : 'お問い合わせ'}を受け付けました`,
      text: autoReplyText,
    }).catch(() => ({ ok: false }));
    applicantSent = res1.ok;
  }

  const adminBody = [
    `アシスタ大垣 新HPから新しい${kindLabel}が届きました。`,
    '',
    `日時：${new Date(inquiry.createdAt).toLocaleString('ja-JP', { timeZone: 'Asia/Tokyo' })}`,
    `種別：${kindLabel}`,
    `お名前：${name}`,
    `ご所属・ご関係：${organization || '（未入力）'}`,
    `電話番号：${phone}`,
    `メールアドレス：${email || '（未入力）'}`,
    '',
    '【内容】',
    message,
    '',
    'OS管理画面の「アシスタ問い合わせ・応募一覧」からステータス管理・個別メール返信が行えます。',
  ].join('\n');

  const res2 = await sendAshistaResendEmail({
    resendApiKey: resendKey,
    to: [adminEmail],
    subject: `【アシスタ大垣 新着】${kind === 'recruit' ? '応募' : kind === 'care_manager' ? 'ケアマネ依頼' : '相談'}: ${name} 様`,
    text: adminBody,
  }).catch(() => ({ ok: false }));
  adminSent = res2.ok;

  return {
    inquiry,
    emailStatus: { applicantSent, adminSent },
  };
}

export async function listAshistaInquiries(
  db: SupabaseClient,
  ownerId: string,
  filters?: { kind?: string; status?: string },
): Promise<AshistaInquiryDto[]> {
  let query = db
    .from('ashista_inquiries')
    .select('*')
    .eq('owner_id', ownerId)
    .order('created_at', { ascending: false })
    .limit(200);

  if (filters?.kind && ['care_manager', 'recruit', 'contact'].includes(filters.kind)) {
    query = query.eq('kind', filters.kind);
  }
  if (filters?.status && ['new', 'in_progress', 'done'].includes(filters.status)) {
    query = query.eq('status', filters.status);
  }

  const { data, error } = await query;
  if (error) throw error;
  return (Array.isArray(data) ? data : []).map(mapAshistaInquiryRow);
}

export async function updateAshistaInquiry(
  db: SupabaseClient,
  ownerId: string,
  inquiryId: string,
  patch: { status?: AshistaInquiryStatus; memo?: string },
): Promise<AshistaInquiryDto> {
  const updateFields: Record<string, any> = {
    updated_at: new Date().toISOString(),
  };
  if (patch.status && ['new', 'in_progress', 'done'].includes(patch.status)) {
    updateFields.status = patch.status;
  }
  if (typeof patch.memo === 'string') {
    updateFields.memo = patch.memo.slice(0, 5000);
  }

  const { data, error } = await db
    .from('ashista_inquiries')
    .update(updateFields)
    .eq('owner_id', ownerId)
    .eq('id', inquiryId)
    .select('*')
    .maybeSingle();

  if (error) throw error;
  if (!data) throw new Error('対象のお問い合わせが見つかりません。');
  return mapAshistaInquiryRow(data);
}

export async function replyToAshistaInquiry(params: {
  db: SupabaseClient;
  ownerId: string;
  inquiryId: string;
  subject: string;
  body: string;
  markStatus?: AshistaInquiryStatus;
  env?: Record<string, string | undefined>;
}): Promise<{ inquiry: AshistaInquiryDto; resendMessageId?: string }> {
  const { db, ownerId, inquiryId, env = process.env } = params;
  const subject = String(params.subject || '').trim().slice(0, 200);
  const body = String(params.body || '').trim().slice(0, 10000);
  if (!subject || !body) {
    throw new Error('件名と返信本文を入力してください。');
  }

  const resendKey = String(env.RESEND_API_KEY || '').trim();
  if (!resendKey) {
    const err = new Error('メール送信サービス（RESEND_API_KEY）が未設定です。') as Error & { statusCode?: number };
    err.statusCode = 503;
    throw err;
  }

  const { data: existing, error: fetchErr } = await db
    .from('ashista_inquiries')
    .select('*')
    .eq('owner_id', ownerId)
    .eq('id', inquiryId)
    .maybeSingle();

  if (fetchErr) throw fetchErr;
  if (!existing) {
    const err = new Error('対象のお問い合わせが見つかりません。') as Error & { statusCode?: number };
    err.statusCode = 404;
    throw err;
  }

  const targetEmail = String(existing.email || '').trim();
  if (!targetEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(targetEmail)) {
    throw new Error('この問い合わせには有効な返信先メールアドレスが登録されていません。お電話にてご連絡ください。');
  }

  const sent = await sendAshistaResendEmail({
    resendApiKey: resendKey,
    to: [targetEmail],
    subject,
    text: body,
  });

  if (!sent.ok) {
    throw new Error(sent.error || 'メール送信に失敗しました。');
  }

  const nowIso = new Date().toISOString();
  const prevHistory = Array.isArray(existing.reply_history) ? existing.reply_history : [];
  const nextHistory: AshistaInquiryReplyHistoryItem[] = [
    ...prevHistory,
    {
      id: sent.id || `reply-${Date.now()}`,
      subject,
      body,
      toEmail: targetEmail,
      sentAt: nowIso,
    },
  ];

  const nextStatus =
    params.markStatus && ['new', 'in_progress', 'done'].includes(params.markStatus)
      ? params.markStatus
      : existing.status === 'new'
        ? 'in_progress'
        : existing.status;

  const { data: updated, error: updateErr } = await db
    .from('ashista_inquiries')
    .update({
      status: nextStatus,
      replied_at: nowIso,
      last_reply_subject: subject,
      last_reply_body: body,
      reply_history: nextHistory,
      updated_at: nowIso,
    })
    .eq('owner_id', ownerId)
    .eq('id', inquiryId)
    .select('*')
    .single();

  if (updateErr) throw updateErr;
  return {
    inquiry: mapAshistaInquiryRow(updated),
    resendMessageId: sent.id,
  };
}
