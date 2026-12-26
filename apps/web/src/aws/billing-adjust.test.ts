import { describe, expect, it } from "vitest";
import { clockText, minutesBetween, reasonRequired, timeInputValue, zonedToIso } from "./billing-adjust";

const TZ = "America/Los_Angeles";
describe("billing review time helpers", () => {
  it("shows an instant in the agency's time zone", () => {
    expect(clockText("2026-12-26T22:46:00Z", TZ)).toBe("2:46 PM");
    expect(timeInputValue("2026-12-26T22:46:00Z", TZ)).toBe("14:46");
    expect(clockText(null, TZ)).toBe("—");
  });
  it("turns a local time on the service date into the right instant, in winter and summer", () => {
    expect(zonedToIso("2026-12-26", "14:46", TZ)).toBe("2026-12-26T22:46:00.000Z");
    expect(zonedToIso("2026-07-04", "14:46", TZ)).toBe("2026-07-04T21:46:00.000Z");
  });
  it("counts the minutes from the total elapsed time, and an end before the start is the next day", () => {
    expect(minutesBetween("2026-12-26", "14:45", "15:15", TZ)).toBe(30);
    expect(minutesBetween("2026-12-26", "23:30", "00:15", TZ)).toBe(45);
    expect(minutesBetween("2026-12-26", "", "15:15", TZ)).toBeNull();
  });
  it("asks for a reason when the time differs, the visit is short, or it ran long", () => {
    expect(reasonRequired(30, 30, false, false)).toBe(false);
    expect(reasonRequired(29, 30, false, false)).toBe(true);
    expect(reasonRequired(4, 4, true, false)).toBe(true);
    expect(reasonRequired(30, 30, false, true)).toBe(true);
  });
});
