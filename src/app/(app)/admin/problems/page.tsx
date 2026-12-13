export const dynamic = "force-dynamic";
import { createClient } from "@/utils/supabase/server";
import { fetchAllResult } from "@/lib/fetchAll";
import { redirect } from "next/navigation";
import Link from "next/link";
import { ArrowLeft, Plus, Send } from "lucide-react";
import { formatJstDate } from "@/lib/formatDate";
import ScopeTabs, { parseScope } from "../components/ScopeTabs";

export default async function ProblemTemplatesPage(props: { searchParams: Promise<{ tab?: string }> }) {
  const { tab } = await props.searchParams;
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();

  const [{ data: profile }, { data: templates }] = await Promise.all([
    supabase.from('profiles').select('role').eq('id', user?.id).single(),
    fetchAllResult((from, to) => supabase
      .from('problem_templates')
      .select('id, title, created_at, organization_id, organizations:organization_id (name)')
      .order('created_at', { ascending: false })
      .order('id')
      .range(from, to)),
  ]);
  if (profile?.role !== 'admin' && profile?.role !== 'teacher') redirect('/');
  const isAdmin = profile.role === 'admin';

  // 教師に見えるのは自分の団体のものとオフィシャル(RLS)。管理者の「団体」タブは全団体分。
  const scope = parseScope(tab, isAdmin ? 'official' : 'org');
  const all = templates || [];
  const officialList = all.filter(t => t.organization_id === null);
  const orgList = all.filter(t => t.organization_id !== null);
  const shown = scope === 'official' ? officialList : orgList;

  return (
    <section className="flex-1 flex flex-col gap-6 max-w-[900px] mx-auto w-full px-6 pt-2 pb-6">
      <div className="flex flex-wrap items-center justify-between gap-4 mb-2">
        <div className="flex items-center gap-4">
          <Link href="/admin" className="w-10 h-10 rounded-xl bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 flex items-center justify-center text-slate-500 hover:text-brand-600 hover:border-brand-300 transition-all shadow-sm">
            <ArrowLeft className="w-5 h-5" />
          </Link>
          <div>
            <h2 className="text-2xl font-black font-title text-slate-800 dark:text-white">CBT問題テンプレート</h2>
            <p className="text-sm text-slate-500 dark:text-slate-400">変数を使った問題テンプレートを作成・管理します。</p>
          </div>
        </div>
        <Link href="/admin/problems/new" className="flex items-center gap-2 px-4 py-2 bg-brand-600 hover:bg-brand-700 text-white text-sm font-bold rounded-xl transition-colors shrink-0">
          <Plus className="w-4 h-4" /> 新規作成
        </Link>
      </div>

      <ScopeTabs
        basePath="/admin/problems"
        current={scope}
        counts={{ org: orgList.length, official: officialList.length }}
        orgLabel={isAdmin ? '各団体' : '自分の団体'}
      />

      <div className="card-glass bg-white dark:bg-darkbg-secondary border border-slate-200 dark:border-slate-800 rounded-2xl shadow-sm divide-y divide-slate-100 dark:divide-slate-800">
        {shown.length > 0 ? (
          shown.map((t) => (
            <div key={t.id} className="flex items-center justify-between px-6 py-4 hover:bg-slate-50 dark:hover:bg-slate-800/50 transition-colors gap-4">
              <Link href={`/admin/problems/${t.id}/edit`} className="min-w-0 flex-1">
                <p className="font-bold text-sm text-slate-700 dark:text-slate-200 truncate">{t.title}</p>
                <p className="text-[10px] text-slate-400 mt-0.5">
                  {t.organization_id === null ? 'オフィシャル' : (t.organizations as unknown as { name: string } | null)?.name} ・ {formatJstDate(t.created_at)}
                </p>
              </Link>
              <div className="flex items-center gap-4 shrink-0">
                <Link href={`/admin/problems/${t.id}/deliver`} className="flex items-center gap-1 text-xs text-slate-500 dark:text-slate-400 hover:text-brand-600 dark:hover:text-brand-400 font-bold transition-colors">
                  <Send className="w-3.5 h-3.5" /> 配信
                </Link>
                <Link href={`/admin/problems/${t.id}/edit`} className="text-xs text-brand-600 dark:text-brand-400 font-bold">{!isAdmin && t.organization_id === null ? '中身を見る →' : '編集 →'}</Link>
              </div>
            </div>
          ))
        ) : (
          <p className="text-sm text-slate-400 px-6 py-12 text-center">
            {scope === 'official' ? 'オフィシャルのテンプレートはまだありません。' : 'まだテンプレートがありません。「新規作成」から作成してください。'}
          </p>
        )}
      </div>
    </section>
  );
}
