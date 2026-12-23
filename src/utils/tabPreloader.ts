function loadWithRetry<T>(loader: () => Promise<T>): Promise<T> {
  return loader().catch((err) => {
    const message = err instanceof Error ? err.message : String(err || '');
    const isDynamicImportError =
      /Failed to fetch dynamically imported module|error loading dynamically imported module|Loading chunk|Importing a module script failed/i.test(
        message
      );
    if (!isDynamicImportError) throw err;
    return new Promise<T>((resolve, reject) => {
      setTimeout(() => {
        loader().then(resolve, reject);
      }, 300);
    });
  });
}

export const tabLoaders = {
  Dashboard: () => loadWithRetry(() => import('../components/Dashboard')),
  TableManager: () => loadWithRetry(() => import('../components/TableManager')),
  DiagnosisManager: () => loadWithRetry(() => import('../components/DiagnosisManager')),
  ChatView: () => loadWithRetry(() => import('../components/ai-president/ChatView')),
  KnowledgeHubView: () => loadWithRetry(() => import('../components/ai-president/KnowledgeHubView')),
  TasksView: () => loadWithRetry(() => import('../components/ai-president/TasksView')),
  ApprovalsView: () => loadWithRetry(() => import('../components/ai-president/ApprovalsView')),
  SalesOperationsWorkspace: () => loadWithRetry(() => import('../components/SalesOperationsWorkspace')),
  CommunicationSendCenter: () => loadWithRetry(() => import('../components/CommunicationSendCenter')),
  AutomationView: () => loadWithRetry(() => import('../components/matrix/AutomationView')),
  DocumentTemplateView: () => loadWithRetry(() => import('../components/matrix/DocumentTemplateView')),
  MarketingAutomationPrototypeView: () => loadWithRetry(() => import('../components/marketing/MarketingAutomationPrototypeView')),
  AIAcquisitionOperationsView: () => loadWithRetry(() => import('../components/marketing/AIAcquisitionOperationsView')),
  MarketingLeadListHub: () => loadWithRetry(() => import('../components/marketing/MarketingLeadListHub')),
  SalesPipelineHub: () => loadWithRetry(() => import('../components/sales/SalesPipelineHub')),
  ProductProjectHub: () => loadWithRetry(() => import('../components/matrix/ProductProjectHub')),
  MaterialsUnifiedHub: () => loadWithRetry(() => import('../components/marketing/MaterialsUnifiedHub')),
  IntegratedCalendarWorkspace: () => loadWithRetry(() => import('../components/calendar/IntegratedCalendarWorkspace')),
  UnifiedInboxView: () => loadWithRetry(() => import('../components/inbox/UnifiedInboxView')),
  MuseIntegrationView: () => loadWithRetry(() => import('../components/muse/MuseIntegrationView')),
  AshistaInboxView: () => loadWithRetry(() => import('../components/ashista/AshistaInboxView')),
  AshistaBlogManagerView: () => loadWithRetry(() => import('../components/ashista/AshistaBlogManagerView')),
  AshistaLineManagerView: () => loadWithRetry(() => import('../components/ashista/AshistaLineManagerView')),
};

const TAB_TO_LOADER: Record<string, () => Promise<unknown>> = {
  mst_dashboard: tabLoaders.Dashboard,
  inflow_dashboard: tabLoaders.Dashboard,
  inbox_hub: tabLoaders.UnifiedInboxView,
  unified_calendar: tabLoaders.IntegratedCalendarWorkspace,
  mst_diagnoses: tabLoaders.DiagnosisManager,
  companies: tabLoaders.TableManager,
  products: tabLoaders.TableManager,
  leads: tabLoaders.SalesPipelineHub,
  deals: tabLoaders.SalesPipelineHub,
  customers: tabLoaders.SalesPipelineHub,
  product_hub: tabLoaders.ProductProjectHub,
  materials_hub: tabLoaders.MaterialsUnifiedHub,
  custom_lists: tabLoaders.CommunicationSendCenter,
  customer_operations: tabLoaders.SalesOperationsWorkspace,
  document_templates: tabLoaders.DocumentTemplateView,
  deal_invitations: tabLoaders.CommunicationSendCenter,
  customer_meeting_invitations: tabLoaders.CommunicationSendCenter,
  communication_send: tabLoaders.CommunicationSendCenter,
  contacts: tabLoaders.MarketingLeadListHub,
  prospects: tabLoaders.MarketingLeadListHub,
  ai_acquisition: tabLoaders.AIAcquisitionOperationsView,
  marketing_automation: tabLoaders.MarketingAutomationPrototypeView,
  ai_chat: tabLoaders.ChatView,
  ai_knowledge: tabLoaders.KnowledgeHubView,
  ai_tasks: tabLoaders.TasksView,
  ai_projects: tabLoaders.TasksView,
  ai_approvals: tabLoaders.ApprovalsView,
  automations: tabLoaders.AutomationView,
  muse_integration: tabLoaders.MuseIntegrationView,
  ashista_inbox: tabLoaders.AshistaInboxView,
  ashista_blog: tabLoaders.AshistaBlogManagerView,
  ashista_line: tabLoaders.AshistaLineManagerView,
  ashista_inquiries: tabLoaders.AshistaInboxView,
};

const preloadedTabs = new Set<string>();

export function preloadTabChunk(tab: string): void {
  const loader = TAB_TO_LOADER[tab];
  if (!loader || preloadedTabs.has(tab)) return;
  preloadedTabs.add(tab);
  void loader().catch(() => {
    preloadedTabs.delete(tab);
  });
}

export function scheduleCoreWorkspacePreload(): void {
  if (typeof window === 'undefined') return;
  const run = () => {
    ['inbox_hub', 'leads', 'deals', 'ai_tasks', 'unified_calendar'].forEach(preloadTabChunk);
  };
  if ('requestIdleCallback' in window) {
    (window as any).requestIdleCallback(run, { timeout: 2500 });
  } else {
    setTimeout(run, 1200);
  }
}
