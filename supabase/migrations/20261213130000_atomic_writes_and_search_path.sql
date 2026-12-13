-- 2026-12-13 agy のレビュー 1-8・2-4・2-5。

-- ===== 1-8. SECURITY DEFINER の関数に search_path を固定する =====
-- 固定していないと、呼び出し側の search_path に置かれた同名の表・関数が使われるおそれがある。
ALTER FUNCTION public.is_admin() SET search_path = public;
ALTER FUNCTION public.handle_new_user() SET search_path = public;
ALTER FUNCTION public.student_reachable_deck_ids() SET search_path = public;

-- ===== 2-4. 質問への返信を、読んで書き戻すのではなく、その場で末尾に足す =====
-- これまでは replies を読んでアプリで1件足して書き戻していたので、生徒と教師が同時に返信すると片方が消えた。
-- SECURITY INVOKER なので、更新できる行は呼び出した人の RLS のまま。更新できた行がなければ false。
CREATE OR REPLACE FUNCTION public.append_question_reply(p_question_id uuid, p_reply jsonb, p_status text)
RETURNS boolean
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public
AS $$
DECLARE
  n int;
BEGIN
  UPDATE public.questions
  SET replies = COALESCE(replies, '[]'::jsonb) || jsonb_build_array(p_reply),
      status = p_status
  WHERE id = p_question_id;
  GET DIAGNOSTICS n = ROW_COUNT;
  RETURN n > 0;
END;
$$;

GRANT EXECUTE ON FUNCTION public.append_question_reply(uuid, jsonb, text) TO authenticated, service_role;

-- ===== 2-4. デッキの保存(本体と構成)を1つのトランザクションで行う =====
-- これまでは構成を消してから作り直していたので、作り直しに失敗すると空のデッキが残った。
-- SECURITY INVOKER なので、書ける範囲は呼び出した人の RLS のまま(子の範囲は deck_child_in_scope)。
CREATE OR REPLACE FUNCTION public.save_deck(
  p_deck_id uuid,
  p_teacher_id uuid,
  p_organization_id uuid,
  p_title text,
  p_exam_category text,
  p_items jsonb
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public
AS $$
DECLARE
  v_id uuid := p_deck_id;
  n int;
BEGIN
  IF v_id IS NULL THEN
    INSERT INTO public.problem_decks (teacher_id, organization_id, title, exam_category, updated_at)
    VALUES (p_teacher_id, p_organization_id, p_title, p_exam_category, now())
    RETURNING id INTO v_id;
  ELSE
    UPDATE public.problem_decks
    SET teacher_id = p_teacher_id, organization_id = p_organization_id, title = p_title,
        exam_category = p_exam_category, updated_at = now()
    WHERE id = v_id;
    GET DIAGNOSTICS n = ROW_COUNT;
    IF n = 0 THEN
      RAISE EXCEPTION 'デッキが見つからないか、編集する権限がありません' USING ERRCODE = '42501';
    END IF;
  END IF;

  DELETE FROM public.deck_items WHERE parent_deck_id = v_id;

  INSERT INTO public.deck_items (parent_deck_id, position, child_kind, child_deck_id, child_template_id, weight)
  SELECT
    v_id,
    (x.ord - 1)::int,
    x.item->>'child_kind',
    NULLIF(x.item->>'child_deck_id', '')::uuid,
    NULLIF(x.item->>'child_template_id', '')::uuid,
    (x.item->>'weight')::int
  FROM jsonb_array_elements(p_items) WITH ORDINALITY AS x(item, ord);

  RETURN v_id;
END;
$$;

GRANT EXECUTE ON FUNCTION public.save_deck(uuid, uuid, uuid, text, text, jsonb) TO authenticated, service_role;

-- ===== 2-5. 挑戦の番号を、同じ配信・同じ生徒で重ならないようにする =====
-- 番号は「これまでの数 + 1」で振るので、同時に2回始めると同じ番号になり得た。重なったらアプリがやり直す。
CREATE UNIQUE INDEX IF NOT EXISTS problem_attempts_assignment_student_number_key
  ON public.problem_attempts (assignment_id, student_id, attempt_number);
