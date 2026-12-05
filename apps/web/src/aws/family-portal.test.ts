import { describe, expect, it } from "vitest";
import { coverageSummary, isUrgentVisit, latestEnd, orderVisits, requestTooLong, type FamilyVisit } from "./family-portal";

const NOW = Date.parse("2030-03-01T12:00:00Z");
const v = (coverage: FamilyVisit["coverage"], hoursAhead: number): FamilyVisit => ({ startsAt: new Date(NOW + hoursAhead * 3_600_000).toISOString(), endsAt: new Date(NOW + (hoursAhead + 4) * 3_600_000).toISOString(), coverage, caregiverFirstName: coverage === "covered" ? "Maria" : null });

describe("family portal rules", () => {
  it("48 hours is the edge: an uncovered visit at exactly 48 hours is urgent, just after is not; covered and cancelled never are", () => {
    expect(isUrgentVisit(v("not_covered", 48), NOW)).toBe(true);
    expect(isUrgentVisit(v("not_covered", 48.01), NOW)).toBe(false);
    expect(isUrgentVisit(v("covered", 1), NOW)).toBe(false);
    expect(isUrgentVisit(v("cancelled", 1), NOW)).toBe(false);
  });
  it("urgent visits come first, soonest first; the rest keep time order", () => {
    const out = orderVisits([v("covered", 2), v("not_covered", 40), v("not_covered", 10), v("not_covered", 90)], NOW).map((x) => x.coverage + ":" + (Date.parse(x.startsAt) - NOW) / 3_600_000);
    expect(out).toEqual(["not_covered:10", "not_covered:40", "covered:2", "not_covered:90"]);
  });
  it("the 7-day summary ignores cancelled visits and visits beyond 7 days", () => {
    expect(coverageSummary([v("covered", 5), v("not_covered", 20), v("cancelled", 30), v("covered", 24 * 7 + 1)], NOW)).toEqual({ total: 2, covered: 1 });
    expect(coverageSummary([], NOW)).toEqual({ total: 0, covered: 0 });
  });
  it("the 8-hour limit: exactly 8 hours passes, a minute over fails, empty values never fail", () => {
    expect(requestTooLong("2030-01-10T09:00", "2030-01-10T17:00")).toBe(false);
    expect(requestTooLong("2030-01-10T09:00", "2030-01-10T17:01")).toBe(true);
    expect(requestTooLong("2030-01-10T09:00", "2030-01-16T12:00")).toBe(true);
    expect(requestTooLong("", "2030-01-10T17:01")).toBe(false);
    expect(latestEnd("2030-01-10T09:00")).toBe("2030-01-10T17:00");
    expect(latestEnd("")).toBe("");
  });
});
