-- オフィシャル(管理者が作る、団体に属さない)問題・デッキと、複数団体への配信。
--
-- - problem_templates / problem_decks の organization_id が NULL のものを「オフィシャル」とする。
--   教師は全員がこれを閲覧し、自分の団体のデッキに組み込んだり配信したりできる。編集・削除は管理者のみ
--   (既存の教師用 UPDATE/DELETE ポリシーは is_teacher_of(NULL) = false なので、そのまま管理者専用になる)。
-- - 配信(problem_assignments)に target_type 'organizations'(チェックした複数の団体)を追加する。
--   管理者の配信は団体に属さないことがあるので organization_id を NULL 可にする。

-- 呼び出し元が教師かどうか(団体を問わない)。is_teacher_of と同じく再帰を避けるため SECURITY DEFINER。
CREATE OR REPLACE FUNCTION public.is_teacher()
RETURNS boolean AS $$
  SELECT EXISTS (SELECT 1 FROM public.profiles WHERE id = auth.uid() AND role = 'teacher' AND organization_id IS NOT NULL);
$$ LANGUAGE sql SECURITY DEFINER STABLE SET search_path = public;

GRANT EXECUTE ON FUNCTION public.is_teacher() TO anon, authenticated;

CREATE POLICY "Teachers can view official templates" ON public.problem_templates
  FOR SELECT USING (organization_id IS NULL AND public.is_teacher());

CREATE POLICY "Teachers can view official decks" ON public.problem_decks
  FOR SELECT USING (organization_id IS NULL AND public.is_teacher());

CREATE POLICY "Teachers can view official deck items" ON public.deck_items
  FOR SELECT USING (EXISTS (
    SELECT 1 FROM public.problem_decks d
    WHERE d.id = deck_items.parent_deck_id AND d.organization_id IS NULL AND public.is_teacher()
  ));

-- 複数団体への配信
ALTER TABLE public.problem_assignments ALTER COLUMN organization_id DROP NOT NULL;
ALTER TABLE public.problem_assignments ADD COLUMN target_organization_ids uuid[] NOT NULL DEFAULT '{}';

ALTER TABLE public.problem_assignments DROP CONSTRAINT IF EXISTS problem_assignments_target_type_check;
ALTER TABLE public.problem_assignments ADD CONSTRAINT problem_assignments_target_type_check
  CHECK (target_type IN ('organization', 'organizations', 'students', 'all'));

-- 生徒が配信を受け取る条件。団体あての配信(1団体・複数団体)は、締切後に登録した生徒には出さない
-- (既存の 'organization' と同じ扱い)。
CREATE OR REPLACE FUNCTION public.assignment_targets_caller(
  p_target_type text,
  p_organization_id uuid,
  p_target_organization_ids uuid[],
  p_target_student_ids uuid[],
  p_delivery_mode text,
  p_due_at timestamptz
)
RETURNS boolean AS $$
  SELECT
    (
      (
        (p_target_type = 'organization' AND public.is_student_of(p_organization_id))
        OR (p_target_type = 'organizations' AND EXISTS (
          SELECT 1 FROM unnest(p_target_organization_ids) AS o(id) WHERE public.is_student_of(o.id)
        ))
      )
      AND (
        p_delivery_mode != 'deadline'
        OR p_due_at IS NULL
        OR (SELECT p.created_at FROM public.profiles p WHERE p.id = auth.uid()) <= p_due_at
      )
    )
    OR (p_target_type = 'students' AND auth.uid() = ANY(p_target_student_ids))
    OR p_target_type = 'all';
$$ LANGUAGE sql SECURITY DEFINER STABLE SET search_path = public;

GRANT EXECUTE ON FUNCTION public.assignment_targets_caller(text, uuid, uuid[], uuid[], text, timestamptz) TO anon, authenticated;

DROP POLICY IF EXISTS "Students can view targeted assignments" ON public.problem_assignments;
CREATE POLICY "Students can view targeted assignments" ON public.problem_assignments
  FOR SELECT USING (public.assignment_targets_caller(
    target_type, organization_id, target_organization_ids, target_student_ids, delivery_mode, due_at
  ));

CREATE OR REPLACE FUNCTION public.student_reachable_deck_ids()
RETURNS TABLE(deck_id uuid)
LANGUAGE sql
SECURITY DEFINER
STABLE
AS $$
  WITH RECURSIVE reachable(deck_id) AS (
    SELECT pa.deck_id
    FROM public.problem_assignments pa
    WHERE public.assignment_targets_caller(
      pa.target_type, pa.organization_id, pa.target_organization_ids, pa.target_student_ids, pa.delivery_mode, pa.due_at
    )
    UNION
    SELECT di.child_deck_id
    FROM public.deck_items di
    JOIN reachable r ON di.parent_deck_id = r.deck_id
    WHERE di.child_kind = 'deck' AND di.child_deck_id IS NOT NULL
  )
  SELECT deck_id FROM reachable;
$$;
