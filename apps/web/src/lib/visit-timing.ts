// Timing messages on the caregiver's visit screen (the screen a person reaches after a QR sign-in, and the screen for a visit they open themselves).
// DISPLAY ONLY: the server still decides whether a visit can start or end. A warning never removes End visit / Clock out.
// Times are shown in the AGENCY's time zone, like the shift card, whatever zone the phone is set to (audit 2027-01, U9).
import { formatClockTime } from "@/lib/service-verification";
/** Mirrors ogevia.visit_shift_early_arrival() (60 minutes before the scheduled start). */
export const EARLY_ARRIVAL_MINUTES = 60;
export const WINDOW_CLOSED_MESSAGE = "Your clock-in window has closed. Contact your office.";
export const AFTER_END_MESSAGE = "You're clocking out after the scheduled end.";

/** The message for a scheduled visit that cannot be started right now, or null when it can. */
export function startTimingMessage(startsAt: string | null | undefined, endsAt: string | null | undefined, nowMs: number): string | null {
  if (!startsAt || !endsAt) return null;
  const start = Date.parse(startsAt), end = Date.parse(endsAt);
  if (!Number.isFinite(start) || !Number.isFinite(end)) return null;
  if (nowMs < start - EARLY_ARRIVAL_MINUTES * 60_000) return `You're early. Your shift starts at ${formatClockTime(startsAt)}.`;
  if (nowMs >= end) return WINDOW_CLOSED_MESSAGE;
  return null;
}
/** A running visit past its scheduled end: a warning, never a block. */
export function endTimingMessage(endsAt: string | null | undefined, nowMs: number): string | null {
  if (!endsAt) return null;
  const end = Date.parse(endsAt);
  return Number.isFinite(end) && nowMs > end ? AFTER_END_MESSAGE : null;
}
