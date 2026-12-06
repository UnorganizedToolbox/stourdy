-- テストの記録・学習の目標・週次の学習分析・共通テスト類題のデッキ。
--
-- 1. exam_records: 定期試験や模試などの点数の記録。生徒本人・同じ団体の教師・管理者が読み書きできる。
-- 2. profiles の目標: 課題の正答率の目標と、週の自習時間の目標(プロトタイプとしてこの2つだけ)。
--    ai_report_enabled は週次の学習分析を受け取るかどうか(生徒が設定画面で切り替える)。
-- 3. weekly_reports: 週次の学習分析。書き込みはサーバー(service_role)だけ。
-- 4. organizations.ai_report_frozen: true の団体は、分析が1件でもある生徒について作り直さない
--    (テスト用の団体で、一度生成した分析を固定して見せるため)。
-- 5. problem_decks.exam_category: 'kyotsu' のデッキの結果を、共通テスト類題の成長予測に使う。

-- ========== 1. テストの記録 ==========
CREATE TABLE public.exam_records (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  student_id uuid REFERENCES public.profiles(id) ON DELETE CASCADE NOT NULL,
  title text NOT NULL CHECK (char_length(title) BETWEEN 1 AND 100),
  category text NOT NULL DEFAULT 'regular' CHECK (category IN ('regular', 'mock', 'kyotsu', 'other')),
  subject text NOT NULL CHECK (char_length(subject) BETWEEN 1 AND 50),
  score numeric NOT NULL CHECK (score >= 0),
  max_score numeric NOT NULL DEFAULT 100 CHECK (max_score > 0),
  average_score numeric CHECK (average_score IS NULL OR average_score >= 0),
  taken_on date NOT NULL,
  note text CHECK (note IS NULL OR char_length(note) <= 500),
  created_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK (score <= max_score),
  CHECK (average_score IS NULL OR average_score <= max_score)
);

CREATE INDEX exam_records_student_taken_on_idx ON public.exam_records (student_id, taken_on DESC);

ALTER TABLE public.exam_records ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Students manage own exam records" ON public.exam_records
  FOR ALL USING (auth.uid() = student_id) WITH CHECK (auth.uid() = student_id);

CREATE POLICY "Teachers manage own organization exam records" ON public.exam_records
  FOR ALL
  USING (EXISTS (
    SELECT 1 FROM public.profiles s
    WHERE s.id = exam_records.student_id AND public.is_teacher_of(s.organization_id)
  ))
  WITH CHECK (EXISTS (
    SELECT 1 FROM public.profiles s
    WHERE s.id = exam_records.student_id AND public.is_teacher_of(s.organization_id)
  ));

CREATE POLICY "Admins manage all exam records" ON public.exam_records
  FOR ALL USING (public.is_admin()) WITH CHECK (public.is_admin());

GRANT SELECT, INSERT, UPDATE, DELETE ON public.exam_records TO authenticated;

-- ========== 2. 目標と分析の設定 ==========
ALTER TABLE public.profiles
  ADD COLUMN goal_accuracy numeric CHECK (goal_accuracy IS NULL OR (goal_accuracy >= 0 AND goal_accuracy <= 100)),
  ADD COLUMN goal_weekly_minutes integer CHECK (goal_weekly_minutes IS NULL OR (goal_weekly_minutes >= 0 AND goal_weekly_minutes <= 10080)),
  ADD COLUMN ai_report_enabled boolean NOT NULL DEFAULT true;

-- ========== 3. 週次の学習分析 ==========
CREATE TABLE public.weekly_reports (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  student_id uuid REFERENCES public.profiles(id) ON DELETE CASCADE NOT NULL,
  week_start date NOT NULL, -- 対象の週の月曜日(日本時間)
  summary jsonb NOT NULL,   -- コードで集計した数値と所見(文章の根拠)
  body jsonb NOT NULL,      -- 生徒に見せる文章
  model text NOT NULL,      -- 'rule-based' または使った LLM のモデル名
  input_hash text NOT NULL,
  usage jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (student_id, week_start)
);

ALTER TABLE public.weekly_reports ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Students view own weekly reports" ON public.weekly_reports
  FOR SELECT USING (auth.uid() = student_id);

CREATE POLICY "Teachers view own organization weekly reports" ON public.weekly_reports
  FOR SELECT USING (EXISTS (
    SELECT 1 FROM public.profiles s
    WHERE s.id = weekly_reports.student_id AND public.is_teacher_of(s.organization_id)
  ));

CREATE POLICY "Admins view all weekly reports" ON public.weekly_reports
  FOR SELECT USING (public.is_admin());

GRANT SELECT ON public.weekly_reports TO authenticated;

-- ========== 4. 分析の固定(テスト用の団体) ==========
ALTER TABLE public.organizations ADD COLUMN ai_report_frozen boolean NOT NULL DEFAULT false;

-- ========== 5. 共通テスト類題のデッキ ==========
ALTER TABLE public.problem_decks ADD COLUMN exam_category text CHECK (exam_category IS NULL OR exam_category IN ('kyotsu'));
