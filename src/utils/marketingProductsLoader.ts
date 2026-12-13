import type { SupabaseClient } from '@supabase/supabase-js';
import { getSupabase } from '../lib/supabaseClient';
import type { ResearchProduct } from './contentResearchContext';

export async function loadMasterProductsForMarketing(
  providedDb?: SupabaseClient | null,
): Promise<{ products: ResearchProduct[]; error?: string }> {
  const supabase = providedDb ?? getSupabase();
  if (!supabase) {
    return { products: [], error: 'Supabaseが設定されていません。' };
  }

  try {
    const { data, error } = await supabase
      .from('products')
      .select('id,product_name,description,product_type,initial_fee,monthly_fee,status')
      .order('id', { ascending: true });

    if (error) {
      return { products: [], error: error.message };
    }

    const active = (data || []).filter((p: any) => String(p.status || 'active').toLowerCase() !== 'inactive');

    return {
      products: active.map((p: any) => ({
        id: String(p.id),
        product_name: String(p.product_name || ''),
        description: p.description || null,
        product_type: p.product_type || null,
        initial_fee: p.initial_fee ?? null,
        monthly_fee: p.monthly_fee ?? null,
      })),
    };
  } catch (err: any) {
    return { products: [], error: err?.message || '商品データの取得に失敗しました。' };
  }
}
