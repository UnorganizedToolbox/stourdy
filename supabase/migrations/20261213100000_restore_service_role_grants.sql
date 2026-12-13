-- service_role が public の表を読み書きできない状態だった(各表の ACL が service_role=Dxtm で、
-- SELECT・INSERT・UPDATE・DELETE がない。postgres が作る表の既定の権限も同じ)。
-- そのため createAdminClient() を使うサーバーの処理(挑戦の作成、採点の保存と EXP の付与、学習時間の加算、
-- 週次の学習分析、アカウントの作成、古い質問の削除)が permission denied になっていた。
-- Supabase の標準どおり、service_role に表の権限を戻す。service_role は RLS を通らない、サーバー専用の役割。
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO service_role;
ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public
  GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO service_role;

-- user_google_tokens は authenticated にも表の権限がなかった(作ったときに付け忘れた)。
-- 行は RLS で本人の分だけに絞っている。
GRANT SELECT, INSERT, UPDATE, DELETE ON public.user_google_tokens TO authenticated;
