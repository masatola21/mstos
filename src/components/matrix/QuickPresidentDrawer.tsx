import React, { useState, useRef, useEffect } from 'react';
import { 
  X, 
  Send, 
  Sparkles, 
  Bot, 
  Loader2, 
  ArrowRight, 
  Target, 
  Layers, 
  CheckCircle2, 
  Maximize2,
  Minimize2,
  Mic,
  MicOff,
  Paperclip,
  Upload,
} from 'lucide-react';
import { ApiUsageData, CharacterConfig, ChatAttachmentPayload, ChatMessage, KnowledgeItem, UserProfile } from '../../types/ai-president';
import { AI_WORK_MODES, AIWorkModeId } from '../../data/aiWorkModes';
import { getAuthHeaders } from '../../lib/supabaseClient';
import { retrieveKnowledgeContext } from '../../utils/knowledgeContext';
import { getPageAssistantProfile, PageAssistantProfile } from '../../utils/pageAssistantProfiles';
import { useVoiceInput } from '../../hooks/useVoiceInput';
import { formatVoiceElapsed } from '../../utils/voiceInputSession';
import {
  CHAT_ATTACHMENT_ACCEPT,
  DEFAULT_ATTACHMENT_ONLY_PROMPT,
  MAX_CHAT_ATTACHMENTS,
  prepareChatAttachmentFile,
  stripChatAttachmentPayloadsForRequest,
  stripChatAttachmentPayloadsForStorage,
} from '../../utils/chatAttachments';
import { MessageAttachmentsList, PendingAttachmentsBar } from '../ai-president/ChatAttachmentStrip';
export { getPageAssistantProfile, type PageAssistantProfile };

type RequestMode = 'consult' | 'action_plan' | 'external_prompt';

const getAvailableAssistantModes = (pageId: string) => {
  const defaultModeId = getPageAssistantProfile(pageId).mode;
  return AI_WORK_MODES.filter((mode) => mode.id === defaultModeId || mode.id === 'president');
};

interface QuickPresidentDrawerProps {
  isOpen: boolean;
  pageId: string;
  onClose: () => void;
  character: CharacterConfig;
  userProfile: UserProfile;
  knowledgeItems?: KnowledgeItem[];
  getBusinessSummaryContext?: () => string;
  onOpenPlanProposal?: (plan: any) => void;
  onRecordUsage?: (params: { endpoint: 'chat'; endpointName: string; model?: string; usage: ApiUsageData }) => void;
}

export const QuickPresidentDrawer: React.FC<QuickPresidentDrawerProps> = ({
  isOpen,
  pageId,
  onClose,
  character,
  userProfile,
  knowledgeItems = [],
  getBusinessSummaryContext,
  onOpenPlanProposal,
  onRecordUsage,
}) => {
  const [messages, setMessages] = useState<ChatMessage[]>([
    {
      id: 'quick-welcome',
      role: 'assistant',
      content: `お疲れ様です、オーナー。AI社長の${character.name}です。\n業務画面を見ながらのご相談や、目標・課題のタスク分解、新商品のアイデア出しなど、いつでもこちらからご指示ください。`,
      timestamp: Date.now(),
    },
  ]);
  const pageProfile = getPageAssistantProfile(pageId);
  const [selectedWorkModeId, setSelectedWorkModeId] = useState<AIWorkModeId>(pageProfile.mode);
  const [requestMode, setRequestMode] = useState<RequestMode>('consult');
  const selectedWorkMode = AI_WORK_MODES.find((mode) => mode.id === selectedWorkModeId) ?? AI_WORK_MODES[0];
  const [input, setInput] = useState('');
  const [isLoading, setIsLoading] = useState(false);
  const [isExpanded, setIsExpanded] = useState(false);
  const [pendingAttachments, setPendingAttachments] = useState<ChatAttachmentPayload[]>([]);
  const [attachmentError, setAttachmentError] = useState<string | null>(null);
  const [isPreparingFiles, setIsPreparingFiles] = useState(false);
  const [isDraggingFiles, setIsDraggingFiles] = useState(false);
  const messagesEndRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const {
    isListening,
    speechSupported,
    voiceError,
    setVoiceError,
    elapsedSeconds,
    toggleListening,
    stopListening,
  } = useVoiceInput({
    value: input,
    onChange: setInput,
  });

  useEffect(() => {
    if (!inputRef.current) return;
    inputRef.current.style.height = 'auto';
    inputRef.current.style.height = `${Math.min(inputRef.current.scrollHeight, 160)}px`;
  }, [input]);

  useEffect(() => {
    if (!isOpen) {
      stopListening();
      return;
    }
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [isOpen, messages, stopListening]);

  useEffect(() => {
    stopListening();
    const profile = getPageAssistantProfile(pageId);
    setSelectedWorkModeId(profile.mode);
    setRequestMode('consult');
    setVoiceError(null);
    setMessages([{
      id: 'page-welcome-' + pageId,
      role: 'assistant',
      content: profile.label + 'の画面を開いています。担当AIを選んで相談できます。画面上の顧客・案件データは自動送信しません。必要な情報をメッセージに含めてください。',
      timestamp: Date.now(),
    }]);
  }, [pageId, setVoiceError, stopListening]);

  if (!isOpen) return null;

  const handleAddFiles = async (fileList: FileList | File[]) => {
    const files = Array.from(fileList || []);
    if (files.length === 0) return;
    setAttachmentError(null);
    setIsPreparingFiles(true);
    try {
      let nextList = [...pendingAttachments];
      const errors: string[] = [];
      for (const file of files) {
        if (nextList.length >= MAX_CHAT_ATTACHMENTS) {
          errors.push(`添付ファイルは1回につき最大${MAX_CHAT_ATTACHMENTS}件までです。`);
          break;
        }
        try {
          const prepared = await prepareChatAttachmentFile(file, nextList);
          nextList = [...nextList, prepared];
        } catch (err) {
          errors.push(err instanceof Error ? err.message : 'ファイルの読み込みに失敗しました。');
        }
      }
      setPendingAttachments(nextList);
      if (errors.length > 0) {
        setAttachmentError(errors[0]);
      }
    } finally {
      setIsPreparingFiles(false);
      if (fileInputRef.current) {
        fileInputRef.current.value = '';
      }
    }
  };

  const handlePaste = (e: React.ClipboardEvent<HTMLTextAreaElement>) => {
    const files = Array.from(e.clipboardData?.files || []);
    if (files.length > 0) {
      e.preventDefault();
      void handleAddFiles(files);
    }
  };

  const handleSend = async (textToSend?: string) => {
    stopListening({ discardPending: true });
    setVoiceError(null);
    const rawText = textToSend ?? input;
    const attachmentsToSend = !textToSend && pendingAttachments.length > 0 ? [...pendingAttachments] : undefined;
    const effectiveText = rawText.trim() || (attachmentsToSend ? DEFAULT_ATTACHMENT_ONLY_PROMPT : '');
    if (!effectiveText || isLoading || isPreparingFiles) return;

    const storedAttachments = stripChatAttachmentPayloadsForStorage(attachmentsToSend);
    const requestAttachments = stripChatAttachmentPayloadsForRequest(attachmentsToSend);

    const userMsg: ChatMessage = {
      id: `user-${Date.now()}`,
      role: 'user',
      content: effectiveText,
      timestamp: Date.now(),
      ...(storedAttachments ? { attachments: storedAttachments } : {}),
    };

    setMessages((prev) => [...prev, userMsg]);
    if (!textToSend) {
      setInput('');
      setPendingAttachments([]);
      setAttachmentError(null);
    }
    setIsLoading(true);

    try {
      const authHeaders = await getAuthHeaders();
      const retrievedKnowledge = knowledgeItems.length > 0
        ? await retrieveKnowledgeContext(knowledgeItems, effectiveText, selectedWorkModeId)
        : '';
      const pageContext = '現在開いているページ: ' + pageProfile.label + '（画面ID: ' + pageId + '）。依頼モード: ' + requestMode + '。ページ固有の業務役割を選んで回答してください。画面上の個別顧客・案件データは自動共有されていないため、未提示の個別顧客情報を推測しないでください。';
      const combinedKnowledgeContext = retrievedKnowledge
        ? `${pageContext}\n\n${retrievedKnowledge}`
        : pageContext;
      const businessSummaryContext = getBusinessSummaryContext?.();
      const response = await fetch('/api/chat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...authHeaders },
        body: JSON.stringify({
          message: effectiveText,
          history: messages.slice(-6).map((m) => ({
            role: m.role,
            content: m.content,
          })),
          ...(requestAttachments ? { attachments: requestAttachments } : {}),
          character,
          userProfile,
          workModeId: selectedWorkModeId,
          roleOverride: requestMode === 'consult' ? undefined : { extraInstruction: requestMode === 'external_prompt' ? '外部のAI・開発者・業者へそのまま渡せる日本語の依頼プロンプトを作成してください。背景、目的、作業範囲、守る制約、完了条件を明記し、不明な事実は捏造せず確認事項として残してください。プロンプト本文を独立してコピーできる形で提示してください。' : 'この画面で解決したい依頼について、実行可能な操作と必要な確認を分けた具体的な実行案を作成してください。データ変更・送信・削除は必ず事前確認を求め、接続されていない機能を実行できると主張せず、実行したふりをしないでください。' },
          knowledgeContext: combinedKnowledgeContext,
          businessSummaryContext,
        }),
      });

      const data = await response.json().catch(() => ({}));
      if (!response.ok) {
        throw new Error(data?.error || `HTTP error ${response.status}`);
      }
      if (data.usage) {
        onRecordUsage?.({
          endpoint: 'chat',
          endpointName: 'AI社長ページ相談',
          model: data.model,
          usage: data.usage,
        });
      }
      const assistantMsg: ChatMessage = {
        id: `asst-${Date.now()}`,
        role: 'assistant',
        content: data.text || '申し訳ございません。応答を取得できませんでした。',
        timestamp: Date.now(),
      };

      setMessages((prev) => [...prev, assistantMsg]);

      // Check if plan block is present
      if (data.plan && onOpenPlanProposal) {
        onOpenPlanProposal(data.plan);
      }
    } catch {
      setMessages((prev) => [
        ...prev,
        {
          id: `asst-err-${Date.now()}`,
          role: 'assistant',
          content: '通信エラーが発生しました。時間を置いて再度お試しください。',
          timestamp: Date.now(),
        },
      ]);
    } finally {
      setIsLoading(false);
    }
  };

  const quickPrompts = [
    '今週の全社最優先タスクを3つに整理して',
    '新商品の企画・タスク分解をしてほしい',
    '商談成約後のオンボーディング体制を作りたい',
    '未入金請求のフォロー方針を教えて',
  ];

  return (
    <div
      onDragOver={(e) => {
        if (e.dataTransfer?.types?.includes('Files')) {
          e.preventDefault();
          if (!isDraggingFiles) setIsDraggingFiles(true);
        }
      }}
      onDragLeave={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node)) {
          setIsDraggingFiles(false);
        }
      }}
      onDrop={(e) => {
        if (e.dataTransfer?.files?.length) {
          e.preventDefault();
          setIsDraggingFiles(false);
          void handleAddFiles(e.dataTransfer.files);
        } else {
          setIsDraggingFiles(false);
        }
      }}
      className={isExpanded
        ? "fixed inset-4 z-50 bg-white border border-slate-200 rounded-2xl shadow-2xl flex flex-col"
        : "fixed inset-y-0 right-0 z-50 w-full max-w-md bg-white border-l border-slate-200 shadow-2xl flex flex-col animate-in slide-in-from-right duration-200"}
    >
      {isDraggingFiles && (
        <div className="absolute inset-0 z-30 bg-purple-950/30 backdrop-blur-[2px] border-2 border-dashed border-purple-500 rounded-2xl flex items-center justify-center pointer-events-none">
          <div className="bg-white px-4 py-3 rounded-xl shadow-xl border border-purple-200 flex items-center gap-2 text-purple-800 font-bold text-xs">
            <Upload className="w-4 h-4 text-purple-600" />
            <span>ドロップして資料・画像を添付</span>
          </div>
        </div>
      )}
      {/* Drawer Header */}
      <div className="p-4 border-b border-slate-200 bg-slate-50 flex items-center justify-between">
        <div className="flex items-center gap-3">
          <div className="w-9 h-9 rounded-xl bg-purple-600 flex items-center justify-center text-white text-lg shadow-sm">
            {selectedWorkMode.avatarEmoji || character.avatarEmoji || '👔'}
          </div>
          <div>
            <div className="flex items-center gap-1.5">
              <span className="font-bold text-slate-900 text-sm">{selectedWorkMode.name}</span>
              <span className="text-[10px] px-2 py-0.5 rounded-full bg-purple-100 text-purple-700 font-semibold border border-purple-200">
                クイック相談
              </span>
            </div>
            <p className="text-[10px] text-slate-500 truncate max-w-[200px]">{selectedWorkMode.label}担当</p>
          </div>
        </div>

        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={() => setIsExpanded((expanded) => !expanded)}
            className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-100 transition-colors"
            title={isExpanded ? "相談パネルを元の大きさに戻す" : "相談パネルを拡大"}
            aria-label={isExpanded ? "相談パネルを元の大きさに戻す" : "相談パネルを拡大"}
          >
            {isExpanded ? <Minimize2 className="w-4 h-4" /> : <Maximize2 className="w-4 h-4" />}
          </button>
          <button
            type="button"
            onClick={() => {
              stopListening();
              onClose();
            }}
            className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-100 transition-colors"
            aria-label="クイック相談を閉じる"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      </div>

      <div className="border-b border-slate-200 bg-slate-50/50 px-4 py-3">
        <div>
          <p className="text-xs font-semibold text-slate-700">依頼の種類</p>
          <div className="mt-2 grid grid-cols-3 gap-1.5">
            <button type="button" onClick={() => setRequestMode('consult')} className={`rounded-xl px-2 py-1.5 text-[10px] font-semibold transition cursor-pointer ${requestMode === 'consult' ? 'bg-purple-600 text-white shadow-sm' : 'bg-white border border-slate-200 text-slate-600 hover:bg-slate-50'}`}>相談</button>
            <button type="button" onClick={() => setRequestMode('action_plan')} className={`rounded-xl px-2 py-1.5 text-[10px] font-semibold transition cursor-pointer ${requestMode === 'action_plan' ? 'bg-purple-600 text-white shadow-sm' : 'bg-white border border-slate-200 text-slate-600 hover:bg-slate-50'}`}>操作の実行案</button>
            <button type="button" onClick={() => setRequestMode('external_prompt')} className={`rounded-xl px-2 py-1.5 text-[10px] font-semibold transition cursor-pointer ${requestMode === 'external_prompt' ? 'bg-purple-600 text-white shadow-sm' : 'bg-white border border-slate-200 text-slate-600 hover:bg-slate-50'}`}>外部依頼文</button>
          </div>
        </div>
        <label className="mt-3 flex items-center justify-between gap-3 text-xs font-semibold text-slate-700">
          <span>相談するAI</span>
          <select value={selectedWorkModeId} onChange={(event) => setSelectedWorkModeId(event.target.value as AIWorkModeId)} className="max-w-[220px] rounded-xl border border-slate-200 bg-white px-2.5 py-1.5 text-xs text-slate-900 focus:outline-none focus:border-purple-500 shadow-2xs">
            {getAvailableAssistantModes(pageId).map((mode) => <option key={mode.id} value={mode.id}>{mode.id === 'marketing_execution' ? 'マーケティングAI' : mode.label}</option>)}
          </select>
        </label>
        <p className="mt-2 text-[10px] leading-relaxed text-slate-400">現在の画面に合わせたAIを初期選択しています。実行案も操作内容を提案する段階で、この窓から直接保存・送信はしません。画面データは自動送信されないため、必要な情報を入力してください。外部依頼文はコピーして他のAIや依頼先に渡せます。</p>
      </div>

      {/* Messages Scroll Area */}
      <div className="flex-1 overflow-y-auto p-4 space-y-3 bg-slate-50/60">
        {messages.map((m) => (
          <div
            key={m.id}
            className={`flex flex-col ${m.role === 'user' ? 'items-end' : 'items-start'}`}
          >
            <div
              className={`max-w-[88%] rounded-2xl px-3.5 py-2.5 text-xs leading-relaxed whitespace-pre-wrap ${
                m.role === 'user'
                  ? 'bg-purple-600 text-white rounded-br-xs shadow-sm'
                  : 'bg-white text-slate-900 border border-slate-200 rounded-bl-xs shadow-2xs'
              }`}
            >
              {m.role === 'user' && <MessageAttachmentsList attachments={m.attachments} compact />}
              {m.content}
            </div>
            <span className="text-[9px] text-slate-400 mt-1 px-1">
              {new Date(m.timestamp).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
            </span>
          </div>
        ))}
        {isLoading && (
          <div className="flex items-center gap-2 p-3 rounded-xl bg-white border border-slate-200 text-xs text-slate-600 shadow-2xs">
            <Loader2 className="w-3.5 h-3.5 animate-spin text-purple-600" />
            <span>AI社長が思考中...</span>
          </div>
        )}
        <div ref={messagesEndRef} />
      </div>

      {/* Quick Prompts */}
      <div className="px-4 py-2 border-t border-slate-200 bg-white flex gap-1.5 overflow-x-auto scrollbar-none">
        {quickPrompts.map((prompt, idx) => (
          <button
            key={idx}
            onClick={() => handleSend(prompt)}
            className="whitespace-nowrap px-2.5 py-1 rounded-lg bg-slate-50 border border-slate-200 text-[10px] text-slate-700 hover:bg-purple-50 hover:text-purple-700 hover:border-purple-200 transition-colors cursor-pointer shadow-2xs"
          >
            {prompt}
          </button>
        ))}
      </div>

      {/* Input Box */}
      <div className="p-3 border-t border-slate-200 bg-white space-y-2">
        {isListening && (
          <div className="flex items-center justify-between gap-2 rounded-xl border border-rose-200 bg-rose-50 px-3 py-1.5 text-[11px] font-semibold text-rose-700">
            <div className="flex items-center gap-2 min-w-0">
              <span className="w-2 h-2 rounded-full bg-rose-500 animate-ping shrink-0" />
              <span className="truncate">
                音声入力中（{formatVoiceElapsed(elapsedSeconds)}）… 一時停止しても続けられます
              </span>
            </div>
            <button
              type="button"
              onClick={() => stopListening()}
              className="text-[10px] font-bold text-rose-700 hover:text-rose-900 underline cursor-pointer shrink-0"
            >
              停止
            </button>
          </div>
        )}
        {voiceError && (
          <div role="alert" className="flex items-center justify-between gap-2 rounded-xl border border-amber-200 bg-amber-50 px-3 py-1.5 text-[11px] text-amber-800">
            <span>{voiceError}</span>
            <button
              type="button"
              onClick={() => setVoiceError(null)}
              className="text-amber-600 hover:text-amber-900 p-0.5 cursor-pointer"
              aria-label="閉じる"
            >
              <X className="w-3 h-3" />
            </button>
          </div>
        )}
        {attachmentError && (
          <div role="alert" className="flex items-center justify-between gap-2 rounded-xl border border-rose-200 bg-rose-50 px-3 py-1.5 text-[11px] text-rose-700">
            <span>{attachmentError}</span>
            <button
              type="button"
              onClick={() => setAttachmentError(null)}
              className="text-rose-500 hover:text-rose-800 p-0.5 cursor-pointer"
              aria-label="閉じる"
            >
              <X className="w-3 h-3" />
            </button>
          </div>
        )}
        <PendingAttachmentsBar
          attachments={pendingAttachments}
          onRemove={(id) => {
            setPendingAttachments((prev) => prev.filter((item) => item.id !== id));
            setAttachmentError(null);
          }}
          compact
          disabled={isLoading}
        />
        <input
          ref={fileInputRef}
          type="file"
          multiple
          accept={CHAT_ATTACHMENT_ACCEPT}
          onChange={(e) => {
            if (e.target.files) {
              void handleAddFiles(e.target.files);
            }
          }}
          className="hidden"
        />
        <form
          onSubmit={(e) => {
            e.preventDefault();
            handleSend();
          }}
          className="flex items-end gap-1.5"
        >
          <textarea
            ref={inputRef}
            rows={2}
            value={input}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
                e.preventDefault();
                handleSend();
              }
            }}
            onPaste={handlePaste}
            placeholder={speechSupported ? 'AI社長に指示・相談を入力（添付・画像貼付・音声も可）...' : 'AI社長に指示・相談を入力（添付・ドラッグ可）...'}
            disabled={isLoading}
            className="flex-1 resize-none bg-white border border-slate-200 rounded-xl px-3.5 py-2 text-xs text-slate-900 placeholder-slate-400 focus:outline-none focus:border-purple-500 focus:ring-1 focus:ring-purple-500 shadow-2xs leading-relaxed max-h-40 disabled:opacity-50"
          />
          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            disabled={isLoading || isPreparingFiles || pendingAttachments.length >= MAX_CHAT_ATTACHMENTS}
            title={`ファイルを添付（画像・PDF・Word・Excel・CSV等 / 最大${MAX_CHAT_ATTACHMENTS}件）`}
            aria-label="ファイルを添付"
            className={`p-2 rounded-xl border transition-colors shadow-2xs cursor-pointer disabled:opacity-40 ${
              pendingAttachments.length > 0
                ? 'bg-purple-50 text-purple-700 border-purple-200'
                : 'bg-white text-slate-500 border-slate-200 hover:text-purple-700 hover:bg-purple-50 hover:border-purple-200'
            }`}
          >
            <Paperclip className="w-4 h-4" />
          </button>
          <button
            type="button"
            onClick={toggleListening}
            disabled={isLoading}
            title={isListening ? '音声入力を停止' : '音声で入力'}
            aria-label={isListening ? '音声入力を停止' : '音声で入力'}
            className={`p-2 rounded-xl border transition-colors shadow-2xs cursor-pointer disabled:opacity-40 ${
              isListening
                ? 'bg-rose-50 text-rose-600 border-rose-300 animate-pulse'
                : 'bg-white text-slate-500 border-slate-200 hover:text-purple-700 hover:bg-purple-50 hover:border-purple-200'
            }`}
          >
            {isListening ? <MicOff className="w-4 h-4" /> : <Mic className="w-4 h-4" />}
          </button>
          <button
            type="submit"
            disabled={(!input.trim() && pendingAttachments.length === 0) || isLoading || isPreparingFiles}
            title="送信"
            aria-label="送信"
            className="p-2 rounded-xl bg-purple-600 hover:bg-purple-700 text-white disabled:opacity-40 transition-colors shadow-sm cursor-pointer"
          >
            <Send className="w-4 h-4" />
          </button>
        </form>
        <p className="text-[10px] text-slate-400">
          画像・PDF・Word・Excel・CSV等に対応（最大{MAX_CHAT_ATTACHMENTS}件）。
        </p>
      </div>
    </div>
  );
};

