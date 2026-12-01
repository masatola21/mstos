import React, { useState, useEffect, useRef } from 'react';
import {
  Send,
  Square,
  Volume2,
  VolumeX,
  Trash2,
  Sparkles,
  Mic,
  MicOff,
  Copy,
  Check,
  BrainCircuit,
  CornerDownLeft,
  RefreshCw,
  ClipboardList,
  Target,
  X,
  Paperclip,
  Upload,
} from 'lucide-react';
import { CharacterConfig, ChatMessage, ChatAttachmentPayload, UserProfile, ProposedPlan, ApiUsageData } from '../types';
import { ChatMessageContent } from './ChatMessageContent';
import { PendingAttachmentsBar, MessageAttachmentsList } from './ChatAttachmentStrip';
import { getColorScheme } from '../../utils/theme';
import { AI_WORK_MODES, AIWorkModeId, RoleAIOverrides, getAIWorkMode, resolveWorkMode } from '../../data/aiWorkModes';
import { getAuthHeaders } from '../../lib/supabaseClient';
import { useVoiceInput } from '../../hooks/useVoiceInput';
import { formatVoiceElapsed } from '../../utils/voiceInputSession';
import {
  CHAT_ATTACHMENT_ACCEPT,
  MAX_CHAT_ATTACHMENTS,
  prepareChatAttachmentFile,
} from '../../utils/chatAttachments';

interface ChatViewProps {
  character: CharacterConfig;
  characters: CharacterConfig[];
  onSelectCharacter: (id: string) => void;
  userProfile: UserProfile;
  messages: ChatMessage[];
  selectedWorkModeId: AIWorkModeId;
  roleOverrides?: RoleAIOverrides;
  onSelectWorkMode: (id: AIWorkModeId) => void;
  onSendMessage: (text: string, workModeId?: AIWorkModeId, attachments?: ChatAttachmentPayload[]) => void;
  onClearMessages: () => void;
  onUpdateUserProfile: (profile: UserProfile) => void;
  isStreaming: boolean;
  onStopStreaming: () => void;
  onOpenPlanProposal?: (plan: ProposedPlan) => void;
  onRecordUsage?: (params: {
    endpoint: 'chat' | 'generate-character' | 'extract-memory' | 'refine-prompt';
    endpointName: string;
    model?: string;
    usage: ApiUsageData;
  }) => void;
}

export const ChatView: React.FC<ChatViewProps> = ({
  character,
  characters,
  onSelectCharacter,
  userProfile,
  messages,
  selectedWorkModeId,
  roleOverrides,
  onSelectWorkMode,
  onSendMessage,
  onClearMessages,
  onUpdateUserProfile,
  isStreaming,
  onStopStreaming,
  onOpenPlanProposal,
  onRecordUsage,
}) => {
  const [inputText, setInputText] = useState('');
  const [ttsEnabled, setTtsEnabled] = useState(false);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [isExtractingMemory, setIsExtractingMemory] = useState(false);
  const [memoryNotification, setMemoryNotification] = useState<string | null>(null);
  const [pendingAttachments, setPendingAttachments] = useState<ChatAttachmentPayload[]>([]);
  const [attachmentError, setAttachmentError] = useState<string | null>(null);
  const [isPreparingFiles, setIsPreparingFiles] = useState(false);
  const [isDraggingFiles, setIsDraggingFiles] = useState(false);

  const messagesEndRef = useRef<HTMLDivElement>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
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
    value: inputText,
    onChange: setInputText,
  });

  const scheme = getColorScheme(character.avatarColor);
  const selectedWorkMode = resolveWorkMode(getAIWorkMode(selectedWorkModeId), roleOverrides);

  // Auto scroll
  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages]);

  // Auto-resize textarea for both typed and voice-dictated input
  useEffect(() => {
    if (!textareaRef.current) return;
    textareaRef.current.style.height = 'auto';
    textareaRef.current.style.height = `${Math.min(textareaRef.current.scrollHeight, 180)}px`;
  }, [inputText]);

  // Text-To-Speech function
  const speakText = (text: string) => {
    if (!window.speechSynthesis) return;
    window.speechSynthesis.cancel();
    const cleanText = text.replace(/[*#`_>-]/g, '').slice(0, 300);
    const utterance = new SpeechSynthesisUtterance(cleanText);
    utterance.lang = 'ja-JP';
    utterance.rate = 1.05;
    window.speechSynthesis.speak(utterance);
  };

  // Auto speak response if enabled
  useEffect(() => {
    if (ttsEnabled && messages.length > 0 && !isStreaming) {
      const lastMsg = messages[messages.length - 1];
      if (lastMsg && lastMsg.role === 'assistant') {
        speakText(lastMsg.content);
      }
    }
  }, [messages, isStreaming, ttsEnabled]);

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

  const handleSubmit = (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    stopListening({ discardPending: true });
    setVoiceError(null);
    if ((!inputText.trim() && pendingAttachments.length === 0) || isStreaming || isPreparingFiles) return;
    const attachmentsToSend = pendingAttachments.length > 0 ? [...pendingAttachments] : undefined;
    onSendMessage(inputText.trim(), selectedWorkModeId, attachmentsToSend);
    setInputText('');
    setPendingAttachments([]);
    setAttachmentError(null);
    if (textareaRef.current) {
      textareaRef.current.style.height = 'auto';
    }
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
      e.preventDefault();
      handleSubmit();
    }
  };

  const handleTextareaChange = (e: React.ChangeEvent<HTMLTextAreaElement>) => {
    setInputText(e.target.value);
    e.target.style.height = 'auto';
    e.target.style.height = `${Math.min(e.target.scrollHeight, 180)}px`;
  };

  const handleCopy = (content: string, id: string) => {
    navigator.clipboard.writeText(content);
    setCopiedId(id);
    setTimeout(() => setCopiedId(null), 2000);
  };

  // Extract memory from current chat
  const handleExtractMemory = async () => {
    if (messages.length < 2) {
      setMemoryNotification('記憶を抽出するにはもう少し会話を重ねてください。');
      setTimeout(() => setMemoryNotification(null), 3000);
      return;
    }

    setIsExtractingMemory(true);
    setMemoryNotification(null);

    try {
      const authHeaders = await getAuthHeaders();
      const res = await fetch('/api/extract-memory', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...authHeaders },
        body: JSON.stringify({
          messages,
          currentNotes: userProfile.userNotes,
        }),
      });
      const data = await res.json();

      if (data.usage && onRecordUsage) {
        onRecordUsage({
          endpoint: 'extract-memory',
          endpointName: '記憶抽出',
          model: data.model || 'gemini-3.8-flash',
          usage: data.usage,
        });
      }

      if (data.newNotes && data.newNotes.trim()) {
        const updatedNotes = userProfile.userNotes
          ? `${userProfile.userNotes}\n${data.newNotes.trim()}`
          : data.newNotes.trim();
        onUpdateUserProfile({
          ...userProfile,
          userNotes: updatedNotes,
        });
        setMemoryNotification('✨ 新しい記憶をあなたのプロファイルに追加しました！');
      } else {
        setMemoryNotification('直近の会話から新しい記憶すべき情報は検出されませんでした。');
      }
    } catch (err) {
      setMemoryNotification('記憶抽出に失敗しました。');
    } finally {
      setIsExtractingMemory(false);
      setTimeout(() => setMemoryNotification(null), 4000);
    }
  };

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
      className="relative flex flex-col h-[calc(100vh-180px)] min-h-[420px] bg-[#f8fafc] rounded-2xl border border-slate-200 shadow-sm overflow-hidden"
    >
      {isDraggingFiles && (
        <div className="absolute inset-0 z-30 bg-purple-950/30 backdrop-blur-[2px] border-2 border-dashed border-purple-500 rounded-2xl flex items-center justify-center pointer-events-none">
          <div className="bg-white px-6 py-4 rounded-2xl shadow-xl border border-purple-200 flex items-center gap-3 text-purple-800 font-bold text-sm">
            <Upload className="w-5 h-5 text-purple-600" />
            <span>ここにファイルをドロップしてAI社長に相談</span>
          </div>
        </div>
      )}
      {/* Character Profile Top Banner */}
      <div className="border-b border-slate-200 bg-white px-4 py-2">
        <div className="max-w-4xl mx-auto flex items-center justify-between gap-2">
          <div className="flex items-center gap-3 min-w-0">
            <div
              className={`w-9 h-9 rounded-xl bg-purple-600 flex items-center justify-center text-xl shadow-sm text-white shrink-0`}
            >
              {character.avatarEmoji || '🤖'}
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-2 flex-wrap">
                <h2 className="text-base font-bold text-slate-900 tracking-tight truncate">{selectedWorkModeId === 'president' ? character.name : selectedWorkMode.name}</h2>
                <span
                  className="text-[11px] font-semibold px-2 py-0.5 rounded-full bg-purple-50 text-purple-700 border border-purple-200"
                >
                  {selectedWorkModeId === 'president' ? character.role : selectedWorkMode.label}
                </span>
                {selectedWorkModeId === 'president' && character.speechStyle && (
                  <span className="hidden sm:inline-block text-[11px] text-slate-500 bg-slate-100 px-2 py-0.5 rounded-full border border-slate-200 truncate max-w-[200px]">
                    口癖: {character.speechStyle}
                  </span>
                )}
              </div>
              <p className="text-xs text-slate-500 truncate">{selectedWorkModeId === 'president' ? character.tagline || character.personality : selectedWorkMode.description}</p>
            </div>
          </div>

          {/* Action buttons */}
          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={handleExtractMemory}
              disabled={isExtractingMemory}
              title="会話からあなたの情報を記憶"
              className="flex items-center gap-1 px-2.5 py-1.5 rounded-xl text-xs font-semibold text-purple-700 hover:text-purple-800 bg-purple-50 hover:bg-purple-100 border border-purple-200 transition-all cursor-pointer disabled:opacity-50"
            >
              <BrainCircuit className={`w-3.5 h-3.5 ${isExtractingMemory ? 'animate-spin' : ''}`} />
              <span className="hidden md:inline">記憶を更新</span>
            </button>

            <button
              type="button"
              onClick={() => setTtsEnabled(!ttsEnabled)}
              title={ttsEnabled ? '音声読み上げON (クリックでOFF)' : '音声読み上げOFF (クリックでON)'}
              className={`p-2 rounded-xl border transition-all cursor-pointer ${
                ttsEnabled
                  ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                  : 'text-slate-500 hover:text-slate-700 bg-slate-100 border-slate-200'
              }`}
            >
              {ttsEnabled ? <Volume2 className="w-4 h-4" /> : <VolumeX className="w-4 h-4" />}
            </button>

            <button
              type="button"
              onClick={() => {
                if (window.confirm('このキャラクターとの対話履歴をリセットしますか？')) {
                  onClearMessages();
                }
              }}
              title="履歴をクリア"
              className="p-2 rounded-xl text-slate-500 hover:text-rose-600 bg-slate-100 hover:bg-rose-50 border border-slate-200 transition-colors cursor-pointer"
            >
              <Trash2 className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Unified assigned AI selector */}
      <div className="mt-2 pt-2 border-t border-slate-100">
        <div className="max-w-4xl mx-auto flex flex-wrap items-center gap-2">
          <label htmlFor="ai-work-mode" className="shrink-0 text-xs font-bold text-purple-700">
            担当AI
          </label>
          <select
            id="ai-work-mode"
            value={selectedWorkModeId === 'president' && character.id === 'preset-ceo' ? 'mode:president' : selectedWorkModeId === 'president' ? `character:${character.id}` : `mode:${selectedWorkModeId}`}
            onChange={(event) => {
              const [kind, id] = event.target.value.split(':', 2);
              if (kind === 'mode' && id === 'president') onSelectCharacter('preset-ceo');
              else if (kind === 'mode') onSelectWorkMode(id as AIWorkModeId);
              else if (kind === 'character') onSelectCharacter(id);
            }}
            disabled={isStreaming}
            className="max-w-full sm:max-w-72 rounded-xl border border-slate-200 bg-white px-2.5 py-1 text-[11px] font-semibold text-slate-900 focus:outline-none focus:border-purple-500 disabled:opacity-50 shadow-2xs"
          >
            <optgroup label="専門の役割">
              {AI_WORK_MODES.map((baseMode) => {
                const mode = resolveWorkMode(baseMode, roleOverrides);
                return <option key={mode.id} value={`mode:${mode.id}`}>{mode.avatarEmoji} {mode.name}｜{mode.label}</option>;
              })}
            </optgroup>
            <optgroup label="登録済みAI">
              {characters.filter((registeredCharacter) => registeredCharacter.id !== 'preset-ceo').map((registeredCharacter) => (
                <option key={registeredCharacter.id} value={`character:${registeredCharacter.id}`}>
                  {registeredCharacter.avatarEmoji} {registeredCharacter.name}｜{registeredCharacter.role}
                </option>
              ))}
            </optgroup>
          </select>
          <p className="min-w-0 flex-1 text-[11px] text-slate-500">{selectedWorkMode.description}</p>
        </div>
      </div>

      {/* Memory Notification Banner */}
        {memoryNotification && (
          <div className="max-w-4xl mx-auto mt-2 px-3 py-1.5 rounded-xl bg-purple-50 border border-purple-200 text-xs text-purple-900 flex items-center justify-between animate-in fade-in">
            <span>{memoryNotification}</span>
            <button
              type="button"
              onClick={() => setMemoryNotification(null)}
              className="text-purple-600 hover:text-purple-900 font-bold ml-2 cursor-pointer"
            >
              ✕
            </button>
          </div>
        )}
      </div>

      {/* Messages Scroll Area */}
      <div className="flex-1 min-h-0 overflow-y-auto px-3 sm:px-6 py-4 space-y-4 bg-[#f8fafc]">
        <div className="max-w-4xl mx-auto space-y-4">
          {/* Welcome Card & Greeting */}
          {messages.length === 0 && (
            <div className="space-y-4 py-3 animate-in fade-in slide-in-from-bottom-2 duration-300">
              <div className="p-6 rounded-2xl bg-white border border-slate-200 text-center shadow-sm">
                <div
                  className="w-12 h-12 rounded-2xl bg-purple-600 flex items-center justify-center text-3xl shadow-sm mx-auto mb-4 text-white"
                >
                  {selectedWorkModeId === 'president' ? character.avatarEmoji || '🤖' : selectedWorkMode.avatarEmoji}
                </div>
                <h3 className="text-xl font-bold text-slate-900 mb-1">{selectedWorkModeId === 'president' ? character.name : selectedWorkMode.name}</h3>
                <p className="text-sm font-semibold text-purple-700 mb-2">{selectedWorkModeId === 'president' ? character.role : selectedWorkMode.label}</p>
                <p className="text-xs text-slate-500 max-w-md mx-auto leading-relaxed mb-4">
                  {selectedWorkModeId === 'president' ? character.tagline || character.personality : selectedWorkMode.description}
                </p>

                {selectedWorkModeId === 'president' && <>
                <div className="flex flex-wrap items-center justify-center gap-1.5 max-w-lg mx-auto mb-6">
                  {userProfile.userName && (
                    <span className="text-[11px] px-2.5 py-1 rounded-full bg-purple-50 text-purple-700 border border-purple-200 font-semibold">
                      あなたの登録名: {userProfile.userName}
                    </span>
                  )}
                </div>

                </>}

                {/* Greeting Speech Bubble */}
                <div className="p-3.5 rounded-xl bg-purple-50/60 border border-purple-200 text-left max-w-xl mx-auto shadow-2xs">
                  <div className="text-xs font-semibold text-purple-800 mb-1 flex items-center gap-1">
                    <Sparkles className="w-3.5 h-3.5 text-purple-600" />
                    <span>{selectedWorkModeId === 'president' ? character.name : selectedWorkMode.name} からのメッセージ</span>
                  </div>
                  <p className="text-sm text-slate-800 leading-relaxed">
                    {selectedWorkModeId === 'president' ? character.greetingMessage || 'こんにちは！今日もよろしくお願いします。何でも話してくださいね。' : selectedWorkMode.description}
                  </p>
                </div>
              </div>

              {/* Suggested conversation starters */}
              {character.suggestedTopics && character.suggestedTopics.length > 0 && (
                <div className="space-y-2">
                  <div className="text-xs font-bold text-slate-500 uppercase tracking-wider text-center">
                    話しかけるきっかけ・おすすめの指示
                  </div>
                  <div className="flex flex-wrap items-center justify-center gap-2">
                    {character.suggestedTopics.map((topic, i) => (
                      <button
                        key={i}
                        type="button"
                        onClick={() => onSendMessage(topic, selectedWorkModeId)}
                        className="px-3.5 py-2 rounded-xl text-xs font-medium bg-white hover:bg-purple-50 text-slate-700 hover:text-purple-700 border border-slate-200 hover:border-purple-200 shadow-2xs transition-all cursor-pointer text-left"
                      >
                        💬 {topic}
                      </button>
                    ))}
                  </div>
                </div>
              )}
            </div>
          )}

          {/* Messages Loop */}
          {messages.map((msg, index) => {
            const isUser = msg.role === 'user';
            return (
              <div
                key={msg.id || index}
                className={`flex gap-3 ${isUser ? 'justify-end' : 'justify-start'} animate-in fade-in duration-200`}
              >
                {!isUser && (
                  <div
                    className="w-9 h-9 rounded-xl bg-purple-600 flex items-center justify-center text-lg text-white shadow-sm shrink-0 mt-1"
                  >
                    {selectedWorkModeId === 'president' ? character.avatarEmoji || '🤖' : selectedWorkMode.avatarEmoji}
                  </div>
                )}

                <div className={`max-w-[88%] sm:max-w-[78%] group relative`}>
                  <div
                    className={`p-3.5 rounded-xl shadow-2xs ${
                      isUser
                        ? 'bg-purple-600 text-white rounded-tr-xs'
                        : 'bg-white border border-slate-200 text-slate-900 rounded-tl-xs'
                    }`}
                  >
                    {isUser ? (
                      <>
                        <MessageAttachmentsList attachments={msg.attachments} />
                        <p className="text-sm md:text-[15px] whitespace-pre-wrap leading-relaxed">{msg.content}</p>
                      </>
                    ) : (
                      <ChatMessageContent
                        content={msg.content}
                        onOpenPlanProposal={onOpenPlanProposal}
                      />
                    )}
                  </div>

                  {!isUser && msg.modelLabel && (
                    <p className="mt-1 pl-1 text-[10px] text-slate-400">使用モデル: {msg.modelLabel}</p>
                  )}

                  {/* Actions under bubble */}
                  {!isUser && (
                    <div className="flex items-center gap-2 mt-1.5 pl-1 opacity-0 group-hover:opacity-100 transition-opacity">
                      <button
                        type="button"
                        onClick={() => handleCopy(msg.content, msg.id)}
                        className="text-[11px] text-slate-500 hover:text-slate-800 flex items-center gap-1 cursor-pointer"
                      >
                        {copiedId === msg.id ? (
                          <>
                            <Check className="w-3 h-3 text-emerald-600" />
                            <span className="text-emerald-600 font-semibold">コピー済み</span>
                          </>
                        ) : (
                          <>
                            <Copy className="w-3 h-3" />
                            <span>コピー</span>
                          </>
                        )}
                      </button>
                      <button
                        type="button"
                        onClick={() => speakText(msg.content)}
                        className="text-[11px] text-slate-500 hover:text-slate-800 flex items-center gap-1 cursor-pointer"
                      >
                        <Volume2 className="w-3 h-3" />
                        <span>読み上げ</span>
                      </button>
                    </div>
                  )}
                </div>
              </div>
            );
          })}

          {/* Streaming Typing Indicator */}
          {isStreaming && (
            <div className="flex items-center gap-3 animate-in fade-in">
              <div
                className="w-9 h-9 rounded-xl bg-purple-600 flex items-center justify-center text-lg text-white shadow-sm shrink-0"
              >
                {character.avatarEmoji || '🤖'}
              </div>
              <div className="px-4 py-3 rounded-2xl bg-white border border-slate-200 flex items-center gap-1.5 shadow-sm">
                <span className="w-2 h-2 rounded-full bg-purple-600 animate-bounce" style={{ animationDelay: '0ms' }} />
                <span className="w-2 h-2 rounded-full bg-purple-600 animate-bounce" style={{ animationDelay: '150ms' }} />
                <span className="w-2 h-2 rounded-full bg-purple-600 animate-bounce" style={{ animationDelay: '300ms' }} />
                <span className="text-xs text-slate-500 ml-1.5 font-medium">{character.name} が思考中…</span>
              </div>
            </div>
          )}

          <div ref={messagesEndRef} />
        </div>
      </div>

      {/* Input Box Bottom Bar */}
      <div className="border-t border-slate-200 bg-white p-2.5 sm:p-3">
        <div className="max-w-4xl mx-auto space-y-2">
          {/* Quick AI President Action Chips */}
          <div className="flex items-center gap-1.5 overflow-x-auto pb-1 text-[11px] no-scrollbar">
            <span className="text-slate-500 shrink-0 font-semibold">クイック指示:</span>
            <button
              type="button"
              onClick={() =>
                setInputText(
                  '次の経営目標を達成するためのプロジェクト概要と具体的タスク一覧（目的、優先度、完了条件、担当案）を計画立案してください：\n「新規顧客獲得のためのプロモーション施策」'
                )
              }
              className="px-2.5 py-1 rounded-xl bg-purple-50 hover:bg-purple-100 text-purple-700 border border-purple-200 shrink-0 transition-colors cursor-pointer font-medium"
            >
              ⚡ 目標のタスク分解を依頼
            </button>
            <button
              type="button"
              onClick={() =>
                setInputText(
                  '現在のプロジェクト状況を踏まえ、今週最優先で着手すべきタスクとその理由を教えてください。'
                )
              }
              className="px-2.5 py-1 rounded-xl bg-slate-50 hover:bg-slate-100 text-slate-700 border border-slate-200 shrink-0 transition-colors cursor-pointer font-medium"
            >
              📊 今週の優先タスク確認
            </button>
            <button
              type="button"
              onClick={() =>
                setInputText(
                  '開発エージェントや各専門AIに割り当てるべき開発要件の定義をサポートしてください。'
                )
              }
              className="px-2.5 py-1 rounded-xl bg-slate-50 hover:bg-slate-100 text-slate-700 border border-slate-200 shrink-0 transition-colors cursor-pointer font-medium"
            >
              ⚙️ 開発タスクの切り出し相談
            </button>
          </div>

          {isListening && (
            <div className="mb-2 flex items-center justify-between gap-2 rounded-xl border border-rose-200 bg-rose-50 px-3 py-1.5 text-xs font-semibold text-rose-700">
              <div className="flex items-center gap-2 min-w-0">
                <span className="w-2 h-2 rounded-full bg-rose-500 animate-ping shrink-0" />
                <span className="truncate">
                  音声入力中（{formatVoiceElapsed(elapsedSeconds)}）… 途中の一時停止もそのまま続けられます
                </span>
              </div>
              <button
                type="button"
                onClick={() => stopListening()}
                className="text-[11px] font-bold text-rose-700 hover:text-rose-900 underline cursor-pointer shrink-0"
              >
                停止
              </button>
            </div>
          )}

          {voiceError && (
            <div role="alert" className="mb-2 flex items-center justify-between gap-2 rounded-xl border border-amber-200 bg-amber-50 px-3 py-1.5 text-xs text-amber-800">
              <span>{voiceError}</span>
              <button
                type="button"
                onClick={() => setVoiceError(null)}
                className="text-amber-600 hover:text-amber-900 p-0.5 cursor-pointer"
                aria-label="閉じる"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          )}

          {attachmentError && (
            <div role="alert" className="mb-2 flex items-center justify-between gap-2 rounded-xl border border-rose-200 bg-rose-50 px-3 py-1.5 text-xs text-rose-700">
              <span>{attachmentError}</span>
              <button
                type="button"
                onClick={() => setAttachmentError(null)}
                className="text-rose-500 hover:text-rose-800 p-0.5 cursor-pointer"
                aria-label="閉じる"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          )}

          <PendingAttachmentsBar
            attachments={pendingAttachments}
            onRemove={(id) => {
              setPendingAttachments((prev) => prev.filter((item) => item.id !== id));
              setAttachmentError(null);
            }}
            disabled={isStreaming}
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

          <form onSubmit={handleSubmit} className="relative flex items-end gap-2 bg-white rounded-2xl border border-slate-200 focus-within:border-purple-500 focus-within:ring-2 focus-within:ring-purple-500/20 transition-all p-1.5 shadow-2xs">
            <textarea
              ref={textareaRef}
              rows={1}
              value={inputText}
              onChange={handleTextareaChange}
              onKeyDown={handleKeyDown}
              onPaste={handlePaste}
              placeholder={speechSupported ? `${selectedWorkMode.name} に指示・相談を入力（添付・画像貼付・音声入力も可能）...` : `${selectedWorkMode.name} に指示・相談を入力（ファイルの添付・ドラッグも可能）...`}
              disabled={isStreaming}
              className="w-full resize-none bg-transparent px-3 py-2 text-sm md:text-[15px] text-slate-900 placeholder-slate-400 focus:outline-none min-h-[44px] max-h-[180px] leading-relaxed disabled:opacity-50"
            />

            <div className="flex items-center gap-1 shrink-0 pb-1 pr-1">
              {/* File Attachment button */}
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                disabled={isStreaming || isPreparingFiles || pendingAttachments.length >= MAX_CHAT_ATTACHMENTS}
                title={`ファイルを添付（画像・PDF・Word・Excel・CSV等 / 最大${MAX_CHAT_ATTACHMENTS}件）`}
                aria-label="ファイルを添付"
                className={`p-2 rounded-xl transition-all cursor-pointer disabled:opacity-40 ${
                  pendingAttachments.length > 0
                    ? 'bg-purple-50 text-purple-700 border border-purple-200'
                    : 'text-slate-400 hover:text-purple-700 hover:bg-purple-50'
                }`}
              >
                <Paperclip className="w-4 h-4" />
              </button>

              {/* Mic Speech Recognition button */}
              <button
                type="button"
                onClick={toggleListening}
                disabled={isStreaming}
                title={isListening ? '音声入力を停止' : '音声で入力'}
                aria-label={isListening ? '音声入力を停止' : '音声で入力'}
                className={`p-2 rounded-xl transition-all cursor-pointer disabled:opacity-40 ${
                  isListening
                    ? 'bg-rose-50 text-rose-600 border border-rose-200 animate-pulse'
                    : 'text-slate-400 hover:text-purple-700 hover:bg-purple-50'
                }`}
              >
                {isListening ? <MicOff className="w-4 h-4" /> : <Mic className="w-4 h-4" />}
              </button>

              {/* Stop Streaming or Send button */}
              {isStreaming ? (
                <button
                  type="button"
                  onClick={onStopStreaming}
                  title="生成を中断"
                  className="p-2.5 rounded-xl bg-rose-600 hover:bg-rose-700 text-white font-bold transition-all shadow-sm cursor-pointer"
                >
                  <Square className="w-4 h-4 fill-white" />
                </button>
              ) : (
                <button
                  type="submit"
                  disabled={(!inputText.trim() && pendingAttachments.length === 0) || isPreparingFiles}
                  title="送信"
                  className={`p-2.5 rounded-xl font-bold transition-all shadow-sm cursor-pointer ${
                    (inputText.trim() || pendingAttachments.length > 0) && !isPreparingFiles
                      ? 'bg-purple-600 hover:bg-purple-700 text-white shadow-purple-600/20'
                      : 'bg-slate-100 text-slate-400 cursor-not-allowed shadow-none'
                  }`}
                >
                  <Send className="w-4 h-4" />
                </button>
              )}
            </div>
          </form>
          <p className="text-[10px] text-slate-400 px-1">
            対応形式: 画像・PDF・Word・Excel・PowerPoint・CSV・テキスト（1回最大{MAX_CHAT_ATTACHMENTS}件）。長期保存する資料はナレッジ管理をご活用ください。
          </p>
        </div>
      </div>
    </div>
  );
};
