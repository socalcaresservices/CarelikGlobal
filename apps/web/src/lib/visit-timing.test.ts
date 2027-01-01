import { describe, expect, it } from "vitest";
import { AFTER_END_MESSAGE, endTimingMessage, startTimingMessage, WINDOW_CLOSED_MESSAGE } from "./visit-timing";

// Wall-clock times in the agency's default zone (Pacific, UTC-8 on this date), so the test reads the same in any phone or CI time zone.
const ms = (h: number, m = 0) => Date.UTC(2026, 10, 28, h + 8, m, 0);
const at = (h: number, m = 0) => new Date(ms(h, m)).toISOString();
describe("visit timing messages (display only)", () => {
  it("before the window: the early message with the start time; inside the window: nothing; after the end: the closed message", () => {
    expect(startTimingMessage(at(9), at(11), ms(7, 30))).toMatch(/^You're early\. Your shift starts at 9:00\s?AM\.$/);
    expect(startTimingMessage(at(9), at(11), ms(8, 0))).toBeNull();            // exactly 60 minutes before: open
    expect(startTimingMessage(at(9), at(11), ms(10))).toBeNull();
    expect(startTimingMessage(at(9), at(11), ms(11))).toBe(WINDOW_CLOSED_MESSAGE);
    expect(startTimingMessage(null, null, ms(9))).toBeNull();
  });
  it("a running visit past its end: the warning (never a block); before the end: nothing", () => {
    expect(endTimingMessage(at(11), ms(11, 1))).toBe(AFTER_END_MESSAGE);
    expect(endTimingMessage(at(11), ms(10, 59))).toBeNull();
    expect(endTimingMessage(null, ms(12))).toBeNull();
    expect(AFTER_END_MESSAGE).toBe("You're clocking out after the scheduled end.");
    expect(WINDOW_CLOSED_MESSAGE).toBe("Your clock-in window has closed. Contact your office.");
  });
});
