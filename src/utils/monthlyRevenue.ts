import type { ManagedInvoice } from '../types/matrix';

export interface MonthlyRevenueBucket {
  month: string;
  label: string;
  paidSubtotal: number;
  paidTax: number;
  paidTotal: number;
  paidCount: number;
  issuedTotal: number;
  unpaidTotal: number;
  unpaidCount: number;
  overdueCount: number;
  momDiffTotal: number | null;
  momDiffPercent: number | null;
  paidInvoices: ManagedInvoice[];
}

export function getInvoiceAmounts(inv: {
  amount?: number | null;
  taxAmount?: number | null;
  totalAmount?: number | null;
  subtotal_amount?: number | null;
  tax_amount?: number | null;
  total_amount?: number | null;
}): { subtotal: number; taxAmount: number; totalWithTax: number } {
  const subtotal = Math.max(0, Number(inv.subtotal_amount ?? inv.amount ?? 0) || 0);
  const rawTax = inv.tax_amount ?? inv.taxAmount;
  const rawTotal = inv.total_amount ?? inv.totalAmount;
  const taxAmount = rawTax != null ? Math.max(0, Number(rawTax) || 0) : Math.floor(subtotal * 0.1);
  const totalWithTax = rawTotal != null ? Math.max(subtotal, Number(rawTotal) || 0) : subtotal + taxAmount;
  return { subtotal, taxAmount, totalWithTax };
}

export function getPaidMonthKey(inv: Pick<ManagedInvoice, 'paidDate' | 'issueDate' | 'dueDate'>): string {
  const d = String(inv.paidDate || inv.issueDate || inv.dueDate || '').trim();
  return /^\d{4}-\d{2}/.test(d) ? d.slice(0, 7) : '';
}

export function getUnpaidMonthKey(inv: Pick<ManagedInvoice, 'dueDate' | 'issueDate'>): string {
  const d = String(inv.dueDate || inv.issueDate || '').trim();
  return /^\d{4}-\d{2}/.test(d) ? d.slice(0, 7) : '';
}

export function formatYearMonthLabel(ym: string): string {
  const m = /^(\d{4})-(\d{2})$/.exec(String(ym || '').trim());
  if (!m) return ym;
  return `${m[1]}年${Number(m[2])}月`;
}

export function buildMonthlyRevenueBuckets(
  invoices: ManagedInvoice[],
  anchorMonth: string,
  monthRange = 6,
): MonthlyRevenueBucket[] {
  const baseMatch = /^(\d{4})-(\d{2})$/.exec(String(anchorMonth || '').trim());
  const now = new Date();
  const endYear = baseMatch ? Number(baseMatch[1]) : now.getFullYear();
  const endMonthIdx = baseMatch ? Number(baseMatch[2]) - 1 : now.getMonth();

  const count = Math.max(1, Math.min(24, Number(monthRange || 6)));
  const buckets: MonthlyRevenueBucket[] = [];
  const bucketMap = new Map<string, MonthlyRevenueBucket>();

  // Include 1 preceding month to calculate accurate month-over-month diff on the oldest visible bucket
  const prevRefDt = new Date(endYear, endMonthIdx - count, 1);
  const prevRefYm = `${prevRefDt.getFullYear()}-${String(prevRefDt.getMonth() + 1).padStart(2, '0')}`;
  let prevMonthPaidTotal = 0;

  for (let offset = count - 1; offset >= 0; offset -= 1) {
    const dt = new Date(endYear, endMonthIdx - offset, 1);
    const ym = `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, '0')}`;
    const b: MonthlyRevenueBucket = {
      month: ym,
      label: formatYearMonthLabel(ym),
      paidSubtotal: 0,
      paidTax: 0,
      paidTotal: 0,
      paidCount: 0,
      issuedTotal: 0,
      unpaidTotal: 0,
      unpaidCount: 0,
      overdueCount: 0,
      momDiffTotal: null,
      momDiffPercent: null,
      paidInvoices: [],
    };
    buckets.push(b);
    bucketMap.set(ym, b);
  }

  for (const inv of invoices || []) {
    if (!inv || inv.status === 'canceled') continue;
    const amounts = getInvoiceAmounts(inv);
    if (inv.issueDate && /^\d{4}-\d{2}/.test(inv.issueDate)) {
      const b = bucketMap.get(inv.issueDate.slice(0, 7));
      if (b) b.issuedTotal += amounts.totalWithTax;
    }
    if (inv.status === 'paid') {
      const paidYm = getPaidMonthKey(inv);
      if (paidYm === prevRefYm) {
        prevMonthPaidTotal += amounts.totalWithTax;
      }
      const b = bucketMap.get(paidYm);
      if (b) {
        b.paidSubtotal += amounts.subtotal;
        b.paidTax += amounts.taxAmount;
        b.paidTotal += amounts.totalWithTax;
        b.paidCount += 1;
        b.paidInvoices.push(inv);
      }
    } else if (inv.status === 'issued' || inv.status === 'overdue') {
      const unpaidYm = getUnpaidMonthKey(inv);
      const b = bucketMap.get(unpaidYm);
      if (b) {
        b.unpaidTotal += amounts.totalWithTax;
        b.unpaidCount += 1;
        if (inv.status === 'overdue') b.overdueCount += 1;
      }
    }
  }

  let runningPrevPaid = prevMonthPaidTotal;
  for (let i = 0; i < buckets.length; i += 1) {
    const b = buckets[i];
    if (i === 0 && prevMonthPaidTotal === 0 && b.paidTotal === 0) {
      b.momDiffTotal = null;
      b.momDiffPercent = null;
    } else {
      b.momDiffTotal = b.paidTotal - runningPrevPaid;
      b.momDiffPercent = runningPrevPaid > 0 ? Math.round(((b.paidTotal - runningPrevPaid) / runningPrevPaid) * 100) : null;
    }
    runningPrevPaid = b.paidTotal;
  }

  return buckets;
}

export function filterPaidInvoicesByMonth(
  invoices: ManagedInvoice[],
  monthFilter: string,
): ManagedInvoice[] {
  return (invoices || []).filter((inv) => {
    if (!inv || inv.status !== 'paid') return false;
    if (!monthFilter || monthFilter === 'all') return true;
    return getPaidMonthKey(inv) === monthFilter;
  });
}

export function buildPaidInvoicesCsv(
  invoices: ManagedInvoice[],
  resolveCompanyName: (companyId?: string, fallback?: string) => string,
): string {
  const header = ['請求ID', '請求先企業', '件名', '請求日', '入金日', '税抜金額', '消費税', '税込金額'];
  const esc = (v: unknown) => `"${String(v ?? '').replace(/"/g, '""')}"`;
  const rows = (invoices || []).map((inv) => {
    const a = getInvoiceAmounts(inv);
    return [
      inv.id,
      resolveCompanyName(inv.companyId, inv.recipientName),
      inv.title || '',
      inv.issueDate || '',
      inv.paidDate || '',
      a.subtotal,
      a.taxAmount,
      a.totalWithTax,
    ].map(esc).join(',');
  });
  return '\uFEFF' + [header.map(esc).join(','), ...rows].join('\n');
}
