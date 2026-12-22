// Service delivery (0145) and same-day time changes (0146): plain words for the server's classification. The browser never reclassifies a shift; it only words what the server returns.
export interface DeliveryRow {
  shiftId: string; clientId: string; clientCode: string; clientName?: string | null; duplicateName?: boolean | null; serviceId: string; serviceName: string; caregiverUserId: string | null; caregiverName: string | null;
  hireType: string | null; schedulingMode: string | null; startsAt: string; endsAt: string; scheduledMinutes: number; status: string; matchBasis: string | null; visitId: string | null; visitStatus: string | null;
  actualStart: string | null; actualEnd: string | null; deliveredMinutes: number | null; shortfallMinutes: number | null; timeChanged: boolean; needsAttention: boolean; alertEligible: boolean;
}
export const DELIVERY_WORDS: Record<string, string> = {
  completed: "Completed", completed_time_changed: "Completed — Time changed", partial_service: "Partial service", in_progress: "In progress", unverified: "Waiting for signature or review", cancelled: "Cancelled",
  needs_review_multiple_matches: "Needs review: more than one visit matches", reviewed_not_delivered: "Reviewed: not delivered", delivered_unverified: "Delivered, not verified", held_review: "On hold for review",
  confirmed_missed: "Missed (confirmed)", called_out: "Caregiver called out", upcoming: "Upcoming", start_not_verified: "Start not verified yet", overdue_start: "Overdue to start", possible_missed: "Possibly missed",
};
export const deliveryWord = (s: string) => DELIVERY_WORDS[s] ?? s;
export const STATUS_CHOICES: ReadonlyArray<[string, string]> = Object.entries(DELIVERY_WORDS);
/** The month as the API's from/to dates ("2026-12" → 2026-12-01 .. 2026-12-31). */
export function monthRange(month: string): { from: string; to: string } {
  const [y, m] = month.split("-").map(Number) as [number, number];
  const last = new Date(Date.UTC(y, m, 0)).getUTCDate();
  return { from: `${month}-01`, to: `${month}-${String(last).padStart(2, "0")}` };
}
