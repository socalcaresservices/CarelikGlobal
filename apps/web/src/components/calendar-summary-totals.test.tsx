// 0155: the "All services" total uses the same Billable as each row (signed + accepted late), never the combined figure that includes minutes still in review. SYNTHETIC data only.
import { cleanup, render, screen, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, describe, expect, it } from "vitest";
import { CalendarSummary } from "./calendar-summary";

afterEach(cleanup);
const row = (n: number, over: Record<string, unknown> = {}) => ({
  clientId: "c1", clientCode: "CL-1", serviceId: `s${n}`, serviceCode: `S${n}`, serviceName: `Service ${n}`, authorizationLineageId: `l${n}`, authorizationPeriodStart: "2026-12-01", authorizationPeriodEnd: "2026-12-31",
  authorizedMinutes: 600, workedMinutes: 7, verifiedMinutes: 3, billableMinutes: 7, reviewMinutes: 3, visitCount: 4, remainingMinutes: 593, reservedMinutes: 0,
  hoursBillableMinutes: 4, hoursRoundingMinutes: 0, hoursPendingMinutes: 3, hoursReservedMinutes: 0, hoursLeftMinutes: 593, hoursOverLimitMinutes: 0, isCurrent: true, ...over,
});

describe("Calendar summary totals", () => {
  it("All services shows Billable 8 minutes (4 + 4), not 14 (the combined 7 + 7 that includes review)", () => {
    render(<MemoryRouter><CalendarSummary summary={{ counted: [], incomplete: [], services: [], caregivers: [], dailyTotalMinutes: 0, caregiverTotalMinutes: 0, billableTotalMinutes: 0, checks: [], reconciles: true } as never} serviceRows={[row(1), row(2)] as never} serviceRowsState="ready" visitsState="ready" detailPage /></MemoryRouter>);
    const total = screen.getByText("All services").closest("tr")!;
    const cells = within(total).getAllByRole("cell").map((c) => c.textContent);
    expect(cells[3]).toBe("8 min");
    expect(cells[3]).not.toBe("14 min");
    expect(cells[4]).toBe("6 min");        // Pending 3 + 3: pending review is shown on its own, not inside Billable
  });
});
