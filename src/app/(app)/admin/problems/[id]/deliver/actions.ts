'use server'

import { createClient } from "@/utils/supabase/server";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";

async function verifyAdminOrTeacher() {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) throw new Error('ログインしていません');

  const { data: profile } = await supabase.from('profiles').select('role, organization_id').eq('id', user.id).single();
  if (profile?.role !== 'admin' && profile?.role !== 'teacher') throw new Error('権限がありません');

  return {
    supabase,
    userId: user.id,
    callerRole: profile.role as 'admin' | 'teacher',
    callerOrgId: profile.organization_id as string | null,
  };
}

// organization: 配信した教師の団体の全員(教師用) / organizations: チェックした団体の全員(管理者用)
export type TargetType = 'organization' | 'organizations' | 'students' | 'all';
export type DeliveryMode = 'deadline' | 'no_deadline' | 'permanent';
export type GradingMode = 'manual' | 'auto_exact';

export interface AssignmentInput {
  templateId?: string; // 単一テンプレートを配信する場合(内部で1件だけのデッキに包む)
  deckId?: string; // デッキを配信する場合
  targetType: TargetType;
  targetStudentIds: string[];
  targetOrganizationIds: string[];
  deliveryMode: DeliveryMode;
  dueAt: string | null;
  gradingMode: GradingMode;
}

export interface CreateAssignmentResult {
  ok: boolean;
  error?: string;
  id?: string;
}

export async function createAssignment(input: AssignmentInput): Promise<CreateAssignmentResult> {
  try {
    const { supabase, userId, callerRole, callerOrgId } = await verifyAdminOrTeacher();

    let deckId: string;

    if (input.templateId) {
      const { data: template } = await supabase
        .from('problem_templates')
        .select('id, organization_id, title')
        .eq('id', input.templateId)
        .single();

      if (!template) return { ok: false, error: 'テンプレートが見つかりません' };
      if (callerRole === 'teacher' && (!callerOrgId || (template.organization_id !== null && template.organization_id !== callerOrgId))) {
        return { ok: false, error: '自分の団体のテンプレートとオフィシャルのテンプレートのみ配信できます' };
      }

      // このテンプレート1つだけを含む非表示のデッキを作成する(デッキ管理画面には出てこない)。
      // 教師が作る場合は教師の団体のデッキにする(オフィシャルのテンプレートを配信するときも同じ)。
      const { data: implicitDeck, error: deckError } = await supabase.from('problem_decks').insert({
        teacher_id: userId,
        organization_id: callerRole === 'teacher' ? callerOrgId : template.organization_id,
        title: template.title,
        is_implicit: true,
      }).select('id').single();
      if (deckError || !implicitDeck) return { ok: false, error: `内部デッキの作成に失敗しました: ${deckError?.message}` };

      const { error: itemError } = await supabase.from('deck_items').insert({
        parent_deck_id: implicitDeck.id,
        position: 0,
        child_kind: 'template',
        child_template_id: input.templateId,
        weight: 1,
      });
      if (itemError) return { ok: false, error: `内部デッキの構成に失敗しました: ${itemError.message}` };

      deckId = implicitDeck.id;
    } else if (input.deckId) {
      const { data: deck } = await supabase
        .from('problem_decks')
        .select('id, organization_id')
        .eq('id', input.deckId)
        .single();

      if (!deck) return { ok: false, error: 'デッキが見つかりません' };
      if (callerRole === 'teacher' && (!callerOrgId || (deck.organization_id !== null && deck.organization_id !== callerOrgId))) {
        return { ok: false, error: '自分の団体のデッキとオフィシャルのデッキのみ配信できます' };
      }
      deckId = input.deckId;
    } else {
      return { ok: false, error: '配信対象(テンプレートまたはデッキ)が指定されていません' };
    }

    const targetError = await checkTarget(supabase, callerRole, callerOrgId, input);
    if (targetError) return { ok: false, error: targetError };

    // 教師の配信は教師の団体に属する(RLS で同じ団体の教師だけが管理できる)。管理者の配信は団体に属さない。
    const { data, error } = await supabase.from('problem_assignments').insert({
      deck_id: deckId,
      teacher_id: userId,
      organization_id: callerRole === 'teacher' ? callerOrgId : null,
      target_type: input.targetType,
      target_student_ids: input.targetType === 'students' ? input.targetStudentIds : [],
      target_organization_ids: input.targetType === 'organizations' ? input.targetOrganizationIds : [],
      delivery_mode: input.deliveryMode,
      due_at: input.deliveryMode === 'deadline' ? input.dueAt : null,
      grading_mode: input.gradingMode,
    }).select('id').single();

    if (error) {
      console.error('Failed to create assignment', error);
      return { ok: false, error: `配信の作成に失敗しました: ${error.message}` };
    }

    revalidatePath('/admin/assignments');
    return { ok: true, id: data.id };
  } catch (e) {
    console.error('Unexpected error in createAssignment', e);
    return { ok: false, error: e instanceof Error ? e.message : String(e) };
  }
}

export interface UpdateAssignmentInput {
  targetType: TargetType;
  targetStudentIds: string[];
  targetOrganizationIds: string[];
  deliveryMode: DeliveryMode;
  dueAt: string | null;
  gradingMode: GradingMode;
}

// 配信中の課題の対象・期限・採点方法を変更する(配信先のデッキ/テンプレート
// 自体は変更しない)。
export async function updateAssignment(assignmentId: string, input: UpdateAssignmentInput): Promise<CreateAssignmentResult> {
  try {
    const { supabase, callerRole, callerOrgId } = await verifyAdminOrTeacher();

    const { data: assignment } = await supabase
      .from('problem_assignments')
      .select('id, organization_id')
      .eq('id', assignmentId)
      .single();
    if (!assignment) return { ok: false, error: '配信が見つかりません' };
    if (callerRole === 'teacher' && (!callerOrgId || assignment.organization_id !== callerOrgId)) {
      return { ok: false, error: '自分の団体の配信のみ編集できます' };
    }

    const targetError = await checkTarget(supabase, callerRole, callerOrgId, input, assignment.organization_id);
    if (targetError) return { ok: false, error: targetError };

    const { error } = await supabase.from('problem_assignments').update({
      target_type: input.targetType,
      target_student_ids: input.targetType === 'students' ? input.targetStudentIds : [],
      target_organization_ids: input.targetType === 'organizations' ? input.targetOrganizationIds : [],
      delivery_mode: input.deliveryMode,
      due_at: input.deliveryMode === 'deadline' ? input.dueAt : null,
      grading_mode: input.gradingMode,
    }).eq('id', assignmentId);

    if (error) {
      console.error('Failed to update assignment', error);
      return { ok: false, error: `配信の更新に失敗しました: ${error.message}` };
    }

    revalidatePath('/admin/assignments');
    return { ok: true, id: assignmentId };
  } catch (e) {
    console.error('Unexpected error in updateAssignment', e);
    return { ok: false, error: e instanceof Error ? e.message : String(e) };
  }
}

// 配信先の検査。教師は自分の団体の全員か、自分の団体の生徒個人だけ。管理者は全員・複数団体・生徒個人。
// assignmentOrgId は編集時の既存の配信の団体(管理者が過去に作った「1団体」の配信を編集する場合に使う)。
async function checkTarget(
  supabase: Awaited<ReturnType<typeof createClient>>,
  callerRole: 'admin' | 'teacher',
  callerOrgId: string | null,
  input: { targetType: TargetType; targetStudentIds: string[]; targetOrganizationIds: string[]; deliveryMode: DeliveryMode; dueAt: string | null },
  assignmentOrgId: string | null = null,
): Promise<string | null> {
  if (input.deliveryMode === 'deadline' && !input.dueAt) return '締切日時を入力してください';

  switch (input.targetType) {
    case 'all':
      return callerRole === 'admin' ? null : '団体を問わず全員への配信は管理者のみ選択できます';
    case 'organizations':
      if (callerRole !== 'admin') return '団体を選んでの配信は管理者のみ選択できます';
      return input.targetOrganizationIds.length > 0 ? null : '配信先の団体を1つ以上選択してください';
    case 'organization':
      if (callerRole === 'teacher') return callerOrgId ? null : 'あなたは団体に所属していません';
      return assignmentOrgId ? null : '配信先の団体を選択してください';
    case 'students': {
      if (input.targetStudentIds.length === 0) return '配信先の生徒を1人以上選択してください';
      if (callerRole === 'admin') return null;
      const { data } = await supabase
        .from('profiles')
        .select('id')
        .in('id', input.targetStudentIds)
        .eq('organization_id', callerOrgId)
        .eq('role', 'student');
      return (data?.length ?? 0) === new Set(input.targetStudentIds).size ? null : '自分の団体の生徒だけを選択してください';
    }
    default:
      return '配信先の種類が不正です';
  }
}

export async function deleteAssignment(id: string) {
  const { supabase } = await verifyAdminOrTeacher();

  const { error } = await supabase.from('problem_assignments').delete().eq('id', id);
  if (error) {
    console.error('Failed to delete assignment', error);
    throw new Error(`配信の削除に失敗しました: ${error.message}`);
  }

  revalidatePath('/admin/assignments');
  redirect('/admin/assignments');
}

export async function listOrganizationStudents(organizationId: string): Promise<{ id: string; name: string; student_id: string }[]> {
  const { supabase } = await verifyAdminOrTeacher();

  const { data } = await supabase
    .from('profiles')
    .select('id, name, student_id')
    .eq('organization_id', organizationId)
    .eq('role', 'student')
    .eq('status', 'active')
    .order('name');

  return data || [];
}
