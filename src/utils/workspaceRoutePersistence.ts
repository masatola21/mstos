import type { UnifiedNavTab } from '../components/UnifiedNavbar';

const ROUTE_STORAGE_KEY = 'mst_workspace_route_v1';

export type OwnMediaSubTab = 'articles' | 'settings' | 'seo';
export type SeoSubMode = 'seo' | 'content' | 'rewrite';

export interface PersistedWorkspaceRoute {
  tab: UnifiedNavTab;
  inboxTargetChannel?: 'forms' | 'line' | 'email';
  acquisitionTargetTab?: string;
  ownMediaSubTab?: OwnMediaSubTab;
  seoSubMode?: SeoSubMode;
  customerWorkspaceContext?: any;
  /** @deprecated legacy alias */
  inboxChannel?: 'forms' | 'line' | 'email';
  /** @deprecated legacy alias */
  acquisitionTab?: string;
  /** @deprecated legacy alias */
  context?: any;
  updatedAt?: number;
}

const VALID_ACQUISITION_TABS = new Set<string>([
  'strategy',
  'funnel',
  'social_studio',
  'media',
  'analysis',
]);

const VALID_OWN_MEDIA_SUB_TABS = new Set<OwnMediaSubTab>(['articles', 'settings', 'seo']);
const VALID_SEO_SUB_MODES = new Set<SeoSubMode>(['seo', 'content', 'rewrite']);

const LEGACY_TAB_ALIASES: Record<string, UnifiedNavTab> = {
  ai_projects: 'ai_tasks',
  projects: 'ai_tasks',
  dashboard: 'mst_dashboard',
  inflow_dashboard: 'mst_dashboard',
  diagnoses: 'mst_diagnoses',
  inbox: 'inbox_hub',
  calendar: 'unified_calendar',
  tasks: 'ai_tasks',
  knowledge: 'ai_knowledge',
  ashista_inquiries: 'ashista_inbox',
};

const VALID_TABS = new Set<string>([
  'mst_dashboard',
  'inflow_dashboard',
  'inbox_hub',
  'unified_calendar',
  'mst_diagnoses',
  'companies',
  'contacts',
  'prospects',
  'leads',
  'deals',
  'customers',
  'products',
  'product_hub',
  'materials_hub',
  'custom_lists',
  'customer_operations',
  'document_templates',
  'deal_invitations',
  'customer_meeting_invitations',
  'communication_send',
  'ai_acquisition',
  'marketing_automation',
  'ai_chat',
  'ai_knowledge',
  'ai_tasks',
  'ai_approvals',
  'automations',
  'muse_integration',
  'admin_settings',
  'ashista_inbox',
  'ashista_blog',
  'ashista_line',
]);

export type WorkspaceMode = 'mst' | 'ashista';
const WORKSPACE_MODE_STORAGE_KEY = 'mst_workspace_mode';

export function isAshistaWorkspaceTab(tab?: string | null): boolean {
  return (
    tab === 'ashista_inbox' ||
    tab === 'ashista_blog' ||
    tab === 'ashista_line'
  );
}

export function getSavedWorkspaceMode(initialTab?: string | null): WorkspaceMode {
  if (isAshistaWorkspaceTab(initialTab)) return 'ashista';
  if (typeof window === 'undefined') return 'mst';
  try {
    return localStorage.getItem(WORKSPACE_MODE_STORAGE_KEY) === 'ashista' ? 'ashista' : 'mst';
  } catch {
    return 'mst';
  }
}

export function persistWorkspaceMode(mode: WorkspaceMode): void {
  if (typeof window === 'undefined') return;
  try {
    localStorage.setItem(WORKSPACE_MODE_STORAGE_KEY, mode);
  } catch {
    // ignore
  }
}

export function normalizeWorkspaceTab(raw?: string | null): UnifiedNavTab | null {
  const key = String(raw || '').trim();
  if (!key) return null;
  if (key in LEGACY_TAB_ALIASES) return LEGACY_TAB_ALIASES[key];
  if (VALID_TABS.has(key)) return key as UnifiedNavTab;
  return null;
}

export function normalizeAcquisitionTab(raw?: string | null): string | undefined {
  const key = String(raw || '').trim();
  if (!key) return undefined;
  if (key === 'dashboard') return 'strategy';
  return VALID_ACQUISITION_TABS.has(key) ? key : undefined;
}

export function normalizeOwnMediaSubTab(raw?: string | null): OwnMediaSubTab | undefined {
  const key = String(raw || '').trim() as OwnMediaSubTab;
  return VALID_OWN_MEDIA_SUB_TABS.has(key) ? key : undefined;
}

export function normalizeSeoSubMode(raw?: string | null): SeoSubMode | undefined {
  const key = String(raw || '').trim() as SeoSubMode;
  return VALID_SEO_SUB_MODES.has(key) ? key : undefined;
}

export function buildWorkspaceUrl(
  currentHref: string,
  route: {
    tab: UnifiedNavTab;
    acquisitionTargetTab?: string;
    ownMediaSubTab?: OwnMediaSubTab;
    seoSubMode?: SeoSubMode;
  },
): string {
  try {
    const url = new URL(currentHref);
    url.searchParams.set('tab', route.tab);
    const acqTab = normalizeAcquisitionTab(route.acquisitionTargetTab);
    const mediaTab = normalizeOwnMediaSubTab(route.ownMediaSubTab);
    const seoView = normalizeSeoSubMode(route.seoSubMode);

    if (route.tab === 'ai_acquisition') {
      if (acqTab) url.searchParams.set('acqTab', acqTab);
      else url.searchParams.delete('acqTab');

      if (acqTab === 'media' && mediaTab) url.searchParams.set('mediaTab', mediaTab);
      else url.searchParams.delete('mediaTab');

      if (acqTab === 'media' && mediaTab === 'seo' && seoView) url.searchParams.set('seoView', seoView);
      else url.searchParams.delete('seoView');
    } else {
      url.searchParams.delete('acqTab');
      url.searchParams.delete('mediaTab');
      url.searchParams.delete('seoView');
    }
    if (route.tab !== 'inbox_hub') url.searchParams.delete('inboxTab');
    if (route.tab !== 'ai_tasks' && route.tab !== 'ai_projects' && route.tab !== 'ai_approvals') {
      url.searchParams.delete('taskTab');
    }
    if (route.tab !== 'marketing_automation') url.searchParams.delete('autoTab');
    if (route.tab !== 'muse_integration') url.searchParams.delete('museTab');
    if (route.tab !== 'customer_operations') {
      url.searchParams.delete('opsTab');
      url.searchParams.delete('supportSection');
    }
    if (route.tab !== 'communication_send') url.searchParams.delete('sendTab');
    if (route.tab !== 'product_hub') {
      url.searchParams.delete('productStatus');
      url.searchParams.delete('productTab');
    }
    if (route.tab !== 'ashista_inbox' && route.tab !== 'ashista_inquiries') {
      url.searchParams.delete('ashistaInboxTab');
      url.searchParams.delete('ashistaTab');
    }
    if (route.tab !== 'ashista_line') {
      url.searchParams.delete('ashistaLineTab');
    }
    return url.toString();
  } catch {
    const params = new URLSearchParams();
    params.set('tab', route.tab);
    if (route.tab === 'ai_acquisition') {
      const acqTab = normalizeAcquisitionTab(route.acquisitionTargetTab);
      const mediaTab = normalizeOwnMediaSubTab(route.ownMediaSubTab);
      const seoView = normalizeSeoSubMode(route.seoSubMode);
      if (acqTab) params.set('acqTab', acqTab);
      if (acqTab === 'media' && mediaTab) params.set('mediaTab', mediaTab);
      if (acqTab === 'media' && mediaTab === 'seo' && seoView) params.set('seoView', seoView);
    }
    return `?${params.toString()}`;
  }
}

export function buildWorkspaceUrlWithTab(currentHref: string, tab: UnifiedNavTab): string {
  return buildWorkspaceUrl(currentHref, { tab });
}

export function resolveInitialWorkspaceRoute(hrefOverride?: string): PersistedWorkspaceRoute {
  if (typeof window === 'undefined' && !hrefOverride) {
    return { tab: 'mst_dashboard' };
  }
  try {
    const href = hrefOverride || window.location.href;
    const url = new URL(href, 'https://app.local');
    const paramTab = normalizeWorkspaceTab(url.searchParams.get('tab'));
    const paramInboxTab = String(url.searchParams.get('inboxTab') || '').trim();
    const validParamInboxTab =
      paramInboxTab === 'forms' || paramInboxTab === 'line' || paramInboxTab === 'email'
        ? paramInboxTab
        : undefined;
    const paramAcqTab = normalizeAcquisitionTab(url.searchParams.get('acqTab'));
    const paramMediaTab = normalizeOwnMediaSubTab(url.searchParams.get('mediaTab'));
    const paramSeoView = normalizeSeoSubMode(url.searchParams.get('seoView'));

    let saved: Partial<PersistedWorkspaceRoute> = {};
    let savedMode: WorkspaceMode = 'mst';
    if (typeof window !== 'undefined') {
      const rawSaved = localStorage.getItem(ROUTE_STORAGE_KEY);
      saved = rawSaved ? (JSON.parse(rawSaved) as Partial<PersistedWorkspaceRoute>) : {};
      savedMode = localStorage.getItem(WORKSPACE_MODE_STORAGE_KEY) === 'ashista' ? 'ashista' : 'mst';
    }
    const savedTab = normalizeWorkspaceTab(saved.tab);
    const rawResolved = paramTab || savedTab || (savedMode === 'ashista' ? 'ashista_blog' : 'mst_dashboard');
    const isLegacySegmentsRoute = rawResolved === 'custom_lists';
    const resolved: UnifiedNavTab = isLegacySegmentsRoute ? 'communication_send' : rawResolved;
    const allowSavedSubState = !paramTab || paramTab === savedTab;

    const savedAcqTab = allowSavedSubState
      ? normalizeAcquisitionTab(saved.acquisitionTargetTab ?? saved.acquisitionTab)
      : undefined;
    const resolvedAcqTab =
      resolved === 'ai_acquisition' ? paramAcqTab || savedAcqTab || 'strategy' : 'strategy';
    const resolvedMediaTab =
      resolved === 'ai_acquisition'
        ? paramMediaTab || (allowSavedSubState ? normalizeOwnMediaSubTab(saved.ownMediaSubTab) : undefined) || 'articles'
        : 'articles';
    const resolvedSeoView =
      resolved === 'ai_acquisition'
        ? paramSeoView || (allowSavedSubState ? normalizeSeoSubMode(saved.seoSubMode) : undefined) || 'seo'
        : 'seo';

    const baseContext = allowSavedSubState ? saved.customerWorkspaceContext ?? saved.context : undefined;
    const resolvedContext = isLegacySegmentsRoute
      ? { ...(baseContext || {}), sendMode: 'segments' }
      : baseContext;

    return {
      tab: resolved,
      inboxTargetChannel:
        resolved === 'inbox_hub'
          ? validParamInboxTab ?? (allowSavedSubState ? saved.inboxTargetChannel ?? saved.inboxChannel : undefined)
          : undefined,
      acquisitionTargetTab: resolvedAcqTab,
      ownMediaSubTab: resolvedMediaTab,
      seoSubMode: resolvedSeoView,
      customerWorkspaceContext: resolvedContext,
    };
  } catch {
    return { tab: 'mst_dashboard' };
  }
}

export function persistWorkspaceRoute(route: PersistedWorkspaceRoute): void {
  if (typeof window === 'undefined') return;
  try {
    const normalizedTab = normalizeWorkspaceTab(route.tab) || 'mst_dashboard';
    localStorage.setItem(
      ROUTE_STORAGE_KEY,
      JSON.stringify({
        tab: normalizedTab,
        inboxTargetChannel: route.inboxTargetChannel ?? route.inboxChannel,
        acquisitionTargetTab:
          normalizeAcquisitionTab(route.acquisitionTargetTab ?? route.acquisitionTab) ||
          route.acquisitionTargetTab ||
          route.acquisitionTab,
        ownMediaSubTab: normalizeOwnMediaSubTab(route.ownMediaSubTab),
        seoSubMode: normalizeSeoSubMode(route.seoSubMode),
        customerWorkspaceContext: route.customerWorkspaceContext ?? route.context,
        updatedAt: Date.now(),
      }),
    );
  } catch {
    // ignore storage quota errors
  }
}

export function clearPersistedWorkspaceRoute(): void {
  if (typeof window === 'undefined') return;
  try {
    localStorage.removeItem(ROUTE_STORAGE_KEY);
  } catch {
    // ignore
  }
}

export function readUrlSubTab<T extends string>(
  paramName: string,
  validValues: readonly T[],
  fallback: T,
): T {
  if (typeof window === 'undefined') return fallback;
  try {
    const url = new URL(window.location.href);
    const val = String(url.searchParams.get(paramName) || '').trim() as T;
    return validValues.includes(val) ? val : fallback;
  } catch {
    return fallback;
  }
}

export function writeUrlSubTab(paramName: string, value: string): void {
  if (typeof window === 'undefined') return;
  try {
    const url = new URL(window.location.href);
    if (url.searchParams.get(paramName) === value) return;
    url.searchParams.set(paramName, value);
    window.history.replaceState(null, '', url.toString());
  } catch {
    // ignore
  }
}

