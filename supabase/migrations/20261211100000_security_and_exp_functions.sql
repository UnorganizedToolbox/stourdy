-- 2026-12-11 権限の穴とEXPの付与の修正(前半)。今動いているコードを壊さない追加だけを行う。
-- 後半(20261211110000)は、新しいコードをデプロイしてから適用する。

-- 1. 役割の変更とニックネームの固定を守るトリガーが、実際には何も止めていなかった。
--    SECURITY DEFINER の関数の中では current_user が所有者(postgres)になるため、
--    `current_user NOT IN ('postgres', 'service_role')` が常に偽になり、検査を素通りしていた
--    (ログインした誰もが自分の role を admin にできた)。呼び出したロールで動かすよう戻す。
ALTER FUNCTION public.prevent_role_self_escalation() SECURITY INVOKER;
ALTER FUNCTION public.prevent_locked_nickname_change() SECURITY INVOKER;

-- 2. Google のトークンを profiles から分ける。profiles は同じ団体の教師・生徒からも読めるため、
--    トークンも読めてしまっていた。本人だけが読み書きできる表に移す。
CREATE TABLE IF NOT EXISTS public.user_google_tokens (
  user_id uuid PRIMARY KEY REFERENCES public.profiles(id) ON DELETE CASCADE,
  access_token text,
  refresh_token text,
  updated_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.user_google_tokens ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Users can view own google tokens" ON public.user_google_tokens;
CREATE POLICY "Users can view own google tokens" ON public.user_google_tokens
  FOR SELECT USING (auth.uid() = user_id);
DROP POLICY IF EXISTS "Users can insert own google tokens" ON public.user_google_tokens;
CREATE POLICY "Users can insert own google tokens" ON public.user_google_tokens
  FOR INSERT WITH CHECK (auth.uid() = user_id);
DROP POLICY IF EXISTS "Users can update own google tokens" ON public.user_google_tokens;
CREATE POLICY "Users can update own google tokens" ON public.user_google_tokens
  FOR UPDATE USING (auth.uid() = user_id) WITH CHECK (auth.uid() = user_id);
DROP POLICY IF EXISTS "Users can delete own google tokens" ON public.user_google_tokens;
CREATE POLICY "Users can delete own google tokens" ON public.user_google_tokens
  FOR DELETE USING (auth.uid() = user_id);

INSERT INTO public.user_google_tokens (user_id, access_token, refresh_token)
SELECT id, google_token, google_refresh_token
FROM public.profiles
WHERE google_token IS NOT NULL OR google_refresh_token IS NOT NULL
ON CONFLICT (user_id) DO NOTHING;

-- 3. EXP・無償石・学習時間の加算を DB の中で1回の更新にまとめる。
--    これまでは「読む→JSで足す→書く」だったので、同時に付与すると片方が消えた。
--    また profiles.exp は integer なのに小数(5.5 など)を書こうとして失敗し、そのエラーを見ていなかった。
--    付与量はここで整数に丸める。レベルの計算式は src/lib/gamification/level.ts と同じ
--    (レベル L から L+1 に上がるのに L*L*100 が要る)。
CREATE OR REPLACE FUNCTION public.level_from_exp(p_exp bigint)
RETURNS integer
LANGUAGE plpgsql IMMUTABLE
SET search_path = public
AS $$
DECLARE
  lvl integer := 1;
  rest bigint := greatest(coalesce(p_exp, 0), 0);
BEGIN
  WHILE rest >= lvl::bigint * lvl * 100 LOOP
    rest := rest - lvl::bigint * lvl * 100;
    lvl := lvl + 1;
  END LOOP;
  RETURN lvl;
END;
$$;

CREATE OR REPLACE FUNCTION public.grant_exp(p_user_id uuid, p_amount numeric)
RETURNS TABLE(old_level integer, new_level integer, reward_stones integer, new_exp integer)
LANGUAGE plpgsql
SET search_path = public
AS $$
DECLARE
  v_add integer := greatest(coalesce(round(p_amount), 0), 0)::integer;
  v_old integer;
  v_new integer;
  v_ol integer;
  v_nl integer;
  v_stones integer := 0;
BEGIN
  SELECT coalesce(p.exp, 0) INTO v_old FROM public.profiles p WHERE p.id = p_user_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'profile % not found', p_user_id;
  END IF;
  v_new := v_old + v_add;
  v_ol := public.level_from_exp(v_old);
  v_nl := public.level_from_exp(v_new);
  IF v_nl > v_ol THEN
    v_stones := (v_nl - v_ol) * 50;
  END IF;
  IF v_add > 0 THEN
    UPDATE public.profiles p
    SET exp = v_new, free_stones = coalesce(p.free_stones, 0) + v_stones
    WHERE p.id = p_user_id;
  END IF;
  RETURN QUERY SELECT v_ol, v_nl, v_stones, v_new;
END;
$$;

CREATE OR REPLACE FUNCTION public.add_study_minutes(p_user_id uuid, p_minutes integer)
RETURNS integer
LANGUAGE plpgsql
SET search_path = public
AS $$
DECLARE
  v_total integer;
BEGIN
  UPDATE public.profiles p
  SET total_study_minutes = coalesce(p.total_study_minutes, 0) + greatest(coalesce(p_minutes, 0), 0)
  WHERE p.id = p_user_id
  RETURNING p.total_study_minutes INTO v_total;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'profile % not found', p_user_id;
  END IF;
  RETURN v_total;
END;
$$;

-- 課題の提出: 採点結果の保存と EXP の付与を1つのトランザクションで行う。
-- status = 'in_progress' の挑戦だけを更新するので、同じ挑戦を同時に2回提出しても1回しか通らない。
CREATE OR REPLACE FUNCTION public.finalize_attempt(
  p_attempt_id uuid,
  p_student_id uuid,
  p_submitted_work text,
  p_submitted_answers jsonb,
  p_status text,
  p_sub_results jsonb,
  p_score numeric,
  p_exp numeric,
  p_submitted_at timestamptz
)
RETURNS TABLE(finalized boolean, old_level integer, new_level integer, reward_stones integer)
LANGUAGE plpgsql
SET search_path = public
AS $$
DECLARE
  v_exp integer := greatest(coalesce(round(p_exp), 0), 0)::integer;
BEGIN
  IF p_status NOT IN ('graded', 'submitted') THEN
    RAISE EXCEPTION 'invalid status %', p_status;
  END IF;

  UPDATE public.problem_attempts a
  SET submitted_work = p_submitted_work,
      submitted_answers = p_submitted_answers,
      status = p_status,
      sub_results = p_sub_results,
      score = p_score,
      exp_awarded = CASE WHEN p_exp IS NULL THEN NULL ELSE v_exp END,
      submitted_at = p_submitted_at,
      graded_at = CASE WHEN p_status = 'graded' THEN p_submitted_at ELSE NULL END
  WHERE a.id = p_attempt_id AND a.student_id = p_student_id AND a.status = 'in_progress';

  IF NOT FOUND THEN
    RETURN QUERY SELECT false, NULL::integer, NULL::integer, 0;
    RETURN;
  END IF;

  IF v_exp > 0 THEN
    RETURN QUERY SELECT true, g.old_level, g.new_level, g.reward_stones FROM public.grant_exp(p_student_id, v_exp) g;
  ELSE
    RETURN QUERY SELECT true, NULL::integer, NULL::integer, 0;
  END IF;
END;
$$;

-- 付与の関数はサーバー(service_role)からだけ呼ぶ。生徒が直接呼べると、好きなだけ EXP を足せてしまう。
REVOKE ALL ON FUNCTION public.grant_exp(uuid, numeric) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.add_study_minutes(uuid, integer) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.finalize_attempt(uuid, uuid, text, jsonb, text, jsonb, numeric, numeric, timestamptz) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.grant_exp(uuid, numeric) TO service_role;
GRANT EXECUTE ON FUNCTION public.add_study_minutes(uuid, integer) TO service_role;
GRANT EXECUTE ON FUNCTION public.finalize_attempt(uuid, uuid, text, jsonb, text, jsonb, numeric, numeric, timestamptz) TO service_role;

-- 4. 二重付与の防止。ミッションの報酬は同じ日に1回、ポモドーロの完了は同じセッションで1回だけ記録できる。
CREATE UNIQUE INDEX IF NOT EXISTS student_activity_logs_mission_once
  ON public.student_activity_logs (student_id, activity_date, ((metadata ->> 'mission_id')))
  WHERE activity_type = 'MISSION_REWARDED';
CREATE UNIQUE INDEX IF NOT EXISTS student_activity_logs_pomodoro_session_once
  ON public.student_activity_logs (student_id, ((metadata ->> 'session_id')))
  WHERE activity_type = 'POMODORO_COMPLETED' AND metadata ? 'session_id';

-- 5. 活動の日付を日本時間で記録する(CURRENT_DATE は UTC なので、日本時間の0〜9時が前日になっていた)。
ALTER TABLE public.student_activity_logs
  ALTER COLUMN activity_date SET DEFAULT ((now() AT TIME ZONE 'Asia/Tokyo')::date);
