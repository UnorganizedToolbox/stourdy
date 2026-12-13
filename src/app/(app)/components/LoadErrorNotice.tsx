// 取得に失敗したときの表示。失敗したまま一覧を描くと「0件」と見分けがつかないので、これを出す。
export default function LoadErrorNotice({ what }: { what: string }) {
  return (
    <p role="alert" className="text-sm font-bold text-rose-600 dark:text-rose-400 bg-rose-50 dark:bg-rose-900/20 border border-rose-200 dark:border-rose-800/50 rounded-xl px-4 py-3">
      {what}を読み込めませんでした。表示が欠けている可能性があります。時間をおいて再読み込みしてください。
    </p>
  );
}
