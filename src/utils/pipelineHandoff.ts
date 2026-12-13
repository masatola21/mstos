export function isContractSignedStatus(status?: string | null): boolean {
  const s = String(status || '').trim().toLowerCase();
  return s === 'signed' || s === 'active' || s === '締結済み' || s === '有効' || s === '契約済み';
}

export function resolveAutoDocumentTypeForDealStage(
  stageStatus?: string | null,
): 'proposal' | 'estimate' | 'contract' | null {
  const s = String(stageStatus || '').trim();
  if (!s) return null;
  if (/見積|estimate/i.test(s)) return 'estimate';
  if (/契約|成約|受注|won|contract/i.test(s)) return 'contract';
  if (/提案|商談|proposal/i.test(s)) return 'proposal';
  return null;
}

function extractSenderEmailAndName(fromRaw: string): { email: string; displayName: string } {
  const raw = String(fromRaw || '').trim();
  const angleMatch = /^(.*?)\s*<([^<>@\s]+@[^<>@\s]+)>\s*$/.exec(raw);
  if (angleMatch) {
    const email = angleMatch[2].trim().toLowerCase();
    const rawName = angleMatch[1].replace(/^["']|["']$/g, '').trim();
    const displayName = rawName || email.split('@')[0] || email;
    return { email, displayName };
  }
  const emailMatch = /([^\s<>,"']+@[^\s<>,"']+)/.exec(raw);
  const email = (emailMatch?.[1] || raw).trim().toLowerCase();
  const displayName = email.split('@')[0] || email || 'メール送信者';
  return { email, displayName };
}

export function shouldAutoCreateLeadFromInboundEmail(params: {
  fromRaw?: string | null;
  subject?: string | null;
  textBody?: string | null;
  ownerEmail?: string | null;
}): { shouldCreate: boolean; reason?: string; email: string; displayName: string } {
  const from = String(params.fromRaw || '').trim();
  const { email, displayName } = extractSenderEmailAndName(from);
  const fromLower = from.toLowerCase();
  const owner = String(params.ownerEmail || '').trim().toLowerCase();
  const subject = String(params.subject || '');
  if (!email) return { shouldCreate: false, reason: 'empty_sender', email: '', displayName: '' };
  if (owner && (email === owner || fromLower.includes(owner))) {
    return { shouldCreate: false, reason: 'self_sender', email, displayName };
  }
  if (/no-?reply|noreply|mailer-daemon|postmaster|notifications?@/i.test(fromLower)) {
    return { shouldCreate: false, reason: 'system_sender', email, displayName };
  }
  if (/resend\.dev|bounce/i.test(fromLower) && /delivery|bounce/i.test(subject)) {
    return { shouldCreate: false, reason: 'bounce', email, displayName };
  }
  return { shouldCreate: true, email, displayName };
}

export function buildDealStageDocumentDraftMeta(params: {
  documentType: 'proposal' | 'estimate' | 'contract';
  dealName: string;
  companyName?: string | null;
  contactName?: string | null;
  amount?: number | null;
  stageName?: string | null;
}): {
  title: string;
  summary: string;
  documentType: 'proposal' | 'estimate' | 'contract';
  bodyHtml: string;
} {
  const labelMap = {
    proposal: 'ご提案書',
    estimate: '御見積書',
    contract: '業務委託契約書',
  };
  const label = labelMap[params.documentType] || '書類';
  const target = params.companyName ? `${params.companyName} 御中` : params.contactName ? `${params.contactName} 様` : '';
  const title = `【${label}】${params.dealName}${params.companyName ? `（${params.companyName}）` : ''}`;
  const amountLine = params.amount && params.amount > 0 ? `金額（税別）: ¥${Number(params.amount).toLocaleString('ja-JP')}` : '';
  const summary = [target, params.dealName, amountLine, params.stageName ? `ステージ: ${params.stageName}` : '']
    .filter(Boolean)
    .join(' / ');
  const bodyHtml = `<div style="font-family:sans-serif;line-height:1.7;color:#1e293b;"><h2>${title}</h2>${target ? `<p>${target}</p>` : ''}<p>${params.dealName} に関する${label}の下書きです。</p>${amountLine ? `<p>${amountLine}</p>` : ''}</div>`;
  return {
    title,
    summary,
    documentType: params.documentType,
    bodyHtml,
  };
}
