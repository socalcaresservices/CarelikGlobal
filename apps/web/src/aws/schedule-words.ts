// Short wording for a weekly schedule, as the caregiver profile shows it (mockup C5): "Mon, Wed · 3 to 6 PM".
import { WEEKDAY_SHORT } from "./recurring-format";

/** "3 to 6 PM", "9 AM to 1 PM", "8:30 AM to 4 PM". Times are "HH:MM" wall-clock strings. */
export function clockRange(start: string, end: string): string {
  const part = (t: string) => {
    const [h = 0, m = 0] = t.split(":").map(Number);
    return { time: `${h % 12 === 0 ? 12 : h % 12}${m ? `:${String(m).padStart(2, "0")}` : ""}`, half: h % 24 < 12 ? "AM" : "PM" };
  };
  const a = part(start), b = part(end);
  return `${a.time}${a.half === b.half ? "" : ` ${a.half}`} to ${b.time} ${b.half}`;
}

/** Weekdays (0 = Sunday) listed Monday first. */
export const weekdayList = (days: number[]) => [...days].sort((a, b) => ((a + 6) % 7) - ((b + 6) % 7)).map((d) => WEEKDAY_SHORT[d]).join(", ");
