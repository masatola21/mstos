import { e as createAstro, f as createComponent, k as renderComponent, r as renderTemplate, m as maybeRenderHead, h as addAttribute } from '../chunks/astro/server_GmKG_ZTb.mjs';
import 'piccolore';
import { $ as $$Layout } from '../chunks/Layout_CV9KvOnE.mjs';
import { g as getLiveArticles } from '../chunks/articles_nYCU_SsV.mjs';
export { renderers } from '../renderers.mjs';

const $$Astro = createAstro("https://corp.mstcorp.info");
const prerender = false;
const $$Index = createComponent(async ($$result, $$props, $$slots) => {
  const Astro2 = $$result.createAstro($$Astro, $$props, $$slots);
  Astro2.self = $$Index;
  Astro2.response.headers.set("Cache-Control", "public, max-age=0, must-revalidate");
  const categories = [
    { name: "\u3059\u3079\u3066", slug: "all" },
    { name: "\u7D4C\u55B6\u6539\u5584\u30FB\u5229\u76CA\u6539\u5584", slug: "management" },
    { name: "\u696D\u52D9\u6539\u5584\u30FB\u696D\u52D9\u52B9\u7387\u5316", slug: "operations" },
    { name: "\u30DE\u30FC\u30B1\u30C6\u30A3\u30F3\u30B0\u30FB\u96C6\u5BA2", slug: "marketing" },
    { name: "IT\u30FBDX\u30FBAI\u6D3B\u7528", slug: "it-dx" },
    { name: "\u65B0\u898F\u4E8B\u696D\u30FB\u4E8B\u696D\u3065\u304F\u308A", slug: "new-business" }
  ];
  const articles = await getLiveArticles();
  return renderTemplate`${renderComponent($$result, "Layout", $$Layout, { "title": "\u304A\u5F79\u7ACB\u3061\u60C5\u5831\u30FB\u81EA\u793E\u30E1\u30C7\u30A3\u30A2\uFF5C\u5C90\u961C\u770C\u5927\u57A3\u5E02\u306E\u6709\u9650\u4F1A\u793EMST\uFF08\u5168\u56FD\u5BFE\u5FDC\uFF09", "description": "\u5C90\u961C\u770C\u5927\u57A3\u5E02\u304B\u3089\u5168\u56FD\u306E\u4E2D\u5C0F\u4F01\u696D\u3078\u767A\u4FE1\u3002\u7D4C\u55B6\u6539\u5584\u3001\u696D\u52D9\u52B9\u7387\u5316\u3001IT\u30FBAI\u6D3B\u7528\u3001\u30DE\u30FC\u30B1\u30C6\u30A3\u30F3\u30B0\u5C0E\u7DDA\u3001\u65B0\u898F\u4E8B\u696D\u7ACB\u3061\u4E0A\u3052\u306B\u5F79\u7ACB\u3064\u5B9F\u52D9\u30CE\u30A6\u30CF\u30A6\u3092\u914D\u4FE1\u3059\u308BMST\u516C\u5F0F\u30E1\u30C7\u30A3\u30A2\u3002", "breadcrumbs": [
    { name: "\u30DB\u30FC\u30E0", url: "/" },
    { name: "\u304A\u5F79\u7ACB\u3061\u60C5\u5831\u30FB\u81EA\u793E\u30E1\u30C7\u30A3\u30A2", url: "/media/" }
  ] }, { "default": async ($$result2) => renderTemplate`  ${maybeRenderHead()}<section class="bg-gradient-to-b from-brand-950 via-brand-900 to-slate-900 text-white py-16 sm:py-24 border-b border-brand-800"> <div class="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 text-center space-y-4"> <span class="text-xs font-bold text-brand-300 tracking-widest uppercase bg-brand-800 px-3.5 py-1.5 rounded-full border border-brand-700">
OWN MEDIA & INSIGHTS
</span> <h1 class="text-3xl sm:text-5xl font-bold font-serif text-white">
お役立ち情報・自社メディア
</h1> <p class="text-sm sm:text-base text-slate-300 max-w-2xl mx-auto leading-relaxed font-light">
机上の空論ではない、現場の実践と検証から得られた<br class="hidden sm:inline">
「経営の仕組み化」と「利益改善」の実務ノウハウをお届けします。
</p> </div> </section>  <section class="py-16 sm:py-24 bg-sand-50"> <div class="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8"> <!-- カテゴリ切り替えボタン --> <div class="flex items-center gap-2 overflow-x-auto pb-4 mb-10 border-b border-sand-300 scrollbar-none"> ${categories.map((c, idx) => renderTemplate`<button${addAttribute(`px-4 py-2 rounded-full text-xs font-bold shrink-0 transition-all ${idx === 0 ? "bg-brand-900 text-white shadow-sm" : "bg-white text-gray-700 hover:bg-sand-200 border border-sand-300"}`, "class")}> ${c.name} </button>`)} </div> <!-- 記事グリッド --> <div class="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-8"> ${articles.map((article) => renderTemplate`<article class="bg-white rounded-2xl border border-sand-300 shadow-sm overflow-hidden flex flex-col justify-between hover:border-brand-500 hover:shadow-xl transition-all duration-200 group"> <!-- 視覚的識別サムネイル（16:9比率） --> <div class="relative h-44 overflow-hidden border-b border-sand-200 bg-sand-200"> <img${addAttribute(article.heroImage || "/images/hero-consulting.jpg", "src")}${addAttribute(article.title, "alt")} class="w-full h-full object-cover group-hover:scale-105 transition-transform duration-500" loading="lazy" onerror="this.onerror=null; this.src='/images/hero-consulting.jpg';"> <div class="absolute inset-0 bg-gradient-to-t from-slate-950/75 via-slate-950/25 to-transparent"></div> <div class="flex items-center justify-between absolute top-3 left-3 right-3 z-10"> <span class="text-[11px] font-bold tracking-wider text-white/95 bg-slate-900/80 backdrop-blur-md px-2.5 py-0.5 rounded shadow-sm"> ${article.category} </span> <span${addAttribute(`text-[11px] font-serif font-bold ${article.thumbnailTheme?.accentColor || "text-brand-300"} drop-shadow`, "class")}>
MST MEDIA
</span> </div> <div class="absolute bottom-3 left-3 z-10 flex items-center gap-2 text-white/90"> <div class="w-6 h-6 rounded-md bg-white/20 backdrop-blur-sm border border-white/30 flex items-center justify-center text-white"> <svg class="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24" stroke-width="1.5"><path stroke-linecap="round" stroke-linejoin="round" d="M19 20H5a2 2 0 01-2-2V6a2 2 0 012-2h10a2 2 0 012 2v1m2 13a2 2 0 01-2-2V7m2 13a2 2 0 002-2V9a2 2 0 00-2-2h-2m-4-3H9M7 16h6M7 8h6v4H7V8z"></path></svg> </div> <span class="text-xs font-medium drop-shadow">実務解説コラム</span> </div> </div> <div class="p-6 sm:p-8 space-y-4 flex-grow flex flex-col justify-between"> <div class="space-y-3"> <div class="flex items-center justify-between text-xs text-gray-500"> <span class="font-semibold text-brand-700"> ${article.category} </span> <time>${article.publishedAt}</time> </div> <h2 class="text-lg font-bold font-serif text-slate-900 group-hover:text-brand-600 transition-colors leading-snug"> <a${addAttribute(`/media/${article.slug}/`, "href")}> ${article.title} </a> </h2> <p class="text-xs text-gray-600 leading-relaxed line-clamp-3"> ${article.summary} </p> </div> <div class="pt-4 border-t border-sand-100 flex items-center justify-between mt-auto"> <span class="text-xs text-gray-500">
関連: <strong class="text-slate-800">${article.relatedService.name}</strong> </span> <a${addAttribute(`/media/${article.slug}/`, "href")} class="inline-flex items-center gap-1 text-xs font-bold text-brand-700 group-hover:translate-x-1 transition-transform"> <span>記事を読む</span> <svg class="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round"${addAttribute(2, "strokeWidth")} d="M14 5l7 7m0 0l-7 7m7-7H3"></path></svg> </a> </div> </div> </article>`)} </div> </div> </section>  <section class="py-16 bg-white border-t border-sand-200"> <div class="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8"> <div class="bg-sand-100 rounded-3xl p-8 sm:p-12 border border-sand-300 flex flex-col lg:flex-row items-center justify-between gap-8"> <div class="space-y-2 text-center lg:text-left"> <span class="text-xs font-bold text-brand-700 bg-white px-3 py-1 rounded-full border border-sand-300">
ACTION
</span> <h3 class="text-2xl font-bold font-serif text-slate-900">
自社の現状ボトルネックを3分で診断しませんか？
</h3> <p class="text-xs sm:text-sm text-gray-600">
全5問の診断で、改善優先度と仕組み化スコアを判定します。初回相談も無料でお受けしています。
</p> </div> <div class="flex flex-col sm:flex-row gap-4 shrink-0"> <a href="/diagnosis/" class="px-6 py-3.5 bg-brand-900 hover:bg-brand-800 text-white font-bold rounded-xl text-xs sm:text-sm shadow transition text-center">
無料ボトルネック診断
</a> <a href="/materials/" class="px-6 py-3.5 bg-white hover:bg-sand-50 text-slate-900 font-bold rounded-xl text-xs sm:text-sm border border-sand-300 transition text-center">
経営改善資料請求
</a> </div> </div> </div> </section> ` })}`;
}, "/app/applet/hp/src/pages/media/index.astro", void 0);

const $$file = "/app/applet/hp/src/pages/media/index.astro";
const $$url = "/media/";

const _page = /*#__PURE__*/Object.freeze(/*#__PURE__*/Object.defineProperty({
  __proto__: null,
  default: $$Index,
  file: $$file,
  prerender,
  url: $$url
}, Symbol.toStringTag, { value: 'Module' }));

const page = () => _page;

export { page };
