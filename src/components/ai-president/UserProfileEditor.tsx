import React, { useEffect, useState } from 'react';
import {
  UserCheck,
  Save,
  Check,
  Brain,
  Sparkles,
  BookOpen,
  Heart,
  Target,
  Briefcase,
  Building2,
  Mail,
  Globe,
  MapPin,
  Phone,
  Calendar,
  UserRound,
  ChevronDown,
  X,
} from 'lucide-react';
import { OwnerCompanyProfile, UserProfile } from '../../types';
import { getSupabase } from '../../lib/supabaseClient';
import { loadUserProfile } from '../../utils/storage';

export const DEFAULT_OWNER_COMPANY_PROFILE: OwnerCompanyProfile = {
  companyName: '有限会社MST',
  representativeName: '大橋真人',
  postalCode: '〒503-0981',
  address: '岐阜県大垣市桧町127番地',
  phone: '',
  websiteUrl: 'https://corp.mstcorp.info',
  businessSummary: '中小企業の経営課題整理・業務システム構築・AI自動化・介護保険外事業開業支援',
  senderName: '有限会社MST｜経営・業務改善支援',
  senderEmail: 'contact@mstcorp.info',
  replyToEmail: 'contact@mstcorp.info',
  bookingUrl: 'https://timerex.net/s/mstcorp/c3dd3eea',
};

export function loadOwnerCompanyProfile(): OwnerCompanyProfile {
  try {
    const profile = loadUserProfile();
    return {
      ...DEFAULT_OWNER_COMPANY_PROFILE,
      ...(profile.companyProfile || {}),
    };
  } catch {
    return { ...DEFAULT_OWNER_COMPANY_PROFILE };
  }
}

interface UserProfileEditorProps {
  userProfile: UserProfile;
  onSaveProfile: (profile: UserProfile) => void;
  initialTab?: 'company' | 'personal';
}

export const UserProfileEditor: React.FC<UserProfileEditorProps> = ({
  userProfile,
  onSaveProfile,
  initialTab = 'company',
}) => {
  const [activeTab, setActiveTab] = useState<'company' | 'personal'>(initialTab);
  const [formData, setFormData] = useState<UserProfile>({ ...userProfile });
  const [companyData, setCompanyData] = useState<OwnerCompanyProfile>({
    ...DEFAULT_OWNER_COMPANY_PROFILE,
    ...(userProfile.companyProfile || {}),
  });
  const [saving, setSaving] = useState(false);
  const [saveNotice, setSaveNotice] = useState<string | null>(null);
  const [saveWarning, setSaveWarning] = useState<string | null>(null);
  const [showAdvancedFields, setShowAdvancedFields] = useState(false);

  useEffect(() => {
    setActiveTab(initialTab);
    setShowAdvancedFields(false);
  }, [initialTab]);

  useEffect(() => {
    setFormData({ ...userProfile });
    setCompanyData((prev) => ({
      ...DEFAULT_OWNER_COMPANY_PROFILE,
      ...prev,
      ...(userProfile.companyProfile || {}),
    }));
  }, [userProfile]);

  useEffect(() => {
    let cancelled = false;
    const loadRemoteCompanySettings = async () => {
      const db = getSupabase();
      if (!db) return;
      try {
        const { data: userData } = await db.auth.getUser();
        const ownerId = userData?.user?.id;
        if (!ownerId || cancelled) return;

        const [emailSettingsRes, salesSettingsRes] = await Promise.all([
          db
            .from('email_send_settings')
            .select('sender_name, sender_email, reply_to_email')
            .eq('owner_id', ownerId)
            .maybeSingle(),
          db
            .from('sales_workspace_settings')
            .select('booking_page_url')
            .eq('owner_id', ownerId)
            .maybeSingle(),
        ]);

        if (cancelled) return;
        setCompanyData((prev) => ({
          ...prev,
          senderName: emailSettingsRes.data?.sender_name?.trim() || prev.senderName,
          senderEmail: emailSettingsRes.data?.sender_email?.trim() || prev.senderEmail,
          replyToEmail: emailSettingsRes.data?.reply_to_email?.trim() || prev.replyToEmail,
          bookingUrl: salesSettingsRes.data?.booking_page_url?.trim() || prev.bookingUrl,
        }));
      } catch {
        // Keep local defaults when remote settings tables are unavailable
      }
    };
    void loadRemoteCompanySettings();
    return () => {
      cancelled = true;
    };
  }, []);

  const handleSave = async () => {
    setSaving(true);
    setSaveWarning(null);

    const normalizedCompany: OwnerCompanyProfile = {
      companyName: companyData.companyName.trim() || DEFAULT_OWNER_COMPANY_PROFILE.companyName,
      representativeName: companyData.representativeName.trim() || DEFAULT_OWNER_COMPANY_PROFILE.representativeName,
      postalCode: companyData.postalCode.trim(),
      address: companyData.address.trim(),
      phone: companyData.phone.trim(),
      websiteUrl: companyData.websiteUrl.trim(),
      businessSummary: companyData.businessSummary.trim(),
      senderName: companyData.senderName.trim() || DEFAULT_OWNER_COMPANY_PROFILE.senderName,
      senderEmail: companyData.senderEmail.trim() || DEFAULT_OWNER_COMPANY_PROFILE.senderEmail,
      replyToEmail: companyData.replyToEmail.trim() || companyData.senderEmail.trim() || DEFAULT_OWNER_COMPANY_PROFILE.replyToEmail,
      bookingUrl: companyData.bookingUrl.trim(),
    };

    const nextProfile: UserProfile = {
      ...formData,
      companyProfile: normalizedCompany,
    };

    try {
      const db = getSupabase();
      if (db) {
        const { data: userData } = await db.auth.getUser();
        const ownerId = userData?.user?.id;
        if (ownerId) {
          const nowIso = new Date().toISOString();
          const [emailRes, salesRes] = await Promise.all([
            db.from('email_send_settings').upsert(
              {
                owner_id: ownerId,
                sender_name: normalizedCompany.senderName,
                sender_email: normalizedCompany.senderEmail,
                reply_to_email: normalizedCompany.replyToEmail,
                updated_at: nowIso,
              },
              { onConflict: 'owner_id' }
            ),
            normalizedCompany.bookingUrl
              ? db.from('sales_workspace_settings').upsert(
                  {
                    owner_id: ownerId,
                    booking_page_url: normalizedCompany.bookingUrl,
                    updated_at: nowIso,
                  },
                  { onConflict: 'owner_id' }
                )
              : Promise.resolve({ error: null }),
          ]);

          if (emailRes.error || salesRes.error) {
            setSaveWarning('企業情報自体は保存されましたが、一部の配信設定同期に失敗しました。');
          }
        }
      }

      onSaveProfile(nextProfile);
      setSaveNotice(
        activeTab === 'company'
          ? 'オーナー企業情報・差出人設定を保存しました！'
          : '作成者の個人プロフィール（AI記憶）を保存しました！'
      );
      window.setTimeout(() => setSaveNotice(null), 2500);
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="max-w-4xl mx-auto px-4 py-6 space-y-5 text-slate-900">
      {/* Header Banner */}
      <div className="p-6 rounded-2xl bg-white border border-slate-200 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4 shadow-xs">
        <div className="flex items-center gap-3.5">
          <div className="w-12 h-12 rounded-xl bg-purple-100 border border-purple-200 flex items-center justify-center text-purple-700 shadow-2xs">
            {activeTab === 'company' ? <Building2 className="w-6 h-6" /> : <UserCheck className="w-6 h-6" />}
          </div>
          <div>
            <h1 className="text-lg font-extrabold text-slate-900">
              {activeTab === 'company' ? 'オーナー企業情報設定' : 'あなた（作成者）の個人プロファイル'}
            </h1>
            <p className="text-xs text-slate-500 mt-0.5">
              {activeTab === 'company'
                ? '自社名・代表者・所在地・メール差出人情報・面談予約URLなど、OS全体のオーナー企業情報を管理します。'
                : 'AI社長や各専門AIがあなたの呼び名・仕事・目標・価値観を記憶して提案に反映します。'}
            </p>
          </div>
        </div>

        <button
          type="button"
          onClick={() => void handleSave()}
          disabled={saving}
          className="flex items-center gap-1.5 px-5 py-2.5 rounded-xl bg-purple-600 hover:bg-purple-700 disabled:opacity-60 text-white text-xs font-bold transition-all shadow-xs cursor-pointer shrink-0"
        >
          <Save className="w-3.5 h-3.5" />
          <span>{saving ? '保存中...' : activeTab === 'company' ? '企業情報を保存' : '個人プロファイルを保存'}</span>
        </button>
      </div>

      {/* Mode Switcher Tabs */}
      <div className="flex items-center gap-2 bg-white p-1.5 rounded-2xl border border-slate-200 shadow-2xs">
        <button
          type="button"
          onClick={() => setActiveTab('company')}
          className={`flex-1 flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl text-xs font-bold transition-all cursor-pointer ${
            activeTab === 'company'
              ? 'bg-purple-600 text-white shadow-xs'
              : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900'
          }`}
        >
          <Building2 className="w-4 h-4" />
          <span>オーナー企業情報（法人・差出人）</span>
        </button>
        <button
          type="button"
          onClick={() => setActiveTab('personal')}
          className={`flex-1 flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl text-xs font-bold transition-all cursor-pointer ${
            activeTab === 'personal'
              ? 'bg-purple-600 text-white shadow-xs'
              : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900'
          }`}
        >
          <UserRound className="w-4 h-4" />
          <span>個人プロファイル（AI記憶メモ）</span>
        </button>
      </div>

      {saveNotice && (
        <div className="p-3 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-700 text-xs flex items-center justify-between gap-2">
          <span className="flex items-center gap-2">
            <Check className="w-4 h-4 text-emerald-600 shrink-0" />
            <span>{saveNotice}</span>
          </span>
          <button type="button" onClick={() => setSaveNotice(null)} aria-label="通知を閉じる" className="p-1 text-emerald-500 hover:text-emerald-800 cursor-pointer">
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}
      {saveWarning && (
        <div className="p-3 rounded-xl bg-amber-50 border border-amber-200 text-amber-800 text-xs flex items-center justify-between gap-2">
          <span>{saveWarning}</span>
          <button type="button" onClick={() => setSaveWarning(null)} aria-label="警告を閉じる" className="p-1 text-amber-500 hover:text-amber-800 cursor-pointer">
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {activeTab === 'company' ? (
        <div className="space-y-4">
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div className="p-5 rounded-2xl bg-white border border-slate-200 shadow-xs space-y-2">
              <label className="flex items-center gap-2 text-purple-700 text-xs font-bold uppercase tracking-wider">
                <Building2 className="w-4 h-4" />
                <span>法人名・屋号 *</span>
              </label>
              <input
                type="text"
                value={companyData.companyName}
                onChange={(e) => setCompanyData({ ...companyData, companyName: e.target.value })}
                placeholder="例: 有限会社MST"
                className="w-full rounded-xl bg-white border border-slate-200 px-3 py-2.5 text-sm text-slate-900 focus:outline-none focus:border-purple-500 focus:ring-1 focus:ring-purple-500 shadow-2xs"
              />
            </div>

            <div className="p-5 rounded-2xl bg-white border border-slate-200 shadow-xs space-y-2">
              <label className="flex items-center gap-2 text-purple-700 text-xs font-bold uppercase tracking-wider">
                <UserCheck className="w-4 h-4" />
                <span>代表者名・担当者名 *</span>
              </label>
              <input
                type="text"
                value={companyData.representativeName}
                onChange={(e) => setCompanyData({ ...companyData, representativeName: e.target.value })}
                placeholder="例: 大橋真人"
                className="w-full rounded-xl bg-white border border-slate-200 px-3 py-2.5 text-sm text-slate-900 focus:outline-none focus:border-purple-500 focus:ring-1 focus:ring-purple-500 shadow-2xs"
              />
            </div>

            <div className="p-5 rounded-2xl bg-white border border-slate-200 shadow-xs md:col-span-2 space-y-2">
              <label className="flex items-center gap-2 text-purple-700 text-xs font-bold uppercase tracking-wider">
                <Mail className="w-4 h-4" />
                <span>メール送信差出人（From） *</span>
              </label>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                <input
                  type="text"
                  value={companyData.senderName}
                  onChange={(e) => setCompanyData({ ...companyData, senderName: e.target.value })}
                  placeholder="有限会社MST｜経営・業務改善支援"
                  className="w-full rounded-xl bg-white border border-slate-200 px-3 py-2.5 text-sm text-slate-900 focus:outline-none focus:border-purple-500 shadow-2xs"
                />
                <input
                  type="email"
                  value={companyData.senderEmail}
                  onChange={(e) => setCompanyData({ ...companyData, senderEmail: e.target.value })}
                  placeholder="送信元: contact@mstcorp.info"
                  className="w-full rounded-xl bg-white border border-slate-200 px-3 py-2.5 text-sm text-slate-900 focus:outline-none focus:border-purple-500 shadow-2xs"
                />
              </div>
            </div>
          </div>

          <button
            type="button"
            onClick={() => setShowAdvancedFields((prev) => !prev)}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-700 cursor-pointer transition-colors"
          >
            <ChevronDown className={`w-3.5 h-3.5 text-slate-500 transition-transform ${showAdvancedFields ? 'rotate-180' : ''}`} />
            <span>{showAdvancedFields ? '詳細設定を閉じる' : '詳細設定を開く（所在地・電話・URL・返信先・事業概要）'}</span>
          </button>

          {showAdvancedFields && (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div className="p-5 rounded-2xl bg-white border border-slate-200 shadow-xs space-y-2">
                <label className="flex items-center gap-2 text-purple-700 text-xs font-bold uppercase tracking-wider">
                  <MapPin className="w-4 h-4" />
                  <span>郵便番号・所在地</span>
                </label>
                <div className="grid grid-cols-3 gap-2">
                  <input
                    type="text"
                    value={companyData.postalCode}
                    onChange={(e) => setCompanyData({ ...companyData, postalCode: e.target.value })}
                    placeholder="〒503-0981"
                    className="col-span-1 rounded-xl bg-white border border-slate-200 px-3 py-2.5 text-sm text-slate-900 focus:outline-none focus:border-purple-500 shadow-2xs"
                  />
                  <input
                    type="text"
                    value={companyData.address}
                    onChange={(e) => setCompanyData({ ...companyData, address: e.target.value })}
                    placeholder="岐阜県大垣市桧町127番地"
                    className="col-span-2 rounded-xl bg-white border border-slate-200 px-3 py-2.5 text-sm text-slate-900 focus:outline-none focus:border-purple-500 shadow-2xs"
                  />
                </div>
              </div>

              <div className="p-5 rounded-2xl bg-white border border-slate-200 shadow-xs space-y-2">
                <label className="flex items-center gap-2 text-purple-700 text-xs font-bold uppercase tracking-wider">
                  <Phone className="w-4 h-4" />
                  <span>代表電話番号・公式サイトURL</span>
                </label>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  <input
                    type="text"
                    value={companyData.phone}
                    onChange={(e) => setCompanyData({ ...companyData, phone: e.target.value })}
                    placeholder="例: 0584-XX-XXXX"
                    className="rounded-xl bg-white border border-slate-200 px-3 py-2.5 text-sm text-slate-900 focus:outline-none focus:border-purple-500 shadow-2xs"
                  />
                  <input
                    type="url"
                    value={companyData.websiteUrl}
                    onChange={(e) => setCompanyData({ ...companyData, websiteUrl: e.target.value })}
                    placeholder="https://corp.mstcorp.info"
                    className="rounded-xl bg-white border border-slate-200 px-3 py-2.5 text-sm text-slate-900 focus:outline-none focus:border-purple-500 shadow-2xs"
                  />
                </div>
              </div>

              <div className="p-5 rounded-2xl bg-white border border-slate-200 shadow-xs space-y-2">
                <label className="flex items-center gap-2 text-purple-700 text-xs font-bold uppercase tracking-wider">
                  <Mail className="w-4 h-4" />
                  <span>メール返信先（Reply-To）</span>
                </label>
                <input
                  type="email"
                  value={companyData.replyToEmail}
                  onChange={(e) => setCompanyData({ ...companyData, replyToEmail: e.target.value })}
                  placeholder="返信先: contact@mstcorp.info"
                  className="w-full rounded-xl bg-white border border-slate-200 px-3 py-2.5 text-sm text-slate-900 focus:outline-none focus:border-purple-500 shadow-2xs"
                />
              </div>

              <div className="p-5 rounded-2xl bg-white border border-slate-200 shadow-xs space-y-2">
                <label className="flex items-center gap-2 text-purple-700 text-xs font-bold uppercase tracking-wider">
                  <Calendar className="w-4 h-4" />
                  <span>オンライン面談予約URL</span>
                </label>
                <input
                  type="url"
                  value={companyData.bookingUrl}
                  onChange={(e) => setCompanyData({ ...companyData, bookingUrl: e.target.value })}
                  placeholder="https://timerex.net/s/mstcorp/..."
                  className="w-full rounded-xl bg-white border border-slate-200 px-3 py-2.5 text-sm text-slate-900 focus:outline-none focus:border-purple-500 shadow-2xs"
                />
              </div>

              <div className="p-5 rounded-2xl bg-white border border-slate-200 shadow-xs md:col-span-2 space-y-2">
                <label className="flex items-center gap-2 text-purple-700 text-xs font-bold uppercase tracking-wider">
                  <Globe className="w-4 h-4" />
                  <span>事業内容・提供価値サマリー</span>
                </label>
                <textarea
                  rows={3}
                  value={companyData.businessSummary}
                  onChange={(e) => setCompanyData({ ...companyData, businessSummary: e.target.value })}
                  placeholder="例: 中小企業の経営課題整理・業務システム構築・AI自動化・介護保険外事業開業支援"
                  className="w-full rounded-xl bg-white border border-slate-200 p-3 text-sm text-slate-900 focus:outline-none focus:border-purple-500 shadow-2xs"
                />
              </div>
            </div>
          )}
        </div>
      ) : (
        <div className="space-y-4">
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {/* Name / Nickname */}
            <div className="p-5 rounded-2xl bg-white border border-slate-200 shadow-xs space-y-2">
              <div className="flex items-center gap-2 text-purple-700 text-xs font-bold uppercase tracking-wider">
                <Sparkles className="w-4 h-4" />
                <span>AIからの呼ばれ方・ニックネーム *</span>
              </div>
              <input
                type="text"
                value={formData.userName}
                onChange={(e) => setFormData({ ...formData, userName: e.target.value })}
                placeholder="例: まさと, まーくん, ボス, 先輩"
                className="w-full rounded-xl bg-white border border-slate-200 px-3 py-2.5 text-sm text-slate-900 focus:outline-none focus:border-purple-500 focus:ring-1 focus:ring-purple-500 shadow-2xs"
              />
            </div>

            {/* Occupation / Background */}
            <div className="p-5 rounded-2xl bg-white border border-slate-200 shadow-xs space-y-2">
              <div className="flex items-center gap-2 text-purple-700 text-xs font-bold uppercase tracking-wider">
                <Briefcase className="w-4 h-4" />
                <span>お仕事・主な活動</span>
              </div>
              <input
                type="text"
                value={formData.userOccupation}
                onChange={(e) => setFormData({ ...formData, userOccupation: e.target.value })}
                placeholder="例: 経営企画, 代表, 業務システム構築"
                className="w-full rounded-xl bg-white border border-slate-200 px-3 py-2.5 text-sm text-slate-900 focus:outline-none focus:border-purple-500 focus:ring-1 focus:ring-purple-500 shadow-2xs"
              />
            </div>
          </div>

          <button
            type="button"
            onClick={() => setShowAdvancedFields((prev) => !prev)}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-700 cursor-pointer transition-colors"
          >
            <ChevronDown className={`w-3.5 h-3.5 text-slate-500 transition-transform ${showAdvancedFields ? 'rotate-180' : ''}`} />
            <span>{showAdvancedFields ? '詳細設定を閉じる' : '詳細設定を開く（目標・趣味・価値観・AI記憶メモ）'}</span>
          </button>

          {showAdvancedFields && (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {/* Goals */}
              <div className="p-5 rounded-2xl bg-white border border-slate-200 shadow-xs space-y-2">
                <div className="flex items-center gap-2 text-purple-700 text-xs font-bold uppercase tracking-wider">
                  <Target className="w-4 h-4" />
                  <span>現在の目標・挑戦していること</span>
                </div>
                <textarea
                  rows={2}
                  value={formData.userGoals}
                  onChange={(e) => setFormData({ ...formData, userGoals: e.target.value })}
                  placeholder="例: 年内に個人アプリをリリースする"
                  className="w-full rounded-xl bg-white border border-slate-200 p-2.5 text-sm text-slate-900 focus:outline-none focus:border-purple-500 focus:ring-1 focus:ring-purple-500 shadow-2xs"
                />
              </div>

              {/* Hobbies / Interests */}
              <div className="p-5 rounded-2xl bg-white border border-slate-200 shadow-xs space-y-2">
                <div className="flex items-center gap-2 text-purple-700 text-xs font-bold uppercase tracking-wider">
                  <Heart className="w-4 h-4" />
                  <span>趣味・好きなこと・関心</span>
                </div>
                <textarea
                  rows={2}
                  value={formData.userHobbies}
                  onChange={(e) => setFormData({ ...formData, userHobbies: e.target.value })}
                  placeholder="例: サウナ, コーヒーの自家焙煎"
                  className="w-full rounded-xl bg-white border border-slate-200 p-2.5 text-sm text-slate-900 focus:outline-none focus:border-purple-500 focus:ring-1 focus:ring-purple-500 shadow-2xs"
                />
              </div>

              {/* Core Values */}
              <div className="p-5 rounded-2xl bg-white border border-slate-200 shadow-xs md:col-span-2 space-y-2">
                <div className="flex items-center gap-2 text-purple-700 text-xs font-bold uppercase tracking-wider">
                  <BookOpen className="w-4 h-4" />
                  <span>大切にしている価値観・ポリシー</span>
                </div>
                <input
                  type="text"
                  value={formData.userValues}
                  onChange={(e) => setFormData({ ...formData, userValues: e.target.value })}
                  placeholder="例: 効率よりもワクワク感を重視 / 誠実なコミュニケーション"
                  className="w-full rounded-xl bg-white border border-slate-200 px-3 py-2.5 text-sm text-slate-900 focus:outline-none focus:border-purple-500 focus:ring-1 focus:ring-purple-500 shadow-2xs"
                />
              </div>

              {/* AI Long-term Notes / Memories */}
              <div className="p-5 rounded-2xl bg-white border border-slate-200 shadow-xs md:col-span-2 space-y-3">
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-2 text-purple-700 text-xs font-bold uppercase tracking-wider">
                    <Brain className="w-4 h-4" />
                    <span>AIが蓄積したパーソナル記憶メモ (長期的記憶)</span>
                  </div>
                  <span className="text-[11px] text-slate-400">対話画面の「記憶を更新」からも自動蓄積されます</span>
                </div>

                <textarea
                  rows={5}
                  value={formData.userNotes}
                  onChange={(e) => setFormData({ ...formData, userNotes: e.target.value })}
                  placeholder={`・朝が苦手で夜型になりがち\n・猫が好きで白猫を飼っている`}
                  className="w-full rounded-xl bg-white border border-slate-200 p-3 text-xs md:text-sm text-slate-900 focus:outline-none focus:border-purple-500 focus:ring-1 focus:ring-purple-500 font-mono leading-relaxed shadow-2xs"
                />
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
};
