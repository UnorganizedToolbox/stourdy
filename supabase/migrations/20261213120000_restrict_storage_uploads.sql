-- 2026-12-13 画像の置き場所への書き込みを絞る(agy のレビュー 1-7)。
-- 管理者・教師の返信画像のパスを replies/<本人の id>-… に変えたコードをデプロイしてから適用する
-- (それまでは replies/<質問の id>-… だったので、先に適用すると返信に画像を付けられなくなる)。
--
-- これまでは バケット名しか見ておらず、ログインしていれば誰でも、どのパスにも、どんな種類・大きさの
-- ファイルでも置けた。

-- 質問箱の画像: questions/<本人の id>-… と replies/<本人の id>-… だけ
DROP POLICY IF EXISTS "Authenticated users can upload QA images" ON storage.objects;
CREATE POLICY "Authenticated users can upload QA images" ON storage.objects
  FOR INSERT TO authenticated
  WITH CHECK (
    bucket_id = 'qa_images'
    AND array_length(storage.foldername(name), 1) = 1
    AND (storage.foldername(name))[1] IN ('questions', 'replies')
    AND starts_with(storage.filename(name), auth.uid()::text || '-')
  );

-- 学習記録のファイル: <本人の id>/… だけ
DROP POLICY IF EXISTS "Authenticated users can upload study log files" ON storage.objects;
CREATE POLICY "Authenticated users can upload study log files" ON storage.objects
  FOR INSERT TO authenticated
  WITH CHECK (
    bucket_id = 'study_logs'
    AND array_length(storage.foldername(name), 1) = 1
    AND (storage.foldername(name))[1] = auth.uid()::text
  );

-- 種類と大きさ(5MB。サーバーアクション経由の送信はもともと 1MB まで)
UPDATE storage.buckets
SET file_size_limit = 5242880, allowed_mime_types = ARRAY['image/*']
WHERE id = 'qa_images';

UPDATE storage.buckets
SET file_size_limit = 5242880, allowed_mime_types = ARRAY['image/*', 'application/pdf']
WHERE id = 'study_logs';
