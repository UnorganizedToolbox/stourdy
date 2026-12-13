'use client'

import Link from "next/link";
import { calc_Lv_from_EXP } from '@/lib/gamification/level';
import { CONTACT_EMAIL } from "@/lib/siteConfig";
import { usePathname } from "next/navigation";
import { useEffect } from "react";
import { LayoutDashboard, Clock, Users, TriangleAlert, SlidersHorizontal, Gamepad2, ShieldCheck, Mail, Send, ClipboardList, Layers, UserCog, NotebookPen } from "lucide-react";
import { useMobileNav } from "./MobileNavContext";
import { useNavLock } from "./NavLockContext";

interface SidebarProps {
  role: string;
  level?: number;
  exp?: number;
  gamificationDisabled?: boolean;
  expanded?: boolean;
}

// タイマー実行中・問題挑戦中はナビゲーションを封じる(設定・不具合報告を除く)。
// ロック時はLinkではなくbuttonにして遷移そのものを起こさせない。
function NavItem({ href, className, children, locked }: { href: string; className: string; children: React.ReactNode; locked: boolean }) {
  if (locked) {
    return (
      <button
        type="button"
        disabled
        title="タイマー実行中・問題に取り組み中は他の画面へ移動できません"
        className={`${className} opacity-40 cursor-not-allowed`}
      >
        {children}
      </button>
    );
  }
  return <Link href={href} className={className}>{children}</Link>;
}

export default function Sidebar({ role, level = 1, exp = 0, gamificationDisabled = false, expanded = true }: SidebarProps) {
  const pathname = usePathname();
  const { close } = useMobileNav();
  const { isLocked } = useNavLock();

  // モバイルではリンクをタップして画面遷移したらドロワーを閉じる
  useEffect(() => {
    close();
  }, [pathname, close]);

  // アイコンの位置は常に固定(px-4で左揃え)にし、ラベル(span)側だけを
  // 幅/透明度でアニメーションさせる。Perplexity.aiのように「アイコンは
  // その場に留まり、ラベルだけが横から現れる」見た目にするため。
  const getLinkClass = (href: string) => {
    const isActive = pathname === href || (href !== '/' && pathname.startsWith(href));
    return `flex items-center gap-3 px-4 py-3 rounded-xl text-sm font-semibold transition-all duration-150 ${
      isActive
        ? 'bg-slate-100 dark:bg-slate-800 text-brand-600 dark:text-brand-400'
        : 'text-slate-600 dark:text-slate-400 hover:bg-slate-50 dark:hover:bg-slate-800/50'
    }`;
  };

  // 簡易的な必要EXP計算（とりあえず二次関数的に）
  // exp は累計。バーと数字は「今のレベルの中で貯めた分 / 次のレベルに必要な分」で見せる
  // (以前は累計を今のレベルの必要量で割っていたので、Lv.2 以上で常に満タン近くに見えていた)
  const { currentExp, requiredExp } = calc_Lv_from_EXP(exp);
  const progressPercent = Math.min(100, Math.max(0, (currentExp / requiredExp) * 100));

  // ラベル(span)をアニメーションで出し入れする。個々のspanに手を入れず、
  // 親要素にまとめて適用する(バッジ等も含めすべてのspanが対象)。
  const labelAnimClass = `[&_span]:inline-block [&_span]:overflow-hidden [&_span]:whitespace-nowrap [&_span]:align-middle [&_span]:transition-all [&_span]:duration-200 ${
    expanded ? '[&_span]:max-w-[12rem] [&_span]:opacity-100' : '[&_span]:max-w-0 [&_span]:opacity-0'
  }`;

  return (
    <div className="flex-1 flex flex-col justify-between overflow-hidden">
      <nav className={`flex-1 flex flex-col gap-1 p-4 overflow-y-auto ${labelAnimClass}`}>
        {role === 'student' ? (
          <>
            {!gamificationDisabled && (
              <NavItem href="/game" className="mb-4 block" locked={isLocked}>
                <div className="bg-brand-50 dark:bg-brand-900/20 border border-brand-100 dark:border-brand-800/50 rounded-xl p-4 flex items-center gap-3 hover:shadow-md transition-shadow cursor-pointer group relative overflow-hidden">
                  <div className="absolute inset-0 bg-gradient-to-r from-transparent via-white/40 dark:via-white/5 to-transparent -translate-x-full group-hover:animate-[shimmer_1.5s_infinite]"></div>
                  <div className="w-10 h-10 rounded-full bg-gradient-to-br from-brand-400 to-indigo-600 flex items-center justify-center text-white font-bold text-lg shadow-inner shrink-0">
                    <span className="text-[10px] mr-0.5">Lv.</span>{level}
                  </div>
                  <div className="flex-1 min-w-0">
                    <div className="flex justify-between items-center mb-1.5">
                      <p className="text-xs font-bold text-brand-700 dark:text-brand-300 truncate pr-2">ゲームポータル <Gamepad2 className="inline w-3 h-3 ml-0.5 opacity-70" /></p>
                      <span className="text-[9px] text-brand-600/70 dark:text-brand-400/70 font-mono">{currentExp}/{requiredExp}</span>
                    </div>
                    <div className="w-full bg-brand-200/60 dark:bg-brand-900/50 rounded-full h-1.5 overflow-hidden">
                      <div className="bg-brand-500 h-full rounded-full transition-all duration-500" style={{ width: `${progressPercent}%` }}></div>
                    </div>
                  </div>
                </div>
              </NavItem>
            )}

            <NavItem href="/" className={getLinkClass('/')} locked={isLocked}>
              <LayoutDashboard className="w-5 h-5 shrink-0" />
              <span>Dashboard</span>
            </NavItem>
            <NavItem href="/timer" className={getLinkClass('/timer')} locked={isLocked}>
              <Clock className="w-5 h-5 shrink-0" />
              <span>Timer & Q&A</span>
            </NavItem>
            <NavItem href="/timeline" className={getLinkClass('/timeline')} locked={isLocked}>
              <i className="fa-solid fa-calendar-week w-5 shrink-0 text-center text-lg"></i>
              <span>Log / Timeline</span>
            </NavItem>
            <NavItem href="/progress" className={getLinkClass('/progress')} locked={isLocked}>
              <i className="fa-solid fa-chart-pie w-5 shrink-0 text-center text-lg"></i>
              <span>Progress</span>
            </NavItem>
            <NavItem href="/assignments" className={getLinkClass('/assignments')} locked={isLocked}>
              <ClipboardList className="w-5 h-5 shrink-0" />
              <span>課題</span>
            </NavItem>
            <NavItem href="/records" className={getLinkClass('/records')} locked={isLocked}>
              <NotebookPen className="w-5 h-5 shrink-0" />
              <span>テストの記録</span>
            </NavItem>
          </>
        ) : (
          <>
            <NavItem href="/admin" className={getLinkClass('/admin')} locked={isLocked}>
              <Users className="w-5 h-5 shrink-0" />
              <span>生徒一覧・管理</span>
            </NavItem>
            {role === 'admin' && (
              <NavItem href="/admin/teachers" className={getLinkClass('/admin/teachers')} locked={isLocked}>
                <UserCog className="w-5 h-5 shrink-0" />
                <span>教師・アカウント管理</span>
              </NavItem>
            )}
            {role === 'teacher' && (
              <NavItem href="/timer" className={getLinkClass('/timer')} locked={isLocked}>
                <Clock className="w-5 h-5 shrink-0" />
                <span>ポモドーロタイマー</span>
              </NavItem>
            )}
            <NavItem href="/admin/rules" className={getLinkClass('/admin/rules')} locked={isLocked}>
              <ShieldCheck className="w-5 h-5 shrink-0" />
              <span>一括・個別管理</span>
            </NavItem>
            <NavItem href="/admin/inquiries" className={getLinkClass('/admin/inquiries')} locked={isLocked}>
              <Mail className="w-5 h-5 shrink-0" />
              <span>{role === 'teacher' ? '問い合わせ' : '問い合わせ管理'}</span>
            </NavItem>
            <NavItem href="/admin/problems" className={getLinkClass('/admin/problems')} locked={isLocked}>
              <i className="fa-solid fa-plus-minus text-lg w-5 shrink-0 text-center"></i>
              <span>CBT問題作成</span>
            </NavItem>
            <NavItem href="/admin/decks" className={getLinkClass('/admin/decks')} locked={isLocked}>
              <Layers className="w-5 h-5 shrink-0" />
              <span>デッキ管理</span>
            </NavItem>
            <NavItem href="/admin/assignments" className={getLinkClass('/admin/assignments')} locked={isLocked}>
              <Send className="w-5 h-5 shrink-0" />
              <span>配信済み一覧</span>
            </NavItem>
            {role === 'admin' && (
              <NavItem href="/admin/playground" className={getLinkClass('/admin/playground')} locked={isLocked}>
                <i className="fa-solid fa-flask text-lg w-5 shrink-0 text-center"></i>
                <span>Typst Playground</span>
                <span className="ml-auto text-[8px] bg-amber-100 text-amber-700 dark:bg-amber-900/40 dark:text-amber-400 px-1.5 py-0.5 rounded font-bold">検証用</span>
              </NavItem>
            )}
            <button
              onClick={() => alert('未実装です')}
              disabled={isLocked}
              className="sidebar-tab-btn flex items-center gap-3 px-4 py-3 rounded-xl text-sm font-semibold transition-all duration-150 text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/20 disabled:opacity-40 disabled:cursor-not-allowed"
            >
              <i className="fa-solid fa-terminal text-lg w-5 shrink-0 text-center"></i>
              <span>管理者デバッグパネル</span>
              <span className="ml-auto text-[8px] bg-slate-200 dark:bg-slate-700 text-slate-500 dark:text-slate-400 px-1.5 py-0.5 rounded font-bold">未実装</span>
            </button>
          </>
        )}
      </nav>

      <div className={`p-4 border-t border-slate-100 dark:border-slate-800 space-y-1 shrink-0 ${labelAnimClass}`}>
        <Link href="/settings?tab=general" className={`w-full text-left flex items-center gap-2 px-4 py-2 text-xs font-medium rounded-lg transition-colors ${
          pathname === '/settings' ? 'bg-slate-100 dark:bg-slate-800 text-brand-600 dark:text-brand-400' : 'text-slate-400 dark:text-slate-500 hover:text-slate-600 dark:hover:text-slate-300'
        }`}>
          <SlidersHorizontal className="w-4 h-4 shrink-0" />
          <span>設定 (Settings)</span>
        </Link>
        {CONTACT_EMAIL && (
        <a href={`mailto:${CONTACT_EMAIL}?subject=不具合報告&body=【発生した画面】%0D%0A【不具合の内容】%0D%0A`} className="w-full text-left flex items-center gap-2 px-4 py-2 text-xs text-rose-400 dark:text-rose-500 hover:text-rose-600 dark:hover:text-rose-400 font-medium transition-colors rounded-lg">
          <TriangleAlert className="w-4 h-4 shrink-0" />
          <span>不具合を報告</span>
        </a>
        )}

        <div className="px-4 py-1 text-right">
          <span className="text-[10px] text-slate-300 dark:text-slate-700 font-mono font-bold">v0.0.59.12</span>
        </div>
      </div>
    </div>
  );
}
