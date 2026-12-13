import { createClient } from "@/utils/supabase/server";
import { redirect } from "next/navigation";

// 実力診断テストは実装中。以前の3問はダミーで、「AI診断」と書きながら AI を使っていなかったので問題ごと外した。
// 提出の処理(actions.ts の submitExam)は、作り直すときのために残してある。
export default async function ExamPage() {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();

  if (!user) redirect('/login');

  return (
    <section className="flex-1 flex flex-col items-center justify-center gap-4 max-w-[600px] mx-auto w-full px-6 py-16 text-center">
      <span className="px-3 py-1 bg-amber-100 text-amber-700 dark:bg-amber-900/30 dark:text-amber-400 rounded-full text-xs font-bold">
        <i className="fa-solid fa-person-digging mr-1"></i>実装中
      </span>
      <h2 className="text-xl font-black font-title text-slate-800 dark:text-white">実力診断テストは準備中です</h2>
      <p className="text-sm text-slate-500 dark:text-slate-400">公開までもうしばらくお待ちください。</p>
    </section>
  );
}
