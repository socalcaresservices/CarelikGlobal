import { formatDuration } from "@/lib/service-verification";
import { LONG_SHIFT_MINUTES, shiftLengthMinutes } from "./shift-length";

/** The warning and its checkbox. A typo such as 3:00 AM for 3:00 PM would silently become a 22-hour shift that reserves 22 hours of authorization. */
export function LongShiftNotice({ startTime = "", endTime = "", minutes: given, confirmed, onChange, className = "" }: { startTime?: string; endTime?: string; /** A length already known in minutes (for example a care request); used instead of the two times. */ minutes?: number; confirmed: boolean; onChange: (v: boolean) => void; className?: string }) {
  const minutes = given ?? shiftLengthMinutes(startTime, endTime);
  if (minutes === null || minutes <= LONG_SHIFT_MINUTES) return null;
  return (
    <label data-testid="long-shift" className={`flex items-start gap-2 rounded-md border border-amber-300 bg-amber-50 p-2 text-sm text-amber-950 ${className}`}>
      <input type="checkbox" className="mt-1 h-5 w-5" checked={confirmed} onChange={(e) => onChange(e.target.checked)} />
      <span><strong>This shift is {formatDuration(minutes)} long{given === undefined && endTime <= startTime ? " and ends the next day" : ""}.</strong> It will reserve that much authorized time. Tick to confirm it is correct (for example, check AM and PM).</span>
    </label>
  );
}
