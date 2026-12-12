import { ManagedProduct, PricingModel, ProductArchetype } from '../types/matrix';

export function normalizeProductName(value?: string | null): string {
  return String(value || '')
    .normalize('NFKC')
    .replace(/[\s\u3000]+/g, '')
    .toLowerCase();
}

export function inferProductArchetypeFromType(productType?: string | null): ProductArchetype {
  const lower = String(productType || '').toLowerCase();
  if (lower.includes('顧問') || lower.includes('月額') || lower.includes('retainer') || lower.includes('保守')) {
    return 'retainer';
  }
  if (lower.includes('デジタル') || lower.includes('商材') || lower.includes('テンプレート') || lower.includes('asset')) {
    return 'digital_asset';
  }
  if (lower.includes('メディア') || lower.includes('コンテンツ') || lower.includes('アフィリ')) {
    return 'media_content';
  }
  return 'service_project';
}

function mapCrmStatus(status?: string | null): ManagedProduct['status'] {
  if (status === 'inactive' || status === 'archived') return 'archived';
  if (status === 'draft' || status === 'developing') return 'developing';
  return 'active';
}

function scoreProductRichness(product: ManagedProduct): number {
  let score = 0;
  if (product.salesCatalogPublishedAt) score += 100;
  if (product.description && product.description.trim()) score += 10;
  if (product.customFields && Object.keys(product.customFields).length > 0) score += 5;
  if (product.status === 'active') score += 3;
  return score;
}

export function deduplicateManagedProducts(products: ManagedProduct[]): ManagedProduct[] {
  const result: ManagedProduct[] = [];
  const byId = new Map<string, number>();
  const byCode = new Map<string, number>();
  const byName = new Map<string, number>();

  for (const product of products) {
    if (!product || !product.id) continue;
    const idKey = String(product.id).trim();
    const codeKey = String(product.code || '').trim();
    const nameKey = normalizeProductName(product.name);

    const existingIdx =
      byId.get(idKey) ??
      (codeKey ? byCode.get(codeKey) : undefined) ??
      (nameKey ? byName.get(nameKey) : undefined);

    if (existingIdx !== undefined) {
      const current = result[existingIdx];
      const bothDistinctCrm =
        Boolean(current.salesCatalogPublishedAt) &&
        Boolean(product.salesCatalogPublishedAt) &&
        String(current.id).trim() !== String(product.id).trim();
      if (!bothDistinctCrm) {
        if (scoreProductRichness(product) > scoreProductRichness(current)) {
          result[existingIdx] = {
            ...current,
            ...product,
            customFields: { ...(current.customFields || {}), ...(product.customFields || {}) },
          };
        }
        const kept = result[existingIdx];
        byId.set(String(kept.id).trim(), existingIdx);
        if (kept.code) byCode.set(String(kept.code).trim(), existingIdx);
        if (nameKey) byName.set(nameKey, existingIdx);
        continue;
      }
    }

    const idx = result.length;
    result.push(product);
    byId.set(idKey, idx);
    if (codeKey) byCode.set(codeKey, idx);
    if (nameKey && !byName.has(nameKey)) byName.set(nameKey, idx);
  }

  return result;
}

export interface CrmProductRow {
  id: string;
  product_name?: string | null;
  product_type?: string | null;
  phase?: string | null;
  pricing_model?: string | null;
  price_range_max?: number | null;
  price_note?: string | null;
  initial_fee?: number | null;
  monthly_fee?: number | null;
  description?: string | null;
  status?: string | null;
  created_at?: string | null;
  updated_at?: string | null;
}

export function reconcileManagedProductsWithCrm(
  managedProducts: ManagedProduct[],
  crmProducts: CrmProductRow[],
  pendingDeletions: Set<string>,
  sampleIds: Set<string>,
): ManagedProduct[] {
  const filteredLocal = deduplicateManagedProducts(
    managedProducts.filter((p) => p && !pendingDeletions.has(p.id) && !sampleIds.has(p.id)),
  );

  const byId = new Map<string, ManagedProduct>();
  const byCode = new Map<string, ManagedProduct>();
  const byName = new Map<string, ManagedProduct>();

  const registerProduct = (p: ManagedProduct, overwriteName = false) => {
    byId.set(String(p.id).trim(), p);
    if (p.code) byCode.set(String(p.code).trim(), p);
    const nameKey = normalizeProductName(p.name);
    if (nameKey && (overwriteName || !byName.has(nameKey))) byName.set(nameKey, p);
  };

  filteredLocal.forEach((p) => registerProduct(p));

  const crmIds = new Set<string>();
  const crmMatchedProductRefs = new Set<ManagedProduct>();

  for (const crm of crmProducts) {
    const crmId = String(crm.id || '').trim();
    if (!crmId || pendingDeletions.has(crmId) || sampleIds.has(crmId)) continue;
    crmIds.add(crmId);

    const crmNameKey = normalizeProductName(crm.product_name);
    const byNameMatch = crmNameKey ? byName.get(crmNameKey) : undefined;
    const existing =
      byId.get(crmId) ||
      byCode.get(crmId) ||
      (byNameMatch && !crmMatchedProductRefs.has(byNameMatch) ? byNameMatch : undefined);

    if (existing) {
      const updatedStatus = mapCrmStatus(crm.status);
      const initFee = Number(crm.initial_fee ?? 0);
      const monthlyFee = Number(crm.monthly_fee ?? 0);
      const synced: ManagedProduct = {
        ...existing,
        id: crmId,
        code: existing.code || crmId,
        name: crm.product_name || existing.name,
        category: crm.product_type || existing.category,
        price: existing.price || initFee || monthlyFee || 0,
        salesInitialFee: crm.initial_fee ?? existing.salesInitialFee ?? 0,
        salesMonthlyFee: crm.monthly_fee ?? existing.salesMonthlyFee ?? 0,
        pricingModel: (crm.pricing_model as PricingModel) || existing.pricingModel || 'fixed',
        priceRangeMax: crm.price_range_max !== undefined ? crm.price_range_max ?? undefined : existing.priceRangeMax,
        priceNote: crm.price_note !== undefined ? crm.price_note || undefined : existing.priceNote,
        description: crm.description || existing.description || '',
        status: updatedStatus,
        customFields: {
          ...(existing.customFields || {}),
          ...(crm.phase ? { phase: crm.phase } : {}),
        },
        salesCatalogPublishedAt: existing.salesCatalogPublishedAt || Date.now(),
        updatedAt: crm.updated_at ? Date.parse(crm.updated_at) || Date.now() : Date.now(),
      };
      const oldId = String(existing.id).trim();
      if (oldId !== crmId) byId.delete(oldId);
      registerProduct(synced, true);
      crmMatchedProductRefs.add(synced);
    } else {
      const archetype = inferProductArchetypeFromType(crm.product_type);
      const initFee = Number(crm.initial_fee ?? 0);
      const monthlyFee = Number(crm.monthly_fee ?? 0);
      const imported: ManagedProduct = {
        id: crmId,
        name: crm.product_name || '新規商品',
        code: crmId,
        category: crm.product_type || '標準サービス',
        archetype,
        price: initFee || monthlyFee || 0,
        pricingModel: (crm.pricing_model as PricingModel) || 'fixed',
        priceRangeMax: crm.price_range_max ?? undefined,
        priceNote: crm.price_note || undefined,
        salesInitialFee: initFee,
        salesMonthlyFee: monthlyFee,
        description: crm.description || '',
        status: mapCrmStatus(crm.status),
        customFields: {
          phase: crm.phase || '',
        },
        kpis: {
          targetRevenue: (initFee || monthlyFee || 100000) * 10,
          currentRevenue: 0,
          activeClients: 0,
        },
        salesCatalogPublishedAt: Date.now(),
        createdAt: crm.created_at ? Date.parse(crm.created_at) || Date.now() : Date.now(),
        updatedAt: crm.updated_at ? Date.parse(crm.updated_at) || Date.now() : Date.now(),
      };
      registerProduct(imported, true);
      crmMatchedProductRefs.add(imported);
    }
  }

  const combined = Array.from(byId.values()).map((p) => {
    if (!crmIds.has(String(p.id).trim()) && p.salesCatalogPublishedAt && !crmMatchedProductRefs.has(p)) {
      const next = { ...p };
      delete next.salesCatalogPublishedAt;
      return next;
    }
    return p;
  });

  return deduplicateManagedProducts(
    combined.filter((p) => !pendingDeletions.has(p.id) && !sampleIds.has(p.id)),
  );
}

export function countProductsByStatus(products: ManagedProduct[]) {
  const deduped = deduplicateManagedProducts(products);
  let active = 0;
  let developing = 0;
  let archived = 0;
  let crmLinked = 0;

  for (const p of deduped) {
    if (p.status === 'archived') archived += 1;
    else if (p.status === 'developing') developing += 1;
    else active += 1;

    if (p.salesCatalogPublishedAt) crmLinked += 1;
  }

  return {
    total: deduped.length,
    active,
    developing,
    archived,
    crmLinked,
  };
}

export function summarizeSalesCatalogProducts(rows: Array<{ status?: string | null }>) {
  let active = 0;
  let draft = 0;
  let inactive = 0;

  for (const row of rows) {
    const status = String(row?.status || '').trim().toLowerCase();
    if (status === 'draft' || status === 'developing') draft += 1;
    else if (status === 'inactive' || status === 'archived') inactive += 1;
    else active += 1;
  }

  return {
    total: rows.length,
    active,
    draft,
    inactive,
  };
}
