'use server'

import { createClient } from "@/utils/supabase/server";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { flattenDeck, totalDeckWeight, DECK_MAX_QUESTIONS, type DeckItemInput, type DeckChildKind } from "@/lib/cbt/deck";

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

export interface DeckItemForm {
  childKind: DeckChildKind;
  childId: string;
  weight: number;
}

export interface DeckInput {
  id?: string;
  // 管理者が明示指定する場合のみ。空文字・未指定はオフィシャル(団体に属さず、全教師が使える)。
  organizationId?: string;
  title: string;
  items: DeckItemForm[];
  // 'kyotsu' のデッキの結果は、生徒のダッシュボードで共通テスト類題の成長予測に使う
  examCategory?: 'kyotsu' | null;
}

export interface SaveDeckResult {
  ok: boolean;
  error?: string;
  id?: string;
}

function sanitizeItems(input: unknown): DeckItemForm[] {
  if (!Array.isArray(input)) throw new Error('デッキの子要素の形式が不正です');
  const list = input.map((raw, i) => {
    if (!raw || typeof raw !== 'object') throw new Error(`子要素[${i}]の形式が不正です`);
    const item = raw as Record<string, unknown>;
    const childKind = item.childKind as DeckChildKind;
    const childId = String(item.childId ?? '').trim();
    const weight = Number(item.weight);
    if (childKind !== 'deck' && childKind !== 'template') throw new Error(`子要素[${i}]の種別が不正です`);
    if (!childId) throw new Error(`子要素[${i}]の参照先が選択されていません`);
    if (!Number.isFinite(weight) || weight <= 0) throw new Error(`子要素[${i}]の重みは正の数で指定してください`);
    return { childKind, childId, weight };
  });
  if (list.length === 0) throw new Error('子要素(サブデッキまたは問題)を1つ以上追加してください');
  return list;
}

// 団体のデッキ(とオフィシャルのデッキ)の構成をitemsByDeck形式で読み込む(循環参照・重み検証用)。
// 団体のデッキはオフィシャルのデッキを子に持てるので、両方を読む。organizationId が null なら
// オフィシャルのデッキだけ。
async function loadOrgDeckItemsMap(
  supabase: Awaited<ReturnType<typeof createClient>>,
  organizationId: string | null,
): Promise<Map<string, DeckItemInput[]>> {
  const deckQuery = supabase.from('problem_decks').select('id');
  const { data: decks } = organizationId
    ? await deckQuery.or(`organization_id.eq.${organizationId},organization_id.is.null`)
    : await deckQuery.is('organization_id', null);
  const deckIds = (decks ?? []).map(d => d.id);
  if (deckIds.length === 0) return new Map();

  const { data: items } = await supabase
    .from('deck_items')
    .select('parent_deck_id, child_kind, child_deck_id, child_template_id, weight')
    .in('parent_deck_id', deckIds);

  const map = new Map<string, DeckItemInput[]>();
  for (const row of items ?? []) {
    const list = map.get(row.parent_deck_id) ?? [];
    list.push({
      childKind: row.child_kind as DeckChildKind,
      childId: row.child_kind === 'deck' ? row.child_deck_id : row.child_template_id,
      weight: row.weight,
    });
    map.set(row.parent_deck_id, list);
  }
  return map;
}

export async function saveDeck(input: DeckInput): Promise<SaveDeckResult> {
  try {
    const { supabase, userId, callerRole, callerOrgId } = await verifyAdminOrTeacher();

    const title = input.title.trim();
    if (!title) return { ok: false, error: 'タイトルを入力してください' };

    let items: DeckItemForm[];
    try {
      items = sanitizeItems(input.items);
    } catch (e) {
      return { ok: false, error: e instanceof Error ? e.message : String(e) };
    }

    const weightSum = items.reduce((s, i) => s + i.weight, 0);
    if (weightSum > DECK_MAX_QUESTIONS) {
      return { ok: false, error: `このデッキの重み合計(${weightSum})が上限(${DECK_MAX_QUESTIONS}問)を超えています` };
    }

    let organizationId: string | null;
    if (callerRole === 'teacher') {
      if (!callerOrgId) return { ok: false, error: 'あなたは団体に所属していません' };
      organizationId = callerOrgId;
    } else {
      organizationId = input.organizationId || null;
    }

    // RLS では他団体・オフィシャルの行の更新は0件になるだけでエラーにならないため、ここで明示的に断る
    if (input.id && callerRole === 'teacher') {
      const { data: existing } = await supabase.from('problem_decks').select('organization_id').eq('id', input.id).single();
      if (!existing || existing.organization_id !== callerOrgId) {
        return { ok: false, error: 'オフィシャルや他の団体のデッキは編集できません' };
      }
    }

    // 子に入れられるのは、同じ団体のものとオフィシャルのもの。オフィシャルのデッキにはオフィシャルのものだけ
    // (団体の問題が入ると、その団体以外の教師には中身が見えない部品になるため)。
    const childError = await checkChildScopes(supabase, items, organizationId);
    if (childError) return { ok: false, error: childError };

    // 循環参照チェック: 組織内の既存デッキ構成に、このデッキの新しい構成を重ねてflattenしてみる
    const deckKey = input.id ?? '__new__';
    const itemsByDeck = await loadOrgDeckItemsMap(supabase, organizationId);
    itemsByDeck.set(deckKey, items.map(i => ({ childKind: i.childKind, childId: i.childId, weight: i.weight })));
    try {
      const leaves = flattenDeck(deckKey, itemsByDeck);
      if (leaves.length === 0) {
        return { ok: false, error: 'デッキの中に問題テンプレートが1つも含まれていません(空のサブデッキだけでは保存できません)' };
      }
      if (totalDeckWeight(leaves) <= 0) {
        return { ok: false, error: 'デッキの重み合計が0以下です' };
      }
    } catch (e) {
      return { ok: false, error: e instanceof Error ? e.message : String(e) };
    }

    const deckRow = {
      teacher_id: userId,
      organization_id: organizationId,
      title,
      exam_category: input.examCategory === 'kyotsu' ? 'kyotsu' : null,
      updated_at: new Date().toISOString(),
    };

    let deckId = input.id;
    if (deckId) {
      const { error } = await supabase.from('problem_decks').update(deckRow).eq('id', deckId);
      if (error) return { ok: false, error: `デッキの更新に失敗しました: ${error.message}` };
    } else {
      const { data, error } = await supabase.from('problem_decks').insert(deckRow).select('id').single();
      if (error) return { ok: false, error: `デッキの作成に失敗しました: ${error.message}` };
      deckId = data.id;
    }

    // 子要素は毎回まるごと入れ替える(削除して作り直す)
    const { error: deleteError } = await supabase.from('deck_items').delete().eq('parent_deck_id', deckId);
    if (deleteError) return { ok: false, error: `デッキ構成の更新に失敗しました: ${deleteError.message}` };

    const { error: insertError } = await supabase.from('deck_items').insert(
      items.map((item, idx) => ({
        parent_deck_id: deckId,
        position: idx,
        child_kind: item.childKind,
        child_deck_id: item.childKind === 'deck' ? item.childId : null,
        child_template_id: item.childKind === 'template' ? item.childId : null,
        weight: item.weight,
      })),
    );
    if (insertError) return { ok: false, error: `デッキ構成の保存に失敗しました: ${insertError.message}` };

    revalidatePath('/admin/decks');
    if (input.id) revalidatePath(`/admin/decks/${input.id}/edit`);
    return { ok: true, id: deckId };
  } catch (e) {
    console.error('Unexpected error in saveDeck', e);
    return { ok: false, error: e instanceof Error ? e.message : String(e) };
  }
}

export async function deleteDeck(id: string) {
  const { supabase, callerRole, callerOrgId } = await verifyAdminOrTeacher();

  const { data: existing } = await supabase.from('problem_decks').select('organization_id').eq('id', id).single();
  if (!existing) throw new Error('デッキが見つかりません');
  if (callerRole === 'teacher' && existing.organization_id !== callerOrgId) {
    throw new Error('オフィシャルや他の団体のデッキは削除できません');
  }

  const { data: assignments, error: assignmentsError } = await supabase.from('problem_assignments').select('id').eq('deck_id', id).limit(1);
  if (assignmentsError) throw new Error('配信に使われているかを確認できなかったため、削除しませんでした');
  if (assignments && assignments.length > 0) {
    throw new Error('配信に使われているため削除できません。先に配信を削除してください。');
  }

  const { data: referencingItems, error: refError } = await supabase
    .from('deck_items')
    .select('parent_deck_id, problem_decks:parent_deck_id (title)')
    .eq('child_deck_id', id);
  if (refError) throw new Error('他のデッキから使われているかを確認できなかったため、削除しませんでした');

  if (referencingItems && referencingItems.length > 0) {
    const titles = referencingItems.map(r => (r.problem_decks as unknown as { title: string } | null)?.title || '?').join('、');
    throw new Error(`他のデッキ(${titles})から参照されているため削除できません。先にそちらの構成から外してください。`);
  }

  const { error } = await supabase.from('problem_decks').delete().eq('id', id);
  if (error) throw new Error(`デッキの削除に失敗しました: ${error.message}`);

  revalidatePath('/admin/decks');
  redirect('/admin/decks');
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export interface PickerOption {
  id: string;
  title: string;
  official: boolean;
}

// デッキに入れられる候補。organizationId が空ならオフィシャルのデッキを作っているので、オフィシャルだけ。
export async function listTemplatesForPicker(organizationId: string): Promise<PickerOption[]> {
  const { supabase, callerRole, callerOrgId } = await verifyAdminOrTeacher();
  // 教師は自分の団体(とオフィシャル)だけ。引数は管理者がどの団体のデッキを作っているかを表す。
  if (callerRole === 'teacher') organizationId = callerOrgId ?? '';
  const query = supabase.from('problem_templates').select('id, title, organization_id').order('title');
  const { data } = UUID_RE.test(organizationId)
    ? await query.or(`organization_id.eq.${organizationId},organization_id.is.null`)
    : await query.is('organization_id', null);
  return (data || []).map(t => ({ id: t.id, title: t.title, official: t.organization_id === null }));
}

export async function listDecksForPicker(organizationId: string, excludeDeckId?: string): Promise<PickerOption[]> {
  const { supabase, callerRole, callerOrgId } = await verifyAdminOrTeacher();
  // 教師は自分の団体(とオフィシャル)だけ。引数は管理者がどの団体のデッキを作っているかを表す。
  if (callerRole === 'teacher') organizationId = callerOrgId ?? '';
  let query = supabase.from('problem_decks').select('id, title, organization_id').eq('is_implicit', false).order('title');
  query = UUID_RE.test(organizationId)
    ? query.or(`organization_id.eq.${organizationId},organization_id.is.null`)
    : query.is('organization_id', null);
  if (excludeDeckId) query = query.neq('id', excludeDeckId);
  const { data } = await query;
  return (data || []).map(d => ({ id: d.id, title: d.title, official: d.organization_id === null }));
}

async function checkChildScopes(
  supabase: Awaited<ReturnType<typeof createClient>>,
  items: DeckItemForm[],
  organizationId: string | null,
): Promise<string | null> {
  const templateIds = items.filter(i => i.childKind === 'template').map(i => i.childId);
  const deckIds = items.filter(i => i.childKind === 'deck').map(i => i.childId);
  const [{ data: templates }, { data: decks }] = await Promise.all([
    templateIds.length > 0
      ? supabase.from('problem_templates').select('id, title, organization_id').in('id', templateIds)
      : Promise.resolve({ data: [] as { id: string; title: string; organization_id: string | null }[] }),
    deckIds.length > 0
      ? supabase.from('problem_decks').select('id, title, organization_id').in('id', deckIds)
      : Promise.resolve({ data: [] as { id: string; title: string; organization_id: string | null }[] }),
  ]);
  const found = [...(templates || []), ...(decks || [])];
  if (found.length < new Set([...templateIds, ...deckIds]).size) return '選択した問題またはサブデッキが見つかりません';
  const bad = found.filter(r => r.organization_id !== null && r.organization_id !== organizationId);
  if (bad.length > 0) {
    return organizationId
      ? `他の団体の問題・デッキは入れられません(${bad.map(b => b.title).join('、')})`
      : `オフィシャルのデッキには団体の問題・デッキは入れられません(${bad.map(b => b.title).join('、')})`;
  }
  return null;
}

export async function listOrganizationsForAdmin(): Promise<{ id: string; name: string }[]> {
  const { supabase, callerRole } = await verifyAdminOrTeacher();
  if (callerRole !== 'admin') return [];
  const { data } = await supabase.from('organizations').select('id, name').order('name');
  return data || [];
}
