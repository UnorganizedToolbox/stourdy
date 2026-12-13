export const dynamic = "force-dynamic";
import { createClient } from "@/utils/supabase/server";
import LoadErrorNotice from "../components/LoadErrorNotice";
import { fetchAllResult } from "@/lib/fetchAll";
import { redirect } from "next/navigation";
import type { ExamRecord } from "@/lib/examRecords";
import ExamRecordsPanel from "./ExamRecordsPanel";

// 生徒本人のテストの記録(定期試験・模試など)
export default async function RecordsPage() {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) redirect('/login');

  const { data: records, error: recordsError } = await fetchAllResult((from, to) => supabase
    .from('exam_records')
    .select('id, student_id, title, category, subject, score, max_score, average_score, taken_on, note')
    .eq('student_id', user.id)
    .order('taken_on', { ascending: false })
    .order('id')
    .range(from, to));

  return (
    <section className="flex-1 flex flex-col gap-6 max-w-[1000px] mx-auto w-full px-6 pt-4 pb-6">
      <div>
        <h2 className="text-xl font-bold font-title text-contrast">テストの記録</h2>
        <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">定期試験や模試の点数を記録します。先生も見られます。週次の学習分析にも使います。</p>
      </div>
      {recordsError && <LoadErrorNotice what="テストの記録" />}
      <ExamRecordsPanel records={(records || []) as ExamRecord[]} />
    </section>
  );
}
