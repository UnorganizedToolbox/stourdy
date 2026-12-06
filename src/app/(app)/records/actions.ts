'use server'

import { createClient } from "@/utils/supabase/server";
import { revalidatePath } from "next/cache";
import { validateExamRecordInput, type ExamRecordInput } from "@/lib/examRecords";

export type RecordActionResult = { ok: true } | { ok: false; error: string };

// 誰の記録を書くかを決める。生徒は自分の記録だけ。教師は自分の団体の生徒、管理者は全生徒。
// (RLS でも同じ制限をかけているが、0行更新を黙って成功扱いにしないためここでも確かめる)
async function resolveTarget(studentId: string | undefined) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) throw new Error('ログインしていません');

  const { data: me } = await supabase.from('profiles').select('role, organization_id').eq('id', user.id).single();
  if (!me) throw new Error('プロフィールが見つかりません');

  if (me.role === 'student') {
    if (studentId && studentId !== user.id) throw new Error('自分の記録だけを編集できます');
    return { supabase, userId: user.id, targetId: user.id };
  }
  if (!studentId) throw new Error('生徒を指定してください');
  const { data: target } = await supabase.from('profiles').select('role, organization_id').eq('id', studentId).single();
  if (!target || target.role !== 'student') throw new Error('生徒が見つかりません');
  if (me.role === 'teacher' && (!me.organization_id || target.organization_id !== me.organization_id)) {
    throw new Error('自分の団体の生徒の記録だけを編集できます');
  }
  if (me.role !== 'teacher' && me.role !== 'admin') throw new Error('権限がありません');
  return { supabase, userId: user.id, targetId: studentId };
}

function revalidate(targetId: string) {
  revalidatePath('/records');
  revalidatePath(`/admin/student/${targetId}`);
}

export async function saveExamRecord(input: ExamRecordInput & { id?: string; studentId?: string }): Promise<RecordActionResult> {
  try {
    const invalid = validateExamRecordInput(input);
    if (invalid) return { ok: false, error: invalid };
    const { supabase, userId, targetId } = await resolveTarget(input.studentId);

    const row = {
      title: input.title.trim(),
      category: input.category,
      subject: input.subject.trim(),
      score: input.score,
      max_score: input.maxScore,
      average_score: input.averageScore,
      taken_on: input.takenOn,
      note: input.note.trim() || null,
    };

    if (input.id) {
      const { data, error } = await supabase.from('exam_records').update(row).eq('id', input.id).eq('student_id', targetId).select('id');
      if (error) return { ok: false, error: `保存に失敗しました: ${error.message}` };
      if (!data || data.length === 0) return { ok: false, error: '記録が見つからないか、編集する権限がありません' };
    } else {
      const { error } = await supabase.from('exam_records').insert({ ...row, student_id: targetId, created_by: userId });
      if (error) return { ok: false, error: `保存に失敗しました: ${error.message}` };
    }
    revalidate(targetId);
    return { ok: true };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : '保存に失敗しました' };
  }
}

export async function deleteExamRecord(id: string, studentId?: string): Promise<RecordActionResult> {
  try {
    const { supabase, targetId } = await resolveTarget(studentId);
    const { data, error } = await supabase.from('exam_records').delete().eq('id', id).eq('student_id', targetId).select('id');
    if (error) return { ok: false, error: `削除に失敗しました: ${error.message}` };
    if (!data || data.length === 0) return { ok: false, error: '記録が見つからないか、削除する権限がありません' };
    revalidate(targetId);
    return { ok: true };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : '削除に失敗しました' };
  }
}
