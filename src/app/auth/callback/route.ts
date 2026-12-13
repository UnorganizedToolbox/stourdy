
import { NextResponse } from 'next/server'
import { createClient } from '@/utils/supabase/server'

export async function GET(request: Request) {
  const { searchParams, origin } = new URL(request.url)
  const code = searchParams.get('code')
  // 戻り先はこのサイトの中のパスだけ。'@evil.example' や '//evil.example' を受け付けると、
  // `${origin}${next}` が別のホストを指してしまう(オープンリダイレクト)
  const rawNext = searchParams.get('next') ?? '/'
  const next = rawNext.startsWith('/') && !rawNext.startsWith('//') && !rawNext.startsWith('/\\') ? rawNext : '/'

  if (code) {
    const supabase = await createClient()
    const { data, error } = await supabase.auth.exchangeCodeForSession(code)

    if (!error && data?.session) {
      const session = data.session;

      // Google のアクセストークン・リフレッシュトークンを、本人だけが読める user_google_tokens に保存する
      // (profiles は同じ団体の教師・生徒からも読めるため、そこには置かない)。
      // refresh_token は access_type=offline + prompt=consent により毎回発行される想定。
      if (session.provider_token) {
        const row: Record<string, string> = {
          user_id: session.user.id,
          access_token: session.provider_token,
          updated_at: new Date().toISOString(),
        };
        if (session.provider_refresh_token) {
          row.refresh_token = session.provider_refresh_token;
        }
        const { error: tokenError } = await supabase.from('user_google_tokens').upsert(row, { onConflict: 'user_id' });
        if (tokenError) console.error('Failed to save Google tokens', tokenError);
      }

      const forwardedHost = request.headers.get('x-forwarded-host')
      const isLocalEnv = process.env.NODE_ENV === 'development'
      
      if (isLocalEnv) {
        return NextResponse.redirect(`${origin}${next}`)
      } else if (forwardedHost) {
        return NextResponse.redirect(`https://${forwardedHost}${next}`)
      } else {
        return NextResponse.redirect(`${origin}${next}`)
      }
    }
    console.error('Auth callback error:', error)
  }

  return NextResponse.redirect(`${origin}/login?error=` + encodeURIComponent('確認処理に失敗しました。もう一度お試しください。'))
}
