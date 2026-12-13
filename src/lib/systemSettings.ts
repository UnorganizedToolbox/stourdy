import type { SupabaseClient } from '@supabase/supabase-js';

// 全体の設定(system_settings 表)。読むのはログインしている全員、書くのは管理者だけ(RLS)。
// 以前は student_activity_logs に SYSTEM_CONFIG の行として保存していたが、その表の RLS では
// 管理者の行が生徒から見えず、質問の受付を停止しても生徒に効いていなかった。

// 質問の受付が許可されているか。取得に失敗したら null(呼び出し側で扱いを決める)。
export async function loadQuestionsEnabled(supabase: SupabaseClient): Promise<boolean | null> {
  const { data, error } = await supabase
    .from('system_settings')
    .select('value')
    .eq('key', 'questions_enabled')
    .maybeSingle();
  if (error) {
    console.error('Failed to load questions_enabled', error);
    return null;
  }
  // 行がなければ許可
  return data ? data.value !== false : true;
}
