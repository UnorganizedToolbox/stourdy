'use client'

import { useState, useEffect, useTransition, Suspense } from 'react';
import { useSearchParams, useRouter } from 'next/navigation';
import { cn } from '@/lib/utils';
import ProceduralAvatar from '../components/ProceduralAvatar';
import { createClient } from '@/utils/supabase/client';
import { linkGoogleAccount, saveProfileSettings } from './actions';
import { KYOTSU_TEST_TITLE, KYOTSU_MATH_DATE } from '@/lib/kyotsu';
import AiSettingsPanel from './AiSettingsPanel';
import { setTheme } from '../../actions/theme';
import { ACHIEVEMENTS_DICT } from "@/lib/gamification/achievements";
import PomodoroSoundSettings from './PomodoroSoundSettings';
import PasswordChangeForm from './PasswordChangeForm';
import { GRADE_LEVEL_OPTIONS, type GradeLevel } from '@/lib/subjects';
import { resolveEffectiveRules, resolveEffectivePinnedTheme, type RuleKey } from '@/lib/rules';
import { Lock, Settings2, User, Gamepad2, Palette, CreditCard, Sparkles, AlertTriangle, Cloud } from 'lucide-react';

type Tab = 'general' | 'profile' | 'gamification' | 'theme' | 'billing' | 'ai' | 'sync';

function SettingsContent() {
  const searchParams = useSearchParams();
  const router = useRouter();
  
  const initialTab = (searchParams.get('tab') as Tab) || 'general';
  const [activeTab, setActiveTab] = useState<Tab>(initialTab);
  const [currentTheme, setCurrentTheme] = useState("theme-glass");
  useEffect(() => {
    const match = document.body.className.match(/theme-\w+/);
    if (match) setCurrentTheme(match[0]);
  }, []);
    const supabase = createClient();
  const [avatarSeed, setAvatarSeed] = useState('LearnFlowUser123');
  const [pendingAvatar, setPendingAvatar] = useState<string | null>(null);
  const [savedAvatars, setSavedAvatars] = useState<string[]>(['LearnFlowUser123']);
  const [userId, setUserId] = useState<string | null>(null);
  const [unlockedTitles, setUnlockedTitles] = useState<any[]>([]);
  const [name, setName] = useState('Student');
  const [nicknameLocked, setNicknameLocked] = useState(false);
  const [targetTitle, setTargetTitle] = useState('');
  const [targetDate, setTargetDate] = useState('');
  const [goalAccuracy, setGoalAccuracy] = useState('');
  const [goalWeeklyHours, setGoalWeeklyHours] = useState('');
  const [gradeLevel, setGradeLevel] = useState<GradeLevel | ''>('');
  const [isSaving, setIsSaving] = useState(false);
  const [saveMessage, setSaveMessage] = useState('');
  const [isLinkingGoogle, startGoogleLinkTransition] = useTransition();
  const [googleLinkError, setGoogleLinkError] = useState<string | null>(null);
  const [avatarSaveError, setAvatarSaveError] = useState<string | null>(null);
  const [googleLinked, setGoogleLinked] = useState(false);
  const [effectiveRules, setEffectiveRules] = useState<Record<RuleKey, boolean>>({} as Record<RuleKey, boolean>);

  const handleSaveProfile = async () => {
    if (!userId) return;
    setIsSaving(true);
    setSaveMessage('');
    try {
      const result = await saveProfileSettings({
        name,
        targetTitle,
        targetDate,
        gradeLevel,
        goalAccuracy,
        goalWeeklyHours,
      });
      setSaveMessage(result.nicknameBlocked ? 'プロフィールを保存しました(ニックネームは制限のため変更されませんでした)。' : 'プロフィールを保存しました。');
      setTimeout(() => setSaveMessage(''), 4000);
      window.dispatchEvent(new Event('profileUpdated'));
    } catch (e) {
      setSaveMessage(e instanceof Error ? e.message : '保存に失敗しました。');
    } finally {
      setIsSaving(false);
    }
  };

  const handleLinkGoogle = () => {
    setGoogleLinkError(null);
    startGoogleLinkTransition(async () => {
      try {
        const result = await linkGoogleAccount();
        // 成功時はサーバー側でredirect()されるためここには通常到達しない
        if (!result.ok) {
          setGoogleLinkError(result.error || 'Googleカレンダーとの連携に失敗しました。');
        }
      } catch (e) {
        setGoogleLinkError(e instanceof Error ? e.message : 'Googleカレンダーとの連携に失敗しました。');
      }
    });
  };

  // Load from Supabase on mount
  useEffect(() => {
    async function loadProfile() {
      const { data: { user } } = await supabase.auth.getUser();
      if (user) {
        setUserId(user.id);
        const { data: profile } = await supabase.from('profiles').select('avatar_seed, saved_avatars, name, target_date, target_title, nickname_locked, grade_level, organization_id, rule_overrides, goal_accuracy, goal_weekly_minutes').eq('id', user.id).single();
        const { data: googleTokens } = await supabase.from('user_google_tokens').select('user_id').eq('user_id', user.id).maybeSingle();
        setGoogleLinked(!!googleTokens);
        if (profile) {
          if (profile.name) setName(profile.name);
          setNicknameLocked(!!profile.nickname_locked);
          if (profile.target_title) setTargetTitle(profile.target_title);
          if (profile.target_date) setTargetDate(profile.target_date);
          if (profile.goal_accuracy !== null && profile.goal_accuracy !== undefined) setGoalAccuracy(String(profile.goal_accuracy));
          if (profile.goal_weekly_minutes !== null && profile.goal_weekly_minutes !== undefined) setGoalWeeklyHours(String(profile.goal_weekly_minutes / 60));
          if (profile.grade_level) setGradeLevel(profile.grade_level as GradeLevel);
          if (profile.avatar_seed) setAvatarSeed(profile.avatar_seed);
          if (profile.saved_avatars && profile.saved_avatars.length > 0) setSavedAvatars(profile.saved_avatars);

          let orgRules = {};
          if (profile.organization_id) {
            const { data: org } = await supabase.from('organizations').select('rules').eq('id', profile.organization_id).single();
            orgRules = org?.rules || {};
          }
          setEffectiveRules(resolveEffectiveRules(orgRules, profile.rule_overrides));

          const pinnedTheme = resolveEffectivePinnedTheme(orgRules, profile.rule_overrides);
          if (pinnedTheme) {
            document.body.className = document.body.className.replace(/(theme-\w+|glass|brutalist|clay|lofi|aurora|cafe|matcha|default)/g, '').trim() + ' ' + pinnedTheme;
            setCurrentTheme(pinnedTheme);
          }
        }
        
        // Fetch achievements for titles
        const { data: achieves } = await supabase.from('student_achievements').select('achievement_id').eq('student_id', user.id);
        if (achieves) {
          const ids = achieves.map(a => a.achievement_id);
          const titles = Object.values(ACHIEVEMENTS_DICT).filter(a => ids.includes(a.id) && (a.category === 'GENERAL' || a.category === 'EVENT'));
          setUnlockedTitles(titles);
        }
      }
    }
    loadProfile();
  }, [supabase]);

  // Save changes to Supabase
  const updateAvatarInDB = async (seed: string, collection: string[]) => {
    if (!userId) return;
    const { error } = await supabase.from('profiles').update({
      avatar_seed: seed,
      saved_avatars: collection
    }).eq('id', userId);
    // 保存に失敗したまま「変更できた」ように見せない
    if (error) {
      console.error('Failed to save avatar', error);
      setAvatarSaveError('アイコンの保存に失敗しました。時間をおいてもう一度お試しください。');
      return;
    }
    setAvatarSaveError(null);

    // Fallback local storage for instantaneous cross-tab updates without realtime
    localStorage.setItem('avatarSeed', seed);
    window.dispatchEvent(new Event('avatarChanged'));
  };

  const handleSetAvatar = (seed: string) => {
    setAvatarSeed(seed);
    updateAvatarInDB(seed, savedAvatars);
  };

  const handleSaveCollection = (seed: string, newCollection: string[]) => {
    setSavedAvatars(newCollection);
    setAvatarSeed(seed);
    updateAvatarInDB(seed, newCollection);
  };


  useEffect(() => {
    const tab = searchParams.get('tab') as Tab;
    if (tab && ['general', 'profile', 'gamification', 'theme', 'sync', 'billing', 'ai'].includes(tab)) {
      setActiveTab(tab);
    }
  }, [searchParams]);

  const handleTabChange = (tab: Tab) => {
    setActiveTab(tab);
    router.push(`/settings?tab=${tab}`);
  };

    const tabs = [
    { id: 'general', label: '全般', icon: <Settings2 className="w-4 h-4" /> },
    { id: 'profile', label: 'プロフィール', icon: <User className="w-4 h-4" /> },
    { id: 'gamification', label: 'ゲーミフィケーション', icon: <Gamepad2 className="w-4 h-4" /> },
    { id: 'theme', label: 'テーマ', icon: <Palette className="w-4 h-4" /> },
    { id: 'sync', label: '同期', icon: <Cloud className="w-4 h-4" /> },
    { id: 'ai', label: 'AI設定', icon: <Sparkles className="w-4 h-4" /> },
    { id: 'billing', label: '購入とサブスクリプション', icon: <CreditCard className="w-4 h-4" /> },
  ];

  return (
    <section className="flex-1 flex flex-col lg:flex-row gap-6 max-w-[1200px] mx-auto w-full px-6 pt-4 pb-6 lg:h-[calc(100vh-5rem)]">

      {/* Sidebar for vertical tabs(lg未満では横スクロールのタブ列になる。
          縦のw-64固定だと、アプリ本体のサイドバーと合わせてiPad幅で
          収まりきらずレイアウトが崩れていた) */}
      <div className="lg:w-64 shrink-0 flex flex-col gap-2">
        <h2 className="text-xl font-black font-title text-slate-800 dark:text-white mb-1 lg:mb-4 px-2">設定</h2>
        <div className="flex lg:flex-col gap-2 overflow-x-auto lg:overflow-visible -mx-1 px-1 pb-1 lg:mx-0 lg:px-0 lg:pb-0">
          {tabs.map((t) => (
            <button
              key={t.id}
              onClick={() => handleTabChange(t.id as Tab)}
              className={cn(
                "shrink-0 lg:w-full flex items-center gap-2 lg:gap-3 px-4 py-2.5 lg:py-3 rounded-xl text-sm font-bold transition-all duration-200 text-left whitespace-nowrap",
                activeTab === t.id
                  ? "bg-brand-500 text-white shadow-md shadow-brand-500/20 lg:translate-x-1"
                  : "bg-slate-100 dark:bg-slate-800/50 text-slate-700 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-700 hover:text-slate-900 dark:hover:text-white lg:hover:translate-x-1"
              )}
            >
              {t.icon}
              {t.label}
            </button>
          ))}
        </div>
      </div>

      {/* Main content area */}
      <div className="flex-1 overflow-y-auto">
        <div className="card-glass bg-white dark:bg-darkbg-secondary border border-slate-200 dark:border-slate-800 rounded-2xl p-8 shadow-sm min-h-full">
          
          {activeTab === 'general' && (
            <div className="space-y-8 animate-in fade-in slide-in-from-bottom-2">
              <h3 className="text-xl font-bold border-b border-slate-100 dark:border-slate-800 pb-2">全般 (General)</h3>
              
              <div className="space-y-6">
                <div>
                  <label className="text-sm font-bold text-slate-700 dark:text-slate-200 block mb-2">言語設定</label>
                  <select className="w-full max-w-sm px-3 py-2 text-sm border border-slate-200 dark:border-slate-700 rounded-lg bg-slate-50 dark:bg-slate-900 text-slate-900 dark:text-white outline-none">
                    <option value="ja">日本語</option>
                    <option value="en">English</option>
                  </select>
                </div>
                
                <div>
                  <label className="text-sm font-bold text-slate-700 dark:text-slate-200 block mb-2">音量設定</label>
                  <input type="range" min="0" max="100" defaultValue="50" className="w-full max-w-sm accent-brand-500" />
                </div>
                
                <div>
                  <label className="text-sm font-bold text-slate-700 dark:text-slate-200 block mb-2">ポモドーロの音</label>
                  <PomodoroSoundSettings />
                </div>

                <div>
                  <label className="text-sm font-bold text-slate-700 dark:text-slate-200 block mb-2">パスワードの変更</label>
                  <PasswordChangeForm />
                </div>

                <div>
                  <label className="text-sm font-bold text-slate-700 dark:text-slate-200 block mb-2">通知設定</label>
                  <div className="space-y-3">
                    <label className="flex items-center gap-3">
                      <input type="checkbox" defaultChecked className="rounded text-brand-500 focus:ring-brand-500 bg-slate-100 border-slate-300 w-4 h-4" />
                      <span className="text-sm text-slate-600 dark:text-slate-300">プッシュ通知を有効にする</span>
                    </label>
                    <div className="p-4 bg-amber-50 dark:bg-slate-900/70 border border-amber-200 dark:border-amber-700/50 rounded-xl max-w-lg">
                      <p className="text-xs text-amber-700 dark:text-amber-400 font-bold flex items-center gap-2 mb-1">
                        <AlertTriangle className="w-4 h-4" /> 視覚効果の低減 (光過敏性症候群への配慮)
                      </p>
                      <p className="text-[10px] text-amber-600/80 dark:text-slate-300 mb-2">光過敏性発作のリスクを減らすため、激しい点滅やレベルアップ時の強いエフェクトをオフにします。軽度の方でも設定を推奨します。</p>
                      <label className="flex items-center gap-2">
                        <input type="checkbox" className="rounded text-amber-500 focus:ring-amber-500 bg-slate-100 border-slate-300 w-4 h-4" />
                        <span className="text-xs font-bold text-slate-600 dark:text-slate-300">エフェクトを低減する</span>
                      </label>
                    </div>
                  </div>
                </div>
              </div>
            </div>
          )}

          
          {activeTab === 'profile' && (
            <div className="space-y-8 animate-in fade-in slide-in-from-bottom-2">
              <div>
                <h3 className="text-xl font-bold border-b border-slate-100 dark:border-slate-800 pb-2 text-brand-600 dark:text-brand-400">プロフィール設定</h3>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-2">他のユーザーから見えるあなたのプロフィール情報を変更します。</p>
              </div>

              {/* Avatar Gacha Section - Full Width */}
              <div className="bg-slate-50 dark:bg-slate-800/30 rounded-2xl border border-slate-100 dark:border-slate-800 p-6">
                <div className="flex flex-col md:flex-row gap-8 items-center md:items-start">
                  
                  {/* Current Avatar */}
                  <div className="flex flex-col items-center gap-4 shrink-0">
                    <div className="w-32 h-32 rounded-full bg-slate-100 dark:bg-slate-800 flex items-center justify-center border-4 border-brand-200 shadow-lg overflow-hidden relative">
                      <ProceduralAvatar seed={avatarSeed} />
                    </div>
                    <span className="text-xs font-bold text-brand-600 bg-brand-50 px-3 py-1.5 rounded-full border border-brand-200">現在のアイコン</span>
                    {avatarSaveError && <p className="text-xs font-bold text-rose-600 max-w-[12rem] text-center">{avatarSaveError}</p>}
                  </div>

                  {/* Gacha & Collection */}
                  <div className="flex-1 w-full space-y-6">
                    <div>
                      <h4 className="font-bold text-slate-700 dark:text-slate-200 mb-1">プロフィール画像 (ジェネレーティブ・アート)</h4>
                      <p className="text-xs text-slate-500 dark:text-slate-400 mb-4">
                        アイコンは数学的アルゴリズムによって完全にランダムで生成されるユニークなデザインです。<br/>
                        無償石を消費して新しいデザインを引き直すことができます。
                      </p>
                    </div>

                    {!pendingAvatar ? (
                      <div className="p-5 bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-xl flex items-center justify-between gap-4 flex-wrap shadow-sm">
                        <div>
                          <p className="text-sm font-bold text-slate-800 dark:text-slate-200 mb-1 flex items-center gap-2"><Sparkles className="w-4 h-4 text-brand-500" /> デザインジェネレーター</p>
                          <p className="text-[10px] text-slate-500 dark:text-slate-400">数学的アルゴリズムを用いて、世界に一つだけのアートワークを生成します。</p>
                        </div>
                        <button 
                          onClick={() => {
                            const newSeed = Math.random().toString(36).substring(7);
                            setPendingAvatar(newSeed);
                          }} 
                          className="px-6 py-3 bg-white dark:bg-slate-800 border-2 border-amber-300 dark:border-amber-700 hover:bg-amber-100 dark:hover:bg-amber-900/50 text-amber-700 dark:text-amber-400 rounded-xl text-sm font-bold transition-all shadow-sm flex items-center gap-2 active:scale-95"
                        >
                          <i className="fa-solid fa-gem text-amber-400"></i> 無償石 50個 で引く
                        </button>
                      </div>
                    ) : (
                      <div className="p-4 bg-brand-50 dark:bg-brand-900/20 border border-brand-200 dark:border-brand-800/50 rounded-xl animate-in fade-in zoom-in-95">
                        <div className="flex items-center gap-4 mb-4">
                          <div className="w-16 h-16 rounded-full border-2 border-brand-500 overflow-hidden shrink-0 bg-white">
                            <ProceduralAvatar seed={pendingAvatar} />
                          </div>
                          <div>
                            <p className="text-sm font-bold text-brand-700 dark:text-brand-300 mb-1">✨ 新しいアイコンが出現しました！</p>
                            {savedAvatars.length >= 5 ? (
                              <p className="text-xs text-brand-600/80 dark:text-brand-400/80">コレクションがいっぱいです。下のリストから入れ替えるアイコンを選んでください。</p>
                            ) : (
                              <p className="text-xs text-brand-600/80 dark:text-brand-400/80">コレクションに追加しますか？</p>
                            )}
                          </div>
                        </div>
                        <div className="flex gap-2">
                          {savedAvatars.length < 5 && (
                            <button 
                              onClick={() => {
                                handleSaveCollection(pendingAvatar, [...savedAvatars, pendingAvatar]);
                                setPendingAvatar(null);
                              }}
                              className="px-4 py-2 bg-brand-600 hover:bg-brand-700 text-white rounded-lg text-xs font-bold transition-colors"
                            >
                              コレクションに追加して使用
                            </button>
                          )}
                          <button 
                            onClick={() => setPendingAvatar(null)}
                            className="px-4 py-2 bg-slate-200 hover:bg-slate-300 dark:bg-slate-700 dark:hover:bg-slate-600 text-slate-700 dark:text-slate-200 rounded-lg text-xs font-bold transition-colors"
                          >
                            破棄する (石は戻りません)
                          </button>
                        </div>
                      </div>
                    )}

                    <div>
                      <div className="flex justify-between items-end mb-2">
                        <p className="text-xs font-bold text-slate-500">保存済みコレクション ({savedAvatars.length}/5)</p>
                        {pendingAvatar && savedAvatars.length >= 5 && (
                          <span className="text-[10px] font-bold text-rose-500 animate-pulse">入れ替えるアイコンをクリック！</span>
                        )}
                      </div>
                      
                      <div className="flex gap-3">
                        {savedAvatars.map((seed, i) => (
                          <div 
                            key={i} 
                            onClick={() => {
                              if (pendingAvatar && savedAvatars.length >= 5) {
                                const newArr = [...savedAvatars];
                                newArr[i] = pendingAvatar;
                                handleSaveCollection(pendingAvatar, newArr);
                                setPendingAvatar(null);
                              } else {
                                handleSetAvatar(seed);
                              }
                            }} 
                            className={`w-14 h-14 rounded-full border-2 overflow-hidden transition-transform hover:scale-110 cursor-pointer ${
                              pendingAvatar && savedAvatars.length >= 5 
                                ? 'border-rose-400 hover:border-rose-600 animate-pulse' 
                                : (seed === avatarSeed ? 'border-brand-500 shadow-md shadow-brand-500/30' : 'border-transparent hover:border-slate-300')
                            }`}
                          >
                            <ProceduralAvatar seed={seed} />
                          </div>
                        ))}
                        {Array.from({ length: 5 - savedAvatars.length }).map((_, i) => (
                          <div key={'empty-'+i} className="w-14 h-14 rounded-full border-2 border-dashed border-slate-300 dark:border-slate-700 flex items-center justify-center text-slate-300 cursor-not-allowed">
                            <i className="fa-solid fa-plus text-sm"></i>
                          </div>
                        ))}
                      </div>
                    </div>
                  </div>
                </div>
              </div>

              {/* Basic Info Section */}
              <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                <div className="bg-slate-50 dark:bg-slate-800/30 rounded-2xl border border-slate-100 dark:border-slate-800 p-6">
                  <label className="text-sm font-bold text-slate-700 dark:text-slate-200 block mb-2">ニックネーム</label>
                  <input
                    type="text"
                    value={name}
                    onChange={e => setName(e.target.value)}
                    disabled={nicknameLocked || effectiveRules.disable_nickname_change}
                    className="w-full px-4 py-3 text-sm border border-slate-200 dark:border-slate-700 rounded-xl bg-white dark:bg-darkbg-secondary focus:ring-2 focus:ring-brand-500 outline-none disabled:opacity-60 disabled:cursor-not-allowed"
                  />
                  <p className="text-[10px] text-slate-400 mt-2">
                    {(nicknameLocked || effectiveRules.disable_nickname_change) ? (
                      <span className="flex items-center gap-1 text-amber-600 dark:text-amber-500 font-bold">
                        <Lock className="w-3 h-3" /> 管理者/教師によって固定されています。変更が必要な場合はお問い合わせください。
                      </span>
                    ) : '他のユーザーに公開される名前です。'}
                  </p>
                </div>

                <div className="bg-slate-50 dark:bg-slate-800/30 rounded-2xl border border-slate-100 dark:border-slate-800 p-6">
                  <label className="text-sm font-bold text-slate-700 dark:text-slate-200 block mb-2">学年</label>
                  <select
                    value={gradeLevel}
                    onChange={e => setGradeLevel(e.target.value as GradeLevel | '')}
                    className="w-full px-4 py-3 text-sm border border-slate-200 dark:border-slate-700 rounded-xl bg-white dark:bg-darkbg-secondary focus:ring-2 focus:ring-brand-500 outline-none"
                  >
                    <option value="">未設定</option>
                    {GRADE_LEVEL_OPTIONS.map(g => (
                      <option key={g.value} value={g.value}>{g.label}</option>
                    ))}
                  </select>
                  <p className="text-[10px] text-slate-400 mt-2">ポモドーロで選べる学習科目の候補を、学年に応じて絞り込みます。</p>
                </div>

                <div className="md:col-span-2 bg-slate-50 dark:bg-slate-800/30 rounded-2xl border border-slate-100 dark:border-slate-800 p-6">
                  <div className="flex items-center justify-between mb-4 gap-3 flex-wrap">
                    <h4 className="text-sm font-bold text-slate-700 dark:text-slate-200">目標設定</h4>
                    <button
                      type="button"
                      onClick={() => { setTargetTitle(KYOTSU_TEST_TITLE); setTargetDate(KYOTSU_MATH_DATE); }}
                      className="px-3 py-1.5 text-xs font-bold rounded-lg border border-brand-300 text-brand-700 dark:text-brand-400 hover:bg-brand-50 dark:hover:bg-brand-900/20"
                    >
                      共通テスト対策にする
                    </button>
                  </div>
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                    <div className="space-y-2">
                      <label className="block text-xs font-semibold text-slate-500 dark:text-slate-400">目標イベント名</label>
                      <input
                        type="text"
                        placeholder="例: 共通テスト"
                        value={targetTitle}
                        onChange={e => setTargetTitle(e.target.value)}
                        className="w-full px-4 py-2 text-sm border border-slate-200 dark:border-slate-700 rounded-xl bg-white dark:bg-darkbg-secondary focus:ring-2 focus:ring-brand-500 outline-none"
                      />
                    </div>
                    <div className="space-y-2">
                      <label className="block text-xs font-semibold text-slate-500 dark:text-slate-400">目標日</label>
                      <input
                        type="date"
                        value={targetDate}
                        onChange={e => setTargetDate(e.target.value)}
                        className="w-full px-4 py-2 text-sm border border-slate-200 dark:border-slate-700 rounded-xl bg-white dark:bg-darkbg-secondary focus:ring-2 focus:ring-brand-500 outline-none"
                      />
                    </div>
                    <div className="space-y-2">
                      <label className="block text-xs font-semibold text-slate-500 dark:text-slate-400">課題の正答率の目標(%)</label>
                      <input
                        type="number"
                        min={0}
                        max={100}
                        placeholder="例: 70"
                        value={goalAccuracy}
                        onChange={e => setGoalAccuracy(e.target.value)}
                        className="w-full px-4 py-2 text-sm border border-slate-200 dark:border-slate-700 rounded-xl bg-white dark:bg-darkbg-secondary focus:ring-2 focus:ring-brand-500 outline-none"
                      />
                    </div>
                    <div className="space-y-2">
                      <label className="block text-xs font-semibold text-slate-500 dark:text-slate-400">週の自習時間の目標(時間)</label>
                      <input
                        type="number"
                        min={0}
                        max={168}
                        step={0.5}
                        placeholder="例: 10"
                        value={goalWeeklyHours}
                        onChange={e => setGoalWeeklyHours(e.target.value)}
                        className="w-full px-4 py-2 text-sm border border-slate-200 dark:border-slate-700 rounded-xl bg-white dark:bg-darkbg-secondary focus:ring-2 focus:ring-brand-500 outline-none"
                      />
                    </div>
                  </div>
                  <p className="text-[10px] text-slate-400 mt-3">正答率と自習時間の目標は、週次の学習分析で「目標との差」を出すのに使います。自習時間はポモドーロの記録から数えます。</p>
                </div>

                <div className="bg-slate-50 dark:bg-slate-800/30 rounded-2xl border border-slate-100 dark:border-slate-800 p-6">
                  <label className="text-sm font-bold text-slate-700 dark:text-slate-200 block mb-2">称号 (実績から選択)</label>
                  <select className="w-full px-4 py-3 text-sm border border-slate-200 dark:border-slate-700 rounded-xl bg-white dark:bg-darkbg-secondary focus:ring-2 focus:ring-brand-500 outline-none font-bold text-brand-700 dark:text-brand-400">
                    <option value="">(称号なし)</option>
                    {unlockedTitles.map(t => (
                      <option key={t.id} value={t.id}>{t.name}</option>
                    ))}
                    {unlockedTitles.length === 0 && <option value="empty" disabled>称号を獲得していません</option>}
                  </select>
                  <p className="text-[10px] text-slate-400 mt-2">アンロックした実績の中から好きなものを称号として設定し、自慢できます。</p>
                </div>
              </div>
              
              <div className="flex justify-end items-center gap-4">
                {saveMessage && <span className="text-brand-600 text-sm font-bold">{saveMessage}</span>}
                <button onClick={handleSaveProfile} disabled={isSaving} className="px-8 py-4 bg-slate-800 hover:bg-slate-900 dark:bg-slate-200 dark:hover:bg-white text-white dark:text-slate-900 rounded-xl text-sm font-bold transition-all active:scale-95 shadow-lg flex items-center gap-2 disabled:opacity-50">
                  <i className="fa-solid fa-check"></i> {isSaving ? '保存中...' : '変更を保存'}
                </button>
              </div>

            </div>
          )}
{activeTab === 'gamification' && (
            <div className="space-y-8 animate-in fade-in slide-in-from-bottom-2">
              <h3 className="text-xl font-bold border-b border-slate-100 dark:border-slate-800 pb-2">ゲーミフィケーション</h3>
              
              <div className="space-y-4 max-w-lg">
                <div className="flex items-center justify-between p-4 bg-slate-50 dark:bg-slate-800/50 rounded-xl border border-slate-200 dark:border-slate-700">
                  <div>
                    <p className="font-bold text-slate-700 dark:text-slate-200">ゲーム機能 (EXP・実績など)</p>
                    <p className="text-xs text-slate-500">オフにすると純粋な学習ツールとして機能します</p>
                  </div>
                  <label className="relative inline-flex items-center cursor-pointer">
                    <input type="checkbox" defaultChecked className="sr-only peer" />
                    <div className="w-11 h-6 bg-slate-200 peer-focus:outline-none peer-focus:ring-4 peer-focus:ring-brand-300 dark:peer-focus:ring-brand-800 rounded-full peer dark:bg-slate-700 peer-checked:after:translate-x-full peer-checked:after:border-white after:content-[''] after:absolute after:top-[2px] after:left-[2px] after:bg-white after:border-slate-300 after:border after:rounded-full after:h-5 after:w-5 after:transition-all dark:border-slate-600 peer-checked:bg-brand-500"></div>
                  </label>
                </div>
              </div>
            </div>
          )}

          {activeTab === 'theme' && (
            <div className="space-y-8 animate-in fade-in slide-in-from-bottom-2">
              <h3 className="text-xl font-bold border-b border-slate-100 dark:border-slate-800 pb-2">テーマ・環境設定</h3>
              
              <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                <div>
                  <label className="text-sm font-bold text-slate-700 dark:text-slate-200 block mb-2">デザインスキン</label>
                  <select
                    value={currentTheme}
                    disabled={effectiveRules.disable_theme_change}
                    onChange={async (e) => {
                      const newTheme = e.target.value;
                      const prevClassName = document.body.className;
                      // Replace existing theme class
                      document.body.className = document.body.className.replace(/(theme-\w+|glass|brutalist|clay|lofi|aurora|cafe|matcha|default)/g, '').trim() + ' ' + newTheme;
                      setCurrentTheme(newTheme);

                      try {
                        await setTheme(newTheme);
                      } catch (err) {
                        document.body.className = prevClassName;
                        const match = prevClassName.match(/theme-\w+/);
                        if (match) setCurrentTheme(match[0]);
                        alert(err instanceof Error ? err.message : 'テーマの変更に失敗しました');
                      }
                    }}
                    className="w-full px-3 py-2 text-sm border border-slate-200 dark:border-slate-700 rounded-lg bg-slate-50 dark:bg-slate-900 text-slate-900 dark:text-white outline-none disabled:opacity-60 disabled:cursor-not-allowed"
                  >
                    <option value="theme-glass">Glassmorphism (透過ガラス・アチーブ連動壁紙)</option>
                    <option value="theme-brutalist">Neo-Brutalism (ネオ・ブルータリズム)</option>
                    <option value="theme-clay">Claymorphism (クレイモーフィズム)</option>
                    <option value="theme-lofi">Cozy Lo-Fi (コージー・ローファイ / 勉強部屋)</option>
                    <option value="theme-aurora">Aurora Night (オーロラ・ナイト / 北欧夜空)</option>
                    <option value="theme-cafe">Café Macchiato (カフェ・マキアート / 珈琲トーン)</option>
                    <option value="theme-matcha">Matcha Zen (和風アース抹茶色)</option>
                    <option value="theme-default">Slate Standard (標準スレート)</option>
                  </select>
                </div>

                <div className="md:col-span-2 mt-4">
                  <h4 className="font-bold text-slate-700 dark:text-slate-300 mb-2">学習背景設定</h4>
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-4">
                    <div className="aspect-video bg-slate-100 dark:bg-slate-800 rounded-xl border-2 border-brand-500 flex items-center justify-center font-bold text-slate-500 cursor-pointer">
                      設定なし
                    </div>
                    <div className="aspect-video bg-gradient-to-tr from-indigo-900 to-purple-800 rounded-xl border border-slate-200 dark:border-slate-700 flex items-center justify-center font-bold text-white/50 cursor-pointer relative overflow-hidden">
                      <span className="absolute inset-0 bg-black/20 flex items-center justify-center"><Lock className="w-4 h-4 mr-1"/> Lv.2</span>
                    </div>
                  </div>
                </div>
              </div>
            </div>
          )}

          
          {activeTab === 'sync' && (
            <div className="space-y-8 animate-in fade-in slide-in-from-bottom-2">
              <h3 className="text-xl font-bold border-b border-slate-100 dark:border-slate-800 pb-2">同期設定</h3>
              
              <div className="space-y-6 max-w-lg">
                <div className="p-6 bg-slate-50 dark:bg-slate-800/50 rounded-xl border border-slate-200 dark:border-slate-700">
                  <h4 className="font-bold text-slate-800 dark:text-white mb-2">Googleカレンダー連携</h4>
                  <p className="text-sm text-slate-600 dark:text-slate-300 mb-6 leading-relaxed">
                    Googleカレンダーと連携することで、スケジュールの読み取りが可能になります。（※学習成果などのデータがカレンダーに自動で書き込まれることはありません）
                  </p>
                  {googleLinked && (
                    <p className="mb-3 text-xs font-bold text-emerald-600 dark:text-emerald-400 flex items-center gap-1.5">
                      <i className="fa-solid fa-circle-check"></i> 連携済みです
                    </p>
                  )}
                  <button
                    type="button"
                    onClick={handleLinkGoogle}
                    disabled={isLinkingGoogle}
                    className="w-full flex items-center justify-center gap-3 py-3 bg-white dark:bg-slate-900 hover:bg-slate-50 dark:hover:bg-slate-800 border border-slate-300 dark:border-slate-600 text-slate-800 dark:text-white rounded-xl font-bold shadow-sm transition-all active:scale-95 disabled:opacity-50"
                  >
                    <img src="https://www.gstatic.com/firebasejs/ui/2.0.0/images/auth/google.svg" className="w-5 h-5" alt="Google" />
                    {isLinkingGoogle ? '連携中...' : (googleLinked ? '再連携する' : 'Googleアカウントと同期する')}
                  </button>
                  {googleLinkError && (
                    <p className="mt-3 text-sm text-rose-500 font-bold">{googleLinkError}</p>
                  )}
                </div>
              </div>
            </div>
          )}

          {activeTab === 'billing' && (
            <div className="space-y-8 animate-in fade-in slide-in-from-bottom-2 text-center py-10">
              <div className="w-20 h-20 mx-auto bg-brand-100 text-brand-600 rounded-full flex items-center justify-center mb-6">
                <Sparkles className="w-10 h-10" />
              </div>
              <h3 className="text-3xl font-black font-title text-slate-800 dark:text-white mb-2">購入とサブスクリプション</h3>
              <p className="text-lg text-slate-500 dark:text-slate-400 max-w-md mx-auto">
                現在、このアプリケーションのすべての機能は<br/><span className="text-brand-500 font-bold">完全無料！</span> でご利用いただけます。
              </p>
            </div>
          )}

          {activeTab === 'ai' && (
            <div className="space-y-8 animate-in fade-in slide-in-from-bottom-2">
              <h3 className="text-xl font-bold border-b border-slate-100 dark:border-slate-800 pb-2">AI設定</h3>
              <AiSettingsPanel />
            </div>
          )}

        </div>
      </div>
    </section>
  );
}

export default function SettingsClientWrapper() {
  return (
    <Suspense fallback={<div className="p-8 text-center text-slate-500">Loading settings...</div>}>
      <SettingsContent />
    </Suspense>
  );
}
