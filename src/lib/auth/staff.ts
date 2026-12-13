import { createClient } from '@/utils/supabase/server';

// 管理者・教師のサーバーアクションの前に呼ぶ確認。以前は各ファイルに同じ関数が複製されていて、
// 役割しか見ていなかった(無効化されたアカウントでも、ログインが残っていれば操作できた)。

export type StaffRole = 'admin' | 'teacher';

export interface StaffContext {
  supabase: Awaited<ReturnType<typeof createClient>>;
  userId: string;
  callerRole: StaffRole;
  callerOrgId: string | null;
}

// ログインしていない・管理者でも教師でもない・有効でない(無効化・承認待ち)アカウントは断る。
export async function requireStaff(): Promise<StaffContext> {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) throw new Error('ログインしていません');

  const { data: profile, error } = await supabase
    .from('profiles')
    .select('role, organization_id, status')
    .eq('id', user.id)
    .single();
  if (error || !profile) throw new Error('アカウントの情報を取得できませんでした');
  if (profile.role !== 'admin' && profile.role !== 'teacher') throw new Error('権限がありません');
  if (profile.status !== 'active') throw new Error('このアカウントは現在利用できません');

  return {
    supabase,
    userId: user.id,
    callerRole: profile.role as StaffRole,
    callerOrgId: profile.organization_id as string | null,
  };
}

// 管理者だけ。
export async function requireAdmin(): Promise<StaffContext> {
  const ctx = await requireStaff();
  if (ctx.callerRole !== 'admin') throw new Error('権限がありません');
  return ctx;
}
