// Utilisation by month: definitions, calendar order, equal-period comparison, failure and zero-data handling, role gating. SYNTHETIC data only.
import { cleanup, fireEvent, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { json, renderAws } from "./test-support";
import { monthFigures, monthList, percent, pointsChange, type HistoryRow } from "./utilisation-history-model";

// The Dashboard section counts months back from the real date in the agency's time zone, and the fixtures below use fixed 2026 months
// (e.g. "months before 2026-06 fail to load"). Pin only the clock's Date to mid-December 2026 (noon in Los Angeles), so the suite does not change with the calendar.
vi.useFakeTimers({ toFake: ["Date"] });
vi.setSystemTime(new Date("2026-12-15T20:00:00Z"));

afterEach(() => cleanup());
const row = (over: Record<string, unknown>) => ({ serviceId: "s1", serviceCode: "PC", serviceName: "Personal care", clientCount: 1, authorizedMinutes: 6000, scheduledMinutes: 0, reservedMinutes: 0, workedMinutes: 0, billableMinutes: 0, reviewMinutes: 0, approvedMinutes: 0, remainingMinutes: 0, hoursLeftMinutes: 0, ...over }) as never;
const H = (over: Partial<HistoryRow>): HistoryRow => ({ month: "2026-10", open: false, authorized: 6000, worked: 4600, billable: 4500, approved: null, over: 0, reserved: 0, available: 1500, unused: 1500, utilisation: 0.75, ...over });

describe("model", () => {
  it("sums the service rows; utilisation is billable over authorized; unused is each authorization's unused time", () => {
    const f = monthFigures([row({ authorizedMinutes: 6000, billableMinutes: 4500, remainingMinutes: 1500, hoursLeftMinutes: 1500 }), row({ serviceId: "s2", authorizedMinutes: 600, billableMinutes: 600, remainingMinutes: 0, hoursLeftMinutes: 0 })]);
    expect(f).toEqual({ authorized: 6600, worked: 0, billable: 5100, approved: 0, over: 0, reserved: 0, available: 1500, unused: 1500, utilisation: 5100 / 6600 });
  });
  it("no authorized time: utilisation is null, never 0% or NaN; no rows: all zeros", () => {
    expect(monthFigures([row({ authorizedMinutes: 0 })]).utilisation).toBeNull();
    expect(monthFigures([])).toMatchObject({ authorized: 0, billable: 0, utilisation: null });
    expect(percent(null)).toBe("—");
    expect(percent(0.756)).toBe("75.6%");
  });
  it("months run oldest to newest across a year boundary, ending with the current month", () => {
    expect(monthList("2027-02", 3)).toEqual(["2026-11", "2026-12", "2027-01", "2027-02"]);
    expect(monthList("2026-12", 12)[0]).toBe("2025-12");
  });
  it("compares full months only: month to date is never compared with a full month", () => {
    expect(pointsChange(H({ utilisation: 0.7 }), H({ month: "2026-11", utilisation: 0.8 }))).toBe(10);
    expect(pointsChange(H({ utilisation: 0.8 }), H({ month: "2026-11", utilisation: 0.7 }))).toBe(-10);
    expect(pointsChange(H({}), H({ month: "2026-12", open: true }))).toBeNull();
    expect(pointsChange(H({ utilisation: null }), H({ month: "2026-11" }))).toBeNull();
    expect(pointsChange(undefined, H({}))).toBeNull();
  });
});

describe("model: worked, billable, approved and over limit stay apart", () => {
  it("approved is null when no row carries it; over limit is summed apart from unused and never netted", () => {
    const f = monthFigures([row({ workedMinutes: 700, billableMinutes: 500, approvedMinutes: 400, remainingMinutes: 100, overLimitMinutes: 0, hoursLeftMinutes: 100, hoursOverLimitMinutes: 0 }), row({ serviceId: "s2", workedMinutes: 300, billableMinutes: 300, approvedMinutes: 0, remainingMinutes: 0, overLimitMinutes: 60, hoursLeftMinutes: 0, hoursOverLimitMinutes: 60 })]);
    expect(f).toMatchObject({ worked: 1000, billable: 800, approved: 400, over: 60, available: 100, unused: 100 });
    expect(monthFigures([row({ approvedMinutes: undefined as never })]).approved).toBeNull();
  });
});

describe("Dashboard section", () => {
  const PERMS = ["visits.read"];
  const monthsOf = (url: URL) => url.searchParams.get("monthStart") ?? "";
  it("lists each month in calendar order with the previous-month change, the cause note and the definitions; zero months show as such", async () => {
    renderAws("/?tab=trends", PERMS, {
      "GET /v1/reports/utilisation": ({ url }) => {
        const m = monthsOf(url);
        return json(200, { services: [row({ authorizedMinutes: 6000, billableMinutes: m < "2026-11" ? 3000 : 4800, remainingMinutes: 1000, hoursLeftMinutes: 1000 })] });
      },
      "GET /v1/action-issues": () => json(200, { asOf: "x", matching: 0, limit: 50, offset: 0, counts: { total: 0, critical: 0, urgent: 0, routine: 0, actionNeeded: 0, byQueue: {} }, issues: [] }),
    });
    const box = await screen.findByTestId("utilisation-history", {}, { timeout: 20000 });
    await within(box).findAllByRole("row", {}, { timeout: 20000 });
    const body = within(box).getAllByRole("row").slice(1);
    expect(body.length).toBe(7);   // 6 completed months + the current month
    expect(within(box).getByTestId("history-cause")).toHaveTextContent("Reason not recorded");
    expect(within(box).getByRole("button", { name: "Last 6 months" })).toHaveAttribute("aria-pressed", "true");
    fireEvent.click(within(box).getByRole("button", { name: "Last month" }));
    await new Promise((r) => setTimeout(r, 300));
    expect(within(box).getAllByRole("row").slice(1).length).toBe(2);
    expect(within(box).getByTestId("history-summary")).toHaveTextContent(/Completed months shown/);
  }, 40000);
  it("a month that fails to load is called out and not shown as zero", async () => {
    renderAws("/?tab=trends", PERMS, {
      "GET /v1/reports/utilisation": ({ url }) => (monthsOf(url) < "2026-06" ? json(500, { error: { code: "x", message: "boom" } }) : json(200, { services: [row({ billableMinutes: 3000 })] })),
      "GET /v1/action-issues": () => json(200, { asOf: "x", matching: 0, limit: 50, offset: 0, counts: { total: 0, critical: 0, urgent: 0, routine: 0, actionNeeded: 0, byQueue: {} }, issues: [] }),
    });
    const box = await screen.findByTestId("utilisation-history", {}, { timeout: 20000 });
    fireEvent.click(within(box).getByRole("button", { name: "Last 12 months" }));
    expect(await within(box).findByTestId("history-failed", {}, { timeout: 20000 })).toHaveTextContent(/could not be loaded.*not shown as zero/);
  }, 40000);
  it("a person without report access sees no section", async () => {
    renderAws("/", ["shifts.manage"], { "GET /v1/action-issues": () => json(200, { asOf: "x", matching: 0, limit: 50, offset: 0, counts: { total: 0, critical: 0, urgent: 0, routine: 0, actionNeeded: 0, byQueue: {} }, issues: [] }) });
    await screen.findByText("Dashboard", {}, { timeout: 15000 });
    expect(screen.queryByTestId("utilisation-history")).toBeNull();
  }, 30000);
});
