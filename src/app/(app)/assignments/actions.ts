'use server'

import { createClient } from "@/utils/supabase/server";
import { revalidatePath } from "next/cache";
import { resolveTemplate } from "@/lib/cbt/resolve";
import { renderProblem, isAnswerCorrect } from "@/lib/cbt/render";
import { flattenDeck, totalDeckWeight, drawDeckTemplateIds, type DeckItemInput, type DeckChildKind } from "@/lib/cbt/deck";
import { computeScoreAdjustment } from "@/lib/cbt/scoreAdjustment";
import {
  computeDeadlineExp,
  computeNoDeadlineExp,
  computePermanentExp,
  computeStreakDays,
  toJstDateStr,
  DEFAULT_EXP_RATES,
  type ExpRatesConfig,
} from "@/lib/cbt/expReward";
import { createAdminClient } from "@/utils/supabase/admin";
import type { TemplateKind, SubQuestionDef, PairItem, VariableDef, ResolvedVariables } from "@/lib/cbt/types";

// 一意制約に当たった
const UNIQUE_VIOLATION = '23505';

async function verifyStudent() {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) throw new Error('ログインしていません');
  return { supabase, userId: user.id };
}

type SupabaseClient = Awaited<ReturnType<typeof createClient>>;

interface AssignmentRow {
  id: string;
  deck_id: string;
  delivery_mode: 'deadline' | 'no_deadline' | 'permanent';
  due_at: string | null;
  grading_mode: 'manual' | 'auto_exact';
  created_at: string;
}

async function loadAssignment(supabase: SupabaseClient, assignmentId: string): Promise<AssignmentRow> {
  const { data, error } = await supabase
    .from('problem_assignments')
    .select('id, deck_id, delivery_mode, due_at, grading_mode, created_at')
    .eq('id', assignmentId)
    .single();
  if (error || !data) throw new Error('配信が見つかりません');
  return data as AssignmentRow;
}

// これまでの自己ベスト正答率(採点済みの過去挑戦の最大score)を取得する。
// deadline/no_deadlineどちらもEXPは「自己ベストからの上昇分」を元に計算するため共通化した。
// 取得に失敗したときに 0 として扱うと、自己ベストからの上昇分が満点扱いになり EXP を出しすぎるので、例外にする。
async function loadPreviousBestScore(supabase: SupabaseClient, assignmentId: string, userId: string): Promise<number> {
  const { data, error } = await supabase
    .from('problem_attempts')
    .select('score')
    .eq('assignment_id', assignmentId)
    .eq('student_id', userId)
    .eq('status', 'graded')
    .not('score', 'is', null)
    .order('score', { ascending: false })
    .limit(1);
  if (error) throw new Error(`これまでの得点の取得に失敗しました: ${error.message}`);
  return data && data.length > 0 ? Number(data[0].score) : 0;
}

// exp_rates(管理者が調整可能なEXP係数テーブル)を読み込む。行が無いキーは
// 実装イメージ文書(v4) 8.2節の既定値にフォールバックする。
async function loadExpRates(supabase: SupabaseClient): Promise<ExpRatesConfig> {
  const { data, error } = await supabase.from('exp_rates').select('key, value');
  if (error) throw new Error(`EXPの係数の取得に失敗しました: ${error.message}`);
  const byKey = new Map((data ?? []).map(r => [r.key as string, Number(r.value)]));
  return {
    singleBaseExp: byKey.get('single.base_exp') ?? DEFAULT_EXP_RATES.singleBaseExp,
    singleStreakBonusPerDay: byKey.get('single.streak_bonus_per_day') ?? DEFAULT_EXP_RATES.singleStreakBonusPerDay,
    singleStreakBonusCapDays: byKey.get('single.streak_bonus_cap_days') ?? DEFAULT_EXP_RATES.singleStreakBonusCapDays,
    assignmentBaseExp: byKey.get('assignment.base_exp') ?? DEFAULT_EXP_RATES.assignmentBaseExp,
  };
}

// デッキのツリーを、配信対象のデッキを起点にBFSで必要な分だけ読み込む
// (組織全体を読み込まず、参照されているデッキだけを辿る)。
async function loadDeckItemsRecursively(supabase: SupabaseClient, rootDeckId: string): Promise<Map<string, DeckItemInput[]>> {
  const itemsByDeck = new Map<string, DeckItemInput[]>();
  const visited = new Set<string>();
  let frontier = [rootDeckId];

  while (frontier.length > 0) {
    const toFetch = frontier.filter(id => !visited.has(id));
    toFetch.forEach(id => visited.add(id));
    if (toFetch.length === 0) break;

    const { data: rows, error } = await supabase
      .from('deck_items')
      .select('parent_deck_id, child_kind, child_deck_id, child_template_id, weight')
      .in('parent_deck_id', toFetch);
    if (error) throw new Error(`デッキの構成の取得に失敗しました: ${error.message}`);

    const nextFrontier: string[] = [];
    for (const row of rows ?? []) {
      const list = itemsByDeck.get(row.parent_deck_id) ?? [];
      const childKind = row.child_kind as DeckChildKind;
      const childId = childKind === 'deck' ? row.child_deck_id : row.child_template_id;
      list.push({ childKind, childId, weight: row.weight });
      itemsByDeck.set(row.parent_deck_id, list);
      if (childKind === 'deck' && row.child_deck_id) nextFrontier.push(row.child_deck_id);
    }
    frontier = nextFrontier;
  }

  return itemsByDeck;
}

interface TemplateRow {
  id: string;
  kind: TemplateKind;
  variables: VariableDef[];
  constraints: string[];
  problem_template: string;
  sub_questions: SubQuestionDef[];
  pairs: PairItem[];
}

async function loadTemplatesByIds(supabase: SupabaseClient, ids: string[]): Promise<Map<string, TemplateRow>> {
  const uniqueIds = [...new Set(ids)];
  const { data, error } = await supabase
    .from('problem_templates')
    .select('id, kind, variables, constraints, problem_template, sub_questions, pairs')
    .in('id', uniqueIds);
  if (error) throw new Error(`問題の取得に失敗しました: ${error.message}`);
  return new Map((data ?? []).map(t => [t.id, t as TemplateRow]));
}

export interface QuestionInstance {
  templateId: string;
  resolvedVariables: ResolvedVariables;
}

export interface ActionResult {
  ok: boolean;
  error?: string;
  attemptId?: string;
}

export async function startAttempt(assignmentId: string): Promise<ActionResult> {
  try {
    const { supabase, userId } = await verifyStudent();
    const assignment = await loadAssignment(supabase, assignmentId);

    // 締切後でも開始・解き直しは常に許可する(締切超過ペナルティは
    // 提出タイミングに応じてスコアに反映される。開始自体をブロックしない)。

    const itemsByDeck = await loadDeckItemsRecursively(supabase, assignment.deck_id);
    let leaves;
    try {
      leaves = flattenDeck(assignment.deck_id, itemsByDeck);
    } catch (e) {
      return { ok: false, error: e instanceof Error ? e.message : String(e) };
    }
    if (leaves.length === 0) {
      return { ok: false, error: 'このデッキには問題が登録されていません' };
    }

    const count = Math.max(1, Math.round(totalDeckWeight(leaves)));
    const drawnTemplateIds = drawDeckTemplateIds(leaves, count);
    const templateById = await loadTemplatesByIds(supabase, drawnTemplateIds);

    const questions: QuestionInstance[] = [];
    for (const templateId of drawnTemplateIds) {
      const template = templateById.get(templateId);
      if (!template) return { ok: false, error: `テンプレート(id=${templateId})が見つかりません` };

      const resolved = resolveTemplate({
        kind: template.kind,
        variables: template.variables,
        constraints: template.constraints,
        pairs: template.pairs,
      });
      if (!resolved.ok) {
        return { ok: false, error: `問題の生成に失敗しました: ${resolved.error}` };
      }
      questions.push({ templateId, resolvedVariables: resolved.values });
    }

    // 挑戦の作成はサーバーだけが行う(生徒が直接作れると、好きな問題で挑戦を作れてしまう)。
    // 配信が自分に向いていることは、上の loadAssignment が生徒の権限(RLS)で読めたことで確かめている。
    // 番号は「これまでの数 + 1」。同時に始めると同じ番号になり、一意制約(20261213130000)に当たるので数え直す。
    let data: { id: string } | null = null;
    for (let tries = 0; tries < 3 && !data; tries++) {
      const { count: attemptCount, error: countError } = await supabase
        .from('problem_attempts')
        .select('id', { count: 'exact', head: true })
        .eq('assignment_id', assignmentId)
        .eq('student_id', userId);
      if (countError) return { ok: false, error: `これまでの挑戦の取得に失敗しました: ${countError.message}` };

      const inserted = await createAdminClient().from('problem_attempts').insert({
        assignment_id: assignmentId,
        student_id: userId,
        attempt_number: (attemptCount ?? 0) + 1,
        questions,
      }).select('id').single();

      if (inserted.error && inserted.error.code !== UNIQUE_VIOLATION) {
        console.error('Failed to create attempt', inserted.error);
        return { ok: false, error: `問題の生成に失敗しました: ${inserted.error.message}` };
      }
      data = inserted.data;
    }
    if (!data) return { ok: false, error: '問題の生成に失敗しました。もう一度お試しください' };

    revalidatePath(`/assignments/${assignmentId}`);
    revalidatePath('/assignments');
    return { ok: true, attemptId: data.id };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : String(e) };
  }
}

export async function retryAttempt(assignmentId: string): Promise<ActionResult> {
  return startAttempt(assignmentId);
}

export interface SubResultRow {
  label: string;
  points: number;
  earnedPoints: number;
  submittedAnswer: string;
  correct: boolean;
}

export interface SubmitAttemptInput {
  attemptId: string;
  assignmentId: string;
  work: string;
  answers: string[][]; // answers[問題index][小問index]
}

export async function submitAttempt(input: SubmitAttemptInput): Promise<ActionResult> {
  try {
    const { supabase, userId } = await verifyStudent();

    const { data: attempt, error: attemptError } = await supabase
      .from('problem_attempts')
      .select('id, student_id, assignment_id, questions, status')
      .eq('id', input.attemptId)
      .single();

    if (attemptError || !attempt) return { ok: false, error: '挑戦が見つかりません' };
    if (attempt.student_id !== userId) return { ok: false, error: '権限がありません' };
    // 別の配信の ID を渡されると、その配信の区分・自己ベストで EXP を計算してしまうので照合する
    if (attempt.assignment_id !== input.assignmentId) return { ok: false, error: '挑戦と配信が一致しません' };
    if (attempt.status !== 'in_progress') return { ok: false, error: 'この挑戦はすでに提出済みです' };

    const questions = attempt.questions as QuestionInstance[];
    if (!Array.isArray(input.answers) || input.answers.length !== questions.length) {
      return { ok: false, error: '解答の数が問題数と一致しません' };
    }
    if (input.answers.some(qa => !Array.isArray(qa) || qa.some(a => typeof a !== 'string' || !a.trim()))) {
      return { ok: false, error: 'すべての解答欄を入力してください' };
    }

    const assignment = await loadAssignment(supabase, input.assignmentId);
    const templateById = await loadTemplatesByIds(supabase, questions.map(q => q.templateId));

    let score: number | null = null;
    let subResults: SubResultRow[][] | null = null;
    let expAwarded: number | null = null;
    const now = new Date().toISOString();

    if (assignment.grading_mode === 'auto_exact') {
      let totalPoints = 0;
      let earnedTotal = 0;
      subResults = questions.map((q, qi) => {
        const template = templateById.get(q.templateId);
        if (!template) throw new Error(`テンプレート(id=${q.templateId})が見つかりません`);

        const { subAnswers } = renderProblem(
          { kind: template.kind, problem_template: template.problem_template, subQuestions: template.sub_questions, pairs: template.pairs },
          q.resolvedVariables,
        );
        const qAnswers = input.answers[qi] ?? [];
        if (qAnswers.length !== subAnswers.length) {
          throw new Error('解答の数が小問の数と一致しません');
        }

        return subAnswers.map((sa, si) => {
          const submittedAnswer = qAnswers[si] ?? '';
          const correct = isAnswerCorrect(submittedAnswer, sa.answerTexts);
          totalPoints += sa.points;
          const earnedPoints = correct ? sa.points : 0;
          earnedTotal += earnedPoints;
          return { label: sa.label, points: sa.points, earnedPoints, submittedAnswer, correct };
        });
      });
      score = totalPoints > 0 ? (earnedTotal / totalPoints) * 100 : 0;

      // EXP付与(フェーズ4)。配信区分ごとに計算式が異なる(実装イメージ文書v4 8.1節)。
      // 手動採点(grading_mode='manual')は現状このブランチに到達しないため対象外
      // (教師の採点UI実装時にあらためて別途フックする必要がある)。
      const rates = await loadExpRates(supabase);
      if (assignment.delivery_mode === 'deadline') {
        const { multiplier } = computeScoreAdjustment({
          deliveryMode: assignment.delivery_mode,
          dueAt: assignment.due_at,
          submittedAt: now,
        });
        const previousBest = await loadPreviousBestScore(supabase, input.assignmentId, userId);
        expAwarded = computeDeadlineExp(score, previousBest, multiplier, rates.assignmentBaseExp);
      } else if (assignment.delivery_mode === 'no_deadline') {
        const previousBest = await loadPreviousBestScore(supabase, input.assignmentId, userId);
        expAwarded = computeNoDeadlineExp(score, previousBest, rates.assignmentBaseExp);
      } else {
        const { data: priorAttempts, error: priorError } = await supabase
          .from('problem_attempts')
          .select('submitted_at')
          .eq('assignment_id', input.assignmentId)
          .eq('student_id', userId)
          .eq('status', 'graded')
          .not('submitted_at', 'is', null);
        if (priorError) throw new Error(`これまでの提出の取得に失敗しました: ${priorError.message}`);
        const pastDates = (priorAttempts ?? []).map(a => toJstDateStr(a.submitted_at as string));
        const streakDays = computeStreakDays(pastDates, toJstDateStr(now));
        expAwarded = computePermanentExp(streakDays, rates);
      }
      // 生徒の EXP は整数なので、付与する量も表示する量も整数に丸める
      expAwarded = Math.max(0, Math.round(expAwarded));
    }

    // 採点結果の保存と EXP の付与を DB の中で1つのトランザクションにする。in_progress の挑戦だけを
    // 更新するので、同じ挑戦を同時に2回提出しても1回しか通らない(EXP も1回だけ)。
    const { data: finalized, error } = await createAdminClient().rpc('finalize_attempt', {
      p_attempt_id: input.attemptId,
      p_student_id: userId,
      p_submitted_work: input.work,
      p_submitted_answers: input.answers,
      p_status: assignment.grading_mode === 'auto_exact' ? 'graded' : 'submitted',
      p_sub_results: subResults,
      p_score: score,
      p_exp: expAwarded,
      p_submitted_at: now,
    });

    if (error) {
      console.error('Failed to submit attempt', error);
      return { ok: false, error: `提出に失敗しました: ${error.message}` };
    }
    if (!(finalized as { finalized: boolean }[] | null)?.[0]?.finalized) {
      return { ok: false, error: 'この挑戦はすでに提出済みです' };
    }

    revalidatePath(`/assignments/${input.assignmentId}`);
    revalidatePath('/assignments');
    return { ok: true };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : String(e) };
  }
}
