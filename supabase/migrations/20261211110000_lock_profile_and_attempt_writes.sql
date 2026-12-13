-- 2026-12-11 権限の穴の修正(後半)。20261211100000 を適用し、新しいコードをデプロイしてから適用する
-- (古いコードは生徒のセッションで exp・学習時間・挑戦の採点結果を書き込んでいたため、先に適用すると壊れる)。

-- 1. 本人が自分の profiles を直接書き換えられる列を、設定画面で変えられるものに限る。
--    これまでは organization_id・status・exp・free_stones・rule_overrides などもブラウザから
--    Supabase を直接呼べば書き換えられた(他の団体に移る、承認待ちから自分を承認する、EXP を増やす)。
--    管理者と、サーバー(service_role)・マイグレーション(postgres)は対象外。
--    教師が自分の団体の生徒を更新する経路は、これまでどおり RLS で制御する。
CREATE OR REPLACE FUNCTION public.protect_profile_columns()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
DECLARE
  editable text[] := ARRAY[
    'name', 'avatar_seed', 'saved_avatars', 'target_title', 'target_date', 'grade_level',
    'goal_accuracy', 'goal_weekly_minutes', 'ai_report_enabled'
  ];
BEGIN
  IF current_user NOT IN ('authenticated', 'anon') THEN
    RETURN NEW;
  END IF;
  IF auth.uid() IS DISTINCT FROM OLD.id THEN
    RETURN NEW;
  END IF;
  IF public.is_admin() THEN
    RETURN NEW;
  END IF;
  IF (to_jsonb(NEW) - editable) IS DISTINCT FROM (to_jsonb(OLD) - editable) THEN
    RAISE EXCEPTION 'この項目は本人からは変更できません' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_protect_profile_columns ON public.profiles;
CREATE TRIGGER trg_protect_profile_columns
  BEFORE UPDATE ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION public.protect_profile_columns();

-- 2. 挑戦の作成と提出はサーバー(service_role)だけが行う。生徒が直接書けると、
--    自分の挑戦の score を 100 にしたり、好きな問題で挑戦を作ったりできた。
DROP POLICY IF EXISTS "Students can insert own attempts" ON public.problem_attempts;
DROP POLICY IF EXISTS "Students can update own attempts" ON public.problem_attempts;

-- 3. Google のトークンの列を profiles から消す。前半の適用からデプロイまでの間に古いコードが
--    書いた分を、まだ移っていなければ移してから消す。
INSERT INTO public.user_google_tokens (user_id, access_token, refresh_token)
SELECT id, google_token, google_refresh_token
FROM public.profiles
WHERE google_token IS NOT NULL OR google_refresh_token IS NOT NULL
ON CONFLICT (user_id) DO NOTHING;

ALTER TABLE public.profiles DROP COLUMN IF EXISTS google_token;
ALTER TABLE public.profiles DROP COLUMN IF EXISTS google_refresh_token;
