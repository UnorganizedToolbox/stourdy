-- 2026-12-13 20261213110000 の補足。教師がアプリで他人の profiles に行う操作は、申請の承認・教師への昇格・
-- ルールの上書きだけだった(ニックネームの変更と固定は管理者のみ、setStudentNickname)。
-- 教師が変えられる列から name と nickname_locked を外す。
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
  teacher_editable text[] := ARRAY['rule_overrides', 'status', 'role'];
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
