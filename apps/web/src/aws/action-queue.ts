// ONE vocabulary for "how much needs action", used by the Dashboard and the Schedule so a number on one screen is never contradicted by the other.
//   Urgent             = critical + urgent items (requires immediate operational action). This is the Dashboard headline.
//   Historical backlog = shifts that ended with no visit record (the "reconciliation" queue). Older, unresolved, never hidden or deleted. The Schedule lists the same shifts as "past shifts to review".
//   Upcoming/routine   = every other routine item the server counts.
// All three come from the server's own counts (GET /v1/action-issues); nothing here recomputes a rule.
import type { IssueList } from "./action-issues";

export interface QueueSummary { urgent: number; upcomingRoutine: number; historicalBacklog: number }

export function queueSummary(counts: IssueList["counts"] | undefined | null): QueueSummary | null {
  if (!counts) return null;
  const historicalBacklog = Math.max(0, counts.byQueue?.reconciliation ?? 0);
  return { urgent: counts.actionNeeded, historicalBacklog, upcomingRoutine: Math.max(0, counts.routine - historicalBacklog) };
}
