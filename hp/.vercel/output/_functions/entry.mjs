import { renderers } from './renderers.mjs';
import { c as createExports, s as serverEntrypointModule } from './chunks/_@astrojs-ssr-adapter_C1mEEskr.mjs';
import { manifest } from './manifest_CNX8z3Iw.mjs';

const serverIslandMap = new Map();;

const _page0 = () => import('./pages/_image/index.astro.mjs');
const _page1 = () => import('./pages/404.astro.mjs');
const _page2 = () => import('./pages/company.astro.mjs');
const _page3 = () => import('./pages/contact.astro.mjs');
const _page4 = () => import('./pages/diagnosis.astro.mjs');
const _page5 = () => import('./pages/materials.astro.mjs');
const _page6 = () => import('./pages/media/_slug_.astro.mjs');
const _page7 = () => import('./pages/media.astro.mjs');
const _page8 = () => import('./pages/ogaki.astro.mjs');
const _page9 = () => import('./pages/privacy.astro.mjs');
const _page10 = () => import('./pages/products.astro.mjs');
const _page11 = () => import('./pages/services/care-package.astro.mjs');
const _page12 = () => import('./pages/services/it-dx.astro.mjs');
const _page13 = () => import('./pages/services/marketing.astro.mjs');
const _page14 = () => import('./pages/services/new-business.astro.mjs');
const _page15 = () => import('./pages/services/strategy.astro.mjs');
const _page16 = () => import('./pages/services/system.astro.mjs');
const _page17 = () => import('./pages/services.astro.mjs');
const _page18 = () => import('./pages/index.astro.mjs');
const pageMap = new Map([
    ["node_modules/astro/dist/assets/endpoint/generic.js", _page0],
    ["src/pages/404.astro", _page1],
    ["src/pages/company.astro", _page2],
    ["src/pages/contact.astro", _page3],
    ["src/pages/diagnosis.astro", _page4],
    ["src/pages/materials.astro", _page5],
    ["src/pages/media/[slug].astro", _page6],
    ["src/pages/media/index.astro", _page7],
    ["src/pages/ogaki.astro", _page8],
    ["src/pages/privacy.astro", _page9],
    ["src/pages/products.astro", _page10],
    ["src/pages/services/care-package.astro", _page11],
    ["src/pages/services/it-dx.astro", _page12],
    ["src/pages/services/marketing.astro", _page13],
    ["src/pages/services/new-business.astro", _page14],
    ["src/pages/services/strategy.astro", _page15],
    ["src/pages/services/system.astro", _page16],
    ["src/pages/services/index.astro", _page17],
    ["src/pages/index.astro", _page18]
]);

const _manifest = Object.assign(manifest, {
    pageMap,
    serverIslandMap,
    renderers,
    actions: () => import('./noop-entrypoint.mjs'),
    middleware: () => import('./_noop-middleware.mjs')
});
const _args = {
    "middlewareSecret": "8b7e1113-2d39-4bae-b277-d0e60fdd5f2e",
    "skewProtection": false
};
const _exports = createExports(_manifest, _args);
const __astrojsSsrVirtualEntry = _exports.default;
const _start = 'start';
if (Object.prototype.hasOwnProperty.call(serverEntrypointModule, _start)) ;

export { __astrojsSsrVirtualEntry as default, pageMap };
