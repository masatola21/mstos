import { createHmac, randomUUID, timingSafeEqual } from 'node:crypto';
import { promises as dnsPromises } from 'node:dns';
import type { SupabaseClient } from '@supabase/supabase-js';
import { buildReadableArticleSlug } from '../src/utils/articleSlug.js';
import { splitKeywordList } from '../src/utils/articleSeoPolicy.js';
import { validateAshistaSlug } from '../src/utils/ashistaBlogSeoCheck.js';
import { prepareAshistaEmailPayload } from '../src/utils/ashistaEmailSignature.js';
import {
  getRichMenuLayoutAreas,
  RICH_MENU_HEIGHT,
  RICH_MENU_WIDTH,
  type RichMenuActionItem,
} from '../src/utils/lineRichMenuLayouts.js';
import {
  ALLOWED_ARTICLE_IMAGE_MIME_TYPES,
  MAX_ARTICLE_IMAGE_BYTES,
  OWN_MEDIA_IMAGES_BUCKET,
} from '../src/utils/articleImageUpload.js';
import {
  EMAIL_ATTACHMENTS_BUCKET,
  downloadResendAttachmentBytes,
  fetchResendReceivingAttachments,
  ingestAndStoreInboundAttachments,
  normalizeContentId,
  type DownloadedInboundAttachment,
  type StoredInboundAttachmentMeta,
} from './inboundEmailAttachments.js';

export const ASHISTA_SITE_URL = 'https://ashista.mstcorp.info';
export const ASHISTA_ARTICLE_RECORD_TYPE = 'ashista_article';
export const ASHISTA_SETTINGS_RECORD_TYPE = 'ashista_settings';
export const ASHISTA_SETTINGS_RECORD_ID = 'ashista_site_settings';
export const ASHISTA_EMAIL_BACKUP_SETTINGS_RECORD_ID = 'ashista_email_backup_settings';
export const ASHISTA_EMAIL_BACKUP_STATE_RECORD_TYPE = 'ashista_email_backup_state';
export const ASHISTA_LINE_FALLBACK_RECORD_TYPE = 'ashista_line_config';
export const ASHISTA_LINE_FALLBACK_RECORD_ID = 'ashista_line_settings';
export const ASHISTA_EMAIL_MESSAGE_RECORD_TYPE = 'ashista_email_message';
export const ASHISTA_EMAIL_OUTBOX_RECORD_TYPE = 'ashista_email_outbox';
export const ASHISTA_EMAIL_BLOCKLIST_RECORD_TYPE = 'ashista_email_blocklist';

export const ASHISTA_SENDER_EMAIL = 'ashista@mstcorp.info';
export const ASHISTA_SENDER_DISPLAY = 'アシスタ大垣 <ashista@mstcorp.info>';
export const DEFAULT_ASHISTA_BACKUP_EMAIL = 'asistaogaki@gmail.com';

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
    regularCondition: '月2回以上の継続契約',
    trialCondition: '初回1回のみ・初回後1週間以内の定期申込で継続OK',
    trialWithTransportPer30Min: 1900,
    trialWithTransportMin60Min: 3800,
    regularWithTransportPer30Min: 1900,
    regularWithTransportMin60Min: 3800,
    spotPer30Min: 2400,
    spotMin60Min: 4800,
    spotWithTransportPer30Min: 2900,
    spotWithTransportMin60Min: 5800,
    nightEarlyMultiplier: 1.25,
    nightEarlyHours: '18:00〜翌8:00',
    minimumDuration: '最低60分（以降30分単位・30分未満切り上げ）',
    ogakiTravelFee: '大垣市内交通費無料（市外・遠方は要相談）',
    existingSpotNote: '既にスポットで予約済み・見積もり済みの案件は、旧料金にて対応いたします。',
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

export interface AshistaRichMenuHistoryEntry {
  id: string;
  actionType: 'deploy' | 'save';
  richMenuId: string | null;
  title: string;
  chatBarText: string;
  actions: RichMenuActionItem[];
  imageUrl: string | null;
  imagePath: string | null;
  changeSummary: string;
  appliedAt: string;
}

export interface AshistaLineSettingsDto {
  botUserId: string | null;
  richMenuId: string | null;
  richMenuConfig: AshistaRichMenuConfig;
  richMenuImageUrl: string | null;
  richMenuImagePath: string | null;
  richMenuAppliedAt: string | null;
  appliedRichMenuConfig: AshistaRichMenuConfig | null;
  appliedRichMenuImageUrl: string | null;
  richMenuHistory: AshistaRichMenuHistoryEntry[];
  greetingEnabled: boolean;
  greetingMessage: string;
  afterHoursEnabled: boolean;
  afterHoursMessage: string;
  keywordRules: AshistaLineKeywordRule[];
  updatedAt: string | null;
}

export type AshistaEmailCategory =
  | 'unassigned'
  | 'care_manager'
  | 'recruit'
  | 'contact'
  | 'vendor'
  | 'archive'
  | 'spam';

export type AshistaEmailStatus = 'new' | 'in_progress' | 'done';
export type AshistaEmailBackupStatus = 'sent' | 'failed' | 'skipped' | 'pending';

export interface AshistaEmailMessageDto {
  id: string;
  ownerId: string;
  providerEmailId: string;
  fromEmail: string;
  toEmails: string[];
  subject: string;
  textBody?: string;
  htmlBody?: string;
  resolvedHtmlBody?: string;
  attachments?: StoredInboundAttachmentMeta[];
  category: AshistaEmailCategory;
  status: AshistaEmailStatus;
  isRead: boolean;
  readAt: string | null;
  memo: string;
  repliedAt: string | null;
  receivedAt: string;
  backupStatus?: AshistaEmailBackupStatus;
  backupError?: string | null;
  backupSentAt?: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface AshistaEmailBackupSettingsDto {
  backupForwardAddress: string;
  backupForwardEnabled: boolean;
  source: 'ashista_db' | 'automation_controls' | 'memory' | 'env' | 'mst_fallback' | 'default';
}

export type AshistaOutboxStatus =
  | 'draft'
  | 'awaiting_approval'
  | 'approved'
  | 'sent'
  | 'failed'
  | 'canceled';

export interface AshistaEmailOutboxDto {
  id: string;
  ownerId: string;
  targetType: 'email' | 'inquiry' | 'direct';
  sourceEmailId: string | null;
  sourceInquiryId: string | null;
  recipientName: string;
  toEmail: string;
  subject: string;
  bodyText: string;
  category: string;
  status: AshistaOutboxStatus;
  approvalNote: string;
  approvedAt: string | null;
  approvedBy: string | null;
  sentAt: string | null;
  providerMessageId: string | null;
  errorMessage: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface AshistaEmailBlocklistRuleDto {
  id: string;
  ownerId: string;
  pattern: string;
  matchType: 'exact' | 'domain';
  reason: string;
  createdAt: string;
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
  if (/^data:image\/(png|jpeg|jpg|webp);base64,[a-zA-Z0-9+/=]+$/i.test(s)) {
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
    '・定期（月2回以上の継続契約）／初回お試し：1,400円（税込）/30分（60分 2,800円〜）',
    '　※お試しは初回1回のみ・初回後1週間以内の定期申込で継続OK',
    '・スポット（都度利用）：2,400円（税込）/30分（60分 4,800円〜）',
    '※送迎発生時（+500円/30分・+1,000円/時）：初回お試し・定期 3,800円/60分（1,900円/30分）・スポット 5,800円/60分（2,900円/30分）',
    '※大垣市内交通費無料／18:00〜翌8:00は＋25%',
    '※既にスポットで予約済み・見積もり済みの案件は旧料金で対応いたします。',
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
    '・定期（月2回以上の継続契約）・初回お試し：1,400円/30分（60分 2,800円〜）',
    '・スポット（都度利用）：2,400円/30分（60分 4,800円〜）',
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
        '・定期サービス（月2回以上の継続契約）：1,400円/30分（60分 2,800円〜）',
        '・初回お試し：1,400円/30分（60分 2,800円〜）※初回1回のみ・初回後1週間以内の定期申込で継続OK',
        '・スポット（都度利用）：2,400円/30分（60分 4,800円〜）',
        '※送迎発生時（+500円/30分・+1,000円/時）：初回お試し・定期3,800円/60分（1,900円/30分）・スポット5,800円/60分（2,900円/30分）。',
        '※18:00〜翌8:00は×1.25（＋25%）、30分未満切り上げ、大垣市内交通費無料。',
        '※お支払い：翌月20日までの銀行振込、または自宅集金（手数料600円）。',
        '※既にスポットで予約済み・見積もり済みの案件は旧料金で対応いたします。',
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
    richMenuImageUrl: null,
    richMenuImagePath: null,
    richMenuAppliedAt: null,
    appliedRichMenuConfig: null,
    appliedRichMenuImageUrl: null,
    richMenuHistory: [],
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

  const explicitSlugInput = typeof input.slug === 'string' ? input.slug.trim() : '';
  const existingSlug = typeof existingPayload.slug === 'string' ? existingPayload.slug.trim() : '';
  const requireExplicitSlug = input.requireExplicitSlug === true;

  let cleanSlug = '';
  if (explicitSlugInput) {
    const validated = validateAshistaSlug(explicitSlugInput);
    if (validated.ok === false) {
      const slugErr = new Error(validated.error) as Error & { statusCode?: number; code?: string };
      slugErr.statusCode = 400;
      slugErr.code = 'INVALID_SLUG';
      throw slugErr;
    }
    cleanSlug = validated.slug;
  } else if (existingSlug && !requireExplicitSlug) {
    cleanSlug = existingSlug;
  } else if (requireExplicitSlug) {
    const slugErr = new Error('スラッグは必須です（英小文字・数字・ハイフンのみ）。') as Error & {
      statusCode?: number;
      code?: string;
    };
    slugErr.statusCode = 400;
    slugErr.code = 'INVALID_SLUG';
    throw slugErr;
  } else {
    cleanSlug = buildReadableArticleSlug({
      title,
      existingId: articleId,
      keyword,
      keywords,
      category,
    });
  }

  // Strict duplicate slug check: never silently rename a colliding slug
  const { data: peerRows, error: peerErr } = await db
    .from('mst_ai_acquisition_records')
    .select('id, title, payload')
    .eq('user_id', ownerId)
    .eq('record_type', ASHISTA_ARTICLE_RECORD_TYPE)
    .limit(500);
  if (peerErr) throw peerErr;
  const duplicatePeer = (Array.isArray(peerRows) ? peerRows : []).find(
    (row: any) =>
      String(row?.id || '') !== articleId &&
      String(row?.payload?.slug || '').trim().toLowerCase() === cleanSlug.toLowerCase(),
  );
  if (duplicatePeer) {
    const dupErr = new Error(
      `スラッグ「${cleanSlug}」は既に別記事「${duplicatePeer.title || duplicatePeer.id}」で使用されています。別のスラッグを指定してください。`,
    ) as Error & { statusCode?: number; code?: string };
    dupErr.statusCode = 409;
    dupErr.code = 'DUPLICATE_SLUG';
    throw dupErr;
  }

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

function isMissingColumnError(error: any): boolean {
  const msg = String(error?.message || '').toLowerCase();
  const code = String(error?.code || '').toUpperCase();
  return (
    code === '42703' ||
    code === 'PGRST204' ||
    msg.includes('schema cache') ||
    (msg.includes('column') && msg.includes('does not exist'))
  );
}

function normalizeRichMenuConfig(rawRich: any, fallback: AshistaRichMenuConfig): AshistaRichMenuConfig {
  const obj = rawRich && typeof rawRich === 'object' ? rawRich : {};
  const rawActions = Array.isArray(obj.actions) ? obj.actions : [];
  const actions: RichMenuActionItem[] = fallback.actions.map((fb, idx) => {
    const candidate = rawActions[idx];
    if (!candidate || typeof candidate !== 'object') return fb;
    const type = candidate.type === 'message' ? 'message' : 'uri';
    const label = String(candidate.label || fb.label).trim().slice(0, 20) || fb.label;
    const value = String(candidate.value || fb.value).trim().slice(0, 1000) || fb.value;
    return { type, label, value };
  });
  return {
    title: String(obj.title || fallback.title).trim().slice(0, 300),
    chatBarText: String(obj.chatBarText || fallback.chatBarText).trim().slice(0, 14),
    layout: 'grid-2x2',
    actions,
  };
}

function normalizeRichMenuHistory(rawHistory: any, fallbackConfig: AshistaRichMenuConfig): AshistaRichMenuHistoryEntry[] {
  if (!Array.isArray(rawHistory)) return [];
  return rawHistory
    .filter((entry) => entry && typeof entry === 'object')
    .slice(0, 40)
    .map((entry: any, idx: number) => ({
      id: String(entry.id || `rm-hist-${idx}`),
      actionType: entry.actionType === 'save' ? 'save' : 'deploy',
      richMenuId: entry.richMenuId ? String(entry.richMenuId) : null,
      title: String(entry.title || fallbackConfig.title).slice(0, 300),
      chatBarText: String(entry.chatBarText || fallbackConfig.chatBarText).slice(0, 14),
      actions: normalizeRichMenuConfig({ actions: entry.actions }, fallbackConfig).actions,
      imageUrl: sanitizeAshistaMediaUrl(entry.imageUrl) || null,
      imagePath: entry.imagePath ? String(entry.imagePath) : null,
      changeSummary: String(entry.changeSummary || '').slice(0, 500),
      appliedAt: String(entry.appliedAt || new Date().toISOString()),
    }));
}

function normalizeAshistaLineSettingsRow(row: any): AshistaLineSettingsDto {
  const def = createDefaultAshistaLineSettings();
  if (!row || typeof row !== 'object') return def;

  const richMenuConfig = normalizeRichMenuConfig(row.rich_menu_config, def.richMenuConfig);
  const appliedRichMenuConfig =
    row.applied_rich_menu_config && typeof row.applied_rich_menu_config === 'object'
      ? normalizeRichMenuConfig(row.applied_rich_menu_config, richMenuConfig)
      : null;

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

  const richMenuImageUrl = sanitizeAshistaMediaUrl(row.rich_menu_image_url) || null;
  const appliedRichMenuImageUrl = sanitizeAshistaMediaUrl(row.applied_rich_menu_image_url) || null;

  return {
    botUserId: row.bot_user_id ? String(row.bot_user_id) : null,
    richMenuId: row.rich_menu_id ? String(row.rich_menu_id) : null,
    richMenuConfig,
    richMenuImageUrl: richMenuImageUrl || appliedRichMenuImageUrl,
    richMenuImagePath: row.rich_menu_image_path ? String(row.rich_menu_image_path) : null,
    richMenuAppliedAt: row.rich_menu_applied_at ? String(row.rich_menu_applied_at) : null,
    appliedRichMenuConfig:
      appliedRichMenuConfig ||
      (row.rich_menu_id && row.rich_menu_config && typeof row.rich_menu_config === 'object'
        ? richMenuConfig
        : null),
    appliedRichMenuImageUrl: appliedRichMenuImageUrl || (row.rich_menu_id ? richMenuImageUrl : null),
    richMenuHistory: normalizeRichMenuHistory(row.rich_menu_history, def.richMenuConfig),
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

function mergeAshistaLineSettings(
  primary: AshistaLineSettingsDto,
  mirror: AshistaLineSettingsDto | null,
): AshistaLineSettingsDto {
  if (!mirror) return primary;
  const primaryHasExt = Boolean(
    primary.richMenuImageUrl || primary.appliedRichMenuImageUrl || primary.richMenuHistory.length > 0,
  );
  if (primaryHasExt && primary.richMenuHistory.length >= mirror.richMenuHistory.length) {
    return primary;
  }
  return {
    ...primary,
    richMenuImageUrl: primary.richMenuImageUrl || mirror.richMenuImageUrl,
    richMenuImagePath: primary.richMenuImagePath || mirror.richMenuImagePath,
    richMenuAppliedAt: primary.richMenuAppliedAt || mirror.richMenuAppliedAt,
    appliedRichMenuConfig: primary.appliedRichMenuConfig || mirror.appliedRichMenuConfig,
    appliedRichMenuImageUrl: primary.appliedRichMenuImageUrl || mirror.appliedRichMenuImageUrl,
    richMenuHistory:
      primary.richMenuHistory.length >= mirror.richMenuHistory.length
        ? primary.richMenuHistory
        : mirror.richMenuHistory,
  };
}

export async function getAshistaLineSettings(
  db: SupabaseClient,
  ownerIdOrIds?: string | string[] | null,
): Promise<AshistaLineSettingsDto> {
  const ownerIds = Array.isArray(ownerIdOrIds)
    ? ownerIdOrIds.map((v) => String(v || '').trim()).filter(Boolean)
    : ownerIdOrIds
      ? [String(ownerIdOrIds).trim()]
      : [];

  let primaryDto: AshistaLineSettingsDto | null = null;
  if (ownerIds.length > 0) {
    const { data, error } = await db
      .from('ashista_line_settings')
      .select('*')
      .in('owner_id', ownerIds)
      .order('updated_at', { ascending: false })
      .limit(1)
      .maybeSingle();

    if (!error) {
      if (data) primaryDto = normalizeAshistaLineSettingsRow(data);
    } else if (!isMissingTableError(error)) {
      throw error;
    }
  } else {
    const { data, error } = await db
      .from('ashista_line_settings')
      .select('*')
      .limit(1)
      .maybeSingle();
    if (!error && data) primaryDto = normalizeAshistaLineSettingsRow(data);
  }

  let mirrorDto: AshistaLineSettingsDto | null = null;
  try {
    let fbQuery = db
      .from('mst_ai_acquisition_records')
      .select('payload, updated_at')
      .eq('record_type', ASHISTA_LINE_FALLBACK_RECORD_TYPE)
      .eq('id', ASHISTA_LINE_FALLBACK_RECORD_ID)
      .limit(1);
    if (ownerIds.length > 0) {
      fbQuery = fbQuery.in('user_id', ownerIds);
    }
    const { data: fbRow } = await fbQuery.maybeSingle();
    if (fbRow?.payload) {
      mirrorDto = normalizeAshistaLineSettingsRow({
        ...fbRow.payload,
        updated_at: fbRow.updated_at,
      });
    }
  } catch {
    // non-fatal when mirror table isn't initialized in unit tests
  }

  if (primaryDto) {
    return mergeAshistaLineSettings(primaryDto, mirrorDto);
  }
  if (mirrorDto) {
    return mirrorDto;
  }
  return createDefaultAshistaLineSettings();
}

async function persistAshistaLineSettings(
  db: SupabaseClient,
  ownerId: string,
  settings: AshistaLineSettingsDto,
): Promise<AshistaLineSettingsDto> {
  const nowIso = new Date().toISOString();
  const basePayload: Record<string, any> = {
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
  const extendedPayload: Record<string, any> = {
    ...basePayload,
    rich_menu_image_url: settings.richMenuImageUrl,
    rich_menu_image_path: settings.richMenuImagePath,
    rich_menu_applied_at: settings.richMenuAppliedAt,
    applied_rich_menu_config: settings.appliedRichMenuConfig,
    applied_rich_menu_image_url: settings.appliedRichMenuImageUrl,
    rich_menu_history: settings.richMenuHistory.slice(0, 40),
  };

  let primarySaved: AshistaLineSettingsDto | null = null;
  let needMirrorSave = false;

  const { data, error } = await db
    .from('ashista_line_settings')
    .upsert(extendedPayload, { onConflict: 'owner_id' })
    .select('*')
    .single();

  if (!error && data) {
    primarySaved = normalizeAshistaLineSettingsRow(data);
  } else if (error && isMissingColumnError(error)) {
    needMirrorSave = true;
    const retry = await db
      .from('ashista_line_settings')
      .upsert(basePayload, { onConflict: 'owner_id' })
      .select('*')
      .single();
    if (!retry.error && retry.data) {
      primarySaved = normalizeAshistaLineSettingsRow({
        ...retry.data,
        ...extendedPayload,
      });
    } else if (retry.error && !isMissingTableError(retry.error)) {
      throw retry.error;
    }
  } else if (error && isMissingTableError(error)) {
    needMirrorSave = true;
  } else if (error) {
    throw error;
  }

  if (needMirrorSave || primarySaved?.richMenuImageUrl !== settings.richMenuImageUrl) {
    try {
      await db.from('mst_ai_acquisition_records').upsert(
        {
          user_id: ownerId,
          id: ASHISTA_LINE_FALLBACK_RECORD_ID,
          record_type: ASHISTA_LINE_FALLBACK_RECORD_TYPE,
          title: 'アシスタ公式LINE設定',
          status: 'active',
          payload: extendedPayload,
          updated_at: nowIso,
        },
        { onConflict: 'user_id,id' },
      );
    } catch {
      // non-fatal
    }
  }

  return primarySaved ? mergeAshistaLineSettings(primarySaved, { ...settings, updatedAt: nowIso }) : { ...settings, updatedAt: nowIso };
}

async function storeAshistaRichMenuImage(params: {
  db: SupabaseClient;
  ownerId: string;
  imageBuffer: Buffer;
  mimeType: 'image/png' | 'image/jpeg';
}): Promise<{ imageUrl: string; imagePath: string | null }> {
  const { db, ownerId, imageBuffer, mimeType } = params;
  const ext = mimeType === 'image/jpeg' ? 'jpg' : 'png';
  const safeUser = ownerId.replace(/[^a-zA-Z0-9_-]/g, '') || 'ashista';
  const storagePath = `${safeUser}/ashista-rich-menu/${Date.now()}-${randomUUID().slice(0, 8)}.${ext}`;

  if ((db as any)?.storage && typeof (db as any).storage.from === 'function') {
    try {
      let uploadRes = await db.storage
        .from(OWN_MEDIA_IMAGES_BUCKET)
        .upload(storagePath, imageBuffer, { contentType: mimeType, upsert: false });

      if (uploadRes.error && /bucket.*not.*found|not found/i.test(uploadRes.error.message || '')) {
        const { error: bucketErr } = await db.storage.createBucket(OWN_MEDIA_IMAGES_BUCKET, {
          public: true,
          fileSizeLimit: MAX_ARTICLE_IMAGE_BYTES,
          allowedMimeTypes: [...ALLOWED_ARTICLE_IMAGE_MIME_TYPES],
        });
        if (!bucketErr || /already exists/i.test(bucketErr.message || '')) {
          uploadRes = await db.storage
            .from(OWN_MEDIA_IMAGES_BUCKET)
            .upload(storagePath, imageBuffer, { contentType: mimeType, upsert: false });
        }
      }

      if (!uploadRes.error) {
        const { data: pubData } = db.storage.from(OWN_MEDIA_IMAGES_BUCKET).getPublicUrl(storagePath);
        if (pubData?.publicUrl) {
          return { imageUrl: pubData.publicUrl, imagePath: storagePath };
        }
      }
    } catch {
      // Fallback to persisted data URL below
    }
  }

  return {
    imageUrl: `data:${mimeType};base64,${imageBuffer.toString('base64')}`,
    imagePath: null,
  };
}

function detectImageMimeType(buf: Buffer): 'image/png' | 'image/jpeg' | null {
  if (buf.length >= 8 && buf.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))) {
    return 'image/png';
  }
  if (buf.length >= 3 && buf[0] === 255 && buf[1] === 216 && buf[2] === 255) {
    return 'image/jpeg';
  }
  return null;
}

async function resolveExistingRichMenuImageBytes(params: {
  db: SupabaseClient;
  imagePath: string | null;
  imageUrl: string | null;
  isSafeHttpsChecker?: (urlStr: string) => { safe: boolean; reason?: string };
}): Promise<{ buffer: Buffer; mimeType: 'image/png' | 'image/jpeg' } | null> {
  const { db, imagePath, imageUrl, isSafeHttpsChecker } = params;

  if (imageUrl && imageUrl.startsWith('data:image/')) {
    const m = imageUrl.match(/^data:(image\/(?:png|jpeg|jpg));base64,(.+)$/i);
    if (m) {
      const buffer = Buffer.from(m[2], 'base64');
      const detected = detectImageMimeType(buffer);
      if (detected && buffer.length <= 1024 * 1024) {
        return { buffer, mimeType: detected };
      }
    }
  }

  if (imagePath && (db as any)?.storage && typeof (db as any).storage.from === 'function') {
    try {
      const dl = await db.storage.from(OWN_MEDIA_IMAGES_BUCKET).download(imagePath);
      if (!dl.error && dl.data) {
        const arr = await dl.data.arrayBuffer();
        const buffer = Buffer.from(arr);
        const detected = detectImageMimeType(buffer);
        if (detected && buffer.length <= 1024 * 1024) {
          return { buffer, mimeType: detected };
        }
      }
    } catch {
      // try URL fallback
    }
  }

  if (imageUrl && imageUrl.startsWith('https://')) {
    const safe = isSafeHttpsChecker ? isSafeHttpsChecker(imageUrl) : { safe: true };
    if (safe.safe) {
      try {
        const resp = await fetch(imageUrl, { signal: AbortSignal.timeout(8000) });
        if (resp.ok) {
          const arr = await resp.arrayBuffer();
          const buffer = Buffer.from(arr);
          const detected = detectImageMimeType(buffer);
          if (detected && buffer.length <= 1024 * 1024) {
            return { buffer, mimeType: detected };
          }
        }
      } catch {
        // non-fatal
      }
    }
  }

  return null;
}

function buildRichMenuChangeSummary(params: {
  prevConfig: AshistaRichMenuConfig | null;
  nextConfig: AshistaRichMenuConfig;
  imageUpdated: boolean;
  actionType: 'deploy' | 'save';
}): string {
  const { prevConfig, nextConfig, imageUpdated, actionType } = params;
  const changes: string[] = [];

  if (!prevConfig) {
    changes.push(actionType === 'deploy' ? '初回リッチメニューをLINEへ反映' : '初回設定を保存');
  } else {
    if (imageUpdated) changes.push('メニュー画像を更新');
    if (prevConfig.title !== nextConfig.title) changes.push(`管理名変更（${nextConfig.title}）`);
    if (prevConfig.chatBarText !== nextConfig.chatBarText) changes.push(`下部バー変更（${nextConfig.chatBarText}）`);
    const changedSlots: number[] = [];
    for (let i = 0; i < 4; i += 1) {
      const a = prevConfig.actions[i];
      const b = nextConfig.actions[i];
      if (!a || !b || a.type !== b.type || a.label !== b.label || a.value !== b.value) {
        changedSlots.push(i + 1);
      }
    }
    if (changedSlots.length > 0) {
      changes.push(`枠${changedSlots.join('・')}の設定を変更`);
    }
  }

  if (changes.length === 0) {
    changes.push(actionType === 'deploy' ? '現行設定を再反映' : '設定を上書き保存');
  }
  const suffix = actionType === 'deploy' ? '【LINE反映】' : '【設定保存のみ】';
  return `${suffix} ${changes.join(' / ')}`;
}

export async function syncAshistaAppliedRichMenuFromLineIfNeeded(params: {
  db: SupabaseClient;
  ownerId: string;
  accessToken: string;
  settings: AshistaLineSettingsDto;
}): Promise<AshistaLineSettingsDto> {
  const { db, ownerId, accessToken, settings } = params;
  if (!accessToken) return settings;
  if (settings.appliedRichMenuImageUrl && settings.appliedRichMenuConfig && settings.richMenuId) {
    return settings;
  }

  let activeMenuId = settings.richMenuId;
  if (!activeMenuId) {
    try {
      const defaultRes = await fetch('https://api.line.me/v2/bot/user/all/richmenu', {
        headers: { Authorization: `Bearer ${accessToken}` },
      });
      if (defaultRes.ok) {
        const defaultBody = (await defaultRes.json().catch(() => ({}))) as { richMenuId?: string };
        if (defaultBody.richMenuId) activeMenuId = defaultBody.richMenuId;
      }
    } catch {
      // non-fatal
    }
  }

  if (!activeMenuId) return settings;

  let nextAppliedConfig = settings.appliedRichMenuConfig || settings.richMenuConfig;
  let nextImageUrl = settings.appliedRichMenuImageUrl || settings.richMenuImageUrl;
  let nextImagePath = settings.richMenuImagePath;
  let hydrated = false;

  if (!settings.appliedRichMenuConfig || !settings.richMenuId) {
    try {
      const metaRes = await fetch(`https://api.line.me/v2/bot/richmenu/${encodeURIComponent(activeMenuId)}`, {
        headers: { Authorization: `Bearer ${accessToken}` },
      });
      if (metaRes.ok) {
        const meta = (await metaRes.json().catch(() => ({}))) as any;
        const areas = Array.isArray(meta?.areas) ? meta.areas : [];
        if (areas.length === 4) {
          const actions: RichMenuActionItem[] = areas.map((area: any, idx: number) => {
            const act = area?.action || {};
            const fallback = nextAppliedConfig.actions[idx] || createDefaultAshistaRichMenuConfig().actions[idx];
            if (act.type === 'message') {
              return {
                type: 'message',
                label: String(act.label || fallback.label).slice(0, 20),
                value: String(act.text || fallback.value).slice(0, 1000),
              };
            }
            return {
              type: 'uri',
              label: String(act.label || fallback.label).slice(0, 20),
              value: String(act.uri || fallback.value).slice(0, 1000),
            };
          });
          nextAppliedConfig = {
            title: String(meta?.name || nextAppliedConfig.title).slice(0, 300),
            chatBarText: String(meta?.chatBarText || nextAppliedConfig.chatBarText).slice(0, 14),
            layout: 'grid-2x2',
            actions,
          };
          hydrated = true;
        }
      }
    } catch {
      // non-fatal
    }
  }

  if (!nextImageUrl) {
    try {
      const imgRes = await fetch(
        `https://api-data.line.me/v2/bot/richmenu/${encodeURIComponent(activeMenuId)}/content`,
        { headers: { Authorization: `Bearer ${accessToken}` } },
      );
      if (imgRes.ok) {
        const arr = await imgRes.arrayBuffer();
        const buf = Buffer.from(arr);
        const detected = detectImageMimeType(buf);
        if (detected && buf.length > 0 && buf.length <= 1024 * 1024) {
          const stored = await storeAshistaRichMenuImage({
            db,
            ownerId,
            imageBuffer: buf,
            mimeType: detected,
          });
          nextImageUrl = stored.imageUrl;
          nextImagePath = stored.imagePath;
          hydrated = true;
        }
      }
    } catch {
      // non-fatal
    }
  }

  if (!hydrated) return settings;

  const nowIso = settings.richMenuAppliedAt || settings.updatedAt || new Date().toISOString();
  const nextHistory =
    settings.richMenuHistory.length > 0
      ? settings.richMenuHistory
      : [
          {
            id: `rm-sync-${Date.now()}`,
            actionType: 'deploy' as const,
            richMenuId: activeMenuId,
            title: nextAppliedConfig.title,
            chatBarText: nextAppliedConfig.chatBarText,
            actions: nextAppliedConfig.actions,
            imageUrl: nextImageUrl,
            imagePath: nextImagePath,
            changeSummary: '【LINE同期】LINE公式アカウント上の適用中メニューを取得',
            appliedAt: nowIso,
          },
        ];

  return persistAshistaLineSettings(db, ownerId, {
    ...settings,
    richMenuId: activeMenuId,
    richMenuConfig: settings.richMenuConfig || nextAppliedConfig,
    richMenuImageUrl: settings.richMenuImageUrl || nextImageUrl,
    richMenuImagePath: settings.richMenuImagePath || nextImagePath,
    richMenuAppliedAt: settings.richMenuAppliedAt || nowIso,
    appliedRichMenuConfig: nextAppliedConfig,
    appliedRichMenuImageUrl: nextImageUrl,
    richMenuHistory: nextHistory,
  });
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
  isSafeHttpsChecker?: (urlStr: string) => { safe: boolean; reason?: string };
}): Promise<{
  settings: AshistaLineSettingsDto;
  deployedToLine: boolean;
  richMenuId: string | null;
  warning?: string;
}> {
  const { db, ownerId, accessToken, deployToLineApi = true, isSafeHttpsChecker } = params;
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

  let uploadedImageBuffer: Buffer | null = null;
  let uploadedImageMime: 'image/png' | 'image/jpeg' | null = null;
  let nextImageUrl = current.richMenuImageUrl;
  let nextImagePath = current.richMenuImagePath;
  const hasNewUpload = Boolean(params.imageBase64 && params.imageMimeType);

  if (hasNewUpload) {
    const mime = params.imageMimeType === 'image/jpeg' ? 'image/jpeg' : 'image/png';
    const imageBuffer = Buffer.from(String(params.imageBase64), 'base64');
    const detected = detectImageMimeType(imageBuffer);
    if (!imageBuffer.length || imageBuffer.length > 1024 * 1024 || detected !== mime) {
      throw new Error('リッチメニュー画像は1MB以下の有効なPNGまたはJPEGを指定してください。');
    }
    const stored = await storeAshistaRichMenuImage({ db, ownerId, imageBuffer, mimeType: mime });
    uploadedImageBuffer = imageBuffer;
    uploadedImageMime = mime;
    nextImageUrl = stored.imageUrl;
    nextImagePath = stored.imagePath;
  }

  const nowIso = new Date().toISOString();

  if (!deployToLineApi || !accessToken) {
    const historyEntry: AshistaRichMenuHistoryEntry = {
      id: `rm-save-${Date.now()}-${randomUUID().slice(0, 6)}`,
      actionType: 'save',
      richMenuId: current.richMenuId,
      title: updatedConfig.title,
      chatBarText: updatedConfig.chatBarText,
      actions: updatedConfig.actions,
      imageUrl: nextImageUrl,
      imagePath: nextImagePath,
      changeSummary: buildRichMenuChangeSummary({
        prevConfig: current.richMenuConfig,
        nextConfig: updatedConfig,
        imageUpdated: hasNewUpload,
        actionType: 'save',
      }),
      appliedAt: nowIso,
    };
    const saved = await persistAshistaLineSettings(db, ownerId, {
      ...current,
      richMenuConfig: updatedConfig,
      richMenuImageUrl: nextImageUrl,
      richMenuImagePath: nextImagePath,
      richMenuHistory: [historyEntry, ...current.richMenuHistory].slice(0, 40),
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

  // Reuse stored image bytes if user edited labels/URLs without picking a new image file
  if (!uploadedImageBuffer || !uploadedImageMime) {
    const reused = await resolveExistingRichMenuImageBytes({
      db,
      imagePath: current.richMenuImagePath,
      imageUrl: current.richMenuImageUrl || current.appliedRichMenuImageUrl,
      isSafeHttpsChecker,
    });
    if (reused) {
      uploadedImageBuffer = reused.buffer;
      uploadedImageMime = reused.mimeType;
    }
  }

  if (!uploadedImageBuffer || !uploadedImageMime) {
    throw new Error('LINE公式アカウントへ反映するには、2500×1686（1MB以下のPNGまたはJPEG）のメニュー画像を選択してください。');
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
        'Content-Type': uploadedImageMime,
      },
      body: new Uint8Array(uploadedImageBuffer),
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

  const historyEntry: AshistaRichMenuHistoryEntry = {
    id: `rm-dep-${Date.now()}-${randomUUID().slice(0, 6)}`,
    actionType: 'deploy',
    richMenuId: newRichMenuId,
    title: updatedConfig.title,
    chatBarText: updatedConfig.chatBarText,
    actions: updatedConfig.actions,
    imageUrl: nextImageUrl,
    imagePath: nextImagePath,
    changeSummary: buildRichMenuChangeSummary({
      prevConfig: current.appliedRichMenuConfig || (current.richMenuId ? current.richMenuConfig : null),
      nextConfig: updatedConfig,
      imageUpdated: hasNewUpload,
      actionType: 'deploy',
    }),
    appliedAt: nowIso,
  };

  const saved = await persistAshistaLineSettings(db, ownerId, {
    ...current,
    richMenuId: newRichMenuId,
    richMenuConfig: updatedConfig,
    richMenuImageUrl: nextImageUrl,
    richMenuImagePath: nextImagePath,
    richMenuAppliedAt: nowIso,
    appliedRichMenuConfig: updatedConfig,
    appliedRichMenuImageUrl: nextImageUrl,
    richMenuHistory: [historyEntry, ...current.richMenuHistory].slice(0, 40),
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
  headers?: Record<string, string>;
  skipSignature?: boolean;
}): Promise<{ ok: boolean; id?: string; error?: string; sentText?: string }> {
  const cleanKey = String(params.resendApiKey || '').trim();
  if (!cleanKey) {
    return { ok: false, error: 'RESEND_API_KEY未設定' };
  }
  const prepared = prepareAshistaEmailPayload(params.text, {
    senderEmail: ASHISTA_SENDER_EMAIL,
    skipSignature: params.skipSignature,
  });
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
      text: prepared.text,
      html: prepared.html,
      ...(params.headers ? { headers: params.headers } : {}),
    }),
  });
  const body = (await resp.json().catch(() => ({}))) as { id?: string; message?: string };
  if (!resp.ok) {
    return { ok: false, error: body.message || `Resend HTTP ${resp.status}` };
  }
  return { ok: true, id: body.id, sentText: prepared.text };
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
    'OS管理画面の「アシスタ受信箱」および「アシスタ問い合わせ・応募一覧」からステータス管理・下書き承認・個別メール返信が行えます。',
  ].join('\n');

  const res2 = await sendAshistaResendEmail({
    resendApiKey: resendKey,
    to: [adminEmail],
    subject: `【アシスタ大垣 新着】${kind === 'recruit' ? '応募' : kind === 'care_manager' ? 'ケアマネ依頼' : '相談'}: ${name} 様`,
    text: adminBody,
    headers: { 'X-Ashista-System-Alert': '1' },
    skipSignature: true,
  }).catch(() => ({ ok: false }));
  adminSent = res2.ok;

  return {
    inquiry,
    emailStatus: { applicantSent, adminSent },
  };
}

export async function listAshistaInquiries(
  db: SupabaseClient,
  ownerIdOrIds: string | string[],
  filters?: { kind?: string; status?: string },
): Promise<AshistaInquiryDto[]> {
  const ownerIds = Array.isArray(ownerIdOrIds) ? ownerIdOrIds : [ownerIdOrIds];
  let query = db
    .from('ashista_inquiries')
    .select('*')
    .in('owner_id', ownerIds)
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
  ownerIdOrIds: string | string[],
  inquiryId: string,
  patch: { status?: AshistaInquiryStatus; memo?: string },
): Promise<AshistaInquiryDto> {
  const ownerIds = Array.isArray(ownerIdOrIds) ? ownerIdOrIds : [ownerIdOrIds];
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
    .in('owner_id', ownerIds)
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
  ownerIds?: string[];
  inquiryId: string;
  subject: string;
  body: string;
  markStatus?: AshistaInquiryStatus;
  env?: Record<string, string | undefined>;
}): Promise<{ inquiry: AshistaInquiryDto; resendMessageId?: string }> {
  const { db, ownerId, ownerIds = [ownerId], inquiryId, env = process.env } = params;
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
    .in('owner_id', ownerIds)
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
    .in('owner_id', ownerIds)
    .eq('id', inquiryId)
    .select('*')
    .single();

  if (updateErr) throw updateErr;

  // Record direct send into ashista_email_outbox for unified audit/history
  try {
    await insertAshistaOutboxRecord(db, {
      id: `outbox-${Date.now()}-${randomUUID().slice(0, 6)}`,
      ownerId: existing.owner_id || ownerId,
      targetType: 'inquiry',
      sourceEmailId: null,
      sourceInquiryId: inquiryId,
      recipientName: String(existing.name || ''),
      toEmail: targetEmail,
      subject,
      bodyText: body,
      category: String(existing.kind || 'contact'),
      status: 'sent',
      approvalNote: '問い合わせ一覧から直接送信',
      approvedAt: nowIso,
      approvedBy: 'direct',
      sentAt: nowIso,
      providerMessageId: sent.id || null,
      errorMessage: null,
      createdAt: nowIso,
      updatedAt: nowIso,
    });
  } catch {
    // non-fatal
  }

  return {
    inquiry: mapAshistaInquiryRow(updated),
    resendMessageId: sent.id,
  };
}

// =========================================================================
// Ashista Dedicated Email Inbox, Triage, Blocklist & Approval Outbox
// Strictly isolated from MST CRM/Inbox (ashista@mstcorp.info only)
// =========================================================================

const VALID_ASHISTA_EMAIL_CATEGORIES: AshistaEmailCategory[] = [
  'unassigned',
  'care_manager',
  'recruit',
  'contact',
  'vendor',
  'archive',
  'spam',
];
const VALID_ASHISTA_EMAIL_STATUSES: AshistaEmailStatus[] = ['new', 'in_progress', 'done'];
const VALID_ASHISTA_OUTBOX_STATUSES: AshistaOutboxStatus[] = [
  'draft',
  'awaiting_approval',
  'approved',
  'sent',
  'failed',
  'canceled',
];

export function extractPlainEmailAddress(raw: string): string {
  const s = String(raw || '').trim();
  if (!s) return '';
  const match = s.match(/<([^>]+)>/) || s.match(/([^\s<>,"']+@[^\s<>,"']+)/);
  return (match ? match[1] : s).trim().toLowerCase();
}

export function isAshistaInboundAddress(
  recipientRaw: string,
  configuredAddress = ASHISTA_SENDER_EMAIL,
): boolean {
  const addr = extractPlainEmailAddress(recipientRaw);
  if (!addr) return false;
  const targets = Array.from(
    new Set(
      [
        ASHISTA_SENDER_EMAIL,
        ...String(configuredAddress || ASHISTA_SENDER_EMAIL)
          .split(',')
          .map((entry) => extractPlainEmailAddress(entry)),
      ].filter(Boolean),
    ),
  );
  if (targets.includes(addr)) return true;
  if (/^ashista(\+[^@]+)?@([a-z0-9-]+\.)*resend\.app$/i.test(addr)) return true;
  return false;
}

export function extractForwardedHeaderAddresses(headers: any): string[] {
  if (!headers || typeof headers !== 'object') return [];
  const headerKeys = new Set([
    'to',
    'cc',
    'bcc',
    'delivered-to',
    'x-delivered-to',
    'x-forwarded-to',
    'x-original-to',
    'envelope-to',
    'x-envelope-to',
    'original-recipient',
    'x-original-recipient',
    'apparently-to',
    'x-rcpt-to',
    'resent-to',
  ]);
  const extractAllFromText = (raw: string): string[] => {
    const matches = String(raw || '').match(/[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}/gi);
    return matches ? matches.map((m) => m.trim().toLowerCase()) : [];
  };
  const extractForFromReceived = (raw: string): string[] => {
    const found: string[] = [];
    const re = /\bfor\s+<?([a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,})>?/gi;
    let m: RegExpExecArray | null;
    while ((m = re.exec(String(raw || ''))) !== null) {
      if (m[1]) found.push(m[1].trim().toLowerCase());
    }
    return found;
  };
  const candidates: string[] = [];
  const processEntry = (nameRaw: string, valRaw: unknown) => {
    const name = String(nameRaw || '').trim().toLowerCase();
    const values = Array.isArray(valRaw) ? valRaw : [valRaw];
    if (name === 'received') {
      for (const v of values) {
        if (v) candidates.push(...extractForFromReceived(String(v)));
      }
      return;
    }
    if (!headerKeys.has(name)) return;
    for (const v of values) {
      if (v) candidates.push(...extractAllFromText(String(v)));
    }
  };
  if (Array.isArray(headers)) {
    for (const entry of headers) {
      if (entry) processEntry(entry.name, entry.value);
    }
  } else {
    for (const [k, v] of Object.entries(headers)) {
      processEntry(k, v);
    }
  }
  return Array.from(new Set(candidates.filter(Boolean)));
}

export function isAshistaInboundPayload(params: {
  recipients?: string[];
  headers?: any;
  configuredAddress?: string;
}): boolean {
  const cfg = params.configuredAddress || ASHISTA_SENDER_EMAIL;
  const recipients = Array.isArray(params.recipients) ? params.recipients : [];
  if (recipients.some((r) => isAshistaInboundAddress(r, cfg))) {
    return true;
  }
  const forwarded = extractForwardedHeaderAddresses(params.headers);
  return forwarded.some((r) => isAshistaInboundAddress(r, cfg));
}

export function isAshistaMstInboxRow(
  row: { to_emails?: any; toEmails?: any } | null | undefined,
  configuredAddress = ASHISTA_SENDER_EMAIL,
): boolean {
  if (!row || typeof row !== 'object') return false;
  const rawList = row.to_emails ?? row.toEmails;
  const recipients = Array.isArray(rawList)
    ? rawList.map((v) => String(v || ''))
    : typeof rawList === 'string'
      ? rawList.split(',')
      : [];
  return recipients.some((addr) => isAshistaInboundAddress(addr, configuredAddress));
}

export async function purgeAshistaEmailsFromMstInbox(
  db: SupabaseClient,
  configuredAddress = ASHISTA_SENDER_EMAIL,
): Promise<{ migratedCount: number; deletedCount: number }> {
  let rows: any[] = [];
  try {
    let q = await db
      .from('email_inbox_messages')
      .select('id, owner_id, provider_email_id, from_email, to_emails, subject, text_body, html_body, attachments, is_read, read_at, received_at, created_at')
      .order('received_at', { ascending: false })
      .limit(500);
    if (q.error && isMissingColumnError(q.error)) {
      q = (await db
        .from('email_inbox_messages')
        .select('id, owner_id, provider_email_id, from_email, to_emails, subject, text_body, html_body, received_at, created_at')
        .order('received_at', { ascending: false })
        .limit(500)) as any;
    }
    if (q.error || !Array.isArray(q.data)) {
      return { migratedCount: 0, deletedCount: 0 };
    }
    rows = q.data.filter((row: any) => isAshistaMstInboxRow(row, configuredAddress));
  } catch {
    return { migratedCount: 0, deletedCount: 0 };
  }

  if (rows.length === 0) {
    return { migratedCount: 0, deletedCount: 0 };
  }

  let migratedCount = 0;
  let deletedCount = 0;

  for (const row of rows) {
    const ownerId = String(row.owner_id || '').trim();
    const providerEmailId = String(row.provider_email_id || `mst-migrated-${row.id}`).trim();
    const toEmails = Array.isArray(row.to_emails) ? row.to_emails : [ASHISTA_SENDER_EMAIL];
    const fromEmail = String(row.from_email || '');
    const subject = String(row.subject || '');
    const textBody = String(row.text_body || '');
    const htmlBody = String(row.html_body || '');
    const receivedAt = String(row.received_at || row.created_at || new Date().toISOString());

    let ensuredInAshista = false;

    if (ownerId) {
      try {
        const existingPrimary = await db
          .from('ashista_email_messages')
          .select('id')
          .eq('provider_email_id', providerEmailId)
          .limit(1)
          .maybeSingle();

        if (!existingPrimary.error) {
          if (existingPrimary.data) {
            ensuredInAshista = true;
          } else {
            const category = autoCategorizeAshistaEmail({ fromEmail, subject, textBody });
            const baseInsert: Record<string, any> = {
              owner_id: ownerId,
              provider_email_id: providerEmailId,
              from_email: fromEmail.slice(0, 320),
              to_emails: toEmails,
              subject: subject.slice(0, 998),
              text_body: textBody.slice(0, 200000),
              html_body: htmlBody.slice(0, 1000000),
              attachments: Array.isArray(row.attachments) ? row.attachments : [],
              category,
              status: 'new',
              is_read: Boolean(row.is_read),
              read_at: row.read_at || null,
              memo: '',
              received_at: receivedAt,
              backup_status: 'pending',
            };
            let ins = await db.from('ashista_email_messages').insert(baseInsert).select('id').maybeSingle();
            if (ins.error && isMissingColumnError(ins.error)) {
              const { backup_status: _bs, ...legacyInsert } = baseInsert;
              ins = await db.from('ashista_email_messages').insert(legacyInsert).select('id').maybeSingle();
            }
            if (!ins.error || ins.error.code === '23505') {
              ensuredInAshista = true;
              if (!ins.error) migratedCount += 1;
            }
          }
        }
      } catch {
        // try fallback table below
      }
    }

    if (ensuredInAshista || !ownerId) {
      try {
        const del = await db.from('email_inbox_messages').delete().eq('id', row.id);
        if (!del.error) deletedCount += 1;
      } catch {
        // non-fatal
      }
    }
  }

  return { migratedCount, deletedCount };
}

function hasHeaderFlag(headers: any, targetNames: string[]): boolean {
  if (!headers || typeof headers !== 'object') return false;
  const targets = new Set(targetNames.map((n) => n.toLowerCase()));
  if (Array.isArray(headers)) {
    return headers.some(
      (entry) => typeof entry?.name === 'string' && targets.has(entry.name.trim().toLowerCase()),
    );
  }
  return Object.keys(headers).some((k) => targets.has(k.trim().toLowerCase()));
}

export function isAshistaSystemSelfAlert(params: {
  fromEmail: string;
  subject: string;
  headers?: any;
}): boolean {
  const sender = extractPlainEmailAddress(params.fromEmail);
  if (sender !== ASHISTA_SENDER_EMAIL) return false;
  if (
    hasHeaderFlag(params.headers, [
      'x-ashista-system-alert',
      'x-ashista-backup-copy',
      'x-mst-backup-copy',
    ])
  ) {
    return true;
  }
  const subj = String(params.subject || '').trim();
  return subj.startsWith('【アシスタ大垣 新着】') || subj.startsWith('【アシスタ控え');
}

export function autoCategorizeAshistaEmail(params: {
  fromEmail: string;
  subject: string;
  textBody: string;
}): AshistaEmailCategory {
  const haystack = `${params.fromEmail}\n${params.subject}\n${params.textBody}`.toLowerCase();
  if (/(応募|履歴書|求人|面接|採用|スタッフ募集)/.test(haystack)) {
    return 'recruit';
  }
  if (/(ケアマネ|居宅|介護支援|包括支援|ケアプラン|担当者会議)/.test(haystack)) {
    return 'care_manager';
  }
  if (/(請求書|領収書|振込|契約|見積|resend|cloudflare|ドメイン|取引)/.test(haystack)) {
    return 'vendor';
  }
  if (/(相談|利用|見学|買い物|通院|片付け|草刈)/.test(haystack)) {
    return 'contact';
  }
  return 'unassigned';
}

function normalizeAshistaBackupStatus(raw: unknown): AshistaEmailBackupStatus {
  const s = String(raw || '').trim();
  if (s === 'sent' || s === 'failed' || s === 'skipped' || s === 'pending') return s;
  return 'skipped';
}

function mapAshistaEmailRow(row: any, includeBody = false): AshistaEmailMessageDto {
  const p = row?.payload && typeof row.payload === 'object' ? row.payload : row || {};
  const category = VALID_ASHISTA_EMAIL_CATEGORIES.includes(p.category) ? p.category : 'unassigned';
  const status = VALID_ASHISTA_EMAIL_STATUSES.includes(p.status) ? p.status : 'new';
  const rawBackupStatus = p.backup_status ?? p.backupStatus;
  const rawBackupError = p.backup_error ?? p.backupError;
  const rawBackupSentAt = p.backup_sent_at ?? p.backupSentAt;
  const dto: AshistaEmailMessageDto = {
    id: String(row.id || p.id),
    ownerId: String(row.owner_id || row.user_id || p.ownerId || ''),
    providerEmailId: String(p.provider_email_id || p.providerEmailId || ''),
    fromEmail: String(p.from_email || p.fromEmail || ''),
    toEmails: Array.isArray(p.to_emails) ? p.to_emails : Array.isArray(p.toEmails) ? p.toEmails : [],
    subject: String(p.subject || ''),
    category,
    status,
    isRead: Boolean(p.is_read ?? p.isRead),
    readAt: p.read_at || p.readAt ? String(p.read_at || p.readAt) : null,
    memo: String(p.memo || ''),
    repliedAt: p.replied_at || p.repliedAt ? String(p.replied_at || p.repliedAt) : null,
    receivedAt: String(p.received_at || p.receivedAt || row.created_at || new Date().toISOString()),
    backupStatus: normalizeAshistaBackupStatus(rawBackupStatus),
    backupError: rawBackupError ? String(rawBackupError) : null,
    backupSentAt: rawBackupSentAt ? String(rawBackupSentAt) : null,
    createdAt: String(row.created_at || p.createdAt || new Date().toISOString()),
    updatedAt: String(row.updated_at || p.updatedAt || row.created_at || new Date().toISOString()),
  };
  if (includeBody) {
    dto.textBody = String(p.text_body ?? p.textBody ?? '');
    dto.htmlBody = String(p.html_body ?? p.htmlBody ?? '');
    dto.attachments = Array.isArray(p.attachments) ? p.attachments : [];
  }
  return dto;
}

const memoryAshistaBackupSettings: Record<string, { address: string; enabled: boolean }> = {};
const memoryAshistaBackupState: Record<string, { status: AshistaEmailBackupStatus; error: string | null; sentAt: string | null }> = {};

function isValidEmailFormat(addr: string): boolean {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(addr || '').trim());
}

export async function getAshistaEmailBackupSettings(
  db: SupabaseClient | null,
  ownerIdOrIds: string | string[],
  env: Record<string, string | undefined> = process.env,
): Promise<AshistaEmailBackupSettingsDto> {
  const ownerIds = (Array.isArray(ownerIdOrIds) ? ownerIdOrIds : [ownerIdOrIds])
    .map((id) => String(id || '').trim())
    .filter(Boolean);
  const envAddress = String(env.ASHISTA_BACKUP_EMAIL || '').trim().toLowerCase();
  const envEnabledRaw = String(env.ASHISTA_BACKUP_ENABLED || '').trim().toLowerCase();
  const defaultEnabled = envEnabledRaw !== 'false';

  if (db && ownerIds.length > 0) {
    // 1. Primary isolated Ashista settings in mst_ai_acquisition_records
    try {
      const { data, error } = await db
        .from('mst_ai_acquisition_records')
        .select('payload, updated_at')
        .in('user_id', ownerIds)
        .eq('record_type', ASHISTA_SETTINGS_RECORD_TYPE)
        .eq('id', ASHISTA_EMAIL_BACKUP_SETTINGS_RECORD_ID)
        .order('updated_at', { ascending: false })
        .limit(1);

      if (!error && Array.isArray(data) && data[0]?.payload && typeof data[0].payload === 'object') {
        const p = data[0].payload;
        const addr = String(p.backupForwardAddress || p.address || '').trim().toLowerCase();
        if (addr || typeof p.backupForwardEnabled === 'boolean' || typeof p.enabled === 'boolean') {
          return {
            backupForwardAddress: addr || envAddress || DEFAULT_ASHISTA_BACKUP_EMAIL,
            backupForwardEnabled:
              typeof p.backupForwardEnabled === 'boolean'
                ? p.backupForwardEnabled
                : typeof p.enabled === 'boolean'
                  ? p.enabled
                  : defaultEnabled,
            source: 'ashista_db',
          };
        }
      }
    } catch {
      // ignore and continue fallback chain
    }

    // 2. Fallback: automation_controls
    try {
      const targetIds = ownerIds.map((id) => `ashista_email_backup_forward_${id}`);
      const { data } = await db
        .from('automation_controls')
        .select('reason, paused')
        .in('id', targetIds)
        .limit(1);

      if (Array.isArray(data) && data[0]?.reason) {
        const parsed = typeof data[0].reason === 'string' ? JSON.parse(data[0].reason) : data[0].reason;
        const addr = String(parsed?.address || '').trim().toLowerCase();
        return {
          backupForwardAddress: addr || envAddress || DEFAULT_ASHISTA_BACKUP_EMAIL,
          backupForwardEnabled:
            data[0].paused !== undefined ? !data[0].paused : Boolean(parsed?.enabled ?? defaultEnabled),
          source: 'automation_controls',
        };
      }
    } catch {
      // ignore
    }
  }

  // 3. In-memory cache
  for (const oid of ownerIds) {
    if (memoryAshistaBackupSettings[oid]) {
      return {
        backupForwardAddress: memoryAshistaBackupSettings[oid].address || DEFAULT_ASHISTA_BACKUP_EMAIL,
        backupForwardEnabled: memoryAshistaBackupSettings[oid].enabled,
        source: 'memory',
      };
    }
  }

  // 4. Env override
  if (envAddress && isValidEmailFormat(envAddress)) {
    return {
      backupForwardAddress: envAddress,
      backupForwardEnabled: defaultEnabled,
      source: 'env',
    };
  }

  return {
    backupForwardAddress: DEFAULT_ASHISTA_BACKUP_EMAIL,
    backupForwardEnabled: defaultEnabled,
    source: 'default',
  };
}

export async function saveAshistaEmailBackupSettings(
  db: SupabaseClient | null,
  ownerId: string,
  input: { backupForwardAddress?: string; backupForwardEnabled?: boolean },
): Promise<AshistaEmailBackupSettingsDto> {
  const cleanOwnerId = String(ownerId || '').trim();
  const rawAddr = typeof input.backupForwardAddress === 'string' ? input.backupForwardAddress.trim().toLowerCase() : '';
  const finalAddress = rawAddr || DEFAULT_ASHISTA_BACKUP_EMAIL;
  const finalEnabled = typeof input.backupForwardEnabled === 'boolean' ? input.backupForwardEnabled : true;

  if ((rawAddr || finalEnabled) && !isValidEmailFormat(finalAddress)) {
    throw new Error('控え転送先のメールアドレスを正しく入力してください。');
  }

  const nowIso = new Date().toISOString();
  let source: AshistaEmailBackupSettingsDto['source'] = 'memory';

  if (db && cleanOwnerId) {
    try {
      const { error } = await db.from('mst_ai_acquisition_records').upsert(
        {
          user_id: cleanOwnerId,
          id: ASHISTA_EMAIL_BACKUP_SETTINGS_RECORD_ID,
          record_type: ASHISTA_SETTINGS_RECORD_TYPE,
          title: 'アシスタ受信箱 Gmail控え自動転送設定',
          status: finalEnabled ? 'active' : 'paused',
          payload: {
            backupForwardAddress: finalAddress,
            backupForwardEnabled: finalEnabled,
            updatedAt: nowIso,
          },
          updated_at: nowIso,
        },
        { onConflict: 'user_id,id' },
      );
      if (!error) source = 'ashista_db';
    } catch {
      // fallback below
    }

    try {
      await db.from('automation_controls').upsert(
        {
          id: `ashista_email_backup_forward_${cleanOwnerId}`,
          target: 'send',
          paused: !finalEnabled,
          reason: JSON.stringify({ address: finalAddress, enabled: finalEnabled }),
          updated_by: cleanOwnerId,
          updated_at: nowIso,
        },
        { onConflict: 'id' },
      );
      if (source === 'memory') source = 'automation_controls';
    } catch {
      // ignore
    }
  }

  if (cleanOwnerId) {
    memoryAshistaBackupSettings[cleanOwnerId] = {
      address: finalAddress,
      enabled: finalEnabled,
    };
  }

  return {
    backupForwardAddress: finalAddress,
    backupForwardEnabled: finalEnabled,
    source,
  };
}

export function shouldForwardAshistaInboundEmail(options: {
  senderEmail: string;
  backupForwardAddress?: string | null;
  backupForwardEnabled?: boolean;
  osSenderEmail?: string;
  subject?: string;
  headers?: any;
  textBody?: string;
}): { shouldForward: boolean; reason?: string } {
  const {
    senderEmail,
    backupForwardAddress,
    backupForwardEnabled,
    osSenderEmail = ASHISTA_SENDER_EMAIL,
    subject = '',
    headers,
  } = options;

  if (!backupForwardEnabled) {
    return { shouldForward: false, reason: 'アシスタ控え転送が無効に設定されています' };
  }

  const cleanForward = String(backupForwardAddress || '').trim().toLowerCase();
  if (!cleanForward || !isValidEmailFormat(cleanForward)) {
    return { shouldForward: false, reason: '転送先メールアドレスが未設定または無効です' };
  }

  const cleanSender = extractPlainEmailAddress(senderEmail);
  if (!cleanSender || !isValidEmailFormat(cleanSender)) {
    return { shouldForward: false, reason: '差出人アドレスが不明または不正です' };
  }

  // Loop prevention 1: sender matches backup destination
  if (cleanSender === cleanForward) {
    return { shouldForward: false, reason: '差出人がバックアップ先アドレスと一致するためループ防止によりスキップ' };
  }

  // Loop prevention 2: sender matches Ashista sender address
  const cleanOsSender = extractPlainEmailAddress(osSenderEmail || ASHISTA_SENDER_EMAIL);
  if (cleanOsSender && cleanSender === cleanOsSender) {
    return { shouldForward: false, reason: '差出人がアシスタ送信元アドレスと一致するためループ防止によりスキップ' };
  }

  // Loop prevention 3: noreply / daemon / system addresses
  if (
    /^(no-?reply|mailer-daemon|postmaster|daemon|notifications?|bounce|auto-reply)@/i.test(cleanSender) ||
    /noreply/i.test(cleanSender)
  ) {
    return { shouldForward: false, reason: '差出人がシステム/配信専用アドレス（noreply等）のためスキップ' };
  }

  // Loop prevention 4: backup copy / system alert headers
  if (
    hasHeaderFlag(headers, [
      'x-ashista-backup-copy',
      'x-mst-backup-copy',
      'x-ashista-system-alert',
    ])
  ) {
    return { shouldForward: false, reason: '控え転送ヘッダー（X-Ashista-Backup-Copy等）を検出したためループ防止によりスキップ' };
  }

  // Exclude bounce & unsubscribe confirmation emails
  const lowerSubject = String(subject || '').toLowerCase();
  if (
    /delivery status notification|undelivered mail|failure notice|returned mail|mail delivery subsystem|mail failure|delivery failure/i.test(
      lowerSubject,
    ) ||
    /配信停止完了|オプトアウト完了|登録解除完了|unsubscribe confirmation|unsubscribe successful/i.test(lowerSubject)
  ) {
    return { shouldForward: false, reason: '不達または配信停止の通知メールのためスキップ' };
  }

  return { shouldForward: true };
}

async function updateAshistaEmailBackupState(
  db: SupabaseClient | null,
  ownerId: string,
  messageId: string,
  state: { status: AshistaEmailBackupStatus; error: string | null; sentAt: string | null },
  usedFallbackTable?: boolean,
): Promise<void> {
  if (!messageId) return;
  memoryAshistaBackupState[messageId] = state;
  if (!db) return;

  const nowIso = new Date().toISOString();
  if (!usedFallbackTable) {
    try {
      const { error } = await db
        .from('ashista_email_messages')
        .update({
          backup_status: state.status,
          backup_error: state.error,
          backup_sent_at: state.sentAt,
          updated_at: nowIso,
        })
        .eq('id', messageId);

      if (!error) return;
      if (!isMissingTableError(error) && !isMissingColumnError(error)) {
        return;
      }
      if (isMissingColumnError(error)) {
        // Table exists but backup columns not migrated yet -> persist state record in mst_ai_acquisition_records
        await db.from('mst_ai_acquisition_records').upsert(
          {
            user_id: ownerId,
            id: `ashista_backup_state_${messageId}`,
            record_type: ASHISTA_EMAIL_BACKUP_STATE_RECORD_TYPE,
            title: `Backup state: ${state.status}`,
            status: state.status,
            payload: {
              messageId,
              backup_status: state.status,
              backup_error: state.error,
              backup_sent_at: state.sentAt,
              updatedAt: nowIso,
            },
            updated_at: nowIso,
          },
          { onConflict: 'user_id,id' },
        );
        return;
      }
    } catch {
      // fall through to fallback table check
    }
  }

  // Fallback table (mst_ai_acquisition_records)
  try {
    const fb = await db
      .from('mst_ai_acquisition_records')
      .select('id, payload')
      .eq('record_type', ASHISTA_EMAIL_MESSAGE_RECORD_TYPE)
      .eq('id', messageId)
      .maybeSingle();
    if (fb.data) {
      const nextPayload = {
        ...(fb.data.payload || {}),
        backup_status: state.status,
        backup_error: state.error,
        backup_sent_at: state.sentAt,
        updatedAt: nowIso,
      };
      await db
        .from('mst_ai_acquisition_records')
        .update({ payload: nextPayload, updated_at: nowIso })
        .eq('id', messageId);
    }
  } catch {
    // non-fatal
  }
}

export async function executeAshistaEmailBackupForward(params: {
  db: SupabaseClient | null;
  ownerId: string;
  messageId: string;
  providerEmailId?: string;
  fromEmail: string;
  toEmails: string[];
  subject: string;
  textBody?: string;
  htmlBody?: string;
  receivedAt: string;
  category?: AshistaEmailCategory;
  attachments?: Array<
    | DownloadedInboundAttachment
    | {
        id?: string;
        filename?: string;
        name?: string;
        content_type?: string;
        content_id?: string | null;
        size?: number;
        content?: string;
        download_url?: string | null;
        storage_path?: string | null;
      }
  >;
  backupForwardAddress: string;
  resendApiKey?: string;
  usedFallbackTable?: boolean;
}): Promise<{ success: boolean; resendMessageId?: string; error?: string }> {
  const emailKey = String(params.resendApiKey || '').trim();
  if (!emailKey) {
    const errorMsg = 'RESEND_API_KEY が未設定です。';
    await updateAshistaEmailBackupState(
      params.db,
      params.ownerId,
      params.messageId,
      { status: 'failed', error: errorMsg, sentAt: null },
      params.usedFallbackTable,
    );
    return { success: false, error: errorMsg };
  }

  const cleanReplyTo = extractPlainEmailAddress(params.fromEmail) || ASHISTA_SENDER_EMAIL;

  let rawAttachments: any[] = Array.isArray(params.attachments) ? params.attachments : [];
  if (
    rawAttachments.length === 0 &&
    params.providerEmailId &&
    !params.providerEmailId.startsWith('sim-')
  ) {
    try {
      rawAttachments = await fetchResendReceivingAttachments(params.providerEmailId, emailKey);
    } catch {
      rawAttachments = [];
    }
  }

  const forwardAttachments: Array<{
    filename: string;
    content: string;
    content_type?: string;
    content_id?: string;
  }> = [];
  let totalAttachmentBytes = 0;
  const MAX_FORWARD_TOTAL_BYTES = 25 * 1024 * 1024;

  for (const att of rawAttachments) {
    const filename = att.filename || att.name || 'attachment';
    let base64Content = '';
    if (Buffer.isBuffer(att.buffer)) {
      base64Content = att.buffer.toString('base64');
    } else if (typeof att.content === 'string') {
      base64Content = att.content;
    }
    let contentType = att.content_type || undefined;

    if (!base64Content && att.storage_path && params.db && (params.db as any).storage) {
      try {
        const { data: blobData } = await params.db.storage
          .from(EMAIL_ATTACHMENTS_BUCKET)
          .download(att.storage_path);
        if (blobData) {
          const buf = Buffer.from(await blobData.arrayBuffer());
          base64Content = buf.toString('base64');
          contentType = contentType || blobData.type || undefined;
        }
      } catch {
        // try resend fallback
      }
    }

    if (!base64Content && (att.download_url || (params.providerEmailId && att.id))) {
      const bin = await downloadResendAttachmentBytes(
        params.providerEmailId || '',
        {
          id: att.id || filename,
          filename,
          content_type: contentType || 'application/octet-stream',
          content_id: att.content_id || null,
          download_url: att.download_url || null,
        },
        emailKey,
        10 * 1024 * 1024,
      );
      if (bin) {
        base64Content = bin.buffer.toString('base64');
        contentType = contentType || bin.contentType;
      }
    }

    if (base64Content) {
      const approxBytes = Math.floor((base64Content.length * 3) / 4);
      if (totalAttachmentBytes + approxBytes <= MAX_FORWARD_TOTAL_BYTES) {
        totalAttachmentBytes += approxBytes;
        const cleanCid = normalizeContentId(att.content_id);
        forwardAttachments.push({
          filename,
          content: base64Content,
          ...(contentType ? { content_type: contentType } : {}),
          ...(cleanCid ? { content_id: cleanCid } : {}),
        });
      }
    }
  }

  const attachmentNames =
    rawAttachments.length > 0
      ? rawAttachments.map((a) => a.filename || a.name || '名称不明ファイル').join(', ')
      : 'なし';

  const dateStr = params.receivedAt
    ? new Date(params.receivedAt).toLocaleString('ja-JP', { timeZone: 'Asia/Tokyo' })
    : new Date().toLocaleString('ja-JP', { timeZone: 'Asia/Tokyo' });

  const toDisplay = params.toEmails && params.toEmails.length > 0 ? params.toEmails.join(', ') : ASHISTA_SENDER_EMAIL;

  const headerBlock = [
    '【アシスタ受信箱・受信メール控え】',
    '受信区分: アシスタ大垣（ashista@mstcorp.info）※MST受信箱とは別管理',
    `差出人: ${params.fromEmail}`,
    `宛先: ${toDisplay}`,
    `受信日時: ${dateStr}`,
    `添付ファイル: ${attachmentNames}`,
    '--------------------------------------------------',
    '',
  ].join('\n');

  const rawBody =
    params.textBody || (params.htmlBody ? params.htmlBody.replace(/<[^>]*>/g, ' ') : '(本文なし)');
  const fullText = headerBlock + rawBody;
  const forwardSubject = `【アシスタ控え】${params.subject || '(件名なし)'}`;

  const trimmedHtml = (params.htmlBody || '').trim();
  const fullHtml = trimmedHtml
    ? `<div style="font-family:sans-serif;font-size:12px;color:#431407;background:#fff7ed;border:1px solid #fdba74;border-left:4px solid #ea580c;border-radius:8px;padding:12px 14px;margin-bottom:16px;">
        <div style="margin-bottom:4px;"><strong>【アシスタ受信箱・受信メール控え】</strong> <span style="display:inline-block;background:#ea580c;color:#ffffff;font-size:10px;font-weight:bold;padding:1px 6px;border-radius:4px;">アシスタ大垣専用</span></div>
        <div>受信区分: アシスタ大垣（${escapeHtml(ASHISTA_SENDER_EMAIL)}）※MST受信箱とは別枠</div>
        <div>差出人: ${escapeHtml(params.fromEmail)}</div>
        <div>宛先: ${escapeHtml(toDisplay)}</div>
        <div>受信日時: ${escapeHtml(dateStr)}</div>
        <div>添付ファイル: ${escapeHtml(attachmentNames)}</div>
      </div>${trimmedHtml}`
    : undefined;

  try {
    const resendPayload: Record<string, unknown> = {
      from: ASHISTA_SENDER_DISPLAY,
      to: [params.backupForwardAddress.trim()],
      subject: forwardSubject,
      text: fullText,
      reply_to: cleanReplyTo,
      headers: {
        'X-Ashista-Backup-Copy': '1',
        'X-MST-Backup-Copy': '1',
        'X-Ashista-System-Alert': '1',
      },
    };
    if (fullHtml) {
      resendPayload.html = fullHtml;
    }
    if (forwardAttachments.length > 0) {
      resendPayload.attachments = forwardAttachments;
    }

    const response = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${emailKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(resendPayload),
    });

    const result = (await response.json().catch(() => ({}))) as { id?: string; message?: string };
    if (!response.ok || !result.id) {
      const errorMsg = result.message || `Resend送信エラー (HTTP ${response.status})`;
      await updateAshistaEmailBackupState(
        params.db,
        params.ownerId,
        params.messageId,
        { status: 'failed', error: errorMsg, sentAt: null },
        params.usedFallbackTable,
      );
      return { success: false, error: errorMsg };
    }

    const sentAt = new Date().toISOString();
    await updateAshistaEmailBackupState(
      params.db,
      params.ownerId,
      params.messageId,
      { status: 'sent', error: null, sentAt },
      params.usedFallbackTable,
    );
    return { success: true, resendMessageId: result.id };
  } catch (err: any) {
    const errorMsg = err?.message || 'アシスタ控え転送中にネットワークエラーが発生しました。';
    await updateAshistaEmailBackupState(
      params.db,
      params.ownerId,
      params.messageId,
      { status: 'failed', error: errorMsg, sentAt: null },
      params.usedFallbackTable,
    );
    return { success: false, error: errorMsg };
  }
}

function mapAshistaOutboxRow(row: any): AshistaEmailOutboxDto {
  const p = row?.payload && typeof row.payload === 'object' ? row.payload : row || {};
  const status = VALID_ASHISTA_OUTBOX_STATUSES.includes(p.status) ? p.status : 'draft';
  const targetType = ['email', 'inquiry', 'direct'].includes(p.target_type || p.targetType)
    ? ((p.target_type || p.targetType) as 'email' | 'inquiry' | 'direct')
    : 'direct';
  return {
    id: String(row.id || p.id),
    ownerId: String(row.owner_id || row.user_id || p.ownerId || ''),
    targetType,
    sourceEmailId: p.source_email_id || p.sourceEmailId ? String(p.source_email_id || p.sourceEmailId) : null,
    sourceInquiryId: p.source_inquiry_id || p.sourceInquiryId ? String(p.source_inquiry_id || p.sourceInquiryId) : null,
    recipientName: String(p.recipient_name ?? p.recipientName ?? ''),
    toEmail: String(p.to_email ?? p.toEmail ?? ''),
    subject: String(p.subject ?? ''),
    bodyText: String(p.body_text ?? p.bodyText ?? ''),
    category: String(p.category ?? 'contact'),
    status,
    approvalNote: String(p.approval_note ?? p.approvalNote ?? ''),
    approvedAt: p.approved_at || p.approvedAt ? String(p.approved_at || p.approvedAt) : null,
    approvedBy: p.approved_by || p.approvedBy ? String(p.approved_by || p.approvedBy) : null,
    sentAt: p.sent_at || p.sentAt ? String(p.sent_at || p.sentAt) : null,
    providerMessageId: p.provider_message_id || p.providerMessageId ? String(p.provider_message_id || p.providerMessageId) : null,
    errorMessage: p.error_message || p.errorMessage ? String(p.error_message || p.errorMessage) : null,
    createdAt: String(row.created_at || p.createdAt || new Date().toISOString()),
    updatedAt: String(row.updated_at || p.updatedAt || row.created_at || new Date().toISOString()),
  };
}

function mapAshistaBlocklistRow(row: any): AshistaEmailBlocklistRuleDto {
  const p = row?.payload && typeof row.payload === 'object' ? row.payload : row || {};
  return {
    id: String(row.id || p.id),
    ownerId: String(row.owner_id || row.user_id || p.ownerId || ''),
    pattern: String(p.pattern || '').trim().toLowerCase(),
    matchType: p.match_type === 'domain' || p.matchType === 'domain' ? 'domain' : 'exact',
    reason: String(p.reason || ''),
    createdAt: String(row.created_at || p.createdAt || new Date().toISOString()),
  };
}

async function resolveAshistaEmailAttachmentsAndHtml(params: {
  db: SupabaseClient;
  row: any;
  apiKey: string;
}): Promise<{ resolvedHtmlBody: string; attachments: StoredInboundAttachmentMeta[] }> {
  const p = params.row?.payload && typeof params.row.payload === 'object' ? params.row.payload : params.row || {};
  const storedList: StoredInboundAttachmentMeta[] = Array.isArray(p.attachments) ? p.attachments : [];
  const providerEmailId = String(p.provider_email_id || p.providerEmailId || '').trim();
  const list =
    storedList.length > 0
      ? storedList
      : providerEmailId && !providerEmailId.startsWith('sim-') && params.apiKey
        ? await fetchResendReceivingAttachments(providerEmailId, params.apiKey).then((items) =>
            items.map((a) => ({
              id: a.id,
              filename: a.filename,
              content_type: a.content_type,
              content_id: a.content_id,
              size: Number(a.size || 0),
              download_url: a.download_url,
            })),
          )
        : [];

  let resolvedHtml = String(p.html_body ?? p.htmlBody ?? '');
  for (const att of list) {
    const cid = normalizeContentId(att.content_id);
    if (cid && resolvedHtml) {
      const apiUrl = `/api/ashista/inbox/emails/${encodeURIComponent(String(params.row.id))}/attachments/${encodeURIComponent(att.id)}?inline=1`;
      const escapedCid = cid.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      resolvedHtml = resolvedHtml.replace(new RegExp(`cid:${escapedCid}`, 'gi'), apiUrl);
    }
  }

  return { resolvedHtmlBody: resolvedHtml, attachments: list };
}

export async function listAshistaBlocklist(
  db: SupabaseClient,
  ownerIds: string[],
): Promise<AshistaEmailBlocklistRuleDto[]> {
  const { data, error } = await db
    .from('ashista_email_blocklist')
    .select('*')
    .in('owner_id', ownerIds)
    .order('created_at', { ascending: false })
    .limit(200);

  if (!error) {
    return (Array.isArray(data) ? data : []).map(mapAshistaBlocklistRow);
  }
  if (!isMissingTableError(error)) throw error;

  const fb = await db
    .from('mst_ai_acquisition_records')
    .select('id, user_id, payload, created_at')
    .in('user_id', ownerIds)
    .eq('record_type', ASHISTA_EMAIL_BLOCKLIST_RECORD_TYPE)
    .order('created_at', { ascending: false })
    .limit(200);
  if (fb.error) throw fb.error;
  return (Array.isArray(fb.data) ? fb.data : []).map(mapAshistaBlocklistRow);
}

export async function addAshistaBlocklistRule(
  db: SupabaseClient,
  ownerId: string,
  input: { pattern: string; matchType?: 'exact' | 'domain'; reason?: string },
): Promise<AshistaEmailBlocklistRuleDto> {
  const rawPattern = String(input.pattern || '').trim().toLowerCase();
  if (!rawPattern) throw new Error('ブロック対象のメールアドレスまたはドメインを入力してください。');
  const matchType: 'exact' | 'domain' =
    input.matchType === 'domain' || rawPattern.startsWith('@') ? 'domain' : 'exact';
  const pattern = matchType === 'domain' && !rawPattern.startsWith('@') ? `@${rawPattern}` : rawPattern;
  const reason = String(input.reason || '').trim().slice(0, 300);
  const id = `ashista-blk-${Date.now()}-${randomUUID().slice(0, 6)}`;
  const nowIso = new Date().toISOString();

  const { data, error } = await db
    .from('ashista_email_blocklist')
    .upsert(
      {
        owner_id: ownerId,
        pattern,
        match_type: matchType,
        reason,
      },
      { onConflict: 'owner_id,pattern' },
    )
    .select('*')
    .single();

  if (!error && data) {
    return mapAshistaBlocklistRow(data);
  }
  if (error && !isMissingTableError(error)) throw error;

  const payload = { id, ownerId, pattern, match_type: matchType, reason, createdAt: nowIso };
  const fb = await db
    .from('mst_ai_acquisition_records')
    .upsert(
      {
        user_id: ownerId,
        id,
        record_type: ASHISTA_EMAIL_BLOCKLIST_RECORD_TYPE,
        title: pattern,
        status: 'active',
        payload,
        updated_at: nowIso,
      },
      { onConflict: 'user_id,id' },
    )
    .select('*')
    .single();
  if (fb.error) throw fb.error;
  return mapAshistaBlocklistRow(fb.data);
}

export async function removeAshistaBlocklistRule(
  db: SupabaseClient,
  ownerIds: string[],
  ruleId: string,
): Promise<{ deleted: boolean }> {
  const { error } = await db
    .from('ashista_email_blocklist')
    .delete()
    .in('owner_id', ownerIds)
    .eq('id', ruleId);
  if (!error) return { deleted: true };
  if (!isMissingTableError(error)) throw error;

  const fb = await db
    .from('mst_ai_acquisition_records')
    .delete()
    .in('user_id', ownerIds)
    .eq('record_type', ASHISTA_EMAIL_BLOCKLIST_RECORD_TYPE)
    .eq('id', ruleId);
  if (fb.error) throw fb.error;
  return { deleted: true };
}

function matchesAshistaBlocklist(senderEmail: string, rules: AshistaEmailBlocklistRuleDto[]): boolean {
  const cleanSender = extractPlainEmailAddress(senderEmail);
  if (!cleanSender) return false;
  const domainPart = cleanSender.includes('@') ? `@${cleanSender.split('@')[1]}` : '';
  return rules.some((rule) => {
    const p = rule.pattern.toLowerCase();
    if (!p) return false;
    if (rule.matchType === 'domain' || p.startsWith('@')) {
      const checkDomain = p.startsWith('@') ? p : `@${p}`;
      return cleanSender.endsWith(checkDomain) || domainPart === checkDomain;
    }
    return cleanSender === p;
  });
}

export async function ingestAshistaInboundEmail(params: {
  db: SupabaseClient;
  ownerId: string;
  ownerIds?: string[];
  providerEmailId: string;
  fromEmail: string;
  toEmails: string[];
  subject: string;
  textBody: string;
  htmlBody: string;
  receivedAt?: string;
  headers?: any;
  inlineAttachments?: any[];
  resendApiKey?: string;
  env?: Record<string, string | undefined>;
}): Promise<{
  saved: boolean;
  isNew: boolean;
  skippedReason?: 'system_alert' | 'blocked';
  message?: AshistaEmailMessageDto;
  backupDecision?: { shouldForward: boolean; reason?: string };
  backupResult?: { success: boolean; resendMessageId?: string; error?: string };
}> {
  const { db, ownerId, providerEmailId, fromEmail, toEmails, subject, textBody, htmlBody } = params;
  const workspaceOwnerIds = Array.from(
    new Set([ownerId, ...(Array.isArray(params.ownerIds) ? params.ownerIds : [])].filter(Boolean)),
  );
  if (isAshistaSystemSelfAlert({ fromEmail, subject, headers: params.headers })) {
    return { saved: false, isNew: false, skippedReason: 'system_alert' };
  }

  const blocklist = await listAshistaBlocklist(db, workspaceOwnerIds).catch(() => []);
  if (matchesAshistaBlocklist(fromEmail, blocklist)) {
    return { saved: false, isNew: false, skippedReason: 'blocked' };
  }

  let ingestedAttachments: { storedMeta: StoredInboundAttachmentMeta[]; downloaded: DownloadedInboundAttachment[] } = {
    storedMeta: [],
    downloaded: [],
  };
  if (
    (Array.isArray(params.inlineAttachments) && params.inlineAttachments.length > 0) ||
    (params.resendApiKey && providerEmailId && !providerEmailId.startsWith('sim-'))
  ) {
    try {
      const attRes = await ingestAndStoreInboundAttachments({
        supabase: db,
        ownerId: `${ownerId}/ashista`,
        providerEmailId,
        apiKey: params.resendApiKey || '',
        inlineAttachments: params.inlineAttachments,
      });
      ingestedAttachments = { storedMeta: attRes.storedMeta, downloaded: attRes.downloaded };
    } catch {
      // Non-fatal
    }
  }

  const nowIso = new Date().toISOString();
  const receivedAt = params.receivedAt || nowIso;
  const cleanFrom = String(fromEmail || '').slice(0, 320);
  const cleanSubject = String(subject || '').slice(0, 998);
  const cleanText = String(textBody || '').slice(0, 200000);
  const cleanHtml = String(htmlBody || '').slice(0, 1000000);
  const category = autoCategorizeAshistaEmail({
    fromEmail: cleanFrom,
    subject: cleanSubject,
    textBody: cleanText,
  });

  let savedMessage: AshistaEmailMessageDto | null = null;
  let isNew = false;
  let usedFallbackTable = false;

  // Primary table path
  const existingRes = await db
    .from('ashista_email_messages')
    .select('id, owner_id, provider_email_id, from_email, to_emails, subject, category, status, is_read, read_at, memo, replied_at, received_at, created_at, updated_at')
    .eq('owner_id', ownerId)
    .eq('provider_email_id', providerEmailId)
    .maybeSingle();

  if (!existingRes.error) {
    if (existingRes.data) {
      return { saved: true, isNew: false, message: mapAshistaEmailRow(existingRes.data, false) };
    }
    const baseInsert: Record<string, any> = {
      owner_id: ownerId,
      provider_email_id: providerEmailId,
      from_email: cleanFrom,
      to_emails: toEmails,
      subject: cleanSubject,
      text_body: cleanText,
      html_body: cleanHtml,
      attachments: ingestedAttachments.storedMeta,
      category,
      status: 'new',
      is_read: false,
      memo: '',
      received_at: receivedAt,
      backup_status: 'pending',
    };

    let { data: inserted, error: insertErr } = await db
      .from('ashista_email_messages')
      .insert(baseInsert)
      .select('*')
      .single();

    if (insertErr && isMissingColumnError(insertErr)) {
      const { backup_status: _bs, ...legacyInsert } = baseInsert;
      const retry = await db
        .from('ashista_email_messages')
        .insert(legacyInsert)
        .select('*')
        .single();
      inserted = retry.data;
      insertErr = retry.error;
    }

    if (!insertErr && inserted) {
      savedMessage = mapAshistaEmailRow(inserted, true);
      isNew = true;
    } else if (insertErr && !isMissingTableError(insertErr)) {
      throw insertErr;
    }
  } else if (!isMissingTableError(existingRes.error)) {
    throw existingRes.error;
  }

  // Fallback path (mst_ai_acquisition_records)
  if (!savedMessage) {
    usedFallbackTable = true;
    const existingFb = await db
      .from('mst_ai_acquisition_records')
      .select('*')
      .eq('user_id', ownerId)
      .eq('record_type', ASHISTA_EMAIL_MESSAGE_RECORD_TYPE);

    if (existingFb.error) throw existingFb.error;
    const dup = (existingFb.data || []).find(
      (r: any) => String(r?.payload?.provider_email_id || '') === providerEmailId,
    );
    if (dup) {
      return { saved: true, isNew: false, message: mapAshistaEmailRow(dup, false) };
    }

    const fbId = `ashista-mail-${Date.now()}-${randomUUID().slice(0, 6)}`;
    const payload = {
      id: fbId,
      ownerId,
      provider_email_id: providerEmailId,
      from_email: cleanFrom,
      to_emails: toEmails,
      subject: cleanSubject,
      text_body: cleanText,
      html_body: cleanHtml,
      attachments: ingestedAttachments.storedMeta,
      category,
      status: 'new',
      is_read: false,
      read_at: null,
      memo: '',
      replied_at: null,
      received_at: receivedAt,
      backup_status: 'pending',
      backup_error: null,
      backup_sent_at: null,
      createdAt: nowIso,
      updatedAt: nowIso,
    };
    const insFb = await db
      .from('mst_ai_acquisition_records')
      .insert({
        user_id: ownerId,
        id: fbId,
        record_type: ASHISTA_EMAIL_MESSAGE_RECORD_TYPE,
        title: cleanSubject || '(件名なし)',
        status: 'new',
        payload,
        created_at: receivedAt,
        updated_at: nowIso,
      })
      .select('*')
      .single();
    if (insFb.error) throw insFb.error;
    savedMessage = mapAshistaEmailRow(insFb.data, true);
    isNew = true;
  }

  // Backup forward to Gmail (non-fatal if email delivery fails; only for newly saved inbound messages)
  let backupDecision: { shouldForward: boolean; reason?: string } | undefined;
  let backupResult: { success: boolean; resendMessageId?: string; error?: string } | undefined;

  if (isNew && savedMessage) {
    try {
      const backupSettings = await getAshistaEmailBackupSettings(db, workspaceOwnerIds, params.env);
      backupDecision = shouldForwardAshistaInboundEmail({
        senderEmail: cleanFrom,
        backupForwardAddress: backupSettings.backupForwardAddress,
        backupForwardEnabled: backupSettings.backupForwardEnabled,
        osSenderEmail: ASHISTA_SENDER_EMAIL,
        subject: cleanSubject,
        headers: params.headers,
        textBody: cleanText,
      });

      if (backupDecision.shouldForward && backupSettings.backupForwardAddress) {
        backupResult = await executeAshistaEmailBackupForward({
          db,
          ownerId,
          messageId: savedMessage.id,
          providerEmailId,
          fromEmail: cleanFrom,
          toEmails,
          subject: cleanSubject,
          textBody: cleanText,
          htmlBody: cleanHtml,
          receivedAt,
          category,
          attachments:
            ingestedAttachments.downloaded.length > 0
              ? ingestedAttachments.downloaded
              : params.inlineAttachments,
          backupForwardAddress: backupSettings.backupForwardAddress,
          resendApiKey: params.resendApiKey,
          usedFallbackTable,
        });
        savedMessage.backupStatus = backupResult.success ? 'sent' : 'failed';
        savedMessage.backupError = backupResult.success ? null : backupResult.error || '控え転送に失敗しました';
        savedMessage.backupSentAt = backupResult.success ? new Date().toISOString() : null;
      } else {
        const skipReason = backupDecision.reason || null;
        await updateAshistaEmailBackupState(
          db,
          ownerId,
          savedMessage.id,
          { status: 'skipped', error: skipReason, sentAt: null },
          usedFallbackTable,
        );
        savedMessage.backupStatus = 'skipped';
        savedMessage.backupError = skipReason;
        savedMessage.backupSentAt = null;
      }
    } catch (fwdErr: any) {
      const errMsg = fwdErr?.message || 'アシスタ控え転送処理中にエラーが発生しました';
      await updateAshistaEmailBackupState(
        db,
        ownerId,
        savedMessage.id,
        { status: 'failed', error: errMsg, sentAt: null },
        usedFallbackTable,
      );
      savedMessage.backupStatus = 'failed';
      savedMessage.backupError = errMsg;
      backupResult = { success: false, error: errMsg };
    }
  }

  return {
    saved: true,
    isNew,
    message: savedMessage,
    backupDecision,
    backupResult,
  };
}

async function hydrateFallbackBackupStates(
  db: SupabaseClient,
  ownerIds: string[],
  rows: AshistaEmailMessageDto[],
): Promise<void> {
  if (rows.length === 0) return;
  try {
    const { data } = await db
      .from('mst_ai_acquisition_records')
      .select('payload')
      .in('user_id', ownerIds)
      .eq('record_type', ASHISTA_EMAIL_BACKUP_STATE_RECORD_TYPE)
      .limit(200);
    const byMsgId = new Map<string, any>();
    for (const r of Array.isArray(data) ? data : []) {
      const p = r?.payload;
      if (p?.messageId) byMsgId.set(String(p.messageId), p);
    }
    for (const row of rows) {
      const fb = byMsgId.get(row.id) || memoryAshistaBackupState[row.id];
      if (fb) {
        row.backupStatus = normalizeAshistaBackupStatus(fb.backup_status ?? fb.status);
        row.backupError = fb.backup_error ?? fb.error ?? null;
        row.backupSentAt = fb.backup_sent_at ?? fb.sentAt ?? null;
      }
    }
  } catch {
    for (const row of rows) {
      const mem = memoryAshistaBackupState[row.id];
      if (mem) {
        row.backupStatus = mem.status;
        row.backupError = mem.error;
        row.backupSentAt = mem.sentAt;
      }
    }
  }
}

export async function listAshistaEmails(
  db: SupabaseClient,
  ownerIds: string[],
  filters?: { category?: string; status?: string; unreadOnly?: boolean; q?: string },
): Promise<AshistaEmailMessageDto[]> {
  let rows: AshistaEmailMessageDto[] = [];
  const baseCols =
    'id, owner_id, provider_email_id, from_email, to_emails, subject, category, status, is_read, read_at, memo, replied_at, received_at, created_at, updated_at';
  const fullCols = `${baseCols}, backup_status, backup_error, backup_sent_at`;

  const buildPrimaryQuery = (cols: string) => {
    let query = db
      .from('ashista_email_messages')
      .select(cols)
      .in('owner_id', ownerIds)
      .order('received_at', { ascending: false })
      .limit(200);
    if (filters?.category && filters.category !== 'all' && VALID_ASHISTA_EMAIL_CATEGORIES.includes(filters.category as any)) {
      query = query.eq('category', filters.category);
    }
    if (filters?.status && filters.status !== 'all' && VALID_ASHISTA_EMAIL_STATUSES.includes(filters.status as any)) {
      query = query.eq('status', filters.status);
    }
    return query;
  };

  let { data, error } = await buildPrimaryQuery(fullCols);
  let missingBackupCols = false;
  if (error && isMissingColumnError(error)) {
    missingBackupCols = true;
    const retry = await buildPrimaryQuery(baseCols);
    data = retry.data;
    error = retry.error;
  }

  if (!error) {
    rows = (Array.isArray(data) ? data : []).map((r) => mapAshistaEmailRow(r, false));
    if (missingBackupCols) {
      await hydrateFallbackBackupStates(db, ownerIds, rows);
    }
  } else if (isMissingTableError(error)) {
    const fb = await db
      .from('mst_ai_acquisition_records')
      .select('id, user_id, payload, created_at, updated_at')
      .in('user_id', ownerIds)
      .eq('record_type', ASHISTA_EMAIL_MESSAGE_RECORD_TYPE)
      .order('updated_at', { ascending: false })
      .limit(200);
    if (fb.error) throw fb.error;
    rows = (Array.isArray(fb.data) ? fb.data : [])
      .map((r) => mapAshistaEmailRow(r, false))
      .sort((a, b) => new Date(b.receivedAt).getTime() - new Date(a.receivedAt).getTime());
    if (filters?.category && filters.category !== 'all') {
      rows = rows.filter((m) => m.category === filters.category);
    }
    if (filters?.status && filters.status !== 'all') {
      rows = rows.filter((m) => m.status === filters.status);
    }
  } else {
    throw error;
  }

  if (filters?.unreadOnly) {
    rows = rows.filter((m) => !m.isRead);
  }
  if (filters?.q && filters.q.trim()) {
    const q = filters.q.trim().toLowerCase();
    rows = rows.filter(
      (m) =>
        m.subject.toLowerCase().includes(q) ||
        m.fromEmail.toLowerCase().includes(q) ||
        m.memo.toLowerCase().includes(q),
    );
  }
  return rows;
}

export async function getAshistaEmailDetail(
  db: SupabaseClient,
  ownerIds: string[],
  emailId: string,
  opts?: { markRead?: boolean; resendApiKey?: string },
): Promise<AshistaEmailMessageDto | null> {
  let rawRow: any = null;
  let usingFallback = false;

  const { data, error } = await db
    .from('ashista_email_messages')
    .select('*')
    .in('owner_id', ownerIds)
    .eq('id', emailId)
    .maybeSingle();

  if (!error) {
    rawRow = data;
  } else if (isMissingTableError(error)) {
    usingFallback = true;
    const fb = await db
      .from('mst_ai_acquisition_records')
      .select('*')
      .in('user_id', ownerIds)
      .eq('record_type', ASHISTA_EMAIL_MESSAGE_RECORD_TYPE)
      .eq('id', emailId)
      .maybeSingle();
    if (fb.error) throw fb.error;
    rawRow = fb.data;
  } else {
    throw error;
  }

  if (!rawRow) return null;

  const dto = mapAshistaEmailRow(rawRow, true);
  if (opts?.markRead && !dto.isRead) {
    const nowIso = new Date().toISOString();
    dto.isRead = true;
    dto.readAt = nowIso;
    if (!usingFallback) {
      await db
        .from('ashista_email_messages')
        .update({ is_read: true, read_at: nowIso, updated_at: nowIso })
        .in('owner_id', ownerIds)
        .eq('id', emailId);
    } else {
      const nextPayload = { ...(rawRow.payload || {}), is_read: true, read_at: nowIso, updatedAt: nowIso };
      await db
        .from('mst_ai_acquisition_records')
        .update({ payload: nextPayload, updated_at: nowIso })
        .in('user_id', ownerIds)
        .eq('id', emailId);
    }
  }

  const resolved = await resolveAshistaEmailAttachmentsAndHtml({
    db,
    row: rawRow,
    apiKey: opts?.resendApiKey || '',
  });
  dto.resolvedHtmlBody = resolved.resolvedHtmlBody;
  dto.attachments = resolved.attachments;
  if (!usingFallback && rawRow.backup_status === undefined) {
    await hydrateFallbackBackupStates(db, ownerIds, [dto]);
  }
  return dto;
}

export async function retryAshistaEmailBackupForward(params: {
  db: SupabaseClient;
  ownerId: string;
  ownerIds: string[];
  emailId: string;
  backupForwardAddress?: string;
  resendApiKey?: string;
  env?: Record<string, string | undefined>;
}): Promise<{
  success: boolean;
  resendMessageId?: string;
  error?: string;
  message: AshistaEmailMessageDto;
}> {
  const { db, ownerId, ownerIds, emailId, env = process.env } = params;
  const email = await getAshistaEmailDetail(db, ownerIds, emailId, {
    markRead: false,
    resendApiKey: params.resendApiKey,
  });
  if (!email) {
    const err = new Error('対象の受信メールが見つかりません。') as Error & { statusCode?: number };
    err.statusCode = 404;
    throw err;
  }

  const settings = await getAshistaEmailBackupSettings(db, ownerIds, env);
  const targetAddress =
    typeof params.backupForwardAddress === 'string' && params.backupForwardAddress.trim()
      ? params.backupForwardAddress.trim().toLowerCase()
      : settings.backupForwardAddress;

  if (!targetAddress || !isValidEmailFormat(targetAddress)) {
    throw new Error('有効な控え転送先メールアドレスが設定されていません。');
  }

  const result = await executeAshistaEmailBackupForward({
    db,
    ownerId: email.ownerId || ownerId,
    messageId: email.id,
    providerEmailId: email.providerEmailId,
    fromEmail: email.fromEmail,
    toEmails: email.toEmails,
    subject: email.subject,
    textBody: email.textBody,
    htmlBody: email.htmlBody,
    receivedAt: email.receivedAt,
    category: email.category,
    attachments: email.attachments,
    backupForwardAddress: targetAddress,
    resendApiKey: params.resendApiKey || String(env.RESEND_API_KEY || '').trim(),
  });

  email.backupStatus = result.success ? 'sent' : 'failed';
  email.backupError = result.success ? null : result.error || '控え転送の再送に失敗しました';
  email.backupSentAt = result.success ? new Date().toISOString() : null;

  return {
    success: result.success,
    resendMessageId: result.resendMessageId,
    error: result.error,
    message: email,
  };
}

export async function sendAshistaBackupForwardTestEmail(params: {
  db: SupabaseClient | null;
  ownerIds: string[];
  targetAddress?: string;
  resendApiKey?: string;
  env?: Record<string, string | undefined>;
}): Promise<{ success: boolean; resendMessageId?: string; targetAddress: string }> {
  const { db, ownerIds, env = process.env } = params;
  const emailKey = String(params.resendApiKey || env.RESEND_API_KEY || '').trim();
  if (!emailKey) {
    const err = new Error('RESEND_API_KEY が未設定です。') as Error & { statusCode?: number };
    err.statusCode = 503;
    throw err;
  }

  let targetAddress =
    typeof params.targetAddress === 'string' && params.targetAddress.trim()
      ? params.targetAddress.trim().toLowerCase()
      : '';
  if (!targetAddress) {
    const settings = await getAshistaEmailBackupSettings(db, ownerIds, env);
    targetAddress = settings.backupForwardAddress;
  }
  if (!targetAddress || !isValidEmailFormat(targetAddress)) {
    throw new Error('有効な控え転送先メールアドレスを指定してください。');
  }

  const dateStr = new Date().toLocaleString('ja-JP', { timeZone: 'Asia/Tokyo' });
  const testBody = [
    '【アシスタ受信箱・受信メール控え（テスト送信）】',
    '受信区分: アシスタ大垣（ashista@mstcorp.info）※MST受信箱とは別管理',
    `転送先アドレス: ${targetAddress}`,
    `送信日時: ${dateStr}`,
    '--------------------------------------------------',
    '',
    'これはアシスタ受信箱のGmail控え自動転送機能の動作確認テストメールです。',
    '',
    'WebLifeからResendへ転送された ashista@mstcorp.info 宛のメールがアシスタ受信箱に保存された際、',
    'OS側からこのアドレスへ「【アシスタ控え】＋ 元の件名」で自動コピーが送信されます。',
    '送信元は「アシスタ大垣 <ashista@mstcorp.info>」となるため、MST受信箱の控え（【控え】）と混ざりません。',
    'コピーされたメールに「返信」すると、元の差出人（reply_to）宛てに返信されます。',
    '',
    '--------------------------------------------------',
    'アシスタ大垣｜高齢者生活支援サービス（有限会社MST）',
    'https://ashista.mstcorp.info',
  ].join('\n');

  const response = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${emailKey}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      from: ASHISTA_SENDER_DISPLAY,
      to: [targetAddress],
      subject: '【アシスタ控え・テスト送信】アシスタ受信メール控え転送の動作確認',
      text: testBody,
      reply_to: ASHISTA_SENDER_EMAIL,
      headers: {
        'X-Ashista-Backup-Copy': '1',
        'X-MST-Backup-Copy': '1',
        'X-Ashista-System-Alert': '1',
      },
    }),
  });

  const result = (await response.json().catch(() => ({}))) as { id?: string; message?: string };
  if (!response.ok || !result.id) {
    throw new Error(result.message || `テストメールの送信に失敗しました (HTTP ${response.status})`);
  }

  return { success: true, resendMessageId: result.id, targetAddress };
}

export async function updateAshistaEmail(
  db: SupabaseClient,
  ownerIds: string[],
  emailId: string,
  patch: {
    category?: AshistaEmailCategory;
    status?: AshistaEmailStatus;
    memo?: string;
    isRead?: boolean;
  },
): Promise<AshistaEmailMessageDto> {
  const nowIso = new Date().toISOString();
  const updateFields: Record<string, any> = { updated_at: nowIso };
  if (patch.category && VALID_ASHISTA_EMAIL_CATEGORIES.includes(patch.category)) {
    updateFields.category = patch.category;
  }
  if (patch.status && VALID_ASHISTA_EMAIL_STATUSES.includes(patch.status)) {
    updateFields.status = patch.status;
  }
  if (typeof patch.memo === 'string') {
    updateFields.memo = patch.memo.slice(0, 5000);
  }
  if (typeof patch.isRead === 'boolean') {
    updateFields.is_read = patch.isRead;
    updateFields.read_at = patch.isRead ? nowIso : null;
  }

  const { data, error } = await db
    .from('ashista_email_messages')
    .update(updateFields)
    .in('owner_id', ownerIds)
    .eq('id', emailId)
    .select('*')
    .maybeSingle();

  if (!error) {
    if (!data) throw new Error('対象の受信メールが見つかりません。');
    return mapAshistaEmailRow(data, true);
  }
  if (!isMissingTableError(error)) throw error;

  const fbFind = await db
    .from('mst_ai_acquisition_records')
    .select('*')
    .in('user_id', ownerIds)
    .eq('record_type', ASHISTA_EMAIL_MESSAGE_RECORD_TYPE)
    .eq('id', emailId)
    .maybeSingle();
  if (fbFind.error) throw fbFind.error;
  if (!fbFind.data) throw new Error('対象の受信メールが見つかりません。');

  const nextPayload = { ...(fbFind.data.payload || {}), ...updateFields };
  const fbUp = await db
    .from('mst_ai_acquisition_records')
    .update({
      status: updateFields.status || fbFind.data.status,
      payload: nextPayload,
      updated_at: nowIso,
    })
    .in('user_id', ownerIds)
    .eq('id', emailId)
    .select('*')
    .single();
  if (fbUp.error) throw fbUp.error;
  return mapAshistaEmailRow(fbUp.data, true);
}

export async function markAshistaEmailsReadState(
  db: SupabaseClient,
  ownerIds: string[],
  ids: string[],
  isRead: boolean,
): Promise<{ updated: number }> {
  const cleanIds = ids.map((id) => String(id || '').trim()).filter(Boolean).slice(0, 200);
  if (cleanIds.length === 0) return { updated: 0 };
  const nowIso = new Date().toISOString();

  const { error } = await db
    .from('ashista_email_messages')
    .update({ is_read: isRead, read_at: isRead ? nowIso : null, updated_at: nowIso })
    .in('owner_id', ownerIds)
    .in('id', cleanIds);

  if (!error) return { updated: cleanIds.length };
  if (!isMissingTableError(error)) throw error;

  for (const id of cleanIds) {
    await updateAshistaEmail(db, ownerIds, id, { isRead }).catch(() => undefined);
  }
  return { updated: cleanIds.length };
}

export async function batchTriageAshistaEmails(
  db: SupabaseClient,
  ownerIds: string[],
  ids: string[],
  patch: { category?: AshistaEmailCategory; status?: AshistaEmailStatus },
): Promise<{ updated: number }> {
  const cleanIds = ids.map((id) => String(id || '').trim()).filter(Boolean).slice(0, 200);
  if (cleanIds.length === 0) return { updated: 0 };
  const nowIso = new Date().toISOString();
  const updateFields: Record<string, any> = { updated_at: nowIso };
  if (patch.category && VALID_ASHISTA_EMAIL_CATEGORIES.includes(patch.category)) {
    updateFields.category = patch.category;
  }
  if (patch.status && VALID_ASHISTA_EMAIL_STATUSES.includes(patch.status)) {
    updateFields.status = patch.status;
  }
  if (Object.keys(updateFields).length <= 1) return { updated: 0 };

  const { error } = await db
    .from('ashista_email_messages')
    .update(updateFields)
    .in('owner_id', ownerIds)
    .in('id', cleanIds);

  if (!error) return { updated: cleanIds.length };
  if (!isMissingTableError(error)) throw error;

  for (const id of cleanIds) {
    await updateAshistaEmail(db, ownerIds, id, patch).catch(() => undefined);
  }
  return { updated: cleanIds.length };
}

export async function deleteAshistaEmails(
  db: SupabaseClient,
  ownerIds: string[],
  ids: string[],
): Promise<{ deleted: number }> {
  const cleanIds = ids.map((id) => String(id || '').trim()).filter(Boolean).slice(0, 200);
  if (cleanIds.length === 0) return { deleted: 0 };

  const { error } = await db
    .from('ashista_email_messages')
    .delete()
    .in('owner_id', ownerIds)
    .in('id', cleanIds);

  if (!error) return { deleted: cleanIds.length };
  if (!isMissingTableError(error)) throw error;

  const fb = await db
    .from('mst_ai_acquisition_records')
    .delete()
    .in('user_id', ownerIds)
    .eq('record_type', ASHISTA_EMAIL_MESSAGE_RECORD_TYPE)
    .in('id', cleanIds);
  if (fb.error) throw fb.error;
  return { deleted: cleanIds.length };
}

async function insertAshistaOutboxRecord(db: SupabaseClient, item: AshistaEmailOutboxDto): Promise<AshistaEmailOutboxDto> {
  const rowPayload = {
    owner_id: item.ownerId,
    target_type: item.targetType,
    source_email_id: item.sourceEmailId,
    source_inquiry_id: item.sourceInquiryId,
    recipient_name: item.recipientName,
    to_email: item.toEmail,
    subject: item.subject,
    body_text: item.bodyText,
    category: item.category,
    status: item.status,
    approval_note: item.approvalNote,
    approved_at: item.approvedAt,
    approved_by: item.approvedBy,
    sent_at: item.sentAt,
    provider_message_id: item.providerMessageId,
    error_message: item.errorMessage,
    updated_at: item.updatedAt,
  };
  const { data, error } = await db
    .from('ashista_email_outbox')
    .insert(rowPayload)
    .select('*')
    .single();
  if (!error && data) {
    return mapAshistaOutboxRow(data);
  }
  if (error && !isMissingTableError(error)) throw error;

  const fb = await db
    .from('mst_ai_acquisition_records')
    .insert({
      user_id: item.ownerId,
      id: item.id,
      record_type: ASHISTA_EMAIL_OUTBOX_RECORD_TYPE,
      title: item.subject || '(件名なし)',
      status: item.status,
      payload: { ...rowPayload, id: item.id, ownerId: item.ownerId, createdAt: item.createdAt },
      updated_at: item.updatedAt,
    })
    .select('*')
    .single();
  if (fb.error) throw fb.error;
  return mapAshistaOutboxRow(fb.data);
}

export async function listAshistaOutbox(
  db: SupabaseClient,
  ownerIds: string[],
  filters?: { status?: string },
): Promise<AshistaEmailOutboxDto[]> {
  let query = db
    .from('ashista_email_outbox')
    .select('*')
    .in('owner_id', ownerIds)
    .order('updated_at', { ascending: false })
    .limit(200);
  if (filters?.status && filters.status !== 'all' && VALID_ASHISTA_OUTBOX_STATUSES.includes(filters.status as any)) {
    query = query.eq('status', filters.status);
  }
  const { data, error } = await query;
  if (!error) {
    return (Array.isArray(data) ? data : []).map(mapAshistaOutboxRow);
  }
  if (!isMissingTableError(error)) throw error;

  const fb = await db
    .from('mst_ai_acquisition_records')
    .select('*')
    .in('user_id', ownerIds)
    .eq('record_type', ASHISTA_EMAIL_OUTBOX_RECORD_TYPE)
    .order('updated_at', { ascending: false })
    .limit(200);
  if (fb.error) throw fb.error;
  let items = (Array.isArray(fb.data) ? fb.data : []).map(mapAshistaOutboxRow);
  if (filters?.status && filters.status !== 'all') {
    items = items.filter((i) => i.status === filters.status);
  }
  return items;
}

async function findAshistaOutboxById(
  db: SupabaseClient,
  ownerIds: string[],
  outboxId: string,
): Promise<{ item: AshistaEmailOutboxDto; usingFallback: boolean; rawRow: any } | null> {
  const { data, error } = await db
    .from('ashista_email_outbox')
    .select('*')
    .in('owner_id', ownerIds)
    .eq('id', outboxId)
    .maybeSingle();

  if (!error) {
    return data ? { item: mapAshistaOutboxRow(data), usingFallback: false, rawRow: data } : null;
  }
  if (!isMissingTableError(error)) throw error;

  const fb = await db
    .from('mst_ai_acquisition_records')
    .select('*')
    .in('user_id', ownerIds)
    .eq('record_type', ASHISTA_EMAIL_OUTBOX_RECORD_TYPE)
    .eq('id', outboxId)
    .maybeSingle();
  if (fb.error) throw fb.error;
  return fb.data ? { item: mapAshistaOutboxRow(fb.data), usingFallback: true, rawRow: fb.data } : null;
}

async function updateAshistaOutboxRecord(
  db: SupabaseClient,
  ownerIds: string[],
  outboxId: string,
  usingFallback: boolean,
  rawRow: any,
  patch: Record<string, any>,
): Promise<AshistaEmailOutboxDto> {
  const nowIso = new Date().toISOString();
  const nextFields: Record<string, any> = { ...patch, updated_at: nowIso };
  if (!usingFallback) {
    const { data, error } = await db
      .from('ashista_email_outbox')
      .update(nextFields)
      .in('owner_id', ownerIds)
      .eq('id', outboxId)
      .select('*')
      .single();
    if (error) throw error;
    return mapAshistaOutboxRow(data);
  }
  const nextPayload = { ...(rawRow?.payload || {}), ...nextFields };
  const fb = await db
    .from('mst_ai_acquisition_records')
    .update({
      title: nextFields.subject || rawRow?.title || '(件名なし)',
      status: nextFields.status || rawRow?.status || 'draft',
      payload: nextPayload,
      updated_at: nowIso,
    })
    .in('user_id', ownerIds)
    .eq('id', outboxId)
    .select('*')
    .single();
  if (fb.error) throw fb.error;
  return mapAshistaOutboxRow(fb.data);
}

export async function saveAshistaOutboxDraft(params: {
  db: SupabaseClient;
  primaryOwnerId: string;
  ownerIds: string[];
  input: {
    id?: string;
    targetType?: 'email' | 'inquiry' | 'direct';
    sourceEmailId?: string | null;
    sourceInquiryId?: string | null;
    recipientName?: string;
    toEmail: string;
    subject: string;
    bodyText: string;
    category?: string;
    status?: 'draft' | 'awaiting_approval';
    approvalNote?: string;
  };
}): Promise<AshistaEmailOutboxDto> {
  const { db, primaryOwnerId, ownerIds, input } = params;
  const toEmail = extractPlainEmailAddress(input.toEmail);
  if (!toEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(toEmail)) {
    throw new Error('有効な宛先メールアドレスを入力してください。');
  }
  const subject = String(input.subject || '').trim().slice(0, 200);
  const bodyText = String(input.bodyText || '').trim().slice(0, 20000);
  if (!subject || !bodyText) {
    throw new Error('件名と本文を入力してください。');
  }
  const nextStatus: AshistaOutboxStatus =
    input.status === 'awaiting_approval' ? 'awaiting_approval' : 'draft';
  const targetType = ['email', 'inquiry', 'direct'].includes(String(input.targetType || ''))
    ? (input.targetType as 'email' | 'inquiry' | 'direct')
    : input.sourceEmailId
      ? 'email'
      : input.sourceInquiryId
        ? 'inquiry'
        : 'direct';
  const nowIso = new Date().toISOString();

  if (input.id) {
    const found = await findAshistaOutboxById(db, ownerIds, input.id);
    if (found) {
      if (found.item.status === 'sent') {
        throw new Error('送信済みのメールは編集できません。');
      }
      return updateAshistaOutboxRecord(db, ownerIds, input.id, found.usingFallback, found.rawRow, {
        target_type: targetType,
        source_email_id: input.sourceEmailId ?? found.item.sourceEmailId,
        source_inquiry_id: input.sourceInquiryId ?? found.item.sourceInquiryId,
        recipient_name: String(input.recipientName ?? found.item.recipientName).trim().slice(0, 120),
        to_email: toEmail,
        subject,
        body_text: bodyText,
        category: String(input.category ?? found.item.category).trim().slice(0, 60),
        status: nextStatus,
        approval_note: String(input.approvalNote ?? found.item.approvalNote).trim().slice(0, 500),
      });
    }
  }

  return insertAshistaOutboxRecord(db, {
    id: `outbox-${Date.now()}-${randomUUID().slice(0, 6)}`,
    ownerId: primaryOwnerId,
    targetType,
    sourceEmailId: input.sourceEmailId || null,
    sourceInquiryId: input.sourceInquiryId || null,
    recipientName: String(input.recipientName || '').trim().slice(0, 120),
    toEmail,
    subject,
    bodyText,
    category: String(input.category || 'contact').trim().slice(0, 60),
    status: nextStatus,
    approvalNote: String(input.approvalNote || '').trim().slice(0, 500),
    approvedAt: null,
    approvedBy: null,
    sentAt: null,
    providerMessageId: null,
    errorMessage: null,
    createdAt: nowIso,
    updatedAt: nowIso,
  });
}

export async function transitionAshistaOutboxStatus(params: {
  db: SupabaseClient;
  ownerIds: string[];
  outboxId: string;
  action: 'submit_for_approval' | 'approve' | 'return_to_draft' | 'cancel';
  actorEmail?: string;
  approvalNote?: string;
}): Promise<AshistaEmailOutboxDto> {
  const { db, ownerIds, outboxId, action, actorEmail, approvalNote } = params;
  const found = await findAshistaOutboxById(db, ownerIds, outboxId);
  if (!found) {
    throw new Error('対象の下書き・送信予定が見つかりません。');
  }
  if (found.item.status === 'sent') {
    throw new Error('送信済みのメールのステータスは変更できません。');
  }

  const nowIso = new Date().toISOString();
  const patch: Record<string, any> = {};
  if (typeof approvalNote === 'string') {
    patch.approval_note = approvalNote.trim().slice(0, 500);
  }

  if (action === 'submit_for_approval') {
    patch.status = 'awaiting_approval';
  } else if (action === 'approve') {
    patch.status = 'approved';
    patch.approved_at = nowIso;
    patch.approved_by = actorEmail || 'admin';
  } else if (action === 'return_to_draft') {
    patch.status = 'draft';
    patch.approved_at = null;
    patch.approved_by = null;
  } else if (action === 'cancel') {
    patch.status = 'canceled';
  } else {
    throw new Error('不正な承認操作です。');
  }

  return updateAshistaOutboxRecord(db, ownerIds, outboxId, found.usingFallback, found.rawRow, patch);
}

export async function sendAshistaOutboxItem(params: {
  db: SupabaseClient;
  ownerIds: string[];
  outboxId: string;
  approveAndSend?: boolean;
  actorEmail?: string;
  markSourceStatus?: AshistaEmailStatus;
  env?: Record<string, string | undefined>;
}): Promise<{ outboxItem: AshistaEmailOutboxDto; resendMessageId?: string }> {
  const { db, ownerIds, outboxId, approveAndSend = false, actorEmail, env = process.env } = params;
  const found = await findAshistaOutboxById(db, ownerIds, outboxId);
  if (!found) {
    const err = new Error('対象の送信項目が見つかりません。') as Error & { statusCode?: number };
    err.statusCode = 404;
    throw err;
  }
  const item = found.item;
  if (item.status === 'sent' || item.status === 'canceled') {
    throw new Error(`現在のステータス（${item.status}）からは送信できません。`);
  }
  if (item.status !== 'approved' && item.status !== 'failed' && !approveAndSend) {
    throw new Error('送信前に承認が必要です（「承認する」または「承認して送信」を実行してください）。');
  }

  const resendKey = String(env.RESEND_API_KEY || '').trim();
  if (!resendKey) {
    const err = new Error('メール送信サービス（RESEND_API_KEY）が未設定です。') as Error & { statusCode?: number };
    err.statusCode = 503;
    throw err;
  }

  const nowIso = new Date().toISOString();
  const sent = await sendAshistaResendEmail({
    resendApiKey: resendKey,
    to: [item.toEmail],
    subject: item.subject,
    text: item.bodyText,
  });

  if (!sent.ok) {
    await updateAshistaOutboxRecord(db, ownerIds, outboxId, found.usingFallback, found.rawRow, {
      status: 'failed',
      error_message: sent.error || 'メール送信に失敗しました。',
    }).catch(() => undefined);
    throw new Error(sent.error || 'メール送信に失敗しました。');
  }

  const updatedOutbox = await updateAshistaOutboxRecord(db, ownerIds, outboxId, found.usingFallback, found.rawRow, {
    status: 'sent',
    approved_at: item.approvedAt || nowIso,
    approved_by: item.approvedBy || actorEmail || 'admin',
    sent_at: nowIso,
    provider_message_id: sent.id || null,
    error_message: null,
  });

  // Update linked email or inquiry status + history
  if (item.sourceEmailId) {
    try {
      const targetEmail = await getAshistaEmailDetail(db, ownerIds, item.sourceEmailId);
      if (targetEmail) {
        const nextEmailStatus: AshistaEmailStatus =
          params.markSourceStatus && VALID_ASHISTA_EMAIL_STATUSES.includes(params.markSourceStatus)
            ? params.markSourceStatus
            : targetEmail.status === 'new'
              ? 'in_progress'
              : targetEmail.status;
        await updateAshistaEmail(db, ownerIds, item.sourceEmailId, {
          status: nextEmailStatus,
          isRead: true,
        });
        await db
          .from('ashista_email_messages')
          .update({ replied_at: nowIso, updated_at: nowIso })
          .in('owner_id', ownerIds)
          .eq('id', item.sourceEmailId)
          .then(() => undefined, () => undefined);
      }
    } catch {
      // non-fatal
    }
  }

  if (item.sourceInquiryId) {
    try {
      const { data: inqRow } = await db
        .from('ashista_inquiries')
        .select('*')
        .in('owner_id', ownerIds)
        .eq('id', item.sourceInquiryId)
        .maybeSingle();
      if (inqRow) {
        const prevHist = Array.isArray(inqRow.reply_history) ? inqRow.reply_history : [];
        const nextHist: AshistaInquiryReplyHistoryItem[] = [
          ...prevHist,
          {
            id: sent.id || `reply-${Date.now()}`,
            subject: item.subject,
            body: item.bodyText,
            toEmail: item.toEmail,
            sentAt: nowIso,
          },
        ];
        const nextInqStatus: AshistaInquiryStatus =
          params.markSourceStatus && VALID_ASHISTA_EMAIL_STATUSES.includes(params.markSourceStatus)
            ? params.markSourceStatus
            : inqRow.status === 'new'
              ? 'in_progress'
              : inqRow.status;
        await db
          .from('ashista_inquiries')
          .update({
            status: nextInqStatus,
            replied_at: nowIso,
            last_reply_subject: item.subject,
            last_reply_body: item.bodyText,
            reply_history: nextHist,
            updated_at: nowIso,
          })
          .in('owner_id', ownerIds)
          .eq('id', item.sourceInquiryId);
      }
    } catch {
      // non-fatal
    }
  }

  return { outboxItem: updatedOutbox, resendMessageId: sent.id };
}

export async function deleteAshistaOutboxItem(
  db: SupabaseClient,
  ownerIds: string[],
  outboxId: string,
): Promise<{ deleted: boolean }> {
  const { error } = await db
    .from('ashista_email_outbox')
    .delete()
    .in('owner_id', ownerIds)
    .eq('id', outboxId);
  if (!error) return { deleted: true };
  if (!isMissingTableError(error)) throw error;

  const fb = await db
    .from('mst_ai_acquisition_records')
    .delete()
    .in('user_id', ownerIds)
    .eq('record_type', ASHISTA_EMAIL_OUTBOX_RECORD_TYPE)
    .eq('id', outboxId);
  if (fb.error) throw fb.error;
  return { deleted: true };
}

export async function getAshistaInboxSummary(
  db: SupabaseClient,
  ownerIds: string[],
): Promise<{
  connectedAddress: string;
  unreadEmailCount: number;
  totalEmailCount: number;
  newInquiryCount: number;
  pendingApprovalCount: number;
  approvedReadyCount: number;
}> {
  const [emails, inquiries, outbox] = await Promise.all([
    listAshistaEmails(db, ownerIds).catch(() => []),
    listAshistaInquiries(db, ownerIds).catch(() => []),
    listAshistaOutbox(db, ownerIds).catch(() => []),
  ]);

  return {
    connectedAddress: ASHISTA_SENDER_EMAIL,
    unreadEmailCount: emails.filter((e) => !e.isRead && e.category !== 'spam').length,
    totalEmailCount: emails.length,
    newInquiryCount: inquiries.filter((i) => i.status === 'new').length,
    pendingApprovalCount: outbox.filter((o) => o.status === 'awaiting_approval').length,
    approvedReadyCount: outbox.filter((o) => o.status === 'approved').length,
  };
}

export interface AshistaEmailDiagnosticsResult {
  connectedAddress: string;
  domain: string;
  webhookUrl: string;
  connectionStatus: 'unconnected' | 'partial' | 'connected';
  statusLabel: string;
  resendApiKeyConfigured: boolean;
  resendWebhookSecretConfigured: boolean;
  ashistaInboundEmailEnvConfigured: boolean;
  adminAlertEmail: string;
  backupForwardEnabled: boolean;
  backupForwardAddress: string;
  mxRecords: Array<{ exchange: string; priority: number }>;
  mxLookupError: string | null;
  isWebLifeMx: boolean;
  isResendMx: boolean;
  hasExternalInboundEmail: boolean;
  externalInboundCount: number;
  lastExternalInboundAt: string | null;
  issues: string[];
  envRequirements: Array<{
    key: string;
    required: boolean;
    configured: boolean;
    purpose: string;
    exampleValue: string;
  }>;
  setupSteps: string[];
}

export async function getAshistaEmailDiagnostics(params: {
  db: SupabaseClient;
  ownerIds: string[];
  webhookUrl: string;
  env?: Record<string, string | undefined>;
  skipDnsLookup?: boolean;
}): Promise<AshistaEmailDiagnosticsResult> {
  const { db, ownerIds, webhookUrl, env = process.env, skipDnsLookup = false } = params;
  const rawConfiguredInbound = String(env.ASHISTA_INBOUND_EMAIL || '').trim();
  const connectedAddress =
    rawConfiguredInbound
      .split(',')
      .map((s) => extractPlainEmailAddress(s))
      .find(Boolean) || ASHISTA_SENDER_EMAIL;
  const domain = connectedAddress.split('@')[1] || 'mstcorp.info';

  const resendApiKeyConfigured = Boolean(String(env.RESEND_API_KEY || '').trim());
  const resendWebhookSecretConfigured = Boolean(String(env.RESEND_WEBHOOK_SECRET || '').trim());
  const ashistaInboundEmailEnvConfigured = Boolean(rawConfiguredInbound);
  const adminAlertEmail = String(env.ASHISTA_ADMIN_EMAIL || ASHISTA_SENDER_EMAIL).trim();
  const backupSettings = await getAshistaEmailBackupSettings(db, ownerIds, env);

  let mxRecords: Array<{ exchange: string; priority: number }> = [];
  let mxLookupError: string | null = null;
  if (!skipDnsLookup) {
    try {
      const resolved = await Promise.race([
        dnsPromises.resolveMx(domain),
        new Promise<never>((_resolve, reject) =>
          setTimeout(() => reject(new Error('MX参照がタイムアウトしました')), 3000),
        ),
      ]);
      mxRecords = Array.isArray(resolved) ? resolved : [];
    } catch (err: any) {
      mxLookupError = err?.message || 'MXレコードを取得できませんでした';
    }
  }

  const isWebLifeMx = mxRecords.some((r) => String(r.exchange || '').toLowerCase().includes('weblife.me'));
  const isResendMx = mxRecords.some((r) => {
    const ex = String(r.exchange || '').toLowerCase();
    return ex.includes('resend.com') || ex.includes('amazonses.com') || ex.includes('inbound-smtp');
  });

  const emails = await listAshistaEmails(db, ownerIds).catch(() => []);
  const externalEmails = emails.filter((e) => !String(e.providerEmailId || '').startsWith('sim-'));
  const hasExternalInboundEmail = externalEmails.length > 0;
  const lastExternalInboundAt = externalEmails[0]?.receivedAt || null;

  const issues: string[] = [];
  if (!resendApiKeyConfigured) {
    issues.push('環境変数 RESEND_API_KEY が未設定のため、メール送信およびResend受信本文の取得ができません。');
  }
  if (!resendWebhookSecretConfigured) {
    issues.push('環境変数 RESEND_WEBHOOK_SECRET が未設定です（本番では署名検証のため設定を推奨）。');
  }
  if (isWebLifeMx && !hasExternalInboundEmail) {
    issues.push(
      `${domain} のMXレコードがWebLife（BiNDupメール: ${mxRecords.map((r) => r.exchange).join(', ')}）を向いているため、${connectedAddress} に送られた外部メールはOSに届いていません。`,
    );
  } else if (!isResendMx && !hasExternalInboundEmail) {
    issues.push(
      `外部メールの到達先（MX / Resend Inbound転送 / Webhook）が未確認です（MX: ${
        mxRecords.length > 0 ? mxRecords.map((r) => r.exchange).join(', ') : mxLookupError || '未検出'
      }）。`,
    );
  }

  let connectionStatus: 'unconnected' | 'partial' | 'connected' = 'unconnected';
  let statusLabel = '未接続';
  if (!resendApiKeyConfigured) {
    connectionStatus = 'unconnected';
    statusLabel = '未接続（RESEND_API_KEY未設定）';
  } else if (hasExternalInboundEmail || (isResendMx && resendWebhookSecretConfigured)) {
    connectionStatus = 'connected';
    statusLabel = '接続済み（送受信可能）';
  } else if (isWebLifeMx) {
    connectionStatus = 'unconnected';
    statusLabel = '未接続（MXがWebLife向き・転送未到達）';
  } else if (isResendMx) {
    connectionStatus = 'partial';
    statusLabel = '一部設定済み（Webhook秘密鍵または受信テスト未完了）';
  } else {
    connectionStatus = 'unconnected';
    statusLabel = '未接続（受信ルート未設定）';
  }

  const envRequirements = [
    {
      key: 'RESEND_API_KEY',
      required: true,
      configured: resendApiKeyConfigured,
      purpose: 'メール送信・Resend受信本文取得・Gmail控え転送・受信メール同期APIの認証キー',
      exampleValue: 're_xxxxxxxxxxxxxxxxx',
    },
    {
      key: 'RESEND_WEBHOOK_SECRET',
      required: false,
      configured: resendWebhookSecretConfigured,
      purpose: 'Resend Webhook（email.received）のSvix署名検証用シークレット',
      exampleValue: 'whsec_xxxxxxxxxxxxxxxxx',
    },
    {
      key: 'ASHISTA_INBOUND_EMAIL',
      required: false,
      configured: ashistaInboundEmailEnvConfigured,
      purpose: 'アシスタ受信箱へ振り分ける宛先（未指定時は ashista@mstcorp.info + @*.resend.app）',
      exampleValue: 'ashista@mstcorp.info,ashista@inbound.mstcorp.info',
    },
    {
      key: 'ASHISTA_BACKUP_EMAIL',
      required: false,
      configured: Boolean(String(env.ASHISTA_BACKUP_EMAIL || '').trim()),
      purpose: 'アシスタ受信メールのGmail控え転送先の既定値（画面設定が優先、未指定時は asistaogaki@gmail.com）',
      exampleValue: 'asistaogaki@gmail.com',
    },
    {
      key: 'ASHISTA_ADMIN_EMAIL',
      required: false,
      configured: Boolean(String(env.ASHISTA_ADMIN_EMAIL || '').trim()),
      purpose: 'HPフォーム問い合わせ受信時の管理者通知先（未指定時は ashista@mstcorp.info）',
      exampleValue: 'ashista@mstcorp.info',
    },
  ];

  const setupSteps = [
    '1. サーバー環境変数に RESEND_API_KEY（必須）と RESEND_WEBHOOK_SECRET（推奨）を設定してください。',
    `2. Resend管理画面の Webhooks に「${webhookUrl}」を登録し、イベント「email.received」を有効化してください。`,
    isWebLifeMx
      ? `3. ${domain} は現在WebLife（BiNDup）がメールサーバーのため、WebLife管理画面で「${connectedAddress}」宛メールを Resend の受信アドレス（例: ashista@<domain-id>.resend.app）へ自動転送設定するか、Resend Receiving用サブドメイン（例: inbound.${domain}）のMXレコードを設定してください。`
      : `3. Resendの Receiving 画面で受信ドメイン（${domain} またはサブドメイン）を有効化し、MXレコードとWebhookの接続後「Resendから受信同期」で確認してください。`,
    `4. WebLife転送によりGmailに控えが残らない場合でも、OS側の「Gmail控え自動転送（${backupSettings.backupForwardEnabled ? `ON: ${backupSettings.backupForwardAddress}` : '現在OFF'}）」により、受信時に「【アシスタ控え】＋件名」（送信元: アシスタ大垣 <${ASHISTA_SENDER_EMAIL}>）で自動送信され、MST側とは混ざりません。`,
  ];

  return {
    connectedAddress,
    domain,
    webhookUrl,
    connectionStatus,
    statusLabel,
    resendApiKeyConfigured,
    resendWebhookSecretConfigured,
    ashistaInboundEmailEnvConfigured,
    adminAlertEmail,
    backupForwardEnabled: backupSettings.backupForwardEnabled,
    backupForwardAddress: backupSettings.backupForwardAddress,
    mxRecords,
    mxLookupError,
    isWebLifeMx,
    isResendMx,
    hasExternalInboundEmail,
    externalInboundCount: externalEmails.length,
    lastExternalInboundAt,
    issues,
    envRequirements,
    setupSteps,
  };
}

export async function syncAshistaInboundFromResend(params: {
  db: SupabaseClient;
  ownerId: string;
  ownerIds?: string[];
  env?: Record<string, string | undefined>;
}): Promise<{
  fetchedCount: number;
  importedCount: number;
  backupForwardedCount: number;
  skippedOtherCount: number;
  messages: AshistaEmailMessageDto[];
}> {
  const { db, ownerId, ownerIds, env = process.env } = params;
  const apiKey = String(env.RESEND_API_KEY || '').trim();
  if (!apiKey) {
    const err = new Error('RESEND_API_KEY が未設定のため、Resendから受信同期できません。') as Error & {
      statusCode?: number;
    };
    err.statusCode = 503;
    throw err;
  }

  const listResp = await fetch('https://api.resend.com/emails/receiving?limit=50', {
    headers: { Authorization: `Bearer ${apiKey}` },
  });
  const listJson = (await listResp.json().catch(() => ({}))) as { data?: any[]; message?: string };
  if (!listResp.ok) {
    const err = new Error(listJson.message || `Resend Receiving APIエラー (${listResp.status})`) as Error & {
      statusCode?: number;
    };
    err.statusCode = 502;
    throw err;
  }

  const rawItems = Array.isArray(listJson.data) ? listJson.data : [];
  const configuredInbound = String(env.ASHISTA_INBOUND_EMAIL || ASHISTA_SENDER_EMAIL).trim();
  const imported: AshistaEmailMessageDto[] = [];
  let skippedOtherCount = 0;
  let backupForwardedCount = 0;

  for (const summary of rawItems) {
    const emailId = String(summary?.id || '').trim();
    if (!emailId) continue;

    const toCandidates = [
      ...(Array.isArray(summary?.to) ? summary.to : [summary?.to]),
      ...(Array.isArray(summary?.cc) ? summary.cc : [summary?.cc]),
      ...(Array.isArray(summary?.received_for) ? summary.received_for : [summary?.received_for]),
    ]
      .filter((v): v is string => typeof v === 'string' && Boolean(v.trim()))
      .map((v) => v.trim().toLowerCase());

    let detail: any = summary;
    let matchesAshista = isAshistaInboundPayload({
      recipients: toCandidates,
      headers: summary?.headers,
      configuredAddress: configuredInbound,
    });

    if (!matchesAshista || !summary?.text) {
      try {
        const detResp = await fetch(`https://api.resend.com/emails/receiving/${encodeURIComponent(emailId)}`, {
          headers: { Authorization: `Bearer ${apiKey}` },
        });
        if (detResp.ok) {
          const detJson = (await detResp.json().catch(() => ({}))) as any;
          detail = detJson?.data && typeof detJson.data === 'object' ? detJson.data : detJson;
          const detailTo = [
            ...toCandidates,
            ...(Array.isArray(detail?.to) ? detail.to : [detail?.to]),
            ...(Array.isArray(detail?.cc) ? detail.cc : [detail?.cc]),
            ...(Array.isArray(detail?.received_for) ? detail.received_for : [detail?.received_for]),
          ]
            .filter((v): v is string => typeof v === 'string' && Boolean(v.trim()))
            .map((v) => v.trim().toLowerCase());
          matchesAshista = isAshistaInboundPayload({
            recipients: detailTo,
            headers: detail?.headers,
            configuredAddress: configuredInbound,
          });
        }
      } catch {
        // continue with summary
      }
    }

    if (!matchesAshista) {
      skippedOtherCount += 1;
      continue;
    }

    const finalTo = Array.from(
      new Set([
        ...toCandidates,
        ...(Array.isArray(detail?.to) ? detail.to : [detail?.to]),
        ...(Array.isArray(detail?.cc) ? detail.cc : [detail?.cc]),
      ].filter((v): v is string => typeof v === 'string' && Boolean(v.trim()))),
    );

    const res = await ingestAshistaInboundEmail({
      db,
      ownerId,
      ownerIds,
      providerEmailId: emailId,
      fromEmail: String(detail?.from || summary?.from || ''),
      toEmails: finalTo.length > 0 ? finalTo : [ASHISTA_SENDER_EMAIL],
      subject: String(detail?.subject || summary?.subject || ''),
      textBody: String(detail?.text || ''),
      htmlBody: String(detail?.html || ''),
      receivedAt: String(detail?.created_at || summary?.created_at || new Date().toISOString()),
      headers: detail?.headers,
      inlineAttachments: detail?.attachments,
      resendApiKey: apiKey,
      env,
    });

    if (res.saved && res.isNew && res.message) {
      imported.push(res.message);
      if (res.backupResult?.success) {
        backupForwardedCount += 1;
      }
    }
  }

  return {
    fetchedCount: rawItems.length,
    importedCount: imported.length,
    backupForwardedCount,
    skippedOtherCount,
    messages: imported,
  };
}

export { EMAIL_ATTACHMENTS_BUCKET };
