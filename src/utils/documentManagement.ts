export type EffectiveDocumentType =
  | 'proposal'
  | 'estimate'
  | 'contract'
  | 'invoice'
  | 'monthly_report'
  | 'diagnosis_report';

export type DocumentStatusFilter = 'all' | 'draft' | 'approved' | 'sent' | 'archived';

export const DOCUMENT_TYPE_LABELS: Record<EffectiveDocumentType, string> = {
  proposal: '提案書（診断＋提案）',
  estimate: '見積書',
  contract: '契約書',
  invoice: '請求書',
  monthly_report: '月次報告書',
  diagnosis_report: '診断レポート',
};

export interface DocumentCompanyRef {
  id: string;
  company_name?: string | null;
}

export interface DocumentContactRef {
  id: string;
  full_name?: string | null;
  company_id?: string | null;
  email?: string | null;
}

export interface DocumentOutboxLog {
  id: string;
  document_id?: string | null;
  channel?: string | null;
  status?: string | null;
  recipient_address?: string | null;
  error_message?: string | null;
  sent_at?: string | null;
  created_at?: string | null;
}

export interface DocumentRecordLike {
  id: string;
  title?: string | null;
  document_type?: string | null;
  template_id?: string | null;
  status?: string | null;
  company_id?: string | null;
  contact_id?: string | null;
  body_html?: string | null;
  variables?: Record<string, unknown> | null;
  created_at?: string | null;
  updated_at?: string | null;
}

export function resolveEffectiveDocumentType(doc?: Partial<DocumentRecordLike> | null): EffectiveDocumentType {
  const rawType = String(doc?.document_type || '').trim().toLowerCase();
  const tpl = String(doc?.template_id || '').trim().toLowerCase();
  const title = String(doc?.title || '').trim();

  if (rawType === 'diagnosis_report' || tpl.includes('diagnosis') || title.includes('診断レポート')) {
    return 'diagnosis_report';
  }
  if (rawType === 'monthly_report' || tpl.includes('monthly') || title.includes('月次報告')) {
    return 'monthly_report';
  }
  if (rawType === 'invoice' || tpl.includes('invoice') || title.includes('請求書')) {
    return 'invoice';
  }
  if (rawType === 'contract' || tpl.includes('contract') || title.includes('契約書')) {
    return 'contract';
  }
  if (rawType === 'estimate' || tpl.includes('estimate') || title.includes('見積書')) {
    return 'estimate';
  }
  return 'proposal';
}

export function normalizeDocumentStatus(status?: string | null): Exclude<DocumentStatusFilter, 'all'> {
  const normalized = String(status || '').trim().toLowerCase();
  if (normalized === 'sent' || normalized === 'delivered') return 'sent';
  if (normalized === 'approved' || normalized === 'confirmed' || normalized === 'ready') return 'approved';
  if (normalized === 'archived' || normalized === 'archive' || normalized === 'closed') return 'archived';
  return 'draft';
}

export function getDocumentStatusLabel(status?: string | null): string {
  const raw = String(status || '').trim().toLowerCase();
  if (raw === 'awaiting_approval') return '承認待ち';
  switch (normalizeDocumentStatus(status)) {
    case 'approved':
      return '確定（送付可能）';
    case 'sent':
      return '送信済み';
    case 'archived':
      return '保管';
    case 'draft':
    default:
      return '作成中（下書き）';
  }
}

export function resolveDocumentContactName(
  doc: Partial<DocumentRecordLike>,
  contacts: DocumentContactRef[],
): string {
  if (doc.contact_id) {
    const matched = contacts.find((c) => String(c.id) === String(doc.contact_id));
    if (matched?.full_name) return String(matched.full_name);
  }
  const vars = doc.variables && typeof doc.variables === 'object' ? doc.variables : null;
  const varName = String(
    (vars?.contact_name as string) || (vars?.client_contact_name as string) || (vars?.recipient_name as string) || '',
  ).trim();
  if (varName) return varName;
  if (doc.company_id) {
    const byComp = contacts.find((c) => String(c.company_id || '') === String(doc.company_id) && c.full_name);
    if (byComp?.full_name) return String(byComp.full_name);
  }
  return '';
}

export function filterDocuments<T extends DocumentRecordLike>(
  docs: T[],
  companies: DocumentCompanyRef[],
  contacts: DocumentContactRef[],
  filters: {
    query?: string;
    statusFilter?: DocumentStatusFilter;
    typeFilter?: EffectiveDocumentType | 'all';
  },
): T[] {
  const q = String(filters.query || '').trim().toLowerCase();
  const statusFilter = filters.statusFilter || 'all';
  const typeFilter = filters.typeFilter || 'all';

  return docs.filter((doc) => {
    if (statusFilter !== 'all' && normalizeDocumentStatus(doc.status) !== statusFilter) {
      return false;
    }
    if (typeFilter !== 'all' && resolveEffectiveDocumentType(doc) !== typeFilter) {
      return false;
    }
    if (!q) return true;

    const comp = doc.company_id
      ? companies.find((c) => String(c.id) === String(doc.company_id))
      : undefined;
    const contactName = resolveDocumentContactName(doc, contacts);
    const haystack = [
      doc.title || '',
      comp?.company_name || '',
      contactName,
      DOCUMENT_TYPE_LABELS[resolveEffectiveDocumentType(doc)] || '',
    ]
      .join(' ')
      .toLowerCase();
    return haystack.includes(q);
  });
}

export interface CustomerDocumentGroup<T extends DocumentRecordLike = DocumentRecordLike> {
  groupKey: string;
  companyId: string | null;
  companyName: string;
  contactNames: string[];
  documents: T[];
  latestUpdatedAt: string;
  counts: {
    total: number;
    draft: number;
    approved: number;
    sent: number;
    archived: number;
  };
}

export function groupDocumentsByCustomer<T extends DocumentRecordLike>(
  docs: T[],
  companies: DocumentCompanyRef[],
  contacts: DocumentContactRef[],
): CustomerDocumentGroup<T>[] {
  const map = new Map<string, CustomerDocumentGroup<T>>();

  for (const doc of docs) {
    const comp = doc.company_id
      ? companies.find((c) => String(c.id) === String(doc.company_id))
      : undefined;
    const companyName = String(comp?.company_name || '').trim() || '会社未紐付け';
    const groupKey = doc.company_id ? `company:${doc.company_id}` : `unassigned:${companyName}`;
    const contactName = resolveDocumentContactName(doc, contacts);
    const updatedAt = String(doc.updated_at || doc.created_at || '');
    const st = normalizeDocumentStatus(doc.status);

    let existing = map.get(groupKey);
    if (!existing) {
      existing = {
        groupKey,
        companyId: doc.company_id || null,
        companyName,
        contactNames: contactName ? [contactName] : [],
        documents: [doc],
        latestUpdatedAt: updatedAt,
        counts: { total: 1, draft: 0, approved: 0, sent: 0, archived: 0 },
      };
      existing.counts[st] += 1;
      map.set(groupKey, existing);
    } else {
      existing.documents.push(doc);
      existing.counts.total += 1;
      existing.counts[st] += 1;
      if (contactName && !existing.contactNames.includes(contactName)) {
        existing.contactNames.push(contactName);
      }
      if (updatedAt > existing.latestUpdatedAt) {
        existing.latestUpdatedAt = updatedAt;
      }
    }
  }

  return Array.from(map.values()).sort((a, b) =>
    b.latestUpdatedAt.localeCompare(a.latestUpdatedAt),
  );
}

export interface DocumentOutboxSummary {
  sentCount: number;
  failedCount: number;
  emailSentCount: number;
  lineSentCount: number;
  logs: DocumentOutboxLog[];
}

export function summarizeOutboxByDocument(
  logs: DocumentOutboxLog[],
): Record<string, DocumentOutboxSummary> {
  const result: Record<string, DocumentOutboxSummary> = {};
  for (const log of logs) {
    const docId = String(log.document_id || '').trim();
    if (!docId) continue;
    if (!result[docId]) {
      result[docId] = {
        sentCount: 0,
        failedCount: 0,
        emailSentCount: 0,
        lineSentCount: 0,
        logs: [],
      };
    }
    const bucket = result[docId];
    bucket.logs.push(log);
    const st = String(log.status || '').toLowerCase();
    if (st === 'sent') {
      bucket.sentCount += 1;
      if (log.channel === 'line') bucket.lineSentCount += 1;
      else bucket.emailSentCount += 1;
    } else if (st === 'failed') {
      bucket.failedCount += 1;
    }
  }
  return result;
}
