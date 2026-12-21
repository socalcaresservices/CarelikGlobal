// ONE classification of "how much needs action", used by the Dashboard, the Schedule and the Action needed page so a number on one screen is never contradicted by another.
// Urgent / Upcoming (7 days) / Historical backlog / Later: see classifyIssue below. Each comes from the server's own issue list (GET /v1/action-issues); no rule is recomputed here beyond the date window.
// ---- One classification of every open issue, shared by the Dashboard, Scheduling and the Action needed page (directive 2026-12-21) ----
// Every open issue falls in exactly one tier, so the tiers always add up to the total:
//   urgent   = severity critical or urgent (the server's own definition, same as notifications and the Dashboard headline).
//   backlog  = routine AND already past: ended shifts with no visit record (reconciliation queue), or a deadline that has passed. Kept, never hidden.
//   upcoming = routine with a deadline from now to seven days ahead.
//   later    = routine with no date, or a date more than seven days away. Still listed; not an action this week.
import type { ActionIssue } from "./action-issues";
export type Tier = "urgent" | "upcoming" | "backlog" | "later";
export const TIERS: ReadonlyArray<{ key: Tier; label: string; hint: string }> = [
  { key: "urgent", label: "Urgent action", hint: "Critical or urgent: act now" },
  { key: "upcoming", label: "Upcoming (next 7 days)", hint: "Routine, with a deadline in the next seven days" },
  { key: "backlog", label: "Historical backlog", hint: "Routine and already past (for example ended shifts with no visit record). Never hidden or deleted" },
  { key: "later", label: "Later or no date", hint: "Routine, no deadline or more than seven days away" },
];
export const SEVEN_DAYS_MS = 7 * 24 * 3600_000;

export function classifyIssue(i: Pick<ActionIssue, "severity" | "queue" | "deadline">, nowMs: number): Tier {
  if (i.severity !== "routine") return "urgent";
  if (i.queue === "reconciliation") return "backlog";
  const t = i.deadline ? Date.parse(i.deadline) : NaN;
  if (Number.isNaN(t)) return "later";
  if (t < nowMs) return "backlog";
  return t <= nowMs + SEVEN_DAYS_MS ? "upcoming" : "later";
}
export function tierCounts(issues: ReadonlyArray<Pick<ActionIssue, "severity" | "queue" | "deadline">>, nowMs: number): Record<Tier, number> {
  const c: Record<Tier, number> = { urgent: 0, upcoming: 0, backlog: 0, later: 0 };
  for (const i of issues) c[classifyIssue(i, nowMs)] += 1;
  return c;
}
