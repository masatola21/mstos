import React from 'react';
import { Users, Building2, Sparkles, ArrowRight, BookOpen, Send, Zap } from 'lucide-react';
import { ContactsLineHub } from '../ContactsLineHub';
import { TableManager } from '../TableManager';
import { TableKey } from '../../types/database';

interface MarketingLeadListHubProps {
  activeTab: 'contacts' | 'prospects';
  onTabChange: (tab: 'contacts' | 'prospects') => void;
  onOpenLineInbox?: (contactId: string, lineUserId: string) => void;
  onOpenEmailSend?: (contactId: string, companyId?: string) => void;
  onOpenCustomerWorkspace?: (
    companyId: string,
    destination: 'documents' | 'operations' | 'support_meetings' | 'diagnoses' | 'forms' | 'send' | 'send_history',
    recordContext?: { tableKey: TableKey; recordId: string; leadId?: string; contactId?: string }
  ) => void;
  onOpenRls: () => void;
  onNavigateTab?: (tab: string) => void;
}

export const MarketingLeadListHub: React.FC<MarketingLeadListHubProps> = ({
  activeTab,
  onTabChange,
  onOpenLineInbox,
  onOpenEmailSend,
  onOpenCustomerWorkspace,
  onOpenRls,
  onNavigateTab,
}) => {
  return (
    <div className="space-y-4">
      {/* 統合ナビゲーションタブ */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="inline-flex items-center gap-1 p-1 rounded-xl bg-slate-100 border border-slate-200/80">
          <button
            type="button"
            onClick={() => onTabChange('contacts')}
            className={`flex items-center gap-2 px-3.5 py-1.5 rounded-lg text-xs font-bold transition-all cursor-pointer ${
              activeTab === 'contacts'
                ? 'bg-white text-purple-700 shadow-2xs'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            <Users className={`h-3.5 w-3.5 ${activeTab === 'contacts' ? 'text-purple-600' : 'text-slate-400'}`} />
            <span>LINE友だち・連絡先</span>
          </button>

          <button
            type="button"
            onClick={() => onTabChange('prospects')}
            className={`flex items-center gap-2 px-3.5 py-1.5 rounded-lg text-xs font-bold transition-all cursor-pointer ${
              activeTab === 'prospects'
                ? 'bg-white text-purple-700 shadow-2xs'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            <Building2 className={`h-3.5 w-3.5 ${activeTab === 'prospects' ? 'text-purple-600' : 'text-slate-400'}`} />
            <span>見込み企業</span>
          </button>
        </div>
      </div>

      {/* タブコンテンツ */}
      <div>
        {activeTab === 'contacts' ? (
          <ContactsLineHub
            onOpenLineInbox={onOpenLineInbox}
            onOpenEmailSend={onOpenEmailSend}
          />
        ) : (
          <TableManager
            currentTable="prospects"
            onTableChange={(table) => {
              if (table === 'contacts') onTabChange('contacts');
              else if (onNavigateTab) onNavigateTab(table);
            }}
            onOpenRls={onOpenRls}
            onOpenCustomerWorkspace={onOpenCustomerWorkspace}
          />
        )}
      </div>
    </div>
  );
};
