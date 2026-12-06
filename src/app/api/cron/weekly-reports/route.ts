import { NextResponse, type NextRequest } from 'next/server';
import { createAdminClient } from '@/utils/supabase/admin';
import { generateWeeklyReports } from '@/lib/weeklyReport/generate';
import { previousWeekStart } from '@/lib/weeklyReport/summary';

// 毎週月曜 5:00(JST)ごろに Vercel の cron が呼ぶ(vercel.json の "0 20 * * 0" は UTC の日曜 20:00)。
// 前の週(月〜日)の学習分析を、受け取りを止めていない生徒の分だけ作る。
// 認証は CRON_SECRET。未設定なら誰も実行できない。
export const dynamic = 'force-dynamic';
export const maxDuration = 300;

export async function GET(request: NextRequest) {
  const secret = process.env.CRON_SECRET;
  if (!secret || request.headers.get('authorization') !== `Bearer ${secret}`) {
    return NextResponse.json({ error: 'unauthorized' }, { status: 401 });
  }

  const started = Date.now();
  const weekStart = previousWeekStart(new Date());
  try {
    const result = await generateWeeklyReports(createAdminClient(), {
      weekStart,
      // 300 秒の上限より前に新しい生徒への取りかかりを止める
      deadlineMs: started + 240_000,
    });
    console.log('weekly reports', weekStart, result);
    return NextResponse.json({ weekStart, ...result });
  } catch (e) {
    console.error('weekly reports failed', e);
    return NextResponse.json({ error: e instanceof Error ? e.message : String(e) }, { status: 500 });
  }
}
