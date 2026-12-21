// Month-by-month utilisation, built ONLY from the existing one-month figures (GET /v1/reports/utilisation, migration 0079; the 0132 office cut when chosen). No new rule, no new endpoint.
// Definitions (the same words appear on screen):
//   Authorised          = the authorised time in force that month (the server's partial-period handling).
//   Delivered           = billable time: signed visits plus accepted late confirmations. NOT worked-but-unconfirmed, NOT billing-approved.
//   Scheduled/Reserved  = time held for shifts ahead, under way, or ended and awaiting reconciliation.
//   Available           = hours left after delivered, approved rounding and reserved time (per authorisation, never netted against another).
//   Unused              = the sum of each authorisation's unused time after delivered, rounding and reserved. For a COMPLETED month it is the historical unused hours.
//   Utilisation %       = Delivered / Authorised. Not a revenue figure.
import type { UtilisationRow } from "./aws-workspace";

export interface MonthFigures { authorized: number; delivered: number; reserved: number; available: number; unused: number; utilisation: number | null }
export interface HistoryRow extends MonthFigures { month: string; open: boolean }

const sum = (rows: readonly UtilisationRow[], pick: (r: UtilisationRow) => number | null | undefined) => rows.reduce((t, r) => t + Number(pick(r) ?? 0), 0);

export function monthFigures(rows: readonly UtilisationRow[]): MonthFigures {
  const hasHours = rows.length > 0 && rows.every((r) => r.hoursLeftMinutes !== undefined && r.hoursLeftMinutes !== null);
  const authorized = sum(rows, (r) => r.authorizedMinutes);
  const delivered = sum(rows, (r) => r.billableMinutes);
  return {
    authorized, delivered,
    reserved: sum(rows, (r) => r.reservedMinutes ?? r.scheduledMinutes),
    available: hasHours ? sum(rows, (r) => r.hoursLeftMinutes) : sum(rows, (r) => r.remainingMinutes),
    unused: sum(rows, (r) => r.remainingMinutes),
    utilisation: authorized > 0 ? delivered / authorized : null,
  };
}

/** `count` completed months before `current` (YYYY-MM), oldest first, then `current` itself (month to date). Calendar order, never arbitrary. */
export function monthList(current: string, count: number): string[] {
  const [y, m] = current.split("-").map(Number) as [number, number];
  const out: string[] = [];
  for (let i = count; i >= 0; i--) { const d = new Date(Date.UTC(y, m - 1 - i, 1, 12)); out.push(d.toISOString().slice(0, 7)); }
  return out;
}

/** Percentage points between two utilisation figures, or null when either month has no authorised time or the earlier month is still open (month to date is never compared with a full month). */
export function pointsChange(prev: HistoryRow | undefined, row: HistoryRow): number | null {
  if (!prev || prev.open || row.open || prev.utilisation === null || row.utilisation === null) return null;
  return Math.round((row.utilisation - prev.utilisation) * 1000) / 10;
}
export const percent = (u: number | null) => (u === null ? "—" : `${Math.round(u * 1000) / 10}%`);
