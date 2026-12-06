import Link from "next/link";

// 問題・デッキの一覧を「団体」と「オフィシャル」(管理者が作った、団体に属さないもの)で分けるタブ。
export type ContentScope = 'org' | 'official';

export function parseScope(value: string | string[] | undefined, fallback: ContentScope): ContentScope {
  return value === 'org' || value === 'official' ? value : fallback;
}

export default function ScopeTabs({
  basePath,
  current,
  counts,
  orgLabel,
}: {
  basePath: string;
  current: ContentScope;
  counts: Record<ContentScope, number>;
  orgLabel: string;
}) {
  const tabs: { scope: ContentScope; label: string }[] = [
    { scope: 'org', label: orgLabel },
    { scope: 'official', label: 'オフィシャル' },
  ];
  return (
    <div className="flex gap-1 p-1 bg-slate-100 dark:bg-slate-800 rounded-xl w-fit">
      {tabs.map(t => (
        <Link
          key={t.scope}
          href={`${basePath}?tab=${t.scope}`}
          className={`px-4 py-1.5 rounded-lg text-xs font-bold transition-colors ${
            current === t.scope
              ? 'bg-white dark:bg-slate-700 text-brand-600 dark:text-brand-400 shadow-sm'
              : 'text-slate-500 hover:text-slate-700 dark:hover:text-slate-300'
          }`}
        >
          {t.label} <span className="text-slate-400 font-mono">{counts[t.scope]}</span>
        </Link>
      ))}
    </div>
  );
}
