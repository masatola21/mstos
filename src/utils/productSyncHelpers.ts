import type { ManagedProduct } from '../types/matrix';

export function countProductsByStatus(products: ManagedProduct[]) {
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
    if (
      p.code ||
      p.salesCatalogPublishedAt != null ||
      p.salesInitialFee != null ||
      p.salesMonthlyFee != null
    ) {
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
    const existing = byId.get(id);
    if (existing) {
      byId.set(id, {
        ...existing,
        name: String(crm.product_name || existing.name),
        code: crm.product_code || existing.code,
        category: crm.product_type || existing.category,
        description: crm.description ?? existing.description,
        salesInitialFee: initFee ?? existing.salesInitialFee,
        salesMonthlyFee: monthlyFee ?? existing.salesMonthlyFee,
        price: existing.price ?? monthlyFee ?? initFee,
        status: crm.is_active === false ? 'archived' : existing.status,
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
        salesInitialFee: initFee,
        salesMonthlyFee: monthlyFee,
        description: crm.description || undefined,
        archetype,
        status: crm.is_active === false ? 'archived' : 'active',
        kpis: {
          targetRevenue: basePrice > 0 ? basePrice * (archetype === 'retainer' ? 12 : 5) : 0,
        },
        createdAt: crm.created_at ? new Date(crm.created_at).getTime() : Date.now(),
        updatedAt: crm.updated_at ? new Date(crm.updated_at).getTime() : Date.now(),
      });
    }
  }

  return Array.from(byId.values());
}
