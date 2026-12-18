export type MarketingTrigger =
  | 'prospect_selected'
  | 'lead_created'
  | 'line_registered'
  | 'diagnosis_invited'
  | 'diagnosis_completed'
  | 'material_requested'
  | 'report_approved'
  | 'report_sent'
  | 'report_or_proposal_sent'
  | 'meeting_completed'
  | 'tag_added'
  | 'outreach_first_sent'
  | 'booking_created'
  | 'deal_stage_changed'
  | 'deal_won'
  | 'proposal_approved'
  | 'proposal_sent'
  | 'contract_sent'
  | 'contract_signed'
  | 'invoice_due'
  | 'invoice_overdue'
  | 'retainer_period'
  | 'project_milestone'
  | 'manual';

export type MarketingChannel = 'line' | 'email' | 'both';
export type MarketingLineMessageType = 'text' | 'image' | 'video' | 'flex';
export type MarketingScenarioStatus = 'draft' | 'prepared';

export type EducationDelayRouteKey =
  | 'consultation_human_reply'
  | '選択:診断'
  | 'public_form_consultation'
  | '選択:個別相談'
  | '介護保険外開業'
  | 'diagnosis_completed'
  | 'material_requested';

export type EducationDelaySettings = Record<EducationDelayRouteKey, number>;

export interface MarketingScenario {
  id: string;
  name: string;
  trigger: MarketingTrigger;
  targetTag?: string;
  targetMaterial?: 'all' | 'management' | 'care';
  channel: MarketingChannel;
  audience: string;
  audienceSegmentId?: string;
  waitMinutes: number;
  emailSubject: string;
  messageBody: string;
  emailBody: string;
  lineMessageType: MarketingLineMessageType;
  lineImageUrl: string;
  linePreviewImageUrl: string;
  lineVideoUrl?: string;
  lineVideoPreviewUrl?: string;
  lineMessagePayload?: Record<string, unknown>;
  flexAltText: string;
  flexTitle: string;
  flexBody: string;
  flexButtonLabel: string;
  flexButtonUrl: string;
  status: MarketingScenarioStatus;
  automationEnabled?: boolean;
  stopOnBooking?: boolean;
  stopOnDeal?: boolean;
  sendTimeWindow?: string;
  preferredSendTime?: string;
  educationDelaySettings?: Partial<EducationDelaySettings>;
  consentBasis?: string;
  updatedAt: number;
}

export interface OfficialLinkItem {
  id: string;
  title: string;
  description: string;
  url: string;
  badge: string;
  badgeColor?: string;
  iconName?: 'sparkles' | 'file-text' | 'message-circle' | 'calendar' | 'globe' | 'link';
  isCustom?: boolean;
  updatedAt?: string;
}
