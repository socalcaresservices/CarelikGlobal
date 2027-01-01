// Rows of the client schedule report: one per shift, oldest first. Kept apart from the page so the page file exports only a component.
import { formatTimeRange } from "@/lib/service-verification";
import { nameWithCode } from "./name-label";
import { DISPLAY_LABEL, stateOfShift } from "./schedule-model";
import type { Shift } from "./schedule-page";

export const dayLabel = (localDate: string) => new Date(`${localDate}T12:00:00`).toLocaleDateString([], { weekday: "short", month: "2-digit", day: "2-digit", year: "numeric" });
const hoursOf = (s: Pick<Shift, "startsAt" | "endsAt">) => Math.max(0, (new Date(s.endsAt).getTime() - new Date(s.startsAt).getTime()) / 3_600_000);
export const hoursText = (h: number) => (Math.round(h * 100) / 100).toString();
const firstName = (name: string | null) => (name ?? "").trim().split(/\s+/)[0] ?? "";

export interface ReportRow { date: string; time: string; hours: number; service: string; caregiver: string; status: string; covered: boolean; cancelled: boolean; shiftId: string; startsAt: string; clientId: string; calledOut: boolean }

/** One row per shift, oldest first. Cancelled shifts stay in the list but add no hours. Family copy: caregiver first name only, no codes. */
export function reportRows(shifts: Shift[], family: boolean): ReportRow[] {
  return [...shifts].sort((a, b) => a.startsAt.localeCompare(b.startsAt)).map((s) => {
    const state = stateOfShift(s);
    // A call-out keeps the original caregiver on the shift until someone replaces them; the shift is NOT covered (the Schedule page says "Called out: name" for the same case).
    const calledOut = state === "needs_coverage" && s.caregiverRecordId != null;
    const caregiver = s.caregiverRecordId == null && !s.caregiverName && !s.caregiverCode ? ""
      : family ? firstName(s.caregiverName) || "Assigned" : nameWithCode(s.caregiverName, s.caregiverCode, s.caregiverDuplicateName);
    return {
      date: dayLabel(s.localDate), time: formatTimeRange(s.startsAt, s.endsAt), hours: hoursOf(s), service: s.serviceName ?? s.serviceCode ?? "",
      caregiver: calledOut && caregiver ? `Called out: ${caregiver}` : caregiver, status: calledOut ? "Called out: needs coverage" : DISPLAY_LABEL[state] ?? state,
      covered: s.caregiverRecordId != null && state !== "cancelled" && !calledOut, cancelled: state === "cancelled" || state === "no_show",
      shiftId: s.shiftId, startsAt: s.startsAt, clientId: s.clientId, calledOut,
    };
  });
}

