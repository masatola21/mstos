import type { AIModelSetting, AIProviderId } from '../data/aiModels';

export interface OwnerCompanyProfile {
  companyName: string;
  representativeName: string;
  postalCode: string;
  address: string;
  phone: string;
  websiteUrl: string;
  businessSummary: string;
  senderName: string;
  senderEmail: string;
  replyToEmail: string;
  bookingUrl: string;
}

export interface UserProfile {
  userName: string;
  userOccupation: string;
  userGoals: string;
  userHobbies: string;
  userValues: string;
  userNotes: string;
  companyProfile?: OwnerCompanyProfile;
}

export type AvatarColor = 'indigo' | 'emerald' | 'amber' | 'rose' | 'violet' | 'cyan' | 'fuchsia' | 'sky';

export interface CharacterConfig {
  id: string;
  name: string;
  role: string;
  tagline: string;
  avatarEmoji: string;
  avatarColor: AvatarColor;
  personality: string;
  tone: string;
  firstPerson: string;
  secondPerson: string;
  speechStyle: string;
  behaviorRules: string[];
  responseLength: 'short' | 'medium' | 'detailed';
  customInstructions: string;
  greetingMessage: string;
  suggestedTopics: string[];
  /** 未設定なら全体のデフォルトモデルを使う */
  modelSetting?: AIModelSetting;
  createdAt: number;
  updatedAt?: number;
}

export type ChatAttachmentKind = 'image' | 'pdf' | 'text';

export interface ChatAttachmentMeta {
  id: string;
  fileName: string;
  mimeType: string;
  size: number;
  kind: ChatAttachmentKind;
}

export interface ChatAttachmentPayload extends ChatAttachmentMeta {
  dataBase64?: string;
  extractedText?: string;
  previewDataUrl?: string;
}

export interface ChatMessage {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  timestamp: number;
  /** この返信を生成した接続先（表示用）。切り替えが起きた場合は理由も含む */
  modelLabel?: string;
  /** 相談時に添付されたファイルのメタデータ（本体はローカル保存しない） */
  attachments?: ChatAttachmentMeta[];
}

// --- AI社長 / 業務管理システム用データ型 ---

export type Priority = 'high' | 'medium' | 'low';

export type ProjectStatus = 'planning' | 'in_progress' | 'completed' | 'on_hold';

export interface Project {
  id: string;
  name: string;
  objective: string; // 目的・目標
  status: ProjectStatus;
  priority: Priority;
  dueDate?: string; // 期限 (YYYY-MM-DD or '')
  productId?: string; // 紐づく商品(事業)ID
  createdAt: number;
  updatedAt: number;
  isSample?: boolean; // サンプル表示用フラグ
}

export type TaskStatus = 'waiting' | 'in_progress' | 'pending_approval' | 'completed' | 'blocked';

export type TaskWorkArea = 'sales_customer' | 'product_development' | 'project' | 'post_contract_support';
export type TaskSourceCategory = 'sales_customer' | 'business_operations' | 'ai_president';
export type TaskKind = 'response' | 'review' | 'creation_analysis' | 'recurring';
export type TaskRelatedRecordType = 'company' | 'contact' | 'prospect' | 'lead' | 'deal' | 'customer' | 'product';
export interface TaskRelatedRecord { type: TaskRelatedRecordType; id?: string; label?: string; }

export type TaskAssigneeType = 'human' | 'external_ai' | 'ai_ceo' | 'role_ai' | 'custom_ai' | 'dev_agent';

export interface TaskAssignee {
  type: TaskAssigneeType;
  id?: string; // custom_ai の場合のキャラID
  workModeId?: string; // role_ai の場合の役割ID
  name: string; // 表示名: "人間 (あなた)", "AI社長", "クロエ (テックコーチ)", "開発エージェント"
}

export interface TaskDraftArtifact {
  title: string;
  category: KnowledgeCategory;
  content: string;
  tags: string[];
  createdAt: number;
  sourceRoleId?: string;
}

export interface TaskItem {
  id: string;
  title: string;
  description: string;
  projectId: string; // 所属プロジェクトID（プロジェクト外のタスクは空文字）
  workArea?: TaskWorkArea; // 作業内容の領域。旧データは project 扱い
  sourceCategory?: TaskSourceCategory; // タスクが発生したカテゴリー
  dueDate?: string; // 対応期限 (YYYY-MM-DD)
  taskKind?: TaskKind; // 作業種別。旧データは response 扱い
  relatedRecord?: TaskRelatedRecord; // CRM・商品などの関連先
  priority: Priority;
  assignee: TaskAssignee;
  status: TaskStatus;
  completionCriteria: string; // 完了条件
  resultNotes?: string; // 結果・成果メモ
  artifactUrl?: string; // 外部に保存した成果物へのリンク
  knowledgeItemId?: string; // 承認後に正式登録されたナレッジ
  draftArtifact?: TaskDraftArtifact; // 承認前のレビュー用成果物
  attachments?: WorkspaceAttachment[]; // タスクに直接添付したファイル
  sourceAutomationId?: string;
  sourceAutomationRecordId?: string; // 自動化タスクの重複防止に使う発生元レコードID
  automationAutoRun?: boolean; // イベント発生時に自動実行するルール起点タスク
  // Post-contract support tasks reuse the existing AI task store and sync path.
  taskOwnerSide?: 'client' | 'mst';
  supportAssigneeName?: string;
  supportEngagementId?: string;
  supportMeetingId?: string;
  completedAt?: number;
  createdAt: number;
  updatedAt: number;
}

export type ApprovalStatus = 'pending' | 'approved' | 'rejected' | 'failed';

export interface ApprovalItem {
  id: string;
  taskId?: string;
  reviewArtifact?: TaskDraftArtifact; // この承認に紐づく成果物のスナップショット
  taskTitle: string;
  actionTitle: string; // 実行予定の内容
  reason: string; // 理由・目的
  status: ApprovalStatus;
  requestedBy: string; // 申請者 (例: "AI社長", "人間")
  targetLabel?: string; // 実行対象・送信先
  scheduledAt?: string | number; // 実行予定日時・タイミング
  errorMessage?: string; // 実行失敗時のエラー内容
  resolvedAt?: number;
  resolutionNote?: string;
  approvedVia?: string | null;
  sourceAutomationId?: string;
  createdAt: number;
}

export type ActivityActionType =
  | 'task_created'
  | 'task_updated'
  | 'task_status_changed'
  | 'project_created'
  | 'project_updated'
  | 'approval_requested'
  | 'approval_resolved'
  | 'plan_imported'
  | 'pricing_updated';

export interface ActivityLog {
  id: string;
  timestamp: number;
  actionType: ActivityActionType;
  summary: string;
  details?: string;
  actor: string; // 操作主体 ("人間", "AI社長", "システム")
}

export interface ProposedPlanTask {
  title: string;
  objective: string;
  priority: Priority;
  completionCriteria: string;
  suggestedAssignee: string;
}

export interface ProposedPlan {
  projectName: string;
  projectObjective: string;
  priority: Priority;
  dueDate?: string;
  tasks: ProposedPlanTask[];
}

export type KnowledgeCategory = 'business' | 'product' | 'customer' | 'decision' | 'research' | 'deliverable';

export interface WorkspaceAttachment {
  id: string;
  fileName: string;
  storagePath: string;
  contentType: string;
  size: number;
  uploadedAt: number;
}

export type KnowledgeAttachment = WorkspaceAttachment;

export type KnowledgeAccessScope = 'all' | 'president' | 'roles';

export interface KnowledgeAccess {
  scope: KnowledgeAccessScope;
  roleIds?: string[];
}

export interface KnowledgeItem {
  id: string;
  title: string;
  category: KnowledgeCategory;
  content: string;
  tags: string[];
  createdAt: number;
  updatedAt: number;
  sourceTaskId?: string;
  sourceRoleId?: string;
  /** AIへの参照範囲。未設定の既存資料は安全のためAI社長のみが参照する。 */
  knowledgeAccess?: KnowledgeAccess;
  attachments?: KnowledgeAttachment[];
  /** 最先端セマンティックRAG用ベクトル埋め込み（text-embedding-004） */
  embedding?: number[];
}

// --- APIトークン利用量・料金単価管理データ型 ---

export interface ApiUsageData {
  promptTokens: number | null;
  candidatesTokens: number | null;
  totalTokens: number | null;
  status: 'acquired' | 'unacquired';
}

export interface ModelPricingRate {
  model: string;
  currency: 'JPY' | 'USD';
  inputPricePerMillion: number | null; // 100万トークンあたりの単価 (未設定時は null)
  outputPricePerMillion: number | null; // 100万トークンあたりの単価 (未設定時は null)
  updatedAt: number; // 料金表の更新日
}

export interface TokenUsageRecord {
  id: string;
  timestamp: number;
  endpoint: 'chat' | 'generate-character' | 'extract-memory' | 'refine-prompt';
  endpointName: string; // 表示用 ("AI社長チャット", "キャラクター生成", "記憶抽出", "プロンプト改善")
  model: string; // 例: "gemini-3.8-flash"
  provider?: AIProviderId;
  fallbackFrom?: string; // 切り替え前のモデル（切り替えが発生した場合のみ）
  status: 'acquired' | 'unacquired';
  promptTokens: number | null;
  candidatesTokens: number | null;
  totalTokens: number | null;
  rateSnapshot?: {
    currency: 'JPY' | 'USD';
    inputPricePerMillion: number | null;
    outputPricePerMillion: number | null;
    rateUpdatedAt: number;
  };
  estimatedCost?: number | null; // 単価未設定または未取得の場合は null
}


