import type { ReportBody, WeeklySummary } from './summary';

// weekly_reports の1行(表示用)
export interface WeeklyReportRow {
  week_start: string;
  summary: WeeklySummary;
  body: ReportBody;
  model: string;
  created_at: string;
}

export const WEEKLY_REPORT_COLUMNS = 'week_start, summary, body, model, created_at';
