import { e as createAstro, f as createComponent, k as renderComponent, r as renderTemplate, m as maybeRenderHead, h as addAttribute } from '../chunks/astro/server_GmKG_ZTb.mjs';
import 'piccolore';
import { $ as $$Layout } from '../chunks/Layout_CV9KvOnE.mjs';
import { d as supabase } from '../chunks/supabase_DLLLad1Q.mjs';
export { renderers } from '../renderers.mjs';

const PUBLISHED = ["公開", "published", "公開済み"];
async function getLiveProducts() {
  if (!supabase) {
    throw new Error("Supabase client is not initialized. Please ensure PUBLIC_SUPABASE_URL and PUBLIC_SUPABASE_ANON_KEY are configured.");
  }
  const { data, error } = await supabase.from("mst_ai_acquisition_records").select("*").eq("record_type", "product").order("updated_at", { ascending: true });
  if (error) {
    throw new Error(`Failed to load products from Supabase: ${error.message} (code: ${error.code})`);
  }
  return (data || []).filter((row) => PUBLISHED.includes(row.status || row.payload?.publishStatus || "")).sort((a, b) => Number(a.payload?.sortOrder || 999) - Number(b.payload?.sortOrder || 999)).map((row) => {
    const p = row.payload || {};
    const statusType = ["available", "developing", "planned"].includes(p.statusType) ? p.statusType : "planned";
    return {
      title: row.title || "無題",
      category: p.category || "業務改善ツール",
      status: p.statusLabel || (statusType === "available" ? "現在提供中" : statusType === "developing" ? "開発中" : "将来提供予定"),
      statusType,
      desc: p.desc || "",
      price: p.price || "",
      href: p.href ? normalizeInternalHref(p.href) : void 0
    };
  });
}
function normalizeInternalHref(href) {
  if (!href.startsWith("/")) return href;
  const [pathAndQuery, hash = ""] = href.split("#");
  const [pathname, query = ""] = pathAndQuery.split("?");
  const resolvedPath = pathname === "/care-package" || pathname === "/care-package/" ? "/services/care-package/" : pathname;
  if (!resolvedPath || resolvedPath === "/" || resolvedPath.endsWith("/") || /\.[a-z0-9]+$/i.test(resolvedPath)) {
    return `${resolvedPath}${query ? `?${query}` : ""}${hash ? `#${hash}` : ""}`;
  }
  return `${resolvedPath}/${query ? `?${query}` : ""}${hash ? `#${hash}` : ""}`;
}

const $$Astro = createAstro("https://corp.mstcorp.info");
const prerender = false;
const $$Products = createComponent(async ($$result, $$props, $$slots) => {
  const Astro2 = $$result.createAstro($$Astro, $$props, $$slots);
  Astro2.self = $$Products;
  Astro2.response.headers.set("Cache-Control", "public, max-age=0, must-revalidate");
  const products = await getLiveProducts();
  return renderTemplate`${renderComponent($$result, "Layout", $$Layout, { "title": "\u696D\u52D9\u6539\u5584\u30C4\u30FC\u30EB\u30FB\u81EA\u793E\u5546\u54C1\u4E00\u89A7\uFF5C\u5C90\u961C\u770C\u5927\u57A3\u5E02\u306E\u6709\u9650\u4F1A\u793EMST\uFF08\u5168\u56FD\u5BFE\u5FDC\uFF09", "description": "\u5C90\u961C\u770C\u5927\u57A3\u5E02\u306E\u6709\u9650\u4F1A\u793EMST\u304C\u958B\u767A\u30FB\u63D0\u4F9B\u3059\u308B\u696D\u52D9\u6539\u5584\u30C1\u30A7\u30C3\u30AF\u30EA\u30B9\u30C8\u3001\u7D4C\u55B6\u7BA1\u7406\u30C6\u30F3\u30D7\u30EC\u30FC\u30C8\u3001GAS\u81EA\u52D5\u5316\u30C4\u30FC\u30EB\u3001AI\u30D7\u30ED\u30F3\u30D7\u30C8\u96C6\u306A\u3069\u306E\u3054\u7D39\u4ECB\u3002\u5168\u56FD\u306E\u4E2D\u5C0F\u4F01\u696D\u3067\u6D3B\u7528\u53EF\u80FD\u3067\u3059\u3002", "breadcrumbs": [
    { name: "\u30DB\u30FC\u30E0", url: "/" },
    { name: "\u696D\u52D9\u6539\u5584\u30C4\u30FC\u30EB\u30FB\u81EA\u793E\u5546\u54C1", url: "/products/" }
  ] }, { "default": async ($$result2) => renderTemplate`  ${maybeRenderHead()}<section class="bg-gradient-to-b from-brand-950 via-brand-900 to-slate-900 text-white py-16 sm:py-24 border-b border-brand-800"> <div class="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 text-center space-y-4"> <span class="text-xs font-bold text-brand-300 tracking-widest uppercase bg-brand-800 px-3.5 py-1.5 rounded-full border border-brand-700">
PRODUCTS & TEMPLATES
</span> <h1 class="text-3xl sm:text-5xl font-bold font-serif text-white">
業務改善ツール・自社商品
</h1> <p class="text-sm sm:text-base text-slate-300 max-w-2xl mx-auto leading-relaxed font-light">
現場で検証された実用性の高いテンプレート、スプレッドシート・GASツール、<br class="hidden sm:inline">
AI活用ノウハウを、自社商品として順次リリースしてまいります。
</p> </div> </section>  <section class="py-16 sm:py-24 bg-white"> <div class="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8"> ${products.length === 0 && renderTemplate`<p class="text-center text-sm text-gray-500 py-12">現在掲載中の商品・ツールはありません。新着はMST公式LINEでご案内します。</p>`} <div class="grid grid-cols-1 md:grid-cols-2 gap-8"> ${products.map((p) => renderTemplate`<div class="bg-sand-50 rounded-2xl border border-sand-300 p-8 flex flex-col justify-between hover:shadow-lg transition"> <div class="space-y-4"> <div class="flex items-center justify-between text-xs"> <span class="font-bold text-brand-700 bg-brand-50 px-3 py-1 rounded-full border border-brand-200"> ${p.category} </span> <span${addAttribute(`font-semibold px-2.5 py-0.5 rounded-full text-xs ${p.statusType === "available" ? "bg-green-100 text-green-800 border border-green-200" : p.statusType === "developing" ? "bg-blue-100 text-blue-800 border border-blue-200" : "bg-gray-100 text-gray-700 border border-gray-200"}`, "class")}> ${p.status} </span> </div> <h2 class="text-xl font-bold font-serif text-slate-900"> ${p.title} </h2> <p class="text-xs text-gray-600 leading-relaxed"> ${p.desc} </p> </div> <div class="pt-6 border-t border-sand-200 mt-6 flex items-center justify-between text-xs"> <span class="font-bold text-brand-800">${p.price}</span> ${p.href ? renderTemplate`<a${addAttribute(p.href, "href")} class="font-bold text-brand-700 hover:text-brand-900 flex items-center gap-1">
詳細を見る →
</a>` : renderTemplate`<span class="text-xs text-gray-400">
※ 公開時にLINE等でお知らせします
</span>`} </div> </div>`)} </div> <!-- 先行案内の案内カード --> <div class="mt-16 bg-sand-100 rounded-3xl p-8 sm:p-12 border border-sand-300 text-center max-w-3xl mx-auto space-y-4"> <h3 class="text-xl font-bold font-serif text-slate-900">
新着ツール・テンプレートのリリース通知
</h3> <p class="text-xs sm:text-sm text-gray-600 leading-relaxed">
新しい業務効率化ツールや無償テンプレートの配布開始は、MST公式LINEにて優先的にご案内しております。
</p> <div class="pt-2"> <a href="https://lin.ee/qWsuD6f" target="_blank" rel="noopener noreferrer" class="inline-flex items-center gap-2 px-8 py-3.5 bg-[#06C755] hover:opacity-90 text-white font-bold rounded-xl text-sm transition shadow"> <svg class="w-4 h-4 fill-current" viewBox="0 0 24 24"> <path d="M12 2C6.477 2 2 5.918 2 10.751c0 3.332 2.131 6.223 5.309 7.643-.233.784-.848 2.855-.972 3.29-.153.535.195.526.411.383.17-.113 2.709-1.841 3.806-2.587.47.07 1.05.108 1.646.108 5.523 0 10-3.918 10-8.751C22 5.918 17.523 2 12 2z"></path> </svg>
LINE公式アカウントに登録して案内を受け取る
</a> </div> </div> </div> </section> ` })}`;
}, "/app/applet/hp/src/pages/products.astro", void 0);

const $$file = "/app/applet/hp/src/pages/products.astro";
const $$url = "/products/";

const _page = /*#__PURE__*/Object.freeze(/*#__PURE__*/Object.defineProperty({
  __proto__: null,
  default: $$Products,
  file: $$file,
  prerender,
  url: $$url
}, Symbol.toStringTag, { value: 'Module' }));

const page = () => _page;

export { page };
