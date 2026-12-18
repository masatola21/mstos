export const tabLoaders = {
  Dashboard: () => import('../components/Dashboard'),
  TableManager: () => import('../components/TableManager'),
  DiagnosisManager: () => import('../components/DiagnosisManager'),
  ChatView: () => import('../components/ai-president/ChatView'),
  KnowledgeHubView: () => import('../components/ai-president/KnowledgeHubView'),
  TasksView: () => import('../components/ai-president/TasksView'),
  ApprovalsView: () => import('../components/ai-president/ApprovalsView'),
  SalesOperationsWorkspace: () => import('../components/SalesOperationsWorkspace'),
  CommunicationSendCenter: () => import('../components/CommunicationSendCenter'),
  AutomationView: () => import('../components/matrix/AutomationView'),
  DocumentTemplateView: () => import('../components/matrix/DocumentTemplateView'),
  MarketingAutomationPrototypeView: () => import('../components/marketing/MarketingAutomationPrototypeView'),
  AIAcquisitionOperationsView: () => import('../components/marketing/AIAcquisitionOperationsView'),
  MarketingLeadListHub: () => import('../components/marketing/MarketingLeadListHub'),
  SalesPipelineHub: () => import('../components/sales/SalesPipelineHub'),
  ProductProjectHub: () => import('../components/matrix/ProductProjectHub'),
  MaterialsUnifiedHub: () => import('../components/marketing/MaterialsUnifiedHub'),
  IntegratedCalendarWorkspace: () => import('../components/calendar/IntegratedCalendarWorkspace'),
  UnifiedInboxView: () => import('../components/inbox/UnifiedInboxView'),
  MuseIntegrationView: () => import('../components/muse/MuseIntegrationView'),
  AshistaInboxView: () => import('../components/ashista/AshistaInboxView'),
  AshistaBlogManagerView: () => import('../components/ashista/AshistaBlogManagerView'),
  AshistaLineManagerView: () => import('../components/ashista/AshistaLineManagerView'),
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
  custom_lists: tabLoaders.SalesOperationsWorkspace,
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
