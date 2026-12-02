/** A shift longer than this needs one explicit confirmation wherever staff enter shift times (Add shift, Change time, repeating shifts). */
export const LONG_SHIFT_MINUTES = 12 * 60;

/** Minutes between two "HH:MM" times; an end at or before the start means the NEXT day (the rule the server applies). Null while either time is empty. */
export function shiftLengthMinutes(startTime: string, endTime: string): number | null {
  const [sh, sm] = startTime.split(":").map(Number), [eh, em] = endTime.split(":").map(Number);
  if ([sh, sm, eh, em].some((n) => n === undefined || Number.isNaN(n))) return null;
  const diff = (eh! * 60 + em!) - (sh! * 60 + sm!);
  return diff > 0 ? diff : diff + 1440;
}
export const isLongShift = (startTime: string, endTime: string) => (shiftLengthMinutes(startTime, endTime) ?? 0) > LONG_SHIFT_MINUTES;
