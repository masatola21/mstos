import type { SupabaseClient } from '@supabase/supabase-js';
import type { ResearchProduct } from './contentResearchContext';

/**
 * 商品マスター（public.products）から商品一覧を安全に取得し、
 * 存在する場合は mst_managed_products の補足情報（特徴・ターゲット等）で補強する。
 *
 * NOTE: public.products テーブルには summary / features / target_customer カラムが存在しないため、
 * select('*') で取得して欠損カラム指定による HTTP 400 エラーを防ぐ。
 */
export async function loadMasterProductsForMarketing(
  db: SupabaseClient
): Promise<{ products: ResearchProduct[]; error?: string }> {
  try {
    const [prodRes, managedRes] = await Promise.all([
      db.from('products').select('*').order('product_name', { ascending: true }),
      db.from('mst_managed_products').select('id, name, status, payload'),
    ]);

    if (prodRes.error) {
      return { products: [], error: prodRes.error.message };
    }

    const managedMap = new Map<string, { name?: string; payload?: Record<string, any> }>();
    if (!managedRes.error && Array.isArray(managedRes.data)) {
      for (const m of managedRes.data as Array<{ id?: string; name?: string; payload?: Record<string, any> }>) {
        if (m?.id) {
          managedMap.set(String(m.id), m);
        }
      }
    }

    const mapped: ResearchProduct[] = ((prodRes.data || []) as Array<Record<string, any>>).map((row) => {
      const id = String(row.id);
      const managed = managedMap.get(id);
      const payload = managed?.payload && typeof managed.payload === 'object' ? managed.payload : {};

      const featuresText = Array.isArray(payload.features)
        ? payload.features.join(' / ')
        : typeof payload.features === 'string'
        ? payload.features
        : typeof payload.deliverables === 'string'
        ? payload.deliverables
        : null;

      return {
        id,
        product_name: String(row.product_name || managed?.name || '名称未設定商品'),
        description:
          (typeof row.description === 'string' && row.description) ||
          (typeof payload.description === 'string' && payload.description) ||
          null,
        summary:
          (typeof payload.summary === 'string' && payload.summary) ||
          (typeof row.description === 'string' && row.description) ||
          null,
        features: featuresText,
        target_customer:
          (typeof payload.targetCustomer === 'string' && payload.targetCustomer) ||
          (typeof payload.target_customer === 'string' && payload.target_customer) ||
          (typeof row.product_type === 'string' && row.product_type) ||
          null,
        initial_fee: row.initial_fee ?? null,
        monthly_fee: row.monthly_fee ?? null,
      };
    });

    return { products: mapped };
  } catch (err: any) {
    return { products: [], error: err?.message || '商品マスターの取得に失敗しました。' };
  }
}
