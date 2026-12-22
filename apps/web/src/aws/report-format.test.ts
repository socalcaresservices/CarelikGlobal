// Report dates and times: readable, one format, the AGENCY's time zone (not the browser's), no raw ISO. SYNTHETIC values only.
import { afterEach, describe, expect, it } from "vitest";
import { setAgencyTimeZone } from "@/lib/service-verification";
import { reportDate, reportDateTime, reportTime, reportTimeRange } from "./report-format";

afterEach(() => setAgencyTimeZone("America/Los_Angeles"));
describe("report formats", () => {
  it("formats an instant in the agency zone", () => {
    setAgencyTimeZone("America/Los_Angeles");
    expect(reportDate("2026-12-21T19:00:00Z")).toBe("Dec 21, 2026");
    expect(reportTime("2026-12-21T19:00:00Z")).toBe("11:00 AM");
    expect(reportDateTime("2026-12-22T01:30:00Z")).toBe("Dec 21, 2026 5:30 PM");   // evening Pacific is already the next day in UTC: the agency's day wins
    setAgencyTimeZone("America/New_York");
    expect(reportTime("2026-12-21T19:00:00Z")).toBe("2:00 PM");
  });
  it("a date-only value is a calendar day and never shifts", () => {
    setAgencyTimeZone("Pacific/Kiritimati");
    expect(reportDate("2026-12-21")).toBe("Dec 21, 2026");
  });
  it("ranges, blanks and bad input", () => {
    expect(reportTimeRange("2026-12-21T17:00:00Z", "2026-12-21T19:00:00Z")).toBe("9:00 AM – 11:00 AM");
    expect(reportTimeRange(null, null)).toBe("");
    expect(reportDate(null)).toBe(""); expect(reportDate("not a date")).toBe(""); expect(reportDateTime(undefined)).toBe("");
  });
});
