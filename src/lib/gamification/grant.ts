import { createAdminClient } from '@/utils/supabase/admin';

// EXP・学習時間の加算はここを通す。DB の関数(grant_exp・add_study_minutes)が1回の更新で足すので、
// 同時に付与しても片方が消えない。関数は service_role からしか呼べない(生徒が直接呼んで EXP を
// 増やせないようにするため)。呼び出し側は、付与してよいことをサーバーで確かめてから呼ぶこと。

export interface LevelUp {
  oldLevel: number;
  newLevel: number;
  rewardStones: number;
}

interface GrantRow {
  old_level: number;
  new_level: number;
  reward_stones: number;
}

export function toLevelUp(row: GrantRow | null | undefined): LevelUp | null {
  if (!row || row.old_level === null || row.new_level === null) return null;
  if (row.new_level <= row.old_level) return null;
  return { oldLevel: row.old_level, newLevel: row.new_level, rewardStones: row.reward_stones };
}

// amount は DB の中で整数に丸める(0以下なら何もしない)。
export async function grantExp(userId: string, amount: number): Promise<LevelUp | null> {
  if (!(amount > 0)) return null;
  const { data, error } = await createAdminClient().rpc('grant_exp', { p_user_id: userId, p_amount: amount });
  if (error) throw new Error(`EXPの付与に失敗しました: ${error.message}`);
  return toLevelUp((data as GrantRow[] | null)?.[0]);
}

export async function addStudyMinutes(userId: string, minutes: number): Promise<void> {
  if (!(minutes > 0)) return;
  const { error } = await createAdminClient().rpc('add_study_minutes', { p_user_id: userId, p_minutes: Math.round(minutes) });
  if (error) throw new Error(`学習時間の記録に失敗しました: ${error.message}`);
}
