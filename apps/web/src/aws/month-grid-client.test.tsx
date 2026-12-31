import { render, screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { MemoryRouter } from "react-router-dom";

vi.mock("@/providers/organization-provider", () => ({ useOrganization: () => ({ activeOrganization: { timezone: "America/Los_Angeles" }, activeOrganizationId: "org", hasPermission: () => true }) }));
vi.mock("./aws-workspace", () => ({ useAwsApi: () => ({}), useAttentionCounts: () => ({ data: null }) }));

import { MonthGrid } from "./schedule-views";
import type { Shift } from "./schedule-page";

const shift = (over: Partial<Shift>): Shift => ({
  shiftId: "s1", startsAt: "2027-01-14T17:00:00Z", endsAt: "2027-01-14T21:00:00Z", localDate: "2027-01-14", coverageState: "covered",
  clientId: "c1", clientCode: "K7M2Q", clientName: "Synthetic Client", serviceId: "sv1", serviceName: "Personal Assistance", serviceCode: "PA",
  caregiverRecordId: "cg1", caregiverCode: "CG-1", caregiverName: "Synthetic Caregiver", hasSignIn: true, reservedMinutes: 240, fromCareRequest: false, hasVisit: true,
  lastCalloutReason: null, displayState: "completed", visitWorkedMinutes: 225, ...over,
} as Shift);
const show = (shifts: Shift[]) => render(<MemoryRouter><MonthGrid anchor="2027-01-01" shifts={shifts} onPickDay={() => {}} /></MemoryRouter>);

describe("Month view", () => {
  it("with one client in view, each day lists the visit: service, caregiver, scheduled and worked time, and status", () => {
    show([shift({}), shift({ shiftId: "s2", serviceName: "Respite", caregiverRecordId: null, caregiverName: null, caregiverCode: null, visitWorkedMinutes: null, displayState: null, coverageState: "needs_coverage" })]);
    const visits = within(screen.getByTestId("month-grid")).getAllByTestId("month-visit");
    expect(visits).toHaveLength(2);
    expect(visits[0]).toHaveTextContent("Personal Assistance");
    expect(visits[0]).toHaveTextContent("Synthetic Caregiver");
    expect(visits[0]).not.toHaveTextContent("CG-1");
    expect(visits[0]).toHaveTextContent("Scheduled 4 h (4.00 hr) · Worked 3 h 45 min (3.75 hr)");
    expect(visits[0]).toHaveTextContent("Completed");
    expect(visits[1]).toHaveTextContent("Respite");
    expect(visits[1]).toHaveTextContent("No caregiver");
    expect(visits[1]).toHaveTextContent("Needs coverage");
    expect(screen.getByTestId("month-days")).toBeInTheDocument();
  });

  it("with several clients in view, the days keep their counts and list no visit", () => {
    show([shift({}), shift({ shiftId: "s2", clientId: "c2" })]);
    expect(screen.queryAllByTestId("month-visit")).toHaveLength(0);
    expect(screen.queryByTestId("month-days")).toBeNull();
    expect(screen.getByRole("button", { name: "2027-01-14: 2 visits" })).toBeInTheDocument();
  });
});
