'use server'

import { cookies } from 'next/headers'
import { createClient } from '@/utils/supabase/server'
import { loadEffectiveRules, loadEffectivePinnedTheme } from '@/lib/rulesLoader'

export async function setTheme(theme: string) {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()

  if (user) {
    const effective = await loadEffectiveRules(supabase, user.id)
    if (effective.disable_theme_change) {
      throw new Error('管理者/教師によってテーマ変更が禁止されています')
    }
  }

  const cookieStore = await cookies()
  cookieStore.set('theme', theme, { path: '/' })
}

// 固定テーマが設定されているユーザーに対し、次回リロード時も正しいテーマが
// (root layout のcookie読み込み時点で)表示されるようクッキーを同期する。
// クライアントから渡された値は信用せず、サーバー側で再計算した値のみを書き込む。
export async function syncPinnedTheme(_requestedTheme: string) {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return

  const pinnedTheme = await loadEffectivePinnedTheme(supabase, user.id)
  if (!pinnedTheme) return

  const cookieStore = await cookies()
  cookieStore.set('theme', pinnedTheme, { path: '/' })
}
