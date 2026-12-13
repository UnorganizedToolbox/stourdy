-- 2026-12-13 権限の穴の修正(agy のレビュー 1-3・1-5・1-6)。
-- このマイグレーションを適用してから、system_settings を読む新しいコードをデプロイする。

-- ===== 1-3. デッキの中身と配信先を、教師の団体の範囲に限る =====
-- これまでは親のデッキが自分の団体のものかしか見ておらず、他の団体の非公開の問題・デッキの id を
-- 直接入れて自分の生徒に配信すれば、生徒経由で中身を読めた。配信も、配信先の種類と生徒を
-- アプリ側でしか検査していなかった(ブラウザから Supabase を直接呼べば全員や他の団体の生徒に配信できた)。

-- 子(問題・デッキ)が、親のデッキと同じ団体か、オフィシャル(団体なし)であること。
-- オフィシャルのデッキの子はオフィシャルだけ。他の団体の行は RLS で見えないので SECURITY DEFINER で調べる。
CREATE OR REPLACE FUNCTION public.deck_child_in_scope(p_parent_deck_id uuid, p_child_template_id uuid, p_child_deck_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT COALESCE((
    SELECT
      (p_child_template_id IS NULL OR EXISTS (
        SELECT 1 FROM public.problem_templates t
        WHERE t.id = p_child_template_id
          AND (t.organization_id IS NULL OR t.organization_id = d.organization_id)
      ))
      AND (p_child_deck_id IS NULL OR EXISTS (
        SELECT 1 FROM public.problem_decks c
        WHERE c.id = p_child_deck_id
          AND (c.organization_id IS NULL OR c.organization_id = d.organization_id)
      ))
    FROM public.problem_decks d
    WHERE d.id = p_parent_deck_id
  ), false);
$$;

-- 教師の配信: 配信先は自分の団体の全員か自分の団体の生徒個人、配信するデッキは自分の団体かオフィシャル。
CREATE OR REPLACE FUNCTION public.teacher_assignment_in_scope(
  p_organization_id uuid, p_deck_id uuid, p_target_type text, p_target_student_ids uuid[], p_target_organization_ids uuid[]
)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT
    p_target_type IN ('organization', 'students')
    AND COALESCE(cardinality(p_target_organization_ids), 0) = 0
    AND EXISTS (
      SELECT 1 FROM public.problem_decks d
      WHERE d.id = p_deck_id
        AND (d.organization_id IS NULL OR d.organization_id = p_organization_id)
    )
    AND (
      p_target_type <> 'students'
      OR NOT EXISTS (
        SELECT 1
        FROM unnest(COALESCE(p_target_student_ids, '{}'::uuid[])) AS s(id)
        LEFT JOIN public.profiles pr ON pr.id = s.id
        WHERE pr.id IS NULL OR pr.role <> 'student' OR pr.organization_id IS DISTINCT FROM p_organization_id
      )
    );
$$;

GRANT EXECUTE ON FUNCTION public.deck_child_in_scope(uuid, uuid, uuid) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.teacher_assignment_in_scope(uuid, uuid, text, uuid[], uuid[]) TO authenticated, service_role;

DROP POLICY IF EXISTS "Teachers can insert own organization deck items" ON public.deck_items;
CREATE POLICY "Teachers can insert own organization deck items" ON public.deck_items
  FOR INSERT WITH CHECK (
    EXISTS (SELECT 1 FROM public.problem_decks d WHERE d.id = deck_items.parent_deck_id AND public.is_teacher_of(d.organization_id))
    AND public.deck_child_in_scope(parent_deck_id, child_template_id, child_deck_id)
  );

DROP POLICY IF EXISTS "Teachers can update own organization deck items" ON public.deck_items;
CREATE POLICY "Teachers can update own organization deck items" ON public.deck_items
  FOR UPDATE
  USING (
    EXISTS (SELECT 1 FROM public.problem_decks d WHERE d.id = deck_items.parent_deck_id AND public.is_teacher_of(d.organization_id))
  )
  WITH CHECK (
    EXISTS (SELECT 1 FROM public.problem_decks d WHERE d.id = deck_items.parent_deck_id AND public.is_teacher_of(d.organization_id))
    AND public.deck_child_in_scope(parent_deck_id, child_template_id, child_deck_id)
  );

DROP POLICY IF EXISTS "Teachers can insert own organization assignments" ON public.problem_assignments;
CREATE POLICY "Teachers can insert own organization assignments" ON public.problem_assignments
  FOR INSERT WITH CHECK (
    public.is_teacher_of(organization_id)
    AND teacher_id = auth.uid()
    AND public.teacher_assignment_in_scope(organization_id, deck_id, target_type, target_student_ids, target_organization_ids)
  );

DROP POLICY IF EXISTS "Teachers can update own organization assignments" ON public.problem_assignments;
CREATE POLICY "Teachers can update own organization assignments" ON public.problem_assignments
  FOR UPDATE
  USING (public.is_teacher_of(organization_id))
  WITH CHECK (
    public.is_teacher_of(organization_id)
    AND public.teacher_assignment_in_scope(organization_id, deck_id, target_type, target_student_ids, target_organization_ids)
  );

-- ===== 1-5. 「質問受付の許可/停止」を専用の表に移す =====
-- これまでは student_activity_logs に SYSTEM_CONFIG の行として保存していたが、その表の RLS では
-- 管理者の行が生徒から見えず、停止しても生徒には効いていなかった。誰でも自分の行として書き込めた。
CREATE TABLE IF NOT EXISTS public.system_settings (
  key text PRIMARY KEY,
  value jsonb NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL
);

ALTER TABLE public.system_settings ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Authenticated users can read system settings" ON public.system_settings
  FOR SELECT TO authenticated USING (true);
CREATE POLICY "Admins can insert system settings" ON public.system_settings
  FOR INSERT TO authenticated WITH CHECK (public.is_admin());
CREATE POLICY "Admins can update system settings" ON public.system_settings
  FOR UPDATE TO authenticated USING (public.is_admin()) WITH CHECK (public.is_admin());

-- 本番の表の既定の権限は Dxtm だけなので、明示して付ける(20261213100000 を参照)。
GRANT SELECT, INSERT, UPDATE ON public.system_settings TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.system_settings TO service_role;

-- 管理者が最後に設定した値を引き継ぐ(なければ許可)。古い SYSTEM_CONFIG の行は使わなくなるが残す。
INSERT INTO public.system_settings (key, value)
SELECT 'questions_enabled', to_jsonb(COALESCE((
  SELECT (l.metadata->>'questions_enabled')::boolean
  FROM public.student_activity_logs l
  JOIN public.profiles p ON p.id = l.student_id
  WHERE l.activity_type = 'SYSTEM_CONFIG' AND p.role = 'admin'
  ORDER BY l.created_at DESC
  LIMIT 1
), true))
ON CONFLICT (key) DO NOTHING;

-- ===== 1-6. 教師が更新できる他人の profiles を、自分の団体の生徒の決まった列に限る =====
-- これまでは自分の団体の別の教師の役割・状態・ルールの上書きや、生徒の EXP・石・学習時間まで
-- 書き換えられた。教師がアプリで行う操作は、申請の承認(pending→active)、教師への昇格
-- (student→teacher)、ニックネームとその固定、ルールの上書きだけ。
DROP POLICY IF EXISTS "Teachers can update own organization profiles" ON public.profiles;
CREATE POLICY "Teachers can update own organization profiles" ON public.profiles
  FOR UPDATE
  USING (public.is_teacher_of(organization_id) AND role = 'student')
  WITH CHECK (public.is_teacher_of(organization_id));

CREATE OR REPLACE FUNCTION public.protect_profile_columns()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
DECLARE
  -- 本人が設定画面で変えられる列。新しく足したら、ここにも足すこと。
  editable text[] := ARRAY[
    'name', 'avatar_seed', 'saved_avatars', 'target_title', 'target_date', 'grade_level',
    'goal_accuracy', 'goal_weekly_minutes', 'ai_report_enabled'
  ];
  -- 教師が自分の団体の生徒について変えられる列。
  teacher_editable text[] := ARRAY['name', 'nickname_locked', 'rule_overrides', 'status', 'role'];
BEGIN
  IF current_user NOT IN ('authenticated', 'anon') THEN
    RETURN NEW;
  END IF;
  IF public.is_admin() THEN
    RETURN NEW;
  END IF;

  IF auth.uid() IS DISTINCT FROM OLD.id THEN
    -- 他人の行を更新できるのは、RLS により自分の団体の生徒の行に限られた教師だけ
    IF (to_jsonb(NEW) - teacher_editable) IS DISTINCT FROM (to_jsonb(OLD) - teacher_editable) THEN
      RAISE EXCEPTION 'この項目は教師からは変更できません' USING ERRCODE = '42501';
    END IF;
    IF NEW.status IS DISTINCT FROM OLD.status AND NOT (OLD.status = 'pending' AND NEW.status = 'active') THEN
      RAISE EXCEPTION '教師ができる状態の変更は申請の承認だけです' USING ERRCODE = '42501';
    END IF;
    IF NEW.role IS DISTINCT FROM OLD.role AND NOT (OLD.role = 'student' AND NEW.role = 'teacher') THEN
      RAISE EXCEPTION '教師ができる役割の変更は生徒から教師への昇格だけです' USING ERRCODE = '42501';
    END IF;
    RETURN NEW;
  END IF;

  IF (to_jsonb(NEW) - editable) IS DISTINCT FROM (to_jsonb(OLD) - editable) THEN
    RAISE EXCEPTION 'この項目は本人からは変更できません' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END;
$$;
