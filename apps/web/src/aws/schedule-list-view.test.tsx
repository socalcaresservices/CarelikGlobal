// The schedule's List view (one month, grouped by day) and the month totals line. Pure totals + the rendered page. SYNTHETIC data only.
import { cleanup, fireEvent, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { json, renderAws } from "./test-support";
import { monthTotals, viewRange, stepAnchor, isMonthly } from "./schedule-model";

afterEach(() => cleanup());
const S = (over: Record<string, unknown>) => ({ startsAt: "2026-12-02T17:00:00Z", endsAt: "2026-12-02T19:00:00Z", coverageState: "covered", scheduledMinutes: null, visitWorkedMinutes: null, ...over }) as Parameters<typeof monthTotals>[0][number];

describe("month totals", () => {
  it("counts scheduled and worked time separately, and unfilled and cancelled shifts apart from both", () => {
    const t = monthTotals([
      S({}),                                                           // 120 min scheduled, not worked yet
      S({ coverageState: "completed", scheduledMinutes: 60, visitWorkedMinutes: 55 }),
      S({ coverageState: "needs_coverage" }),                          // 120 min scheduled, unfilled
      S({ coverageState: "cancelled", scheduledMinutes: 240 }),        // counted as cancelled, in neither time figure
    ]);
    expect(t).toEqual({ shifts: 4, scheduledMinutes: 300, workedMinutes: 55, unfilled: 1, cancelled: 1 });
  });
  it("an empty month is all zeros", () => {
    expect(monthTotals([])).toEqual({ shifts: 0, scheduledMinutes: 0, workedMinutes: 0, unfilled: 0, cancelled: 0 });
  });
  it("the list view covers a whole month and steps by month, like the month view", () => {
    expect(viewRange("list", "2026-12-15")).toEqual({ from: "2026-12-01", to: "2026-12-31" });
    expect(stepAnchor("list", "2026-12-01", 1)).toBe("2027-01-01");
    expect(isMonthly("list")).toBe(true);
    expect(isMonthly("week")).toBe(false);
  });
});

describe("schedule page", () => {
  const shift = { shiftId: "ffffffff-0000-4000-8000-000000000001", startsAt: new Date().toISOString(), endsAt: new Date(Date.now() + 3600_000).toISOString(), localDate: new Date().toISOString().slice(0, 10), coverageState: "covered", clientId: "c1", clientCode: "CL-1", clientName: "Rosa Synthetic", serviceId: "s1", serviceName: "Personal care", serviceCode: "PC", caregiverRecordId: "g1", caregiverCode: "G-1", caregiverName: "Caro Synthetic", hasSignIn: false, reservedMinutes: 60, fromCareRequest: false, hasVisit: false, lastCalloutReason: null, scheduledMinutes: 60, visitWorkedMinutes: null };
  it("offers Day, Week, Month and List; List shows the month's shifts with the totals line", async () => {
    renderAws("/schedule", ["shifts.manage", "visits.read"], { "GET /v1/shifts": () => json(200, { shifts: [shift] }) }, "manager");
    const group = await screen.findByRole("group", { name: "Calendar view" }, { timeout: 15000 });
    expect(Array.from(group.querySelectorAll("button")).map((b) => b.textContent)).toEqual(["Day", "Week", "Month", "List"]);
    fireEvent.click(screen.getByRole("button", { name: "List" }));
    expect(await screen.findByTestId("month-totals", {}, { timeout: 15000 })).toHaveTextContent(/1 shift · Scheduled 1 hr · Worked per visit records 0 min/);
    expect((await screen.findAllByText(/Personal care/, {}, { timeout: 15000 })).length).toBeGreaterThan(0);   // on the shift, and once more in the color legend
  }, 40000);
});
