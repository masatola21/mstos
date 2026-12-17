import type { ManagedProduct, PricingModel } from '../types/matrix';

export function countProductsByStatus(
  products: ManagedProduct[],
  crmProductIds?: Set<string>,
) {
  let active = 0;
  let developing = 0;
  let archived = 0;
  let crmLinked = 0;

  for (const p of products) {
    if (p.status === 'archived') {
      archived += 1;
    } else if (p.status === 'planning' || p.status === 'developing') {
      developing += 1;
    } else {
      active += 1;
    }
    const isLinked = crmProductIds
      ? crmProductIds.has(p.id) || (p.code ? crmProductIds.has(p.code) : false)
      : p.salesCatalogPublishedAt != null;
    if (isLinked) {
      crmLinked += 1;
    }
  }

  return {
    active,
    developing,
    archived,
    crmLinked,
    total: products.length,
  };
}

export function summarizeSalesCatalogProducts(rows: Array<Record<string, any>>) {
  let active = 0;
  let draft = 0;
  let inactive = 0;
  for (const r of rows) {
    const st = String(r?.status || '').trim().toLowerCase();
    if (st === 'draft') {
      draft += 1;
    } else if (r?.is_active === false || st === 'inactive' || st === 'archived') {
      inactive += 1;
    } else {
      active += 1;
    }
  }
  return {
    total: rows.length,
    active,
    draft,
    inactive,
  };
}

function mapCrmProductStatus(crm: Record<string, any>, fallback?: ManagedProduct['status']): ManagedProduct['status'] {
  const raw = String(crm.status || '').trim().toLowerCase();
  if (crm.is_active === false || raw === 'inactive' || raw === 'archived') {
    return 'archived';
  }
  if (raw === 'draft') {
    return fallback === 'planning' ? 'planning' : 'developing';
  }
  if (raw === 'active') {
    return 'active';
  }
  return fallback || 'active';
}

export function reconcileManagedProductsWithCrm(
  managedProducts: ManagedProduct[],
  crmProducts: Array<Record<string, any>>,
  deletedIds?: Set<string>,
  sampleIds?: Set<string>,
): ManagedProduct[] {
  const blocked = new Set<string>([
    ...(deletedIds ? Array.from(deletedIds) : []),
    ...(sampleIds ? Array.from(sampleIds) : []),
  ]);

  const byId = new Map<string, ManagedProduct>();
  for (const p of managedProducts) {
    if (!blocked.has(p.id)) {
      byId.set(p.id, p);
    }
  }

  for (const crm of crmProducts) {
    const id = String(crm.id || '');
    if (!id || blocked.has(id)) continue;
    const initFee = crm.initial_fee != null ? Number(crm.initial_fee) : undefined;
    const monthlyFee = crm.monthly_fee != null ? Number(crm.monthly_fee) : undefined;
    const crmUpdatedAt = crm.updated_at ? Date.parse(crm.updated_at) || Date.now() : Date.now();
    const mappedStatus = mapCrmProductStatus(crm, byId.get(id)?.status);
    const existing = byId.get(id);
    if (existing) {
      const nextMonthly = monthlyFee ?? existing.salesMonthlyFee;
      const nextInitial = initFee ?? existing.salesInitialFee;
      byId.set(id, {
        ...existing,
        name: String(crm.product_name || existing.name),
        code: crm.product_code || existing.code,
        category: crm.product_type || existing.category,
        description: crm.description ?? existing.description,
        pricingModel: (crm.pricing_model as PricingModel) || existing.pricingModel || 'fixed',
        priceRangeMax: crm.price_range_max ?? existing.priceRangeMax,
        priceNote: crm.price_note ?? existing.priceNote,
        salesInitialFee: nextInitial,
        salesMonthlyFee: nextMonthly,
        price: (nextMonthly && nextMonthly > 0 ? nextMonthly : nextInitial && nextInitial > 0 ? nextInitial : existing.price) ?? 0,
        status: mappedStatus,
        salesCatalogPublishedAt: existing.salesCatalogPublishedAt ?? crmUpdatedAt,
      });
    } else {
      const basePrice = monthlyFee || initFee || 0;
      const productType = String(crm.product_type || '').toLowerCase();
      const archetype: ManagedProduct['archetype'] = productType.includes('顧問') || productType.includes('retainer')
        ? 'retainer'
        : productType.includes('教材') || productType.includes('digital')
          ? 'digital_asset'
          : productType.includes('メディア') || productType.includes('media')
            ? 'media_content'
            : 'service_project';

      byId.set(id, {
        id,
        name: String(crm.product_name || '商品'),
        code: crm.product_code || undefined,
        category: crm.product_type || undefined,
        price: basePrice,
        pricingModel: (crm.pricing_model as PricingModel) || 'fixed',
        priceRangeMax: crm.price_range_max ?? undefined,
        priceNote: crm.price_note || undefined,
        salesInitialFee: initFee,
        salesMonthlyFee: monthlyFee,
        description: crm.description || undefined,
        archetype,
        status: mappedStatus,
        kpis: {
          targetRevenue: basePrice > 0 ? basePrice * (archetype === 'retainer' ? 12 : 5) : 0,
        },
        salesCatalogPublishedAt: crmUpdatedAt,
        createdAt: crm.created_at ? new Date(crm.created_at).getTime() : Date.now(),
        updatedAt: crmUpdatedAt,
      });
    }
  }

  return Array.from(byId.values());
}

