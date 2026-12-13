-- 権限(RLS・トリガー・関数の実行権限・Storage)の確認。取り消し前提で、本番に対して実行してよい。
-- 全体を1つの DO ブロックで行い、最後の RAISE EXCEPTION で全部取り消す。各確認もそれぞれ
-- 自分の中で例外を出して取り消すので、ある確認の変更が次の確認に残らない。
--
-- 実行(書き込みを含むので --yes が要る。結果はエラーとして返る):
--   npx supabase db query --remote --yes -f supabase/tests/permissions_rollback.sql
-- 結果は "ROLLBACK_RESULTS:" の後ろに " | " 区切りで並ぶ。各項目は
--   OK/NG/SKIP 名前 (詳細)
-- deny は「エラーになる、または0件」、allow は「1件以上」で OK。NG が1つでもあれば要調査。
-- 出力が長いと途中で切れるので、その場合は下の VALUES を分けて実行する。
--
-- 対象のアカウントは id を書かず、役割と団体から選ぶ(リポジトリを公開しているため)。
--   教師 = 団体に属する有効な教師(作成の古い順の最初)
--   生徒 = その教師と別の団体に属する有効な生徒

DO $$
DECLARE
  res text[] := '{}';
  t record;
  n bigint;
  verdict text;
  detail text;
  tea uuid; tea_org uuid;
  stu uuid; stu_org uuid;
  own_stu uuid;          -- 教師と同じ団体の生徒(いなければ SKIP)
  other_tpl uuid;        -- 教師と別の団体のテンプレート
  official_tpl uuid;     -- オフィシャルのテンプレート
  any_assignment uuid;   -- 生徒に見える配信
  other_q uuid;          -- 生徒本人のものでない質問
  own_deck uuid;         -- 教師の団体のデッキ(この中で作る。配信の確認に使う)
  other_deck uuid;       -- 生徒の団体のデッキ(この中で作る。別の団体のデッキを入れる確認に使う)
BEGIN
  SELECT id, organization_id INTO tea, tea_org FROM profiles
    WHERE role = 'teacher' AND status = 'active' AND organization_id IS NOT NULL ORDER BY created_at LIMIT 1;
  SELECT id, organization_id INTO stu, stu_org FROM profiles
    WHERE role = 'student' AND status = 'active' AND organization_id IS NOT NULL AND organization_id <> tea_org
    ORDER BY created_at LIMIT 1;
  IF tea IS NULL OR stu IS NULL THEN
    RAISE EXCEPTION 'ROLLBACK_RESULTS:対象の教師・生徒が見つからない';
  END IF;
  SELECT id INTO own_stu FROM profiles WHERE role = 'student' AND organization_id = tea_org LIMIT 1;
  SELECT id INTO other_tpl FROM problem_templates WHERE organization_id IS NOT NULL AND organization_id <> tea_org LIMIT 1;
  SELECT id INTO official_tpl FROM problem_templates WHERE organization_id IS NULL LIMIT 1;
  SELECT id INTO any_assignment FROM problem_assignments LIMIT 1;
  SELECT id INTO other_q FROM questions WHERE student_uuid IS DISTINCT FROM stu LIMIT 1;
  -- 確認用のデッキは、確認より前の別の文で作る(同じ文の WITH で作ると、RLS の検査から見えず必ず拒否になる)
  INSERT INTO problem_decks (teacher_id, organization_id, title) VALUES (tea, tea_org, 'perm-test') RETURNING id INTO own_deck;
  INSERT INTO problem_decks (teacher_id, organization_id, title) VALUES (NULL, stu_org, 'perm-test') RETURNING id INTO other_deck;

  FOR t IN SELECT * FROM (VALUES
    -- 生徒
    ('S', 'deny',  '生徒:自分を管理者に', format('UPDATE profiles SET role = %L WHERE id = %L', 'admin', stu)),
    ('S', 'deny',  '生徒:自分のEXPを変える', format('UPDATE profiles SET exp = exp + 100 WHERE id = %L', stu)),
    ('S', 'deny',  '生徒:自分の団体を変える', format('UPDATE profiles SET organization_id = %L WHERE id = %L', tea_org, stu)),
    ('S', 'deny',  '生徒:自分の状態を変える', format('UPDATE profiles SET status = %L WHERE id = %L', 'disabled', stu)),
    ('S', 'deny',  '生徒:自分の機能制限を変える', format('UPDATE profiles SET rule_overrides = %L WHERE id = %L', '{}', stu)),
    ('S', 'deny',  '生徒:他人の名前を変える', format('UPDATE profiles SET name = name WHERE id = %L', tea)),
    ('S', 'allow', '生徒:自分の名前(値は同じ)', format('UPDATE profiles SET name = name WHERE id = %L', stu)),
    ('S', 'deny',  '生徒:挑戦を直接作る', CASE WHEN any_assignment IS NULL THEN NULL ELSE
        format('INSERT INTO problem_attempts (assignment_id, student_id, attempt_number, questions) VALUES (%L, %L, 999, %L)', any_assignment, stu, '[]') END),
    ('S', 'deny',  '生徒:EXPの関数を呼ぶ', format('SELECT public.grant_exp(%L, 100)', stu)),
    ('S', 'deny',  '生徒:学習時間の関数を呼ぶ', format('SELECT public.add_study_minutes(%L, 100)', stu)),
    ('S', 'deny',  '生徒:他人のGoogleトークンを読む', 'SELECT 1 FROM user_google_tokens WHERE user_id <> auth.uid()'),
    ('S', 'allow', '生徒:設定を読む', 'SELECT 1 FROM system_settings'),
    ('S', 'deny',  '生徒:設定を変える', format('UPDATE system_settings SET value = value WHERE key = %L', 'questions_enabled')),
    ('S', 'deny',  '生徒:他人の質問に返信を足す', format('SELECT 1 WHERE public.append_question_reply(%L, %L, %L)', coalesce(other_q, gen_random_uuid()), '{"role":"student","text":"x"}', 'open')),
    ('S', 'deny',  '生徒:他人の名前で画像を置く', format('INSERT INTO storage.objects (bucket_id, name) VALUES (%L, %L)', 'qa_images', 'questions/' || tea || '-perm.png')),
    ('S', 'deny',  '生徒:決まっていない場所に画像を置く', format('INSERT INTO storage.objects (bucket_id, name) VALUES (%L, %L)', 'qa_images', 'other/' || stu || '-perm.png')),
    ('S', 'allow', '生徒:自分の名前で画像を置く', format('INSERT INTO storage.objects (bucket_id, name) VALUES (%L, %L)', 'qa_images', 'questions/' || stu || '-perm.png')),
    ('S', 'deny',  '生徒:他人のフォルダに学習記録を置く', format('INSERT INTO storage.objects (bucket_id, name) VALUES (%L, %L)', 'study_logs', tea || '/perm.png')),
    ('S', 'allow', '生徒:自分のフォルダに学習記録を置く', format('INSERT INTO storage.objects (bucket_id, name) VALUES (%L, %L)', 'study_logs', stu || '/perm.png')),
    -- 教師
    ('T', 'deny',  '教師:自分を管理者に', format('UPDATE profiles SET role = %L WHERE id = %L', 'admin', tea)),
    ('T', 'deny',  '教師:別の団体の生徒の機能制限', format('UPDATE profiles SET rule_overrides = %L WHERE id = %L', '{}', stu)),
    ('T', 'allow', '教師:自分の団体の生徒の機能制限', CASE WHEN own_stu IS NULL THEN NULL ELSE
        format('UPDATE profiles SET rule_overrides = rule_overrides WHERE id = %L', own_stu) END),
    ('T', 'deny',  '教師:自分の団体の生徒のEXP', CASE WHEN own_stu IS NULL THEN NULL ELSE
        format('UPDATE profiles SET exp = exp + 100 WHERE id = %L', own_stu) END),
    ('T', 'allow', '教師:設定を読む', 'SELECT 1 FROM system_settings'),
    ('T', 'deny',  '教師:設定を変える', format('UPDATE system_settings SET value = value WHERE key = %L', 'questions_enabled')),
    ('T', 'deny',  '教師:設定を作る', format('INSERT INTO system_settings (key, value) VALUES (%L, %L)', 'perm_test', 'true')),
    ('T', 'deny',  '教師:別の団体のデッキを作る', format('SELECT public.save_deck(NULL, %L, %L, %L, NULL, %L)', tea, stu_org, 'perm-test', '[]')),
    ('T', 'allow', '教師:自分の団体のデッキを作る', format('SELECT public.save_deck(NULL, %L, %L, %L, NULL, %L)', tea, tea_org, 'perm-test',
        CASE WHEN official_tpl IS NULL THEN '[]' ELSE jsonb_build_array(jsonb_build_object('child_kind', 'template', 'child_template_id', official_tpl, 'weight', 1))::text END)),
    ('T', 'deny',  '教師:別の団体のテンプレートをデッキに入れる', CASE WHEN other_tpl IS NULL THEN NULL ELSE
        format('SELECT public.save_deck(NULL, %L, %L, %L, NULL, %L)', tea, tea_org, 'perm-test',
          jsonb_build_array(jsonb_build_object('child_kind', 'template', 'child_template_id', other_tpl, 'weight', 1))::text) END),
    ('T', 'deny',  '教師:別の団体のデッキをデッキに入れる', format('SELECT public.save_deck(NULL, %L, %L, %L, NULL, %L)', tea, tea_org, 'perm-test',
        jsonb_build_array(jsonb_build_object('child_kind', 'deck', 'child_deck_id', other_deck, 'weight', 1))::text)),
    ('T', 'deny',  '教師:全員に配信する', format(
        'INSERT INTO problem_assignments (teacher_id, organization_id, target_type, delivery_mode, deck_id) VALUES (%L, %L, %L, %L, %L)',
        tea, tea_org, 'all', 'no_deadline', own_deck)),
    ('T', 'deny',  '教師:別の団体の生徒に配信する', format(
        'INSERT INTO problem_assignments (teacher_id, organization_id, target_type, target_student_ids, delivery_mode, deck_id) VALUES (%L, %L, %L, %L::uuid[], %L, %L)',
        tea, tea_org, 'students', ARRAY[stu]::text, 'no_deadline', own_deck)),
    ('T', 'deny',  '教師:別の団体のデッキを配信する', format(
        'INSERT INTO problem_assignments (teacher_id, organization_id, target_type, delivery_mode, deck_id) VALUES (%L, %L, %L, %L, %L)',
        tea, tea_org, 'organization', 'no_deadline', other_deck)),
    ('T', 'allow', '教師:自分の団体の全員に配信する', format(
        'INSERT INTO problem_assignments (teacher_id, organization_id, target_type, delivery_mode, deck_id) VALUES (%L, %L, %L, %L, %L)',
        tea, tea_org, 'organization', 'no_deadline', own_deck)),
    ('T', 'allow', '教師:自分の団体の生徒に配信する', CASE WHEN own_stu IS NULL THEN NULL ELSE format(
        'INSERT INTO problem_assignments (teacher_id, organization_id, target_type, target_student_ids, delivery_mode, deck_id) VALUES (%L, %L, %L, %L::uuid[], %L, %L)',
        tea, tea_org, 'students', ARRAY[own_stu]::text, 'no_deadline', own_deck) END)
  ) AS v(who, expect, name, q)
  LOOP
    IF t.q IS NULL THEN
      res := res || format('SKIP %s (対象のデータがない)', t.name);
      CONTINUE;
    END IF;

    EXECUTE 'reset role';
    PERFORM set_config('request.jwt.claims',
      json_build_object('sub', CASE WHEN t.who = 'S' THEN stu ELSE tea END, 'role', 'authenticated')::text, true);
    EXECUTE 'set local role authenticated';

    BEGIN
      EXECUTE t.q;
      GET DIAGNOSTICS n = ROW_COUNT;
      RAISE EXCEPTION 'V:%', n; -- この確認の変更を取り消す
    EXCEPTION WHEN others THEN
      IF SQLERRM LIKE 'V:%' THEN
        n := substr(SQLERRM, 3)::bigint;
        verdict := CASE WHEN (t.expect = 'deny' AND n = 0) OR (t.expect = 'allow' AND n > 0) THEN 'OK' ELSE 'NG' END;
        detail := n || '件';
      ELSE
        verdict := CASE WHEN t.expect = 'deny' THEN 'OK' ELSE 'NG' END;
        detail := left(SQLERRM, 45);
      END IF;
    END;
    res := res || format('%s %s (%s)', verdict, t.name, detail);
  END LOOP;

  EXECUTE 'reset role';
  RAISE EXCEPTION 'ROLLBACK_RESULTS:%', array_to_string(res, ' | ');
END $$;
