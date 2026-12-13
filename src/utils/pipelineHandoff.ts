export type AutoDealDocumentType = 'proposal' | 'estimate' | 'contract';

function isTimeRexNotificationEmail(fromRaw: string, subject: string, bodyText: string): boolean {
  const cleanFrom = String(fromRaw || '').toLowerCase();
  const cleanSubj = String(subject || '').toLowerCase();
  const cleanBody = String(bodyText || '').toLowerCase();

  const isFromTimeRex = cleanFrom.includes('timerex.net') || cleanFrom.includes('timerex');
  const isTimeRexSubject =
    cleanSubj.includes('timerex') ||
    cleanSubj.includes('日程調整が完了') ||
    cleanSubj.includes('予約が完了') ||
    cleanSubj.includes('予定がキャンセル') ||
    cleanSubj.includes('日程が変更');
  const isTimeRexBody =
    cleanBody.includes('timerex') &&
    (cleanBody.includes('予定が確定') ||
      cleanBody.includes('日程調整') ||
      cleanBody.includes('面談') ||
      cleanBody.includes('キャンセル') ||
      cleanBody.includes('リマインド') ||
      cleanBody.includes('変更'));

  return isFromTimeRex || isTimeRexSubject || isTimeRexBody;
}

const NO_REPLY_LOCAL_PARTS = new Set([
  'noreply',
  'no-reply',
  'do-not-reply',
  'donotreply',
  'mailer-daemon',
  'postmaster',
  'bounce',
  'bounces',
  'notifications',
  'notification',
]);

export function extractEmailAddressAndName(rawFrom: string): {
  email: string;
  displayName: string;
} {
  const raw = String(rawFrom || '').trim();
  if (!raw) return { email: '', displayName: '' };

  const angleMatch = raw.match(/^(.*?)<([^<>\s]+@[^<>\s]+)>/);
  if (angleMatch) {
    const displayName = angleMatch[1].replace(/^["'\s]+|["'\s]+$/g, '').trim();
    const email = angleMatch[2].trim().toLowerCase();
    return { email, displayName };
  }

  const emailMatch = raw.match(/([^\s<>,"']+@[^\s<>,"']+)/);
  if (emailMatch) {
    const email = emailMatch[1].trim().toLowerCase();
    const displayName = raw.replace(emailMatch[0], '').replace(/^["'\s<>]+|["'\s<>]+$/g, '').trim();
    return { email, displayName };
  }

  return { email: '', displayName: raw };
}

export function shouldAutoCreateLeadFromInboundEmail(params: {
  fromRaw: string;
  subject?: string | null;
  textBody?: string | null;
  ownerEmail?: string | null;
}): {
  shouldCreate: boolean;
  email: string;
  displayName: string;
  reason?: string;
} {
  const fromRaw = String(params.fromRaw || '').trim();
  const subject = String(params.subject || '');
  const textBody = String(params.textBody || '');
  const ownerEmailLower = String(params.ownerEmail || '').trim().toLowerCase();

  const { email, displayName } = extractEmailAddressAndName(fromRaw);
  if (!email || !/^[^\s<>@]+@[^\s<>@]+\.[^\s<>@]+$/.test(email)) {
    return { shouldCreate: false, email: '', displayName: '', reason: 'invalid_email' };
  }

  if (ownerEmailLower && email === ownerEmailLower) {
    return { shouldCreate: false, email, displayName, reason: 'owner_self_email' };
  }

  if (email.includes('timerex') || isTimeRexNotificationEmail(fromRaw, subject, textBody)) {
    return { shouldCreate: false, email, displayName, reason: 'timerex_notification' };
  }

  const localPart = email.split('@')[0]?.toLowerCase() || '';
  if (NO_REPLY_LOCAL_PARTS.has(localPart) || localPart.startsWith('noreply') || localPart.startsWith('no-reply')) {
    return { shouldCreate: false, email, displayName, reason: 'system_noreply_address' };
  }

  return {
    shouldCreate: true,
    email,
    displayName: displayName || localPart || email,
  };
}

export function resolveAutoDocumentTypeForDealStage(rawStatus: unknown): AutoDealDocumentType | null {
  const status = String(rawStatus || '').trim();
  if (!status) return null;

  if (['面談完了', '要件提案', '提案中', '商談中', '提案済'].includes(status)) {
    return 'proposal';
  }
  if (['見積提示', '見積提出'].includes(status)) {
    return 'estimate';
  }
  if (status === '最終交渉') {
    return 'contract';
  }
  return null;
}

export function isContractSignedStatus(rawStatus: unknown): boolean {
  const s = String(rawStatus || '').trim().toLowerCase();
  return ['signed', 'active', 'executed', '締結済み', '契約中'].includes(s);
}

function escapeHtmlBasic(raw: string): string {
  return String(raw || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function buildDealStageDocumentDraftMeta(params: {
  documentType: AutoDealDocumentType;
  dealName?: string | null;
  companyName?: string | null;
  contactName?: string | null;
  amount?: number | null;
  stageName?: string | null;
}): { title: string; bodyHtml: string } {
  const companyLabel = String(params.companyName || '').trim() || 'お客様';
  const dealLabel = String(params.dealName || '').trim() || 'ご提案案件';
  const contactLabel = String(params.contactName || '').trim() || 'ご担当者';
  const stageLabel = String(params.stageName || '').trim() || '商談進行';
  const amountNum = Number(params.amount || 0);
  const amountText = Number.isFinite(amountNum) && amountNum > 0
    ? `${Math.round(amountNum).toLocaleString('ja-JP')}円（税別）`
    : '別途ご相談';

  const typeLabelMap: Record<AutoDealDocumentType, string> = {
    proposal: 'ご提案書',
    estimate: '御見積書',
    contract: '業務委託契約書',
  };
  const typeLabel = typeLabelMap[params.documentType];
  const title = `【自動下書き】${typeLabel}｜${companyLabel}（${dealLabel}）`;

  const bodyHtml = [
    `<div style="font-family:sans-serif;line-height:1.7;color:#0f172a;">`,
    `  <h1 style="font-size:20px;border-bottom:2px solid #0f172a;padding-bottom:8px;margin-bottom:16px;">${escapeHtmlBasic(typeLabel)}（下書き）</h1>`,
    `  <p style="font-size:13px;color:#475569;margin-bottom:16px;">商談ステージ「${escapeHtmlBasic(stageLabel)}」への進行に伴い自動生成された下書きです。内容を確認・編集のうえ「承認（確定）」へ進めてください。</p>`,
    `  <table style="width:100%;border-collapse:collapse;margin-bottom:16px;font-size:13px;">`,
    `    <tr><th style="text-align:left;padding:8px;border:1px solid #cbd5e1;background:#f8fafc;width:160px;">宛先法人</th><td style="padding:8px;border:1px solid #cbd5e1;">${escapeHtmlBasic(companyLabel)} 御中</td></tr>`,
    `    <tr><th style="text-align:left;padding:8px;border:1px solid #cbd5e1;background:#f8fafc;">ご担当者様</th><td style="padding:8px;border:1px solid #cbd5e1;">${escapeHtmlBasic(contactLabel)} 様</td></tr>`,
    `    <tr><th style="text-align:left;padding:8px;border:1px solid #cbd5e1;background:#f8fafc;">対象案件</th><td style="padding:8px;border:1px solid #cbd5e1;">${escapeHtmlBasic(dealLabel)}</td></tr>`,
    `    <tr><th style="text-align:left;padding:8px;border:1px solid #cbd5e1;background:#f8fafc;">想定金額</th><td style="padding:8px;border:1px solid #cbd5e1;">${escapeHtmlBasic(amountText)}</td></tr>`,
    `  </table>`,
    `  <div style="padding:12px;background:#f8fafc;border:1px solid #e2e8f0;border-radius:6px;font-size:13px;">`,
    `    <p style="margin:0 0 8px 0;font-weight:bold;">確認・補記欄</p>`,
    `    <p style="margin:0;">詳細な実施範囲・スケジュール・お支払条件を確定したうえで送付してください。</p>`,
    `  </div>`,
    `</div>`,
  ].join('\n');

  return { title, bodyHtml };
}
