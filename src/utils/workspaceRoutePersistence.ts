import type { UnifiedNavTab } from '../components/UnifiedNavbar';

const ROUTE_STORAGE_KEY = 'mst_workspace_route_v1';

export interface PersistedWorkspaceRoute {
  tab: UnifiedNavTab;
  inboxTargetChannel?: 'forms' | 'line' | 'email';
  acquisitionTargetTab?: string;
  customerWorkspaceContext?: any;
  /** @deprecated legacy alias */
  inboxChannel?: 'forms' | 'line' | 'email';
  /** @deprecated legacy alias */
  acquisitionTab?: string;
  /** @deprecated legacy alias */
  context?: any;
  updatedAt?: number;
}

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

export function buildWorkspaceUrlWithTab(currentHref: string, tab: UnifiedNavTab): string {
  try {
    const url = new URL(currentHref);
    url.searchParams.set('tab', tab);
    return url.toString();
  } catch {
    return `?tab=${encodeURIComponent(tab)}`;
  }
}

export function resolveInitialWorkspaceRoute(): PersistedWorkspaceRoute {
  if (typeof window === 'undefined') {
    return { tab: 'mst_dashboard' };
  }
  try {
    const url = new URL(window.location.href);
    const paramTab = normalizeWorkspaceTab(url.searchParams.get('tab'));
    const rawSaved = localStorage.getItem(ROUTE_STORAGE_KEY);
    const saved = rawSaved ? (JSON.parse(rawSaved) as Partial<PersistedWorkspaceRoute>) : {};
    const savedTab = normalizeWorkspaceTab(saved.tab);
    const savedMode = localStorage.getItem(WORKSPACE_MODE_STORAGE_KEY) === 'ashista' ? 'ashista' : 'mst';
    const resolved = paramTab || savedTab || (savedMode === 'ashista' ? 'ashista_blog' : 'mst_dashboard');
    return {
      tab: resolved,
      inboxTargetChannel: saved.inboxTargetChannel ?? saved.inboxChannel,
      acquisitionTargetTab: saved.acquisitionTargetTab ?? saved.acquisitionTab,
      customerWorkspaceContext: saved.customerWorkspaceContext ?? saved.context,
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
        acquisitionTargetTab: route.acquisitionTargetTab ?? route.acquisitionTab,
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
