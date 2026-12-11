// 週次の学習分析の「集計」と「規則による所見・助言」。数値の計算と、何を言うかの判断はすべてここで行い、
// LLM には文章を整えることだけを任せる(llm.ts)。LLM が使えないときは、ここの文をそのまま出す。
// 生徒の名前・メールアドレス・自由記述(テストのメモなど)は入れない。

export interface WorkInput {
  completedAt: number; // ms
  durationMinutes: number;
  subject: string | null;
}

export interface AttemptInput {
  submittedAt: string; // ISO
  score: number | null;
  questions: { templateId: string }[] | null;
  subResults: { points: number; earnedPoints: number }[][] | null;
}

export interface ExamInput {
  category: 'regular' | 'mock' | 'kyotsu' | 'other';
  subject: string;
  score: number;
  maxScore: number;
  takenOn: string; // YYYY-MM-DD
}

export interface WeeklyInputs {
  weekStart: string; // 対象の週の月曜(JST)、YYYY-MM-DD
  thisWeekWork: WorkInput[];
  prevWeekWork: WorkInput[];
  thisWeekAttempts: AttemptInput[];
  prevWeekAttempts: AttemptInput[];
  templateTitles: Record<string, string>;
  exams: ExamInput[]; // 全期間(変化を出すために前の記録も使う)
  dueThisWeek: number; // 対象の週に締切があった課題の数
  missedThisWeek: number; // そのうち締切までに提出しなかった数
  goals: {
    accuracy: number | null; // %
    weeklyMinutes: number | null;
    targetTitle: string | null;
    targetDate: string | null; // YYYY-MM-DD
  };
  kyotsu: { predictedAtTarget: number; targetDate: string } | null;
}

export type FindingKind = 'good' | 'concern' | 'info';

export interface Finding {
  key: string;
  kind: FindingKind;
  text: string;
}

export interface Advice {
  key: string;
  text: string;
}

export interface WeeklySummary {
  week: { start: string; end: string }; // end は日曜(含む)
  study: {
    minutes: number;
    sessions: number;
    days: number;
    prevMinutes: number;
    prevSessions: number;
    prevDays: number;
    subjects: { subject: string; minutes: number }[];
  };
  assignments: {
    attempts: number;
    accuracy: number | null;
    prevAccuracy: number | null;
    weakTemplates: { title: string; accuracy: number; attempts: number }[];
    dueThisWeek: number;
    missedThisWeek: number;
  };
  exams: { category: string; subject: string; percent: number; change: number | null; takenOn: string }[];
  goals: {
    weeklyMinutes: number | null;
    accuracy: number | null;
    targetTitle: string | null;
    daysToTarget: number | null;
  };
  kyotsu: { predictedAtTarget: number; targetDate: string } | null;
  findings: Finding[];
  advice: Advice[];
}

const DAY = 24 * 60 * 60 * 1000;
const JST = 9 * 60 * 60 * 1000;
const POMODORO_MIN = 25;
const WEAK_ACCURACY = 60;
const CATEGORY_LABEL: Record<ExamInput['category'], string> = { regular: '定期試験', mock: '模試', kyotsu: '共通テスト', other: 'その他' };

const dayNum = (d: string) => Math.round(Date.parse(`${d}T00:00:00Z`) / DAY);
const isoOfDay = (n: number) => new Date(n * DAY).toISOString().slice(0, 10);
const jstDayOfMs = (ms: number) => Math.floor((ms + JST) / DAY);
const round = (v: number) => Math.round(v);
const clip = (s: string, n: number) => (s.length > n ? `${s.slice(0, n)}…` : s);

function studyStats(work: WorkInput[]) {
  const minutes = work.reduce((s, w) => s + Math.max(0, w.durationMinutes), 0);
  const days = new Set(work.map(w => jstDayOfMs(w.completedAt))).size;
  return { minutes: round(minutes), sessions: work.length, days };
}

// 採点済みの小問の得点から正答率(%)を出す。小問の記録が1つもないときだけ、得点(score)の平均で代用する。
function accuracyOf(attempts: AttemptInput[]): number | null {
  let earned = 0;
  let points = 0;
  for (const a of attempts) {
    for (const r of a.subResults?.flat() ?? []) { earned += r.earnedPoints; points += r.points; }
  }
  if (points > 0) return (earned / points) * 100;
  const scores = attempts.map(a => a.score).filter((v): v is number => v !== null);
  return scores.length > 0 ? scores.reduce((x, y) => x + y, 0) / scores.length : null;
}

function weakTemplates(attempts: AttemptInput[], titles: Record<string, string>) {
  const by = new Map<string, { earned: number; points: number; attempts: number }>();
  for (const a of attempts) {
    (a.questions ?? []).forEach((q, qi) => {
      const rows = a.subResults?.[qi] ?? [];
      const pts = rows.reduce((s, r) => s + r.points, 0);
      if (pts <= 0) return;
      const cur = by.get(q.templateId) ?? { earned: 0, points: 0, attempts: 0 };
      cur.earned += rows.reduce((s, r) => s + r.earnedPoints, 0);
      cur.points += pts;
      cur.attempts++;
      by.set(q.templateId, cur);
    });
  }
  return [...by.entries()]
    .map(([id, v]) => ({ title: clip(titles[id] ?? '(名前のない問題)', 30), accuracy: round((v.earned / v.points) * 100), attempts: v.attempts }))
    .filter(t => t.accuracy < WEAK_ACCURACY)
    .sort((a, b) => a.accuracy - b.accuracy || b.attempts - a.attempts)
    .slice(0, 3);
}

function recentExams(exams: ExamInput[], weekStart: string, weekEndExclusive: string) {
  const from = isoOfDay(dayNum(weekStart) - 21);
  const sorted = [...exams].sort((a, b) => (a.takenOn < b.takenOn ? -1 : a.takenOn > b.takenOn ? 1 : 0));
  const out: WeeklySummary['exams'] = [];
  sorted.forEach((e, i) => {
    if (e.takenOn < from || e.takenOn >= weekEndExclusive || e.maxScore <= 0) return;
    const percent = (e.score / e.maxScore) * 100;
    const prev = [...sorted.slice(0, i)].reverse().find(p => p.subject === e.subject && p.maxScore > 0);
    out.push({
      category: CATEGORY_LABEL[e.category],
      subject: clip(e.subject, 20),
      percent: round(percent),
      change: prev ? round(percent - (prev.score / prev.maxScore) * 100) : null,
      takenOn: e.takenOn,
    });
  });
  return out.slice(-4);
}

export function buildWeeklySummary(input: WeeklyInputs): WeeklySummary {
  const startDay = dayNum(input.weekStart);
  const week = { start: input.weekStart, end: isoOfDay(startDay + 6) };
  const weekEndExclusive = isoOfDay(startDay + 7);

  const cur = studyStats(input.thisWeekWork);
  const prev = studyStats(input.prevWeekWork);
  const subjectMinutes = new Map<string, number>();
  for (const w of input.thisWeekWork) {
    const key = clip(w.subject?.trim() || '科目なし', 20);
    subjectMinutes.set(key, (subjectMinutes.get(key) ?? 0) + Math.max(0, w.durationMinutes));
  }
  const subjects = [...subjectMinutes.entries()]
    .map(([subject, minutes]) => ({ subject, minutes: round(minutes) }))
    .sort((a, b) => b.minutes - a.minutes)
    .slice(0, 3);

  const accuracyRaw = accuracyOf(input.thisWeekAttempts);
  const prevAccuracyRaw = accuracyOf(input.prevWeekAttempts);
  const accuracy = accuracyRaw === null ? null : round(accuracyRaw);
  const prevAccuracy = prevAccuracyRaw === null ? null : round(prevAccuracyRaw);
  const weak = weakTemplates(input.thisWeekAttempts, input.templateTitles);
  const exams = recentExams(input.exams, input.weekStart, weekEndExclusive);
  const daysToTarget = input.goals.targetDate ? dayNum(input.goals.targetDate) - (startDay + 7) : null;

  const findings: Finding[] = [];
  const advice: Advice[] = [];

  // 学習時間
  if (cur.sessions === 0) {
    findings.push({ key: 'study_none', kind: 'concern', text: 'この週はポモドーロの記録がありませんでした。' });
  } else {
    findings.push({ key: 'study_total', kind: 'info', text: `この週の学習は${cur.sessions}回、合計${cur.minutes}分、${cur.days}日でした。` });
    if (prev.minutes > 0) {
      const diff = cur.minutes - prev.minutes;
      const ratio = diff / prev.minutes;
      if (ratio >= 0.2 && diff >= 30) findings.push({ key: 'study_up', kind: 'good', text: `前の週(${prev.minutes}分)より${diff}分増えました。` });
      else if (ratio <= -0.2 && diff <= -30) findings.push({ key: 'study_down', kind: 'concern', text: `前の週(${prev.minutes}分)より${-diff}分減りました。` });
    } else if (prev.sessions === 0) {
      findings.push({ key: 'study_restart', kind: 'good', text: '前の週は記録がありませんでしたが、この週は学習を再開できています。' });
    }
    if (cur.days >= 5) findings.push({ key: 'habit_good', kind: 'good', text: `7日のうち${cur.days}日学習しており、習慣になりつつあります。` });
    else if (cur.days <= 2) findings.push({ key: 'habit_low', kind: 'concern', text: `学習した日は7日のうち${cur.days}日でした。` });
  }

  // 自習時間の目標
  const goalMin = input.goals.weeklyMinutes;
  if (goalMin !== null && goalMin > 0) {
    if (cur.minutes >= goalMin) {
      findings.push({ key: 'goal_minutes_met', kind: 'good', text: `週の自習時間の目標(${goalMin}分)を達成しました。` });
    } else {
      const gap = goalMin - cur.minutes;
      findings.push({ key: 'goal_minutes_gap', kind: 'concern', text: `週の自習時間の目標(${goalMin}分)まで${gap}分足りませんでした。` });
      const extra = Math.ceil(gap / POMODORO_MIN);
      advice.push({ key: 'add_sessions', text: `目標まで、1回${POMODORO_MIN}分のポモドーロをあと${extra}回増やすと届きます。1日1〜2回ずつに分けると続けやすくなります。` });
    }
  }

  // 課題
  if (input.thisWeekAttempts.length > 0 && accuracy !== null) {
    findings.push({ key: 'accuracy', kind: 'info', text: `この週に採点された課題は${input.thisWeekAttempts.length}回で、正答率は${accuracy}%でした。` });
    if (prevAccuracy !== null) {
      const d = accuracy - prevAccuracy;
      if (d >= 10) findings.push({ key: 'accuracy_up', kind: 'good', text: `正答率が前の週(${prevAccuracy}%)より${d}ポイント上がりました。` });
      else if (d <= -10) findings.push({ key: 'accuracy_down', kind: 'concern', text: `正答率が前の週(${prevAccuracy}%)より${-d}ポイント下がりました。` });
    }
    const goalAcc = input.goals.accuracy;
    if (goalAcc !== null) {
      if (accuracy >= goalAcc) findings.push({ key: 'goal_accuracy_met', kind: 'good', text: `正答率の目標(${round(goalAcc)}%)に届いています。` });
      else findings.push({ key: 'goal_accuracy_gap', kind: 'concern', text: `正答率の目標(${round(goalAcc)}%)まで${round(goalAcc - accuracy)}ポイントです。` });
    }
  } else {
    findings.push({ key: 'no_attempts', kind: 'info', text: 'この週に採点された課題はありませんでした。' });
  }
  if (weak.length > 0) {
    findings.push({
      key: 'weak_templates',
      kind: 'concern',
      text: `正答率が${WEAK_ACCURACY}%未満だった問題: ${weak.map(w => `${w.title}(${w.accuracy}%)`).join('、')}。`,
    });
    advice.push({ key: 'review_weak', text: `「${weak[0].title}」を、解説を確認してからもう一度解き直しましょう。間を空けてもう一度解くと定着しやすくなります。` });
  }
  if (input.missedThisWeek > 0) {
    findings.push({ key: 'missed_deadline', kind: 'concern', text: `この週に締切があった課題${input.dueThisWeek}件のうち、${input.missedThisWeek}件が未提出でした。` });
    advice.push({ key: 'submit_missed', text: '締切を過ぎた課題も解けるものがあります。まず未提出の課題から取り組みましょう。' });
  } else if (input.dueThisWeek > 0) {
    findings.push({ key: 'deadline_ok', kind: 'good', text: `この週に締切があった課題${input.dueThisWeek}件は、すべて提出できました。` });
  }

  // テストの記録
  for (const [i, e] of exams.entries()) {
    const change = e.change === null ? '' : e.change >= 0 ? `、前回から${e.change}ポイント上昇` : `、前回から${-e.change}ポイント低下`;
    findings.push({ key: `exam_${i + 1}`, kind: e.change !== null && e.change < 0 ? 'concern' : 'info', text: `${e.takenOn}の${e.category}(${e.subject})は得点率${e.percent}%でした${change}。` });
  }

  // 共通テスト類題の予測(参考値)
  if (input.kyotsu) {
    findings.push({ key: 'kyotsu_prediction', kind: 'info', text: `共通テスト類題の得点の推移を延ばすと、${input.kyotsu.targetDate}には${round(input.kyotsu.predictedAtTarget)}点前後という見積もりです(参考値)。` });
  }

  // 目標日
  if (daysToTarget !== null && daysToTarget >= 0 && input.goals.targetTitle) {
    findings.push({ key: 'target_days', kind: 'info', text: `${clip(input.goals.targetTitle, 30)}まであと${daysToTarget}日です。` });
  }

  // 助言の補い
  if (cur.sessions > 0 && cur.days <= 2) {
    advice.push({ key: 'spread_days', text: 'まとめて長くやるより、短くても毎日続けるほうが定着しやすくなります。まずは1日1回のポモドーロから始めましょう。' });
  }
  if (cur.sessions === 0) {
    advice.push({ key: 'start_one', text: 'まずは1回25分のポモドーロを1回だけやってみましょう。' });
  }
  if (advice.length === 0) {
    advice.push({ key: 'keep_going', text: 'この調子で続けましょう。余裕があれば、少し難しい課題にも挑戦してみてください。' });
  }

  return {
    week,
    study: { ...cur, prevMinutes: prev.minutes, prevSessions: prev.sessions, prevDays: prev.days, subjects },
    assignments: { attempts: input.thisWeekAttempts.length, accuracy, prevAccuracy, weakTemplates: weak, dueThisWeek: input.dueThisWeek, missedThisWeek: input.missedThisWeek },
    exams,
    goals: { weeklyMinutes: goalMin, accuracy: input.goals.accuracy, targetTitle: input.goals.targetTitle ? clip(input.goals.targetTitle, 30) : null, daysToTarget },
    kyotsu: input.kyotsu ? { predictedAtTarget: round(input.kyotsu.predictedAtTarget), targetDate: input.kyotsu.targetDate } : null,
    findings,
    advice: advice.slice(0, 3),
  };
}

// 文章(LLM の出力、または規則の文)の形。DB の weekly_reports.body に入れる。
export interface ReportBody {
  headline: string;
  paragraphs: { text: string; evidence: string[] }[];
  advice: { text: string; evidence: string[] }[];
}

// 見出し。LLM を使うときも、使わないときも規則で決める。
export function ruleBasedHeadline(summary: WeeklySummary): string {
  const good = summary.findings.filter(f => f.kind === 'good');
  const concern = summary.findings.filter(f => f.kind === 'concern');
  return summary.study.sessions === 0
    ? 'この週は学習の記録がありませんでした'
    : good.length >= concern.length ? 'この週の学習のまとめ: よく続けられています' : 'この週の学習のまとめ: 見直したい点があります';
}

// LLM が使えないときの文章。所見と助言をそのまま並べる。
export function ruleBasedBody(summary: WeeklySummary): ReportBody {
  return {
    headline: ruleBasedHeadline(summary),
    paragraphs: summary.findings.map(f => ({ text: f.text, evidence: [f.key] })),
    advice: summary.advice.map(a => ({ text: a.text, evidence: [a.key] })),
  };
}

// 対象の週の月曜(JST、YYYY-MM-DD)。now を含む週の前の週を返す(月曜の朝に前の週を分析するため)。
export function previousWeekStart(now: Date): string {
  const today = jstDayOfMs(now.getTime());
  // 1970-01-01 は木曜。月曜を 0 とした曜日
  const weekday = (today + 3) % 7;
  return isoOfDay(today - weekday - 7);
}

// JST の日付(YYYY-MM-DD)の 0 時を UTC の ISO で返す
export function jstMidnightISO(date: string): string {
  return new Date(dayNum(date) * DAY - JST).toISOString();
}

export function addDays(date: string, days: number): string {
  return isoOfDay(dayNum(date) + days);
}
