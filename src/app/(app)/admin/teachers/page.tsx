export const dynamic = "force-dynamic";
import { createClient } from "@/utils/supabase/server";
import { fetchAllResult } from "@/lib/fetchAll";
import { redirect } from "next/navigation";
import { formatJstDate } from "@/lib/formatDate";
import TeacherListClient, { type TeacherRow } from "./TeacherListClient";
import CreateAccountForm from "./CreateAccountForm";

// 教師の一覧・管理とアカウントの作成(管理者のみ)
export default async function TeachersPage() {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();

  const [{ data: profile }, { data: teachers }, { data: organizations }, { data: students }] = await Promise.all([
    supabase.from('profiles').select('role').eq('id', user?.id).single(),
    fetchAllResult((from, to) => supabase.from('profiles').select('id, name, email, status, organization_id, created_at').eq('role', 'teacher').order('created_at', { ascending: true }).order('id').range(from, to)),
    supabase.from('organizations').select('id, name').order('name'),
    fetchAllResult((from, to) => supabase.from('profiles').select('organization_id').eq('role', 'student').eq('status', 'active').order('id').range(from, to)),
  ]);
  if (profile?.role !== 'admin') redirect('/admin');

  const studentCountByOrg = new Map<string, number>();
  for (const s of students || []) {
    if (s.organization_id) studentCountByOrg.set(s.organization_id, (studentCountByOrg.get(s.organization_id) ?? 0) + 1);
  }

  const rows: TeacherRow[] = (teachers || []).map(t => ({
    id: t.id,
    name: t.name,
    email: t.email,
    status: t.status,
    organizationId: t.organization_id,
    createdAt: formatJstDate(t.created_at),
    studentCount: t.organization_id ? studentCountByOrg.get(t.organization_id) ?? 0 : 0,
  }));

  return (
    <section className="flex-1 flex flex-col gap-6 max-w-[1100px] mx-auto w-full px-6 pt-2 pb-6">
      <div>
        <h2 className="text-2xl font-black font-title text-slate-800 dark:text-white mb-1">教師・アカウント管理</h2>
        <p className="text-sm text-slate-500 dark:text-slate-400">教師の所属団体・状態を変えられます。教師や生徒のアカウントもここで作れます。</p>
      </div>

      <CreateAccountForm organizations={organizations || []} />
      <TeacherListClient teachers={rows} organizations={organizations || []} />
    </section>
  );
}
