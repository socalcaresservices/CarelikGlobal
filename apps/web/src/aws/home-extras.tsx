// Home additions (Board 1): a compact Today's Visits list, three quick actions, and a "last updated / Refresh" status line.
// Each reuses a query that already exists (the schedule's shifts, the attention overview); nothing here computes a count of its own.
import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { Link } from "react-router-dom";
import { formatClockTime } from "@/lib/service-verification";
import { useOrganization } from "@/providers/organization-provider";
import { coverageTone, freshness, REFRESH_MS, type AttentionOverview } from "./attention";
import { useAvailabilityAttention, useAwsApi } from "./aws-workspace";
import { useAgencyClock } from "./agency-clock";
import { REASON_SHORT, shiftIssueLabel, todaysVisits, useHomeIssues, useNow } from "./home-data";
import type { Shift } from "./schedule-page";
import { issueCalendar, issueClient, issueDestination, issueSubject, KIND_LABEL, QUEUE_GROUPS, SEVERITY_TONE } from "./action-issues";
import { TierLine } from "./queue-tier-line";
import { StatusChip } from "./ui/status-chip";
import { linkClass } from "./ui-classes";
import { InfoTip } from "./ui/info-tip";
import { RecordOffice } from "./record-office";

const LIMIT = 6;

export function TodaysVisits() {
  const api = useAwsApi();
  const { activeOrganizationId, hasPermission } = useOrganization();
  const { today } = useAgencyClock();
  const allowed = hasPermission("shifts.manage") || hasPermission("visits.manage");
  const now = useNow();
  const homeIssues = useHomeIssues();
  const q = useQuery({
    queryKey: ["aws-shifts", activeOrganizationId, today, today],
    queryFn: async () => (await api.get<{ shifts: Shift[] }>("/v1/shifts", { organizationId: activeOrganizationId, from: today, to: today })).shifts,
    enabled: !!activeOrganizationId && allowed,
    refetchInterval: REFRESH_MS,
  });
  if (!allowed) return null;
  const all = q.data ?? [];
  const list = todaysVisits(all, now);
  const shown = list.slice(0, LIMIT);
  return (
    <section aria-labelledby="today-heading" className="space-y-1">
      <div className="flex items-center justify-between gap-3">
        <div className="flex items-center gap-1.5"><h2 id="today-heading" className="text-sm font-semibold text-og-ink">Today&apos;s visits</h2><InfoTip label="About Today's visits">Today&apos;s visits and their current state.</InfoTip></div>
        <Link className={linkClass} to="/schedule">View all</Link>
      </div>
      {q.isLoading ? <p className="text-sm text-og-sub">Loading…</p> : null}
      {q.isError ? <p role="alert" className="text-sm text-red-700">Today&apos;s visits could not be loaded. They are not shown as zero. Use Refresh to try again.</p> : null}
      {q.data && all.length === 0 ? <p className="text-sm text-og-sub">No visits scheduled today.</p> : null}
      {q.data && all.length > 0 && list.length === 0 ? <p className="text-sm text-og-sub">No more visits today.</p> : null}
      {shown.length > 0 ? (
        <ul className="divide-y divide-og-line rounded-og border border-og-line bg-og-card" data-testid="todays-visits">
          {shown.map((s) => {
            const open = s.coverageState === "needs_coverage";
            const started = Date.parse(s.startsAt) <= now;
            const blocked = open ? null : shiftIssueLabel(homeIssues.data?.issues, s.shiftId);
            return (
              <li key={s.shiftId} className="flex flex-wrap items-center gap-x-3 gap-y-1 px-3 py-1 text-sm md:min-h-[32px]">
                <span className="basis-full font-og-mono tabular-nums text-og-ink sm:basis-auto">{formatClockTime(s.startsAt)}–{formatClockTime(s.endsAt)}</span>
                <span className="min-w-0 flex-1 text-og-ink">
                  <span className="font-semibold">{s.clientName ?? s.clientCode}</span>
                  <span className="text-og-sub"> · {open ? "No caregiver" : (s.caregiverName ?? s.caregiverCode ?? "Caregiver assigned")}</span>
                  <RecordOffice code={s.clientCode} />
                </span>
                {open ? <StatusChip tone={coverageTone(s.startsAt, now)}>{coverageTone(s.startsAt, now) === "red" ? "Critical" : "Urgent"}</StatusChip>
                  : blocked ? <StatusChip tone={blocked.tone} className="" >{blocked.label}</StatusChip>
                  : <span className="text-og-sub">{started && s.hasVisit ? "In progress" : "Scheduled"}</span>}
              </li>
            );
          })}
        </ul>
      ) : null}
      {list.length > LIMIT ? <p className="text-xs text-og-sub">Showing {LIMIT} of {list.length}.</p> : null}
    </section>
  );
}

const primary = "inline-flex min-h-[44px] items-center justify-center rounded-lg bg-og-accent px-3 text-sm md:min-h-[36px] font-semibold text-og-on-accent hover:opacity-90 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-og-link md:min-h-[40px]";

/**
 * One primary action (Schedule visit) and two plain links, each shown only to someone who may use it. Each opens an existing workflow; none creates anything itself.
 * Someone who cannot schedule still gets Find client as a link, never as a competing button.
 */
export function QuickActions() {
  const { hasPermission } = useOrganization();
  const manage = hasPermission("shifts.manage");
  const actions = [
    manage ? { label: "Schedule visit", to: "/schedule?add=1", cls: primary } : null,
    hasPermission("clients.names.read") ? { label: "Find client", to: "/clients?find=1", cls: linkClass } : null,
    manage ? { label: "Resolve coverage", to: "/schedule?coverage=1", cls: linkClass } : null,
  ].filter((a): a is { label: string; to: string; cls: string } => a !== null);
  if (actions.length === 0) return null;
  return (
    <nav aria-label="Quick actions" className="flex flex-wrap items-center gap-x-5 gap-y-0">
      {actions.map((a) => <Link key={a.label} to={a.to} className={a.cls}>{a.label}</Link>)}
    </nav>
  );
}

/** "Updated 3:42 PM" with a Refresh button, and a plain warning when the figures may be out of date. A failed refresh never shows zero. */
export function RefreshStatus({ overview, loading, failed, refreshing, onRefresh }: {
  overview: AttentionOverview | undefined; loading: boolean; failed: boolean; refreshing: boolean; onRefresh: () => void;
}) {
  const now = useNow();
  const f = freshness(loading, failed, overview, now);
  const time = "asOf" in f ? formatClockTime(f.asOf) : null;
  const warn = f.kind === "stale" ? (f.reason === "refresh_failed" ? `Could not refresh. These figures are from ${time} and may be out of date.` : `These figures are from ${time} and may be out of date.`)
    : f.kind === "unavailable" ? "These figures could not be loaded. They are not zero. Try again." : null;
  return (
    <div className="flex flex-wrap items-center gap-x-2 gap-y-0">
      <p className="text-xs text-og-sub" data-testid="updated-at">{time ? `Updated ${time}` : f.kind === "loading" ? "Checking…" : "Not updated"}</p>
      <button type="button" onClick={onRefresh} disabled={refreshing} className="inline-flex min-h-[44px] items-center rounded-md border border-og-line bg-og-card px-2 text-xs font-semibold md:min-h-[28px] text-og-ink hover:bg-og-page disabled:bg-slate-100 disabled:text-slate-500 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-og-link md:min-h-[40px]">
        {refreshing ? "Refreshing…" : f.kind === "unavailable" || (f.kind === "stale" && f.reason === "refresh_failed") ? "Retry" : "Refresh"}
      </button>
      {warn ? <p role="status" className="basis-full text-sm font-semibold text-amber-900"><span aria-hidden="true">▲ </span>{warn}</p> : null}
    </div>
  );
}


/**
 * A compact Critical-then-Urgent list: severity, what and why, when it is due, and ONE action link; View all opens the full list.
 * Rows line up as a table from 768px up and stack as two short lines on a phone. Routine queues are not listed here.
 */

/** 0130: pending availability requests, for people who may review them. Its own count (it is not Critical or Urgent, so it is not in the headline number). It rises when a request is submitted and falls when one is approved, declined or withdrawn; reading its notification never changes it. */
export const AVAILABILITY_REQUESTS_PATH = "/care-team/availability-requests";
export function AvailabilityRequestsRow() {
  const q = useAvailabilityAttention();
  if (!q.data) return null;   // null: this person may not review availability (or the agency has not got it yet). Never shown as zero.
  const n = q.data.pending;
  return (
    <li className="flex flex-wrap items-center gap-x-3 gap-y-0 border-t border-og-line px-3 py-1 text-sm first:border-t-0 md:grid md:min-h-[32px] md:grid-cols-[5.5rem_minmax(0,1fr)_8rem_minmax(11rem,auto)]" data-testid="availability-requests-row">
      <span><StatusChip tone={n > 0 ? "amber" : "neutral"}>{n > 0 ? "Review" : "Clear"}</StatusChip></span>
      <span className="min-w-0 flex-1 basis-[10rem] break-words text-og-ink">
        <span className="font-semibold">Availability requests · <span className="font-og-mono tabular-nums" data-testid="availability-count">{n}</span> pending</span>
        <span className="text-og-sub"> · {n > 0 ? "caregivers asked to change their availability" : "nothing waiting for a decision"}</span>
      </span>
      <span className="basis-full text-xs text-og-sub md:basis-auto md:text-sm">{n > 0 && q.data.oldestRequestedAt ? `Oldest ${formatClockTime(q.data.oldestRequestedAt)}` : ""}</span>
      <Link className="inline-flex min-h-[44px] items-center whitespace-nowrap font-semibold text-og-link underline md:min-h-[28px] md:justify-self-end" to={AVAILABILITY_REQUESTS_PATH}>{n > 0 ? "Review requests" : "Open requests"}</Link>
    </li>
  );
}

export function TopIssues() {
  const q = useHomeIssues();
  const [chip, setChip] = useState("all");
  // The Availability chip (the mockup's sixth tab) exists only for people who may review availability: the server answers null for everyone else, and null is never shown as zero.
  const avail = useAvailabilityAttention();
  const availPending: number | null = avail.data ? avail.data.pending : null;
  if (q.isLoading || (!q.data && !q.isError)) return null;
  if (q.isError) return <p role="alert" className="text-sm text-red-700" data-testid="top-issues-error">The list of items that need action could not be loaded. It is not shown as empty. Use Refresh to try again.</p>;
  const urgent = (q.data?.issues ?? []).filter((i) => i.severity !== "routine");
  const total = q.data?.counts?.actionNeeded ?? urgent.length;
  const inGroup = (i: (typeof urgent)[number]) => (QUEUE_GROUPS.find((g) => g.key === chip)?.categories as readonly string[] | undefined)?.includes(i.category) ?? true;
  const matching = chip === "all" ? urgent : chip === "availability" ? [] : urgent.filter(inGroup);
  // The list is one request of at most `limit` items. When the server has more than it sent, a group's own count is "at least" what is loaded, never a smaller number shown as exact.
  const partial = (q.data?.matching ?? 0) > (q.data?.issues ?? []).length;
  const groupCount = (categories: readonly string[]) => urgent.filter((i) => categories.includes(i.category)).length;
  const shownTotal = chip === "all" ? total : chip === "availability" ? (availPending ?? 0) : matching.length;
  const showAvail = chip === "all" || chip === "availability";
  const more = partial ? "+" : "";
  // One queue, most urgent first. Five rows when everything is shown; a chosen group shows up to eight of its own rows.
  const shown = matching.slice(0, chip === "all" ? 5 : 8);
  return (
    <section aria-labelledby="top-issues-heading" className="space-y-1" data-testid="top-issues">
      <div className="flex items-center justify-between gap-3">
        <div className="flex items-center gap-1.5"><h2 id="top-issues-heading" className="text-sm font-semibold text-og-ink">Needs action first (Urgent action) <span className="font-og-mono tabular-nums" data-testid="headline-count">· {shownTotal}{chip === "all" ? "" : more}</span></h2><InfoTip label="About this section">Critical and urgent items, the same ones listed in Action needed.</InfoTip></div>
        <Link className={linkClass} to={chip === "all" ? "/action-needed" : chip === "availability" ? AVAILABILITY_REQUESTS_PATH : `/action-needed?group=${chip}`}>View all{shownTotal > shown.length ? ` (${shownTotal}${chip === "all" || chip === "availability" ? "" : more})` : ""}</Link>
      </div>
      <TierLine />
      {urgent.length > 0 || availPending !== null ? (
        <div role="group" aria-label="Show" className="flex flex-wrap gap-1.5">
          {[{ key: "all", label: "All", categories: [] as readonly string[] }, ...QUEUE_GROUPS, ...(availPending !== null ? [{ key: "availability", label: "Availability", categories: [] as readonly string[] }] : [])].map((g) => (
            <button key={g.key} type="button" aria-pressed={chip === g.key} onClick={() => setChip(g.key)}
              className={`min-h-[44px] rounded-full border px-3 text-sm md:min-h-[32px] ${chip === g.key ? "border-og-ink bg-og-ink text-white" : "border-og-line bg-og-card text-og-ink"}`}>{g.label} <span className="font-og-mono tabular-nums" data-testid={`chip-count-${g.key}`}>{g.key === "all" ? total : g.key === "availability" ? availPending : `${groupCount(g.categories)}${more}`}</span></button>
          ))}
        </div>
      ) : null}
      {shown.length === 0 ? <>{chip === "availability" ? null : <p className="text-sm text-og-sub">{urgent.length > 0 ? "Nothing in this group is critical or urgent." : "Nothing is critical or urgent right now."}</p>}<ul className="rounded-og border border-og-line bg-og-card empty:hidden">{showAvail ? <AvailabilityRequestsRow /> : null}</ul></> : (
        <ul className="divide-y divide-og-line rounded-og border border-og-line bg-og-card">
                    {shown.map((i) => {
            const dest = issueDestination(i);
            const calendar = issueCalendar(i);
            const tone = SEVERITY_TONE[i.severity];
            const who = issueSubject(i);
            return (
              <li key={i.issueKey} className="flex flex-wrap items-center gap-x-3 gap-y-0 px-3 py-0.5 text-sm md:grid md:min-h-[32px] md:grid-cols-[5.5rem_minmax(0,1fr)_8rem_minmax(11rem,auto)]" data-testid="top-issue">
                <span><StatusChip tone={tone}>{tone === "red" ? "Critical" : "Urgent"}</StatusChip></span>
                <span className="min-w-0 flex-1 basis-[10rem] break-words text-og-ink">
                  <span className="font-semibold">{KIND_LABEL[i.kind] ?? i.kind}{who.main ? ` · ${who.main}` : ""}</span>
                  <span className="text-og-sub"> · {REASON_SHORT[i.reason] ?? i.recommendedAction}{who.other ? ` · for ${who.other}` : ""}</span>
                </span>
                <span className="basis-full text-xs text-og-sub md:basis-auto md:text-sm">{i.deadline ? `${i.severity === "critical" ? "Was due" : "Due"} ${formatClockTime(i.deadline)}` : "No deadline"}</span>
                <span className="flex flex-wrap items-center gap-x-3 md:justify-self-end">
                  <Link className="inline-flex min-h-[44px] items-center whitespace-nowrap font-semibold text-og-link underline md:min-h-[28px]" to={dest.to}>{dest.label}</Link>
                  {calendar ? <Link className="inline-flex min-h-[44px] items-center whitespace-nowrap text-og-link underline md:min-h-[28px]" to={calendar} data-testid="issue-calendar">Client calendar<span className="sr-only"> for {issueClient(i) ?? "this client"}</span></Link> : null}
                </span>
              </li>
            );
          })}
          {showAvail ? <AvailabilityRequestsRow /> : null}
        </ul>
      )}
    </section>
  );
}

export function CollapseButton({ collapsed, onToggle, label }: { collapsed: boolean; onToggle: () => void; label: string }) {
  return (
    <button type="button" aria-expanded={!collapsed} onClick={onToggle} className="inline-flex min-h-[44px] items-center text-sm font-semibold text-og-link underline md:min-h-[28px]">
      {collapsed ? `Show ${label}` : `Hide ${label}`}
    </button>
  );
}
