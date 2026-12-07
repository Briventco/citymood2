import Link from "next/link";

import { hasPermission } from "@/server/auth/permissions";
import { requireStaff } from "@/server/auth/session";
import { createClient } from "@/server/supabase/server";

type InsightsPageProps = {
  searchParams: Promise<{ days?: string }>;
};

type AudienceSummary = {
  unique_devices: number;
  returning_devices: number;
  article_opens: number;
  completed_reads: number;
  avg_engaged_seconds: number;
  mobile_devices: number;
  tablet_devices: number;
  desktop_devices: number;
};

type CategoryInsight = {
  category_slug: string;
  category_name: string;
  opens: number;
  unique_devices: number;
  completed_reads: number;
  avg_engaged_seconds: number;
  total_affinity: number;
};

type ArticleEngagement = {
  article_id: string;
  title: string;
  slug: string;
  category_slug: string | null;
  opens: number;
  unique_devices: number;
  completed_reads: number;
  avg_engaged_seconds: number;
  avg_scroll_pct: number;
};

type TopSearch = {
  search_query: string;
  searches: number;
  unique_devices: number;
};

const PERIODS = [7, 30, 90] as const;

function formatDuration(seconds: number): string {
  const secs = Math.max(0, Math.round(seconds));
  if (secs < 60) return `${secs}s`;
  const mins = Math.floor(secs / 60);
  const rem = secs % 60;
  return rem === 0 ? `${mins}m` : `${mins}m ${rem}s`;
}

export default async function AudienceInsightsPage({ searchParams }: InsightsPageProps) {
  const actor = await requireStaff();
  if (!hasPermission(actor, "analytics:view")) {
    return <p role="alert">You do not have permission to view audience insights.</p>;
  }

  const { days: rawDays } = await searchParams;
  const parsedDays = Number.parseInt(rawDays ?? "30", 10);
  const days = (PERIODS.includes(parsedDays as (typeof PERIODS)[number]) ? parsedDays : 30) as (typeof PERIODS)[number];

  const supabase = await createClient();
  const [summaryRes, categoryRes, articleRes, searchRes] = await Promise.all([
    supabase.rpc("get_audience_summary", { p_days: days }),
    supabase.rpc("get_category_insights", { p_days: days }),
    supabase.rpc("get_article_engagement", { p_days: days, p_limit: 12 }),
    supabase.rpc("get_top_reader_searches", { p_days: days, p_limit: 10 }),
  ]);

  const migrationMissing = Boolean(summaryRes.error && categoryRes.error);
  const summaryRow = (Array.isArray(summaryRes.data) ? summaryRes.data[0] : summaryRes.data) as
    | AudienceSummary
    | undefined;
  const categories = (categoryRes.data ?? []) as CategoryInsight[];
  const articles = (articleRes.data ?? []) as ArticleEngagement[];
  const searches = (searchRes.data ?? []) as TopSearch[];

  const uniqueDevices = Number(summaryRow?.unique_devices ?? 0);
  const returningDevices = Number(summaryRow?.returning_devices ?? 0);
  const articleOpens = Number(summaryRow?.article_opens ?? 0);
  const completedReads = Number(summaryRow?.completed_reads ?? 0);
  const avgEngaged = Number(summaryRow?.avg_engaged_seconds ?? 0);
  const returnRate = uniqueDevices > 0 ? Math.round((returningDevices / uniqueDevices) * 100) : 0;
  const completionRate = articleOpens > 0 ? Math.round((completedReads / articleOpens) * 100) : 0;

  const maxCategoryScore = Math.max(1, ...categories.map((c) => Number(c.total_affinity ?? 0)));

  const deviceBreakdown = [
    { label: "Mobile", count: Number(summaryRow?.mobile_devices ?? 0) },
    { label: "Desktop", count: Number(summaryRow?.desktop_devices ?? 0) },
    { label: "Tablet", count: Number(summaryRow?.tablet_devices ?? 0) },
  ];
  const deviceTotal = Math.max(1, deviceBreakdown.reduce((sum, item) => sum + item.count, 0));

  return (
    <section>
      <Link href="/admin" className="inline-flex min-h-11 items-center text-sm font-bold underline">
        ← Back to newsroom
      </Link>

      <div className="mt-3 flex flex-wrap items-end justify-between gap-4 border-t-[6px] border-cm-black pt-3">
        <div>
          <p className="text-cm-kicker font-extrabold uppercase tracking-cm-caps">Audience data</p>
          <h1 className="font-serif text-cm-feature font-bold">Audience insights</h1>
          <p className="mt-2 max-w-xl text-cm-meta">
            Anonymous per-device reading habits, topic preferences, engaged read time, and reader searches over the last {days} days.
          </p>
        </div>

        <nav aria-label="Time range" className="flex border border-cm-black">
          {PERIODS.map((period) => {
            const active = period === days;
            return (
              <Link
                key={period}
                href={`/admin/insights?days=${period}`}
                aria-current={active ? "page" : undefined}
                className={`inline-flex min-h-11 items-center px-4 text-sm font-bold ${
                  active ? "bg-cm-lime text-cm-black" : "bg-cm-white text-cm-black hover:underline"
                }`}
              >
                {period}d
              </Link>
            );
          })}
        </nav>
      </div>

      {migrationMissing ? (
        <div role="alert" className="mt-8 border-l-4 border-cm-black bg-cm-paper p-5">
          <p className="font-bold">Reader behavior tracking tables are not active in Supabase yet.</p>
          <p className="mt-2 text-sm text-cm-ink">
            Apply migration <code className="font-mono">supabase/migrations/20261207000000_reader_behavior_analytics.sql</code> to your Supabase project to start recording device affinity, engaged read time, scroll completion, and search insights.
          </p>
        </div>
      ) : (
        <>
          <div className="mt-8 grid grid-cols-2 gap-px border border-cm-rule bg-cm-rule sm:grid-cols-4">
            <div className="bg-cm-paper p-4">
              <p className="text-cm-kicker font-extrabold uppercase tracking-cm-caps text-cm-meta">Active devices</p>
              <p className="mt-2 font-serif text-4xl font-bold">{uniqueDevices}</p>
            </div>
            <div className="bg-cm-paper p-4">
              <p className="text-cm-kicker font-extrabold uppercase tracking-cm-caps text-cm-meta">Returning</p>
              <p className="mt-2 font-serif text-4xl font-bold">{returningDevices}</p>
              <p className="mt-1 text-xs text-cm-meta">{returnRate}% return rate</p>
            </div>
            <div className="bg-cm-paper p-4">
              <p className="text-cm-kicker font-extrabold uppercase tracking-cm-caps text-cm-meta">Story opens</p>
              <p className="mt-2 font-serif text-4xl font-bold">{articleOpens}</p>
              <p className="mt-1 text-xs text-cm-meta">{completionRate}% deep reads</p>
            </div>
            <div className="bg-cm-paper p-4">
              <p className="text-cm-kicker font-extrabold uppercase tracking-cm-caps text-cm-meta">Avg read time</p>
              <p className="mt-2 font-serif text-4xl font-bold">{formatDuration(avgEngaged)}</p>
              <p className="mt-1 text-xs text-cm-meta">{completedReads} completed reads</p>
            </div>
          </div>

          <div className="mt-10 border-t-[6px] border-cm-black pt-3">
            <h2 className="text-cm-section font-extrabold uppercase">What readers prefer by section</h2>
            <p className="mt-1 text-sm text-cm-meta">
              Ranked by combined reader affinity (opens, active reading time, scroll completion, and section visits).
            </p>
            {categories.length > 0 ? (
              <ul className="mt-5 divide-y divide-cm-rule border-t border-cm-rule">
                {categories.map((cat) => {
                  const pct = Math.max(4, Math.round((Number(cat.total_affinity) / maxCategoryScore) * 100));
                  return (
                    <li key={cat.category_slug} className="grid gap-3 py-4 sm:grid-cols-[1fr_200px] sm:items-center">
                      <div>
                        <p className="font-serif text-xl font-bold">{cat.category_name}</p>
                        <p className="mt-1 text-sm text-cm-meta">
                          {cat.opens} opens · {cat.unique_devices} devices · avg {formatDuration(Number(cat.avg_engaged_seconds))} · {cat.completed_reads} deep reads
                        </p>
                      </div>
                      <div>
                        <div className="h-3 w-full bg-cm-paper" aria-hidden="true">
                          <div className="h-full bg-cm-black" style={{ width: `${pct}%` }} />
                        </div>
                        <p className="mt-1 text-right text-xs font-bold text-cm-meta">
                          Affinity {Number(cat.total_affinity).toFixed(1)}
                        </p>
                      </div>
                    </li>
                  );
                })}
              </ul>
            ) : (
              <p className="mt-4 border-t border-cm-rule py-4 text-cm-ink">
                No section engagement recorded in this period yet.
              </p>
            )}
          </div>

          <div className="mt-10 border-t-[6px] border-cm-black pt-3">
            <h2 className="text-cm-section font-extrabold uppercase">Most engaged stories</h2>
            {articles.length > 0 ? (
              <ul className="mt-4 divide-y divide-cm-rule border-t border-cm-rule">
                {articles.map((item) => (
                  <li key={item.article_id} className="grid gap-2 py-4 sm:grid-cols-[1fr_auto] sm:items-center">
                    <div>
                      <h3 className="font-serif text-xl font-bold">{item.title}</h3>
                      <p className="mt-1 text-sm text-cm-meta">
                        {item.opens} opens · {item.unique_devices} devices · avg {formatDuration(Number(item.avg_engaged_seconds))} · {Math.round(Number(item.avg_scroll_pct))}% avg scroll · {item.completed_reads} deep reads
                      </p>
                    </div>
                    <div className="flex items-center gap-4">
                      {item.category_slug && (
                        <Link
                          href={`/${item.category_slug}/${item.slug}`}
                          className="inline-flex min-h-11 items-center text-sm font-bold underline"
                        >
                          View
                        </Link>
                      )}
                      <Link
                        href={`/admin/articles/${item.article_id}/edit`}
                        className="inline-flex min-h-11 items-center border-2 border-cm-black px-3 text-sm font-bold"
                      >
                        Edit
                      </Link>
                    </div>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="mt-4 border-t border-cm-rule py-4 text-cm-ink">
                No story reads recorded in this period yet.
              </p>
            )}
          </div>

          <div className="mt-10 grid gap-8 lg:grid-cols-2">
            <div className="border-t-[6px] border-cm-black pt-3">
              <h2 className="text-cm-section font-extrabold uppercase">Reader searches</h2>
              {searches.length > 0 ? (
                <ul className="mt-4 divide-y divide-cm-rule border-t border-cm-rule">
                  {searches.map((s) => (
                    <li key={s.search_query} className="flex items-center justify-between gap-4 py-3">
                      <span className="font-bold">“{s.search_query}”</span>
                      <span className="text-sm text-cm-meta">
                        {s.searches} searches · {s.unique_devices} devices
                      </span>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="mt-4 border-t border-cm-rule py-4 text-sm text-cm-meta">No search queries recorded yet.</p>
              )}
            </div>

            <div className="border-t-[6px] border-cm-black pt-3">
              <h2 className="text-cm-section font-extrabold uppercase">Device mix</h2>
              <ul className="mt-4 divide-y divide-cm-rule border-t border-cm-rule">
                {deviceBreakdown.map((item) => {
                  const pct = uniqueDevices > 0 ? Math.round((item.count / deviceTotal) * 100) : 0;
                  return (
                    <li key={item.label} className="py-3">
                      <div className="flex items-center justify-between text-sm font-bold">
                        <span>{item.label}</span>
                        <span className="text-cm-meta">
                          {item.count} ({pct}%)
                        </span>
                      </div>
                      <div className="mt-2 h-2.5 w-full bg-cm-paper" aria-hidden="true">
                        <div className="h-full bg-cm-black" style={{ width: `${pct}%` }} />
                      </div>
                    </li>
                  );
                })}
              </ul>
            </div>
          </div>
        </>
      )}
    </section>
  );
}
