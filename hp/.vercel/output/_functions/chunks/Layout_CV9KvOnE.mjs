import { e as createAstro, f as createComponent, m as maybeRenderHead, h as addAttribute, r as renderTemplate, l as renderScript, k as renderComponent, n as renderSlot, o as renderHead, u as unescapeHTML, p as Fragment } from './astro/server_GmKG_ZTb.mjs';
import 'piccolore';
import 'clsx';
/* empty css                           */

const $$Astro$1 = createAstro("https://corp.mstcorp.info");
const $$Header = createComponent(($$result, $$props, $$slots) => {
  const Astro2 = $$result.createAstro($$Astro$1, $$props, $$slots);
  Astro2.self = $$Header;
  const { currentPath = "/" } = Astro2.props;
  const navLinks = [
    { name: "\u30DB\u30FC\u30E0", href: "/" },
    { name: "\u30B5\u30FC\u30D3\u30B9\u4E00\u89A7", href: "/services/" },
    { name: "\u304A\u5F79\u7ACB\u3061\u30E1\u30C7\u30A3\u30A2", href: "/media/" },
    { name: "\u5546\u54C1\u30FB\u30C4\u30FC\u30EB", href: "/products/" },
    { name: "\u8CC7\u6599\u8ACB\u6C42", href: "/materials/" },
    { name: "\u4F1A\u793E\u6982\u8981", href: "/company/" }
  ];
  return renderTemplate`${maybeRenderHead()}<header class="sticky top-0 z-50 bg-white/95 backdrop-blur-md border-b border-sand-200 transition-all duration-200 shadow-sm"> <div class="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8"> <div class="flex items-center justify-between h-20"> <!-- 正式ロゴ画像（トリミング済み横長ロゴでスマホでも大きく表示） --> <a href="/" class="flex items-center gap-3 group shrink-0"> <img src="/images/logo.png" alt="有限会社MST" class="h-9 sm:h-11 w-auto object-contain transition-transform group-hover:scale-105" style="height: 38px; width: auto; max-width: 170px; object-fit: contain;" width="170" height="38"> </a> <!-- デスクトップ ナビゲーション --> <nav class="hidden lg:flex items-center gap-6"> ${navLinks.map((link) => {
    const isActive = currentPath === link.href || link.href !== "/" && currentPath.startsWith(link.href);
    return renderTemplate`<a${addAttribute(link.href, "href")}${addAttribute(`text-sm font-semibold transition-colors py-1 ${isActive ? "text-brand-700 border-b-2 border-brand-600 font-bold" : "text-gray-600 hover:text-brand-900"}`, "class")}> ${link.name} </a>`;
  })} </nav> <!-- デスクトップ CTAボタン群（3分診断を最優先配置） --> <div class="hidden sm:flex items-center gap-2.5"> <a href="/diagnosis/" class="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-bold text-amber-950 bg-amber-400 hover:bg-amber-300 rounded-lg shadow-sm transition-all duration-200 hover:shadow-md hover:scale-[1.02]"> <span>📊</span> <span>3分無料診断</span> </a> <a href="https://timerex.net/s/mstcorp/c3dd3eea" target="_blank" rel="noopener noreferrer" class="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-bold text-brand-900 bg-sand-100 hover:bg-sand-200 border border-sand-300 rounded-lg transition-all duration-200" title="オンライン無料個別面談を予約（TimeRex）"> <svg class="w-3.5 h-3.5 text-brand-700" fill="none" stroke="currentColor" viewBox="0 0 24 24"> <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M8 7V3m8 4V3m-9 8h10M5 21h14a2 2 0 002-2V7a2 2 0 00-2-2H5a2 2 0 00-2 2v12a2 2 0 002 2z"></path> </svg>
面談予約
</a> <a href="https://lin.ee/qWsuD6f" target="_blank" rel="noopener noreferrer" class="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-bold text-[#06C755] bg-[#06C755]/10 border border-[#06C755]/20 rounded-lg hover:bg-[#06C755] hover:text-white transition-all duration-200"> <svg class="w-4 h-4 fill-current" viewBox="0 0 24 24"> <path d="M19.365 9.863c.349.001.62.288.621.637v.018c-.001.35-.272.637-.621.637h-3.414v2.778h3.414c.349 0 .62.287.621.637 0 .349-.272.637-.621.637h-4.051a.636.636 0 01-.637-.637V7.094c0-.349.288-.636.637-.636h4.051c.349 0 .62.287.621.636 0 .35-.272.637-.621.637h-3.414v2.132h3.414zm-5.748-2.769a.638.638 0 01.637.636v7.351a.638.638 0 01-.637.637.637.637 0 01-.637-.637V7.73a.637.637 0 01.637-.636zm-3.136 0a.638.638 0 01.637.636v4.636l3.526-4.996a.638.638 0 01.895-.145.637.637 0 01.144.896l-4.148 5.875a.637.637 0 01-.522.271.637.637 0 01-.532-.284V7.73a.637.637 0 01.637-.636h-.637zm-6.19 0a.637.637 0 01.637.636v5.876h3.414c.349 0 .62.287.621.637 0 .349-.272.636-.621.636H4.291a.638.638 0 01-.637-.636V7.73a.637.637 0 01.637-.636h.637zM12 2C6.477 2 2 5.918 2 10.751c0 3.332 2.131 6.223 5.309 7.643-.233.784-.848 2.855-.972 3.29-.153.535.195.526.411.383.17-.113 2.709-1.841 3.806-2.587.47.07 1.05.108 1.646.108 5.523 0 10-3.918 10-8.751C22 5.918 17.523 2 12 2z"></path> </svg>
LINE相談
</a> <a href="/contact/" class="inline-flex items-center justify-center px-3.5 py-2 text-xs font-bold text-white bg-brand-900 rounded-lg hover:bg-brand-800 transition-colors shadow-sm">
お問い合わせ
</a> </div> <!-- モバイル ヘッダー右端（診断ボタン ＋ ハンバーガー） --> <div class="flex items-center gap-2 lg:hidden"> <a href="/diagnosis/" class="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-bold text-amber-950 bg-amber-400 rounded-lg shadow-sm"> <span>📊</span> <span>無料診断</span> </a> <!-- モバイル ハンバーガーメニューボタン --> <button id="mobile-menu-open" type="button" class="p-2 rounded-lg text-slate-700 hover:text-brand-900 hover:bg-sand-100 transition" aria-label="メニューを開く"> <svg class="w-7 h-7" fill="none" stroke="currentColor" viewBox="0 0 24 24"> <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M4 6h16M4 12h16M4 18h16"></path> </svg> </button> </div> </div> </div> </header> <!-- モバイル右端スライドイン ドロワーメニュー --> <div id="drawer-container" class="fixed inset-0 z-50 pointer-events-none transition-opacity duration-300 opacity-0 lg:hidden"> <!-- 半透明背景オーバーレイ（タップで閉じる） --> <div id="drawer-backdrop" class="absolute inset-0 bg-slate-950/60 backdrop-blur-sm transition-opacity"></div> <!-- 右端スライドパネル本体 --> <div id="drawer-panel" class="absolute top-0 right-0 bottom-0 w-80 max-w-[85vw] bg-white shadow-2xl flex flex-col justify-between transform translate-x-full transition-transform duration-300 ease-in-out pointer-events-auto overflow-y-auto"> <!-- パネルヘッダー --> <div> <div class="p-6 border-b border-sand-200 flex items-center justify-between"> <img src="/images/logo.png" alt="有限会社MST" class="h-8 w-auto object-contain" style="height: 32px; width: auto;"> <button id="mobile-menu-close" type="button" class="p-2 rounded-lg text-gray-500 hover:text-slate-900 hover:bg-sand-100 transition" aria-label="メニューを閉じる"> <svg class="w-6 h-6" fill="none" stroke="currentColor" viewBox="0 0 24 24"> <path strokeLinecap="round" strokeLinejoin="round"${addAttribute(2, "strokeWidth")} d="M6 18L18 6M6 6l12 12"></path> </svg> </button> </div> <!-- 診断ハイライトバナー（ドロワー内最上部） --> <div class="p-4 pb-2"> <a href="/diagnosis/" class="block p-4 rounded-2xl bg-gradient-to-br from-amber-400 via-amber-300 to-amber-500 text-slate-950 shadow-md hover:shadow-lg transition group border border-amber-300"> <div class="flex items-center gap-1.5 text-[10px] font-black uppercase tracking-wider text-amber-900"> <span class="w-2 h-2 rounded-full bg-rose-600 animate-ping"></span>
わずか5問・登録不要で即判定
</div> <div class="text-sm font-black mt-1 flex items-center justify-between"> <span>📊 3分経営ボトルネック診断</span> <span class="text-xs group-hover:translate-x-1 transition-transform">→</span> </div> <p class="text-[11px] text-slate-800 mt-1 leading-snug font-medium">
自社が今一番手を打つべき急所がその場でわかります
</p> </a> </div> <!-- ナビゲーションリンク一覧 --> <nav class="p-4 pt-1 space-y-1"> ${navLinks.map((link) => {
    const isActive = currentPath === link.href || link.href !== "/" && currentPath.startsWith(link.href);
    return renderTemplate`<a${addAttribute(link.href, "href")}${addAttribute(`flex items-center justify-between px-4 py-3 rounded-xl text-sm font-semibold transition ${isActive ? "bg-brand-50 text-brand-700 font-bold" : "text-slate-800 hover:bg-sand-100 hover:text-brand-900"}`, "class")}> <span>${link.name}</span> <svg class="w-4 h-4 text-gray-400" fill="none" stroke="currentColor" viewBox="0 0 24 24"> <path strokeLinecap="round" strokeLinejoin="round"${addAttribute(2, "strokeWidth")} d="M9 5l7 7-7 7"></path> </svg> </a>`;
  })} </nav> </div> <!-- パネル下部CTAボタン群 --> <div class="p-6 border-t border-sand-200 space-y-3 bg-sand-50/50"> <a href="https://timerex.net/s/mstcorp/c3dd3eea" target="_blank" rel="noopener noreferrer" class="w-full py-3.5 px-4 bg-amber-500 hover:bg-amber-400 text-slate-950 font-black text-xs rounded-xl flex items-center justify-center gap-2 shadow"> <svg class="w-4 h-4 fill-none stroke-current" viewBox="0 0 24 24"> <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M8 7V3m8 4V3m-9 8h10M5 21h14a2 2 0 002-2V7a2 2 0 00-2-2H5a2 2 0 00-2 2v12a2 2 0 002 2z"></path> </svg> <span>無料個別面談を予約（TimeRex）</span> </a> <a href="https://lin.ee/qWsuD6f" target="_blank" rel="noopener noreferrer" class="w-full py-3.5 px-4 bg-[#06C755] text-white font-bold text-xs rounded-xl flex items-center justify-center gap-2 shadow"> <svg class="w-4 h-4 fill-current" viewBox="0 0 24 24"> <path d="M12 2C6.477 2 2 5.918 2 10.751c0 3.332 2.131 6.223 5.309 7.643-.233.784-.848 2.855-.972 3.29-.153.535.195.526.411.383.17-.113 2.709-1.841 3.806-2.587.47.07 1.05.108 1.646.108 5.523 0 10-3.918 10-8.751C22 5.918 17.523 2 12 2z"></path> </svg> <span>LINEで無料相談する</span> </a> <a href="/contact/" class="w-full py-3 px-4 bg-brand-900 hover:bg-brand-800 text-white font-bold text-xs rounded-xl text-center block transition shadow-sm">
お問い合わせ・ご相談窓口
</a> </div> </div> </div> ${renderScript($$result, "/app/applet/hp/src/components/Header.astro?astro&type=script&index=0&lang.ts")}`;
}, "/app/applet/hp/src/components/Header.astro", void 0);

const $$Footer = createComponent(($$result, $$props, $$slots) => {
  const currentYear = (/* @__PURE__ */ new Date()).getFullYear();
  return renderTemplate`${maybeRenderHead()}<footer class="bg-slate-950 text-sand-200 pt-16 pb-28 sm:pb-16 border-t border-slate-900"> <div class="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8"> <div class="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-5 gap-10 pb-12 border-b border-slate-900"> <!-- 会社・ビジョン情報 --> <div class="lg:col-span-2 space-y-4"> <a href="/" class="block"> <img src="/images/logo.png" alt="有限会社MST" loading="lazy" decoding="async" class="h-11 w-auto max-h-11 object-contain brightness-0 invert" style="height: 44px; width: auto; max-width: 160px; object-fit: contain;" width="160" height="44"> </a> <div class="text-xs text-brand-300 font-semibold tracking-wider">
MST｜経営の仕組み化 × 利益改善
</div> <p class="text-xs sm:text-sm text-sand-300 leading-relaxed max-w-sm">
経営の仕組み化で、利益が残る会社へ。中小企業・小規模事業者の成長と改善を、戦略と実行の両面から支援する「経営の右腕」パートナーです。
</p> <div class="pt-2 text-xs text-sand-400 space-y-1"> <p>〒503-0981 岐阜県大垣市桧町127番地</p> <p>FAX: 0584-91-4897 / E-mail: contact@mstcorp.info</p> <p>設立: 平成17年6月16日 / 資本金: 3,000,000円</p> </div> </div> <!-- サービス個別ページ一覧（4区分に整理） --> <div> <h3 class="text-white font-semibold text-sm tracking-wider uppercase mb-3 font-serif text-brand-300">Services</h3> <div class="space-y-3 text-xs"> <div> <span class="text-[10px] text-brand-400 font-bold block mb-1">主軸サービス</span> <ul class="space-y-1.5 text-sand-300"> <li><a href="/services/strategy/" class="hover:text-white transition-colors">経営戦略・利益改善顧問</a></li> <li><a href="/services/it-dx/" class="hover:text-white transition-colors">業務改善・IT・DX・AI顧問</a></li> </ul> </div> <div> <span class="text-[10px] text-brand-400 font-bold block mb-1">主要サービス（実装）</span> <ul class="space-y-1.5 text-sand-300"> <li><a href="/services/system/" class="hover:text-white transition-colors">システム構築・業務自動化</a></li> <li><a href="/services/marketing/" class="hover:text-white transition-colors">マーケティング・集客導線構築</a></li> </ul> </div> <div> <span class="text-[10px] text-brand-400 font-bold block mb-1">関連・専門商品</span> <ul class="space-y-1.5 text-sand-300"> <li><a href="/services/new-business/" class="hover:text-white transition-colors">新規事業の企画・立ち上げ</a></li> <li><a href="/services/care-package/" class="hover:text-white transition-colors">介護保険外サービス開業支援</a></li> </ul> </div> </div> </div> <!-- メディア・商品・アクション --> <div> <h3 class="text-white font-semibold text-sm tracking-wider uppercase mb-4 font-serif text-brand-300">Resources</h3> <ul class="space-y-2.5 text-xs text-sand-300"> <li><a href="/media/" class="hover:text-white transition-colors">お役立ち情報・自社メディア</a></li> <li><a href="/products/" class="hover:text-white transition-colors">業務改善ツール・商品</a></li> <li><a href="/diagnosis/" class="hover:text-white transition-colors">3分無料・経営ボトルネック診断</a></li> <li><a href="/materials/" class="hover:text-white transition-colors">経営改善実務ガイド・資料請求</a></li> <li><a href="https://business.mstcorp.info/" target="_blank" rel="noopener noreferrer" class="hover:text-white transition-colors flex items-center gap-1">
介護事業開業特設LP
<svg class="w-3 h-3" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round"${addAttribute(2, "strokeWidth")} d="M10 6H6a2 2 0 00-2 2v10a2 2 0 002 2h10a2 2 0 002-2v-4M14 4h6m0 0v6m0-6L10 14"></path></svg> </a></li> <li><a href="https://timerex.net/s/mstcorp/c3dd3eea" target="_blank" rel="noopener noreferrer" class="text-amber-400 hover:text-amber-300 font-bold transition-colors flex items-center gap-1">
無料個別面談を予約（TimeRex）
<svg class="w-3 h-3" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round"${addAttribute(2, "strokeWidth")} d="M10 6H6a2 2 0 00-2 2v10a2 2 0 002 2h10a2 2 0 002-2v-4M14 4h6m0 0v6m0-6L10 14"></path></svg> </a></li> <li><a href="https://lin.ee/qWsuD6f" target="_blank" rel="noopener noreferrer" class="hover:text-[#06C755] transition-colors">公式LINEアカウント</a></li> </ul> </div> <!-- 企業情報・法的表記 --> <div> <h3 class="text-white font-semibold text-sm tracking-wider uppercase mb-4 font-serif text-brand-300">About MST</h3> <ul class="space-y-2.5 text-xs text-sand-300"> <li><a href="/company/" class="hover:text-white transition-colors">会社概要・代表挨拶</a></li> <li><a href="/ogaki/" class="hover:text-white transition-colors">岐阜県大垣市・西濃の対面支援</a></li> <li><a href="/privacy/" class="hover:text-white transition-colors">プライバシーポリシー</a></li> <li><a href="/contact/" class="hover:text-white transition-colors">お問い合わせ窓口</a></li> </ul> </div> </div> <!-- コピーライト --> <div class="pt-8 flex flex-col sm:flex-row items-center justify-between text-xs text-sand-400 gap-4"> <p>&copy; ${currentYear} MST Co., Ltd. All rights reserved.</p> <p class="text-[11px] text-sand-500">
岐阜県大垣市を拠点に西濃・岐阜・東海エリアの対面支援および全国オンライン対応
</p> </div> </div> <!-- スマホ用 固定ボトムCTAバー --> <div class="sm:hidden fixed bottom-0 left-0 right-0 z-40 bg-white/95 backdrop-blur-md border-t border-sand-300 p-2.5 flex items-center gap-2 shadow-2xl"> <a href="https://lin.ee/qWsuD6f" target="_blank" rel="noopener noreferrer" class="flex-1 py-3 px-2 rounded-lg bg-[#06C755] text-white text-xs font-bold text-center flex items-center justify-center gap-1.5 shadow"> <svg class="w-4 h-4 fill-current" viewBox="0 0 24 24"> <path d="M12 2C6.477 2 2 5.918 2 10.751c0 3.332 2.131 6.223 5.309 7.643-.233.784-.848 2.855-.972 3.29-.153.535.195.526.411.383.17-.113 2.709-1.841 3.806-2.587.47.07 1.05.108 1.646.108 5.523 0 10-3.918 10-8.751C22 5.918 17.523 2 12 2z"></path> </svg>
LINEで無料相談
</a> <a href="/diagnosis/" class="flex-1 py-3 px-2 rounded-lg bg-brand-900 text-white text-xs font-bold text-center flex items-center justify-center gap-1 shadow"> <span>3分無料診断</span> <svg class="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round"${addAttribute(2, "strokeWidth")} d="M9 5l7 7-7 7"></path></svg> </a> </div> </footer>`;
}, "/app/applet/hp/src/components/Footer.astro", void 0);

var __freeze = Object.freeze;
var __defProp = Object.defineProperty;
var __template = (cooked, raw) => __freeze(__defProp(cooked, "raw", { value: __freeze(cooked.slice()) }));
var _a, _b, _c;
const $$Astro = createAstro("https://corp.mstcorp.info");
const $$Layout = createComponent(($$result, $$props, $$slots) => {
  const Astro2 = $$result.createAstro($$Astro, $$props, $$slots);
  Astro2.self = $$Layout;
  const {
    title = "\u6709\u9650\u4F1A\u793EMST\uFF5C\u5C90\u961C\u770C\u5927\u57A3\u5E02\u306E\u7D4C\u55B6\u6539\u5584\u30FB\u696D\u52D9DX\u30FB\u30B7\u30B9\u30C6\u30E0\u81EA\u52D5\u5316\u652F\u63F4\uFF08\u5168\u56FD\u5BFE\u5FDC\uFF09",
    description = "\u5C90\u961C\u770C\u5927\u57A3\u5E02\u3092\u62E0\u70B9\u306B\u5168\u56FD\u30AA\u30F3\u30E9\u30A4\u30F3\u5BFE\u5FDC\u3002\u4E2D\u5C0F\u4F01\u696D\u306E\u7D4C\u55B6\u306E\u4ED5\u7D44\u307F\u5316\u30FB\u7C97\u5229\u6539\u5584\u30FB\u696D\u52D9\u6A19\u6E96\u5316\u30FB\u751F\u6210AI\u6D3B\u7528\u30FB\u30B7\u30B9\u30C6\u30E0\u81EA\u52D5\u5316\u3092\u4F34\u8D70\u652F\u63F4\u3059\u308B\u6709\u9650\u4F1A\u793EMST\u3002\u5927\u57A3\u30FB\u897F\u6FC3\u30FB\u5C90\u961C\u30A8\u30EA\u30A2\u306F\u5BFE\u9762\u76F8\u8AC7\u3082\u5BFE\u5FDC\u3002",
    keywords = "\u5C90\u961C\u770C\u5927\u57A3\u5E02,\u5927\u57A3\u5E02 \u7D4C\u55B6\u30B3\u30F3\u30B5\u30EB,\u5927\u57A3\u5E02 \u696D\u52D9\u6539\u5584,\u5927\u57A3\u5E02 DX\u652F\u63F4,\u5927\u57A3\u5E02 \u30B7\u30B9\u30C6\u30E0\u958B\u767A,\u7D4C\u55B6\u4ED5\u7D44\u307F\u5316,\u5229\u76CA\u6539\u5584,\u6709\u9650\u4F1A\u793EMST",
    ogType = "website",
    noindex = false,
    preconnectOs = false,
    breadcrumbs,
    jsonLd
  } = Astro2.props;
  const canonicalURL = new URL(Astro2.url.pathname, Astro2.site || "https://corp.mstcorp.info");
  const organizationSchema = {
    "@context": "https://schema.org",
    "@type": ["Corporation", "ProfessionalService", "LocalBusiness"],
    "@id": "https://corp.mstcorp.info/#organization",
    "name": "\u6709\u9650\u4F1A\u793EMST",
    "alternateName": "MST Co., Ltd.",
    "url": "https://corp.mstcorp.info",
    "logo": "https://corp.mstcorp.info/og-image.png",
    "image": "https://corp.mstcorp.info/og-image.png",
    "email": "contact@mstcorp.info",
    "telephone": "+81-584-71-7009",
    "faxNumber": "+81-584-91-4897",
    "address": {
      "@type": "PostalAddress",
      "streetAddress": "\u6867\u753A127\u756A\u5730",
      "addressLocality": "\u5927\u57A3\u5E02",
      "addressRegion": "\u5C90\u961C\u770C",
      "postalCode": "503-0981",
      "addressCountry": "JP"
    },
    "geo": {
      "@type": "GeoCoordinates",
      "latitude": 35.3675,
      "longitude": 136.5882
    },
    "areaServed": [
      { "@type": "City", "name": "\u5927\u57A3\u5E02" },
      { "@type": "AdministrativeArea", "name": "\u5C90\u961C\u770C" },
      { "@type": "Place", "name": "\u897F\u6FC3\u5730\u57DF\u30FB\u6771\u6D77\u30A8\u30EA\u30A2\uFF08\u5C90\u961C\u30FB\u611B\u77E5\u30FB\u4E09\u91CD\uFF09" },
      { "@type": "Country", "name": "\u65E5\u672C\u5168\u56FD\uFF08\u30AA\u30F3\u30E9\u30A4\u30F3\u5BFE\u5FDC\uFF09" }
    ],
    "founder": {
      "@type": "Person",
      "name": "\u5927\u6A4B \u771F\u4EBA"
    },
    "foundingDate": "2005-06-16",
    "knowsAbout": [
      "\u7D4C\u55B6\u6226\u7565\u30FB\u5229\u76CA\u6539\u5584\u30B3\u30F3\u30B5\u30EB\u30C6\u30A3\u30F3\u30B0",
      "\u696D\u52D9\u6539\u5584\u30FB\u696D\u52D9\u6A19\u6E96\u5316\u30FBDX\u652F\u63F4",
      "\u751F\u6210AI\u696D\u52D9\u6D3B\u7528\u652F\u63F4",
      "GAS\u30FBWeb\u30B7\u30B9\u30C6\u30E0\u69CB\u7BC9\u30FB\u696D\u52D9\u81EA\u52D5\u5316",
      "\u30DE\u30FC\u30B1\u30C6\u30A3\u30F3\u30B0\u30FB\u96C6\u5BA2\u5C0E\u7DDA\u8A2D\u8A08",
      "\u4ECB\u8B77\u4FDD\u967A\u5916\u30B5\u30FC\u30D3\u30B9\u958B\u696D\u652F\u63F4"
    ],
    "description": "\u5C90\u961C\u770C\u5927\u57A3\u5E02\u3092\u62E0\u70B9\u306B\u3001\u4E2D\u5C0F\u4F01\u696D\u306E\u7D4C\u55B6\u4ED5\u7D44\u307F\u5316\u30FB\u5229\u76CA\u6539\u5584\u30FB\u696D\u52D9DX\u30FB\u751F\u6210AI\u6D3B\u7528\u30FB\u30B7\u30B9\u30C6\u30E0\u81EA\u52D5\u5316\u3092\u652F\u63F4\u3059\u308B\u30D1\u30FC\u30C8\u30CA\u30FC\uFF08\u6771\u6D77\u30A8\u30EA\u30A2\u5BFE\u9762\u8A2A\u554F\u30FB\u5168\u56FD\u30AA\u30F3\u30E9\u30A4\u30F3\u5BFE\u5FDC\uFF09\u3002",
    "sameAs": [
      "https://business.mstcorp.info/"
    ]
  };
  const breadcrumbSchema = breadcrumbs && breadcrumbs.length > 0 ? {
    "@context": "https://schema.org",
    "@type": "BreadcrumbList",
    "itemListElement": breadcrumbs.map((item, idx) => ({
      "@type": "ListItem",
      "position": idx + 1,
      "name": item.name,
      "item": new URL(item.url, Astro2.site || "https://corp.mstcorp.info").toString()
    }))
  } : null;
  const extraSchemas = Array.isArray(jsonLd) ? jsonLd : jsonLd ? [jsonLd] : [];
  return renderTemplate(_c || (_c = __template(['<html lang="ja"> <head><meta charset="UTF-8"><meta name="viewport" content="width=device-width, initial-scale=1.0, viewport-fit=cover">', `<link rel="preconnect" href="https://fonts.googleapis.com"><link rel="preconnect" href="https://fonts.gstatic.com" crossorigin><link rel="preload" as="style" href="https://fonts.googleapis.com/css2?family=Noto+Sans+JP:wght@400;500;600;700;800&family=Shippori+Mincho:wght@500;600;700&display=swap"><link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Noto+Sans+JP:wght@400;500;600;700;800&family=Shippori+Mincho:wght@500;600;700&display=swap" media="print" onload="this.media='all'">`, '<noscript><link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Noto+Sans+JP:wght@400;500;600;700;800&family=Shippori+Mincho:wght@500;600;700&display=swap"></noscript><link rel="icon" type="image/svg+xml" href="/favicon.svg"><link rel="alternate icon" type="image/png" href="/favicon.png"><link rel="apple-touch-icon" href="/apple-touch-icon.png"><meta name="generator"', '><!-- Google Search Console \u6240\u6709\u6A29\u78BA\u8A8D --><meta name="google-site-verification" content="-PvCxwZczSSE36YKMuME2fvbztRq_lj-M9vO4cfPtEY"><!-- SEO Meta Tags --><title>', '</title><meta name="description"', '><meta name="keywords"', '><meta name="geo.region" content="JP-21"><meta name="geo.placename" content="\u5C90\u961C\u770C\u5927\u57A3\u5E02"><link rel="canonical"', '><meta name="robots"', '><!-- OGP --><meta property="og:title"', '><meta property="og:description"', '><meta property="og:type"', '><meta property="og:url"', '><meta property="og:site_name" content="\u6709\u9650\u4F1A\u793EMST"><meta property="og:image" content="https://corp.mstcorp.info/og-image.png"><meta property="og:image:width" content="1200"><meta property="og:image:height" content="630"><meta property="og:locale" content="ja_JP"><!-- Twitter Card --><meta name="twitter:card" content="summary_large_image"><meta name="twitter:title"', '><meta name="twitter:description"', '><meta name="twitter:image" content="https://corp.mstcorp.info/og-image.png"><!-- JSON-LD \u69CB\u9020\u5316\u30C7\u30FC\u30BF --><script type="application/ld+json">', "<\/script>", "", "", '</head> <body class="min-h-screen flex flex-col font-sans bg-sand-50 text-gray-900 antialiased selection:bg-brand-600 selection:text-white"> ', ' <main class="flex-grow"> ', " </main> ", " <script>\n      (function () {\n        function handleTrack(e) {\n          var target = e.target && e.target.closest ? e.target.closest('a[data-track-source], a[data-track-service]') : null;\n          if (!target) return;\n          try {\n            var src = target.getAttribute('data-track-source');\n            var svc = target.getAttribute('data-track-service');\n            var href = target.getAttribute('href') || '/';\n            var pathname = new URL(href, window.location.origin).pathname;\n            var now = Date.now();\n            if (src) {\n              sessionStorage.setItem('mst_track_source', JSON.stringify({ value: src, path: pathname, ts: now }));\n            }\n            if (svc) {\n              sessionStorage.setItem('mst_track_service', JSON.stringify({ value: svc, path: pathname, ts: now }));\n            }\n          } catch (_) {}\n        }\n        document.addEventListener('click', handleTrack, true);\n        document.addEventListener('auxclick', handleTrack, true);\n      })();\n    <\/script> </body> </html>"])), preconnectOs && renderTemplate`${renderComponent($$result, "Fragment", Fragment, {}, { "default": ($$result2) => renderTemplate`<link rel="preconnect" href="https://os.mstcorp.info" crossorigin><link rel="dns-prefetch" href="https://os.mstcorp.info">` })}`, maybeRenderHead(), addAttribute(Astro2.generator, "content"), title, addAttribute(description, "content"), addAttribute(keywords, "content"), addAttribute(canonicalURL, "href"), addAttribute(noindex ? "noindex, follow" : "index, follow", "content"), addAttribute(title, "content"), addAttribute(description, "content"), addAttribute(ogType, "content"), addAttribute(canonicalURL, "content"), addAttribute(title, "content"), addAttribute(description, "content"), unescapeHTML(JSON.stringify(organizationSchema)), breadcrumbSchema && renderTemplate(_a || (_a = __template(['<script type="application/ld+json">', "<\/script>"])), unescapeHTML(JSON.stringify(breadcrumbSchema))), extraSchemas.map((schema) => renderTemplate(_b || (_b = __template(['<script type="application/ld+json">', "<\/script>"])), unescapeHTML(JSON.stringify(schema)))), renderHead(), renderComponent($$result, "Header", $$Header, { "currentPath": Astro2.url.pathname }), renderSlot($$result, $$slots["default"]), renderComponent($$result, "Footer", $$Footer, {}));
}, "/app/applet/hp/src/layouts/Layout.astro", void 0);

export { $$Layout as $ };
