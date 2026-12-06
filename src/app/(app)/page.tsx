import { cn } from "@/lib/utils";
import { createClient } from "@/utils/supabase/server";
import { getGoogleCalendarEvents } from "@/lib/google-calendar";
import { countCompletedWork, loadPomodoroAnalytics } from "@/lib/pomodoroAnalyticsLoader";
import { redirect } from "next/navigation";
import Link from "next/link";
import PomodoroSimpleStats from "./components/PomodoroSimpleStats";
import ScoreLineChart from "./components/ScoreLineChart";
import { loadKyotsuProgress } from "@/lib/kyotsuLoader";
import { KYOTSU_MATH_DATE } from "@/lib/kyotsu";
import { startOfJstDayISO } from "@/lib/formatDate";
import WeeklyReportCard from "./components/WeeklyReportCard";
import { WEEKLY_REPORT_COLUMNS, type WeeklyReportRow } from "@/lib/weeklyReport/types";

export default async function DashboardPage() {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();

  if (!user) {
    redirect('/login');
  }

  // 以下はすべてuser.idだけに依存し互いに独立しているため並列に取得する
  // (以前は直列に4回問い合わせており、その分のレイテンシが積み重なっていた)
  const [
    { data: profile },
    { linked: googleLinked, events: calendarEvents },
    totalPomodoros,
    pomodoroAnalytics,
    { data: diagnostics },
    { data: latestReport },
  ] = await Promise.all([
    supabase.from('profiles').select('*').eq('id', user.id).single(),
    getGoogleCalendarEvents(supabase, user.id),
    countCompletedWork(supabase, user.id), // 通算回数(全期間)は軽量なCOUNTクエリで取得
    loadPomodoroAnalytics(supabase, user.id), // 「直近の学習フォーカス」用(直近90日で十分)
    supabase.from('diagnostic_results').select('*').eq('student_uuid', user.id).order('created_at', { ascending: false }),
    supabase.from('weekly_reports').select(WEEKLY_REPORT_COLUMNS).eq('student_id', user.id).order('week_start', { ascending: false }).limit(1).maybeSingle(),
  ]);

  if (profile?.role === 'admin' || profile?.role === 'teacher') {
    redirect('/admin');
  }

  // 共通テスト類題の得点推移と、目標日(未設定・過去なら共通テストの数学の日)までの予測
  const todayJst = new Date(new Date(startOfJstDayISO()).getTime() + 9 * 60 * 60 * 1000).toISOString().slice(0, 10);
  const kyotsu = await loadKyotsuProgress(supabase, user.id, profile?.target_date ?? null, todayJst);
  const kyotsuTargetLabel = kyotsu.targetDate === profile?.target_date ? (profile?.target_title || '目標日') : kyotsu.targetDate === KYOTSU_MATH_DATE ? '共通テスト' : '目標日';

  const latestDiagnostic = diagnostics && diagnostics.length > 0 ? diagnostics[0] : null;
  const latestPomodoroSubject = pomodoroAnalytics?.recentCompletions[0]?.subject ?? null;

  return (
    <section className="flex-1 flex flex-col gap-6 max-w-[1400px] mx-auto w-full px-6 pt-2 pb-6">
      

      {/* Height responsive grid */}
      <div className="flex-1 grid grid-cols-12 gap-6 items-stretch h-[calc(100vh-12rem)] min-h-[620px] mb-4">
        
        {/* Left Column (8-cols wide) */}
        <div className="col-span-12 lg:col-span-8 flex flex-col gap-6 justify-between h-full">
          {/* Countdown */}
          <div className="bg-gradient-to-r from-indigo-600 to-brand-500 text-white rounded-2xl p-6 shadow-md flex justify-between items-center shrink-0">
            <div>
              <span className="text-[10px] font-bold bg-white/20 px-2.5 py-1 rounded-full tracking-wider">本番判定シミュレータ</span>
              <h3 className="text-lg font-bold mt-1 font-title">学習セッション記録</h3>
              <p className="text-xs text-white/80">これまでのポモドーロ完了数: {totalPomodoros} 回</p>
            </div>
            <div className="text-right">
              {profile?.target_date ? (
                <>
                  <span className="text-[10px] block text-white/80 font-bold">{profile.target_title || '目標日まで'}</span>
                  <span className="text-3xl font-black font-title">
                    {Math.max(0, Math.ceil((new Date(profile.target_date).getTime() - new Date().getTime()) / (1000 * 60 * 60 * 24)))} 日
                  </span>
                </>
              ) : (
                <>
                  <span className="text-[10px] block text-white/80 font-bold">目標未設定</span>
                  <span className="text-xl font-bold mt-2 inline-block">-- 日</span>
                </>
              )}
            </div>
          </div>

          {/* Big Chart: 共通テスト類題の得点推移と予測 */}
          <div className="card-glass flex-1 bg-white dark:bg-darkbg-secondary border border-slate-200 dark:border-slate-800 rounded-2xl p-6 shadow-sm flex flex-col h-[52%] min-h-[300px] overflow-y-auto">
            <div className="flex items-baseline justify-between gap-3 mb-2 flex-wrap">
              <h4 className="font-bold font-title text-contrast text-sm">共通テスト類題の得点推移と予測</h4>
              {kyotsu.predictedAtTarget !== null && (
                <span className="text-xs text-slate-500">
                  {kyotsuTargetLabel}({kyotsu.targetDate})の予測 <span className="font-bold text-slate-700 dark:text-slate-200">{Math.round(kyotsu.predictedAtTarget)}点</span>
                </span>
              )}
            </div>
            {kyotsu.points.length === 0 ? (
              <div className="flex-1 w-full bg-slate-100/50 dark:bg-slate-800/30 rounded-lg flex items-center justify-center border border-slate-200 dark:border-slate-700 p-4">
                <span className="text-slate-400 text-xs text-center">共通テスト類題の課題に取り組むと、ここに得点の推移と目標日までの予測が出ます。</span>
              </div>
            ) : (
              <>
                <ScoreLineChart
                  ariaLabel="共通テスト類題の得点の推移と予測"
                  points={kyotsu.daily.map(p => ({ date: p.date, value: p.score }))}
                  prediction={kyotsu.prediction.map(p => ({ date: p.date, value: p.score }))}
                  targetDate={kyotsu.targetDate}
                  targetLabel={kyotsuTargetLabel}
                  valueSuffix="点"
                />
                <p className="text-[10px] text-slate-400 mt-1">
                  {kyotsu.fitKind === null
                    ? '別の日に2回以上取り組むと、目標日までの予測線が出ます。'
                    : `予測は、これまでの得点に${kyotsu.fitKind === 'quadratic' ? '二次式' : '直線(3日分そろうと二次式)'}をあてはめて目標日まで延ばした参考値です。記録の範囲の外を見積もるので、離れるほど当てにならなくなります。`}
                </p>
              </>
            )}
          </div>

          {/* Stats Analytics cards row */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 shrink-0">
            <div className="card-glass bg-white dark:bg-darkbg-secondary border border-slate-200 dark:border-slate-800 p-5 rounded-xl shadow-sm transition-all">
              <div className="flex justify-between items-center">
                <span className="text-xs text-slate-400 font-medium">得点のブレ幅 (標準偏差 σ)</span>
              </div>
              <div className="mt-1 flex items-baseline gap-2">
                <span className="text-2xl font-black text-contrast">σ = {kyotsu.stdDev === null ? '--' : kyotsu.stdDev.toFixed(1)}</span>
                {kyotsu.stdDev === null && <span className="text-xs text-slate-400 font-bold">データ不足</span>}
              </div>
              <p className="text-[10px] text-slate-400 mt-1">
                {kyotsu.stdDev === null ? '共通テスト類題に2回以上取り組むと表示されます' : `共通テスト類題 ${kyotsu.points.length}回分の得点の標準偏差。小さいほど得点が安定しています`}
              </p>
            </div>

            <div className="card-glass bg-white dark:bg-darkbg-secondary border border-slate-200 dark:border-slate-800 p-5 rounded-xl shadow-sm transition-all">
              <div className="flex justify-between items-center">
                <span className="text-xs text-slate-400 font-medium">直近の学習フォーカス</span>
              </div>
              <div className="mt-1">
                <span className="text-sm font-bold text-slate-700 dark:text-slate-300">
                  {latestPomodoroSubject ?? '学習記録なし'}
                </span>
              </div>
              <p className="text-[10px] text-slate-400 mt-1">ポモドーロタイマーの履歴より</p>
            </div>
          </div>
        </div>

        {/* Right Column (4-cols wide) */}
        <div className="col-span-12 lg:col-span-4 flex flex-col gap-6 justify-between h-full">
          {/* Diagnostic Stats */}
          <div className="card-glass bg-white dark:bg-darkbg-secondary border border-slate-200 dark:border-slate-800 rounded-2xl p-6 shadow-sm shrink-0">
            <h4 className="font-bold font-title mb-4 text-contrast text-sm">最新の診断結果</h4>
            {latestDiagnostic ? (
              <>
                <div className="flex items-end gap-2 mb-4">
                  <span className="text-4xl font-black text-brand-600 dark:text-brand-400">{latestDiagnostic.total_score}</span>
                  <span className="text-sm text-slate-500 dark:text-slate-400 mb-1">/ 100 pt</span>
                </div>
                <div className="text-xs text-slate-600 dark:text-slate-300 space-y-2 mb-4">
                  <p><strong>弱点:</strong> {latestDiagnostic.weaknesses || '分析中'}</p>
                </div>
                <button className="w-full mt-2 py-2 bg-brand-50 text-brand-600 dark:bg-brand-900/20 dark:text-brand-400 rounded-xl text-xs font-bold hover:bg-brand-100 dark:hover:bg-brand-900/40 transition-colors">
                  詳細レポートを見る
                </button>
              </>
            ) : (
              <div className="py-8 text-center">
                <p className="text-xs text-slate-500 mb-3">診断テストをまだ受けていません</p>
                <Link href="/exam" className="px-4 py-2 inline-block bg-brand-600 text-white rounded-xl text-xs font-bold hover:bg-brand-700 transition-colors">
                  実力診断テストを開始
                </Link>
              </div>
            )}
          </div>

          {/* AI Advice - Flex 1 to take remaining height */}
          <div className="card-glass flex-1 bg-white dark:bg-darkbg-secondary border border-slate-200 dark:border-slate-800 rounded-2xl p-6 shadow-sm flex flex-col min-h-[250px]">
            <div className="flex items-center gap-2 mb-3 shrink-0">
              <i className="fa-solid fa-robot text-brand-500"></i>
              <h4 className="font-bold font-title text-contrast text-sm">学習ナビゲーター</h4>
            </div>
            
            <div className="bg-slate-50 dark:bg-slate-800/50 p-4 rounded-xl text-xs text-slate-600 dark:text-slate-300 leading-relaxed flex-1 overflow-y-auto flex flex-col gap-3">
              {latestReport ? (
                <WeeklyReportCard report={latestReport as WeeklyReportRow} compact />
              ) : profile?.ai_report_enabled === false ? (
                <p>週次の学習分析は止めています。設定の「AI設定」で切り替えられます。</p>
              ) : (
                <p>毎週月曜の朝に、前の週の学習(ポモドーロ・課題・テストの記録)をまとめた分析と、次の週にやることがここに出ます。まずはポモドーロタイマーで学習を記録しましょう。</p>
              )}

              {googleLinked ? (
                <div className="p-3 bg-brand-50 dark:bg-brand-900/20 border border-brand-100 dark:border-brand-800/50 rounded-lg">
                  <p className="font-bold text-brand-700 dark:text-brand-400 mb-1 flex items-center gap-1"><i className="fa-regular fa-calendar-check"></i> 今日の予定</p>
                  {calendarEvents.length > 0 ? (
                    <p>本日は {calendarEvents.length} 件の予定があります(例: {calendarEvents[0].summary})。予定の合間に25分のポモドーロを入れてみましょう。</p>
                  ) : (
                    <p>本日はGoogleカレンダーに予定が入っていません。自分のペースで学習を進めましょう。</p>
                  )}
                </div>
              ) : (
                <div className="p-2 bg-slate-100 dark:bg-slate-800 rounded border border-slate-200 dark:border-slate-700 text-[10px] flex items-start gap-2">
                  <i className="fa-brands fa-google mt-0.5 text-slate-400"></i>
                  <p>設定からGoogleカレンダーを連携すると、今日の予定がここに出ます。</p>
                </div>
              )}
            </div>
          </div>
        </div>
      </div>

      <PomodoroSimpleStats analytics={pomodoroAnalytics} />
    </section>
  );
}
