export const dynamic = "force-dynamic";
import { createClient } from "@/utils/supabase/server";
import { fetchAllResult } from "@/lib/fetchAll";
import { redirect } from "next/navigation";
import Link from "next/link";
import { ArrowLeft } from "lucide-react";
import CreateOrganizationForm from "../components/CreateOrganizationForm";
import DeleteOrganizationButton from "../components/DeleteOrganizationButton";
import { FreezeToggle, GenerateReportButton } from "../components/WeeklyReportAdminControls";

export default async function OrganizationsPage() {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();

  const { data: profile } = await supabase.from('profiles').select('role').eq('id', user?.id).single();
  if (profile?.role !== 'admin') redirect('/');

  // organizations・membersは互いに独立しているため並列に取得する
  const [{ data: organizations }, { data: members }] = await Promise.all([
    supabase.from('organizations').select('id, name, created_at, member_limit, ai_report_frozen').order('name'),
    fetchAllResult((from, to) => supabase.from('profiles').select('organization_id').eq('status', 'active').in('role', ['student', 'teacher']).order('id').range(from, to)),
  ]);

  const memberCounts = new Map<string, number>();
  for (const m of members || []) {
    if (!m.organization_id) continue;
    memberCounts.set(m.organization_id, (memberCounts.get(m.organization_id) || 0) + 1);
  }

  return (
    <section className="flex-1 flex flex-col gap-6 max-w-[800px] mx-auto w-full px-6 pt-2 pb-6">
      <div className="flex items-center gap-4 mb-2">
        <Link href="/admin" className="w-10 h-10 rounded-xl bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 flex items-center justify-center text-slate-500 hover:text-brand-600 hover:border-brand-300 transition-all shadow-sm">
          <ArrowLeft className="w-5 h-5" />
        </Link>
        <div>
          <h2 className="text-2xl font-black font-title text-slate-800 dark:text-white">団体管理</h2>
          <p className="text-sm text-slate-500 dark:text-slate-400">生徒の所属先となる団体(塾・学校等)を管理します</p>
        </div>
      </div>

      <div className="card-glass bg-white dark:bg-darkbg-secondary border border-slate-200 dark:border-slate-800 rounded-2xl p-6 shadow-sm">
        <h3 className="font-bold text-lg text-slate-800 dark:text-white mb-4">新しい団体を追加</h3>
        <CreateOrganizationForm />
      </div>

      <div className="card-glass bg-white dark:bg-darkbg-secondary border border-slate-200 dark:border-slate-800 rounded-2xl p-6 shadow-sm">
        <h3 className="font-bold text-lg text-slate-800 dark:text-white mb-4">団体一覧</h3>
        {organizations && organizations.length > 0 ? (
          <div className="divide-y divide-slate-100 dark:divide-slate-800">
            {organizations.map(org => (
              <div key={org.id} className="py-3 flex justify-between items-center gap-4">
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <p className="font-bold text-sm text-slate-700 dark:text-slate-200">{org.name}</p>
                    <span className="text-[10px] font-bold px-2 py-0.5 rounded-md bg-slate-100 dark:bg-slate-800 text-slate-500 dark:text-slate-400">
                      {memberCounts.get(org.id) || 0} / {org.member_limit === -1 ? '無制限' : org.member_limit} 人
                    </span>
                  </div>
                  <p className="text-[10px] text-slate-400 font-mono select-all mt-0.5">ID: {org.id}</p>
                  <div className="flex items-center gap-3 mt-2 flex-wrap">
                    <FreezeToggle organizationId={org.id} initialFrozen={!!org.ai_report_frozen} />
                    <GenerateReportButton organizationId={org.id} label="週次分析を今すぐ作る" />
                  </div>
                </div>
                <DeleteOrganizationButton organizationId={org.id} organizationName={org.name} />
              </div>
            ))}
          </div>
        ) : (
          <p className="text-sm text-slate-400">団体がまだ登録されていません。</p>
        )}
        <p className="text-[10px] text-slate-400 mt-4">
          週次の学習分析は毎週月曜5時ごろに自動で作ります。「分析を固定」にした団体では、分析が1件でもある生徒は作り直しません(見本として残す用)。
          「今すぐ作る」は前の週(月〜日)の分析を、固定していても作り直します。
        </p>
      </div>
    </section>
  );
}
