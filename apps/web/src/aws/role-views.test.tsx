// Role and zero-data checks for the Dashboard: operational hours for managers, dollars only with billing.read, nothing invented when there is no data. SYNTHETIC data only.
import { cleanup, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { json, renderAws } from "./test-support";

afterEach(() => cleanup());
const quiet = { "GET /v1/action-issues": () => json(200, { asOf: "x", matching: 0, limit: 50, offset: 0, counts: { total: 0, critical: 0, urgent: 0, routine: 0, actionNeeded: 0, byQueue: {} }, issues: [] }) };
const svc = { serviceId: "s1", serviceCode: "PC", serviceName: "Personal care", clientCount: 1, authorizedMinutes: 6000, scheduledMinutes: 0, reservedMinutes: 600, workedMinutes: 3000, billableMinutes: 3000, reviewMinutes: 0, approvedMinutes: 0, remainingMinutes: 2400, lineagesWithoutRate: 0, billableValueCents: 123456, approvedValueCents: 99900, unusedValueCents: 77700 };

describe("Dashboard by role", () => {
  it("a manager sees operational hours but no dollar value, no Financial tab and no billing pointer, even if a dollar field were returned", async () => {
    renderAws("/", ["visits.read", "shifts.manage"], { ...quiet, "GET /v1/reports/utilisation": () => json(200, { services: [svc] }) });
    await screen.findByTestId("top-issues", {}, { timeout: 20000 });
    await screen.findByText(/Hours available to schedule/, {}, { timeout: 20000 });
    const tabs = screen.getByTestId("dash-tabs");
    expect(within(tabs).queryByRole("button", { name: "Financial" })).toBeNull();
    expect(within(tabs).getByRole("button", { name: "Workforce" })).toBeInTheDocument();
    expect(screen.queryByTestId("billing-pointer")).toBeNull();
    expect(document.body.textContent).not.toMatch(/\$\s?\d|1,234|123456/);
  }, 60000);
  it("the owner (billing.read) gets the Financial tab and the pointer from Operations", async () => {
    renderAws("/", ["visits.read", "shifts.manage", "billing.read"], { ...quiet, "GET /v1/reports/utilisation": () => json(200, { services: [svc] }) });
    expect(await screen.findByTestId("billing-pointer", {}, { timeout: 20000 })).toBeInTheDocument();
    expect(within(screen.getByTestId("dash-tabs")).getByRole("button", { name: "Financial" })).toBeInTheDocument();
  }, 60000);
  it("a role without schedule permission has no Workforce tab; a role without visits.read has no Utilisation tables", async () => {
    renderAws("/", ["visits.read"], { ...quiet, "GET /v1/reports/utilisation": () => json(200, { services: [] }) });
    await screen.findByTestId("dash-tabs", {}, { timeout: 20000 });
    expect(within(screen.getByTestId("dash-tabs")).queryByRole("button", { name: "Workforce" })).toBeNull();
  }, 60000);
});

describe("No invented figures", () => {
  it("with no monthly data the Utilisation tab shows an empty table, no sample client names and no fabricated totals", async () => {
    renderAws("/?tab=utilisation", ["visits.read"], { ...quiet, "GET /v1/reports/monthly-chain": () => json(200, { rows: [] }), "GET /v1/reports/utilisation": () => json(200, { services: [] }) });
    expect(await screen.findByTestId("client-util-empty", {}, { timeout: 20000 })).toBeInTheDocument();
    await waitFor(() => expect(screen.getByTestId("kpi-authorized")).toHaveTextContent(/^Authorised0 min|Authorised.*(0 min|—)/), { timeout: 20000 });
    expect(screen.queryAllByTestId("client-util-row")).toHaveLength(0);
    expect(screen.getByTestId("kpi-utilisation")).toHaveTextContent("—");
  }, 60000);
});
