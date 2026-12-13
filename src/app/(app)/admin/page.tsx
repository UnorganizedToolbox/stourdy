import { signQaImages } from "@/lib/qaImages";
import { fetchAllResult } from "@/lib/fetchAll";
export const dynamic = "force-dynamic";
import { createClient } from "@/utils/supabase/server";
import { redirect } from "next/navigation";
import Link from "next/link";
import { Building2, Flame } from "lucide-react";
import AdminQAPanel from "./components/AdminQAPanel";
import SystemConfigToggle from "./components/SystemConfigToggle";
import StudentListClient from "./components/StudentListClient";

export default async function AdminDashboard() {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();

  // profile/students/allQuestionsは互いに独立したデータなので並列に取得する
  // (adminでない場合はredirectするため無駄になることもあるが、大半を占める
  // admin/teacherアクセスでは直列3回→並列1回分のレイテンシに短縮できる)
  const [{ data: profile }, { data: students }, { data: allQuestions }] = await Promise.all([
    supabase.from('profiles').select('*').eq('id', user?.id).single(),
    fetchAllResult((from, to) => supabase.from('profiles').select('*').eq('role', 'student').order('created_at', { ascending: false }).order('id').range(from, to)),
    supabase.from('questions').select(`
      *,
      profiles:student_uuid (name, student_id)
    `).order('created_at', { ascending: false }).limit(300),
  ]);

  if (profile?.role !== 'admin' && profile?.role !== 'teacher') {
    redirect('/');
  }

  return (
    <section className="flex-1 flex flex-col gap-6 max-w-[1400px] mx-auto w-full px-6 pt-2 pb-6">
      <div className="flex flex-col-reverse gap-3 sm:flex-row sm:justify-between sm:items-end mb-4">
        <div className="flex flex-wrap items-center gap-3">
          {/* 全体の質問受付は管理者だけが切り替える。教師は一括管理のルールで自分の団体の質問箱を止められる */}
          {profile?.role === 'admin' && <SystemConfigToggle />}
          {profile?.role === 'admin' && (
            <Link
              href="/admin/organizations"
              className="flex items-center gap-2 px-4 py-2 rounded-xl text-sm font-bold bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-700 shadow-sm transition-colors"
            >
              <Building2 className="w-4 h-4" />
              団体管理
            </Link>
          )}
          {profile?.role === 'teacher' && (
            <Link
              href="/admin/pomodoro"
              className="flex items-center gap-2 px-4 py-2 rounded-xl text-sm font-bold bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-700 shadow-sm transition-colors"
            >
              <Flame className="w-4 h-4" />
              団体の学習状況
            </Link>
          )}
        </div>
        <div>
          <h2 className="text-2xl font-black font-title text-slate-800 dark:text-white mb-2">管理者ダッシュボード</h2>
          <p className="text-sm text-slate-500 dark:text-slate-400">生徒の学習状況と質問を管理します</p>
        </div>
      </div>

      <div className="grid grid-cols-12 gap-6 items-stretch">
        {/* Left Column: Students List */}
        <div className="col-span-12 lg:col-span-7 flex flex-col gap-6">
          <div className="card-glass bg-white dark:bg-darkbg-secondary border border-slate-200 dark:border-slate-800 rounded-2xl p-6 shadow-sm flex flex-col min-h-[500px]">
            <StudentListClient students={students || []} viewerRole={profile?.role === 'admin' ? 'admin' : 'teacher'} />
          </div>
        </div>

        {/* Right Column: Q&A management */}
        <div className="col-span-12 lg:col-span-5 flex flex-col gap-6">
          <div className="card-glass bg-white dark:bg-darkbg-secondary border border-slate-200 dark:border-slate-800 rounded-2xl flex flex-col overflow-hidden shadow-sm h-full min-h-[500px]">
            <AdminQAPanel initialQuestions={await signQaImages(allQuestions || [])} />
          </div>
        </div>
      </div>
    </section>
  );
}
