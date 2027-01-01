// Reports: one subtab at a time, the chart and the table are one data set, and the choice survives a reload. SYNTHETIC data only.
import { cleanup, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { hoursByService } from "./hours-by-service";
import { json, renderAws } from "./test-support";
import type { ChainRow } from "./monthly-chain-report";

afterEach(() => cleanup());
const row = (over: Partial<ChainRow>): ChainRow => ({ clientId: "c1", clientCode: "CL-1", serviceId: "sv1", serviceCode: "PCS", serviceName: "Personal care", authorizationLineageId: "l1", periodStart: "2026-11-01", periodEnd: "2026-11-30", authorizedMinutes: 6000, scheduledMinutes: 0, heldReviewMinutes: 0, needsReconciliationMinutes: 0, reservedMinutes: 600, workedMinutes: 1200, confirmedMinutes: 1200, billableMinutes: 1200, needsCorrectionMinutes: 0, waitingMinutes: 0, readyForReviewMinutes: 0, approvedForBillingMinutes: 0, reviewedNotBillableMinutes: 0, humanApprovedMinutes: 0, needsCorrectionVisits: 0, waitingVisits: 0, readyForReviewVisits: 0, approvedVisits: 0, voidedApprovals: 0, adjustmentMinutes: 0, committedMinutes: 1800, remainingMinutes: 4200, overLimitMinutes: 0, reservedOk: true, visitsOk: true, balanceOk: true, differenceMinutes: 0, ...over } as ChainRow);
const ROWS = [row({}), row({ clientId: "c2", authorizationLineageId: "l2", authorizedMinutes: 3000, workedMinutes: 600, billableMinutes: 600, remainingMinutes: -300 }), row({ serviceId: "sv2", serviceCode: "RSP", serviceName: "Respite", authorizationLineageId: "l3", authorizedMinutes: 1200, workedMinutes: 0, billableMinutes: 0, remainingMinutes: 1200 })];
const PERMS = ["visits.read", "shifts.manage", "billing.visits.read", "reports.export"];

describe("hoursByService", () => {
  it("sums by service; hours left adds only authorizations with time left and never nets an overage against another", () => {
    const [pc, rs] = hoursByService(ROWS, false);
    expect(pc).toMatchObject({ serviceName: "Personal care", authorized: 9000, worked: 1800, billable: 1800, left: 4200, authorizations: 2 });   // the -300 overage is not subtracted
    expect(rs).toMatchObject({ serviceName: "Respite", authorized: 1200, worked: 0, left: 1200 });
  });
});

describe("Reports subtabs and views", () => {
  it("the Hours tab draws the chart and the table from the same numbers, and the view is in the address", async () => {
    renderAws("/reporting?tab=hours", PERMS, { "GET /v1/reports/monthly-chain": () => json(200, { rows: ROWS }), "GET /v1/reports/agency-performance": () => json(200, { performance: null }) });
    const box = await screen.findByTestId("hours-by-service", {}, { timeout: 15000 });
    // chart view: Worked by default; total in the caption equals the table's total for the same metric
    expect(within(box).getByText(/Total 30 hr worked hours/)).toBeInTheDocument();
    fireEvent.click(within(box).getByRole("button", { name: "Table" }));
    expect(within(box).getByRole("button", { name: "Table" })).toHaveAttribute("aria-pressed", "true");
    const table = within(box).getByRole("table", { name: "Hours by service for the selected month" });
    expect(within(table).getByRole("row", { name: /All services/ })).toHaveTextContent("30 hr");   // worked: 1200 + 600 + 0 minutes
  }, 30000);
});

describe("Reports address and permissions", () => {
  it("opens on the tab in the address after a reload, and an unknown tab falls back to Hours", async () => {
    renderAws("/reporting?tab=performance", PERMS, { "GET /v1/reports/monthly-chain": () => json(200, { rows: ROWS }), "GET /v1/reports/agency-performance": () => json(200, { performance: null }) });
    expect(await screen.findByRole("tab", { name: "Agency performance" }, { timeout: 15000 })).toHaveAttribute("aria-selected", "true");
    cleanup();
    renderAws("/reporting?tab=nonsense", PERMS, { "GET /v1/reports/monthly-chain": () => json(200, { rows: ROWS }), "GET /v1/reports/agency-performance": () => json(200, { performance: null }) });
    expect(await screen.findByRole("tab", { name: "Hours & authorizations" }, { timeout: 15000 })).toHaveAttribute("aria-selected", "true");
  }, 30000);
  it("without billing access the Billing tab shows no ready or approved counts", async () => {
    renderAws("/reporting?tab=billing", ["visits.read"], { "GET /v1/reports/monthly-chain": () => json(200, { rows: ROWS }) });
    const bill = await screen.findByTestId("billing-readiness", {}, { timeout: 15000 });
    expect(bill).not.toHaveTextContent("Ready for review");
    expect(bill).not.toHaveTextContent("Approved for billing");
  }, 30000);
});

describe("Reports: rows behind the totals, and All locations", () => {
  const ROWS2 = [row({ clientCode: "CL-1" }), row({ clientId: "c2", clientCode: "CL-2", authorizationLineageId: "l2", authorizedMinutes: 3000, workedMinutes: 600, billableMinutes: 600, remainingMinutes: 2400 })];
  const OFFICE_HANDLERS = {
    "GET /v1/offices": () => json(200, { offices: [{ officeId: "o1", name: "North", isActive: true, clientCount: 1 }, { officeId: "o2", name: "South", isActive: true, clientCount: 1 }] }),
    "GET /v1/people-facets": () => json(200, { facets: { clientOffices: [{ clientId: "c1", clientCode: "CL-1", officeId: "o1", isPrimary: true }, { clientId: "c2", clientCode: "CL-2", officeId: "o2", isPrimary: true }], caregiverOffices: [], clientCounties: [], caregiverCounties: [], caregiverColors: [] } }),
    "GET /v1/reports/monthly-chain": () => json(200, { rows: ROWS2 }), "GET /v1/reports/agency-performance": () => json(200, { performance: null }),
  };
  it("a total opens the authorization rows behind it, and the rows add up to the total", async () => {
    renderAws("/reporting?tab=hours", PERMS, OFFICE_HANDLERS);
    const card = await screen.findByTestId("authorized-delivered", {}, { timeout: 15000 });
    const total = within(card).getByRole("link", { name: /^Authorized .*Show the rows behind this total/ });
    expect(total).toHaveTextContent("150 hr");           // 6000 + 3000 minutes
    fireEvent.click(total);
    const box = await screen.findByTestId("hours-source-rows");
    expect(box).toHaveAttribute("open");
    expect(within(box).getAllByTestId("source-row")).toHaveLength(2);
    expect(within(box).getByTestId("source-total-authorized")).toHaveTextContent("150 hr");   // equals the figure that was clicked
    expect(within(box).getByTestId("source-total-worked")).toHaveTextContent("30 hr");
  }, 30000);
  it("All locations filters every hours figure and its rows by the client's office; the other sections say they cover all locations", async () => {
    renderAws("/reporting?tab=hours", ["visits.read", "shifts.manage"], OFFICE_HANDLERS);
    const select = await screen.findByTestId("report-location", {}, { timeout: 15000 });
    expect(within(select).getByRole("option", { name: "All locations" })).toBeInTheDocument();
    const card = await screen.findByTestId("authorized-delivered");
    expect(card).toHaveTextContent("Authorized150 hr");
    fireEvent.change(select, { target: { value: "o2" } });          // South: only CL-2 (3000 minutes)
    await waitFor(() => expect(screen.getByTestId("authorized-delivered")).toHaveTextContent("Authorized50 hr"));
    fireEvent.click(screen.getByRole("tab", { name: "Agency performance" }));
    expect(await screen.findByTestId("location-note")).toHaveTextContent("covers all locations");
    fireEvent.click(screen.getByRole("tab", { name: "Hours & authorizations" }));
    fireEvent.change(await screen.findByTestId("report-location"), { target: { value: "" } });
    await waitFor(() => expect(screen.getByTestId("authorized-delivered")).toHaveTextContent("Authorized150 hr"));
  }, 30000);
});

describe("Printed report letterhead (screen S4)", () => {
  const handlers = {
    "GET /v1/offices": () => json(200, { offices: [{ officeId: "o1", name: "North", isActive: true, clientCount: 1, addressLine1: "1 North Way", city: "Temecula", postalCode: "92590" }, { officeId: "o2", name: "South", isActive: true, clientCount: 1 }] }),
    "GET /v1/people-facets": () => json(200, { facets: { clientOffices: [{ clientId: "c1", clientCode: "CL-1", officeId: "o1", isPrimary: true }, { clientId: "c2", clientCode: "CL-2", officeId: "o2", isPrimary: true }], caregiverOffices: [], clientCounties: [], caregiverCounties: [], caregiverColors: [] } }),
  };
  const open = (search: string) => { window.history.pushState({}, "", `/service-verification/reports${search}`); renderAws(`/service-verification/reports${search}`, PERMS, handlers); };
  afterEach(() => window.history.pushState({}, "", "/"));

  it("a report for one client prints that client's office address; other reports do not", async () => {
    open("?client=c1");
    expect(await screen.findByTestId("print-office-address", {}, { timeout: 15000 })).toHaveTextContent("North · 1 North Way, Temecula, 92590");
    cleanup();
    open("?client=c2");                       // South has no address: the agency's is used
    await screen.findByRole("button", { name: "Print / PDF" }, { timeout: 15000 });
    expect(screen.queryByTestId("print-office-address")).not.toBeInTheDocument();
  }, 30000);

  it("a report for several clients narrowed to one office prints that office's address; All offices prints the agency's", async () => {
    open("");
    const office = await screen.findByLabelText(/Office/, { selector: "#report-office" }, { timeout: 15000 });
    expect(screen.queryByTestId("print-office-address")).not.toBeInTheDocument();
    fireEvent.change(office, { target: { value: "o1" } });
    expect(await screen.findByTestId("print-office-address")).toHaveTextContent("North · 1 North Way, Temecula, 92590");
    fireEvent.change(office, { target: { value: "none" } });   // clients with no office: no office address to print
    await waitFor(() => expect(screen.queryByTestId("print-office-address")).not.toBeInTheDocument());
  }, 30000);
});
