// Shared dynamic importers & chunk preloader for MST OS tabs.
// Eliminates first-visit JS chunk download waterfalls on sidebar hover/focus and after idle.

const preloadedChunkKeys = new Set<string>();

function preloadOnce(key: string, loader: () => Promise<unknown>): void {
  if (preloadedChunkKeys.has(key)) return;
  preloadedChunkKeys.add(key);
  void loader().catch(() => {
    preloadedChunkKeys.delete(key);
  });
}

export const tabLoaders = {
  Dashboard: () => import('../components/Dashboard'),
  TableManager: () => import('../components/TableManager'),
  DiagnosisManager: () => import('../components/DiagnosisManager'),
  SalesOperationsWorkspace: () => import('../components/SalesOperationsWorkspace'),
  CommunicationSendCenter: () => import('../components/CommunicationSendCenter'),
  DocumentTemplateView: () => import('../components/matrix/DocumentTemplateView'),
  MarketingAutomationPrototypeView: () => import('../components/marketing/MarketingAutomationPrototypeView'),
  AIAcquisitionOperationsView: () => import('../components/marketing/AIAcquisitionOperationsView'),
  MarketingLeadListHub: () => import('../components/marketing/MarketingLeadListHub'),
  SalesPipelineHub: () => import('../components/sales/SalesPipelineHub'),
  ProductProjectHub: () => import('../components/matrix/ProductProjectHub'),
  CategoryHubView: () => import('../components/matrix/CategoryHubView'),
  AiPresetsAutomationsHub: () => import('../components/matrix/AiPresetsAutomationsHub'),
  IntegratedCalendarWorkspace: () => import('../components/calendar/IntegratedCalendarWorkspace'),
  UnifiedInboxView: () => import('../components/inbox/UnifiedInboxView'),
  ChatView: () => import('../components/ai-president/ChatView'),
  KnowledgeHubView: () => import('../components/ai-president/KnowledgeHubView'),
  TasksView: () => import('../components/ai-president/TasksView'),
  MuseIntegrationView: () => import('../components/muse/MuseIntegrationView'),
} as const;

const TAB_TO_LOADER_KEYS: Record<string, Array<keyof typeof tabLoaders>> = {
  mst_dashboard: ['Dashboard'],
  inflow_dashboard: ['Dashboard'],
  unified_calendar: ['IntegratedCalendarWorkspace'],
  inbox_hub: ['UnifiedInboxView'],
  ai_tasks: ['TasksView'],
  ai_acquisition: ['AIAcquisitionOperationsView'],
  contacts: ['MarketingLeadListHub'],
  prospects: ['MarketingLeadListHub'],
  marketing_automation: ['MarketingAutomationPrototypeView'],
  mst_diagnoses: ['DiagnosisManager'],
  leads: ['SalesPipelineHub'],
  deals: ['SalesPipelineHub'],
  customers: ['SalesPipelineHub'],
  document_templates: ['SalesOperationsWorkspace', 'DocumentTemplateView'],
  customer_operations: ['SalesOperationsWorkspace'],
  custom_lists: ['SalesOperationsWorkspace'],
  communication_send: ['CommunicationSendCenter'],
  deal_invitations: ['CommunicationSendCenter'],
  customer_meeting_invitations: ['CommunicationSendCenter'],
  ai_chat: ['ChatView'],
  ai_knowledge: ['KnowledgeHubView'],
  companies: ['TableManager'],
  products: ['TableManager'],
  product_hub: ['ProductProjectHub'],
  ai_projects: ['ProductProjectHub'],
  ai_presets: ['AiPresetsAutomationsHub'],
  automations: ['AiPresetsAutomationsHub'],
  category_hub: ['CategoryHubView'],
  muse_integration: ['MuseIntegrationView'],
};

export function preloadTabChunk(tabId: string): void {
  const keys = TAB_TO_LOADER_KEYS[tabId];
  if (!keys) return;
  for (const key of keys) {
    preloadOnce(key, tabLoaders[key]);
  }
}

let corePreloadScheduled = false;

export function scheduleCoreWorkspacePreload(): void {
  if (corePreloadScheduled || typeof window === 'undefined') return;
  corePreloadScheduled = true;

  const priorityTabs = [
    'mst_dashboard',
    'inbox_hub',
    'unified_calendar',
    'leads',
    'contacts',
    'customer_operations',
    'document_templates',
    'ai_acquisition',
    'communication_send',
    'mst_diagnoses',
    'ai_tasks',
    'ai_chat',
  ];

  const runQueue = () => {
    let idx = 0;
    const step = () => {
      if (idx >= priorityTabs.length) return;
      preloadTabChunk(priorityTabs[idx++]);
      if (idx < priorityTabs.length) {
        window.setTimeout(step, 180);
      }
    };
    step();
  };

  if (typeof (window as any).requestIdleCallback === 'function') {
    (window as any).requestIdleCallback(() => runQueue(), { timeout: 2000 });
  } else {
    window.setTimeout(runQueue, 1200);
  }
}
