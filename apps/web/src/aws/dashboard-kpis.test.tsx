// Dashboard KPI cards, global search, month presets and the client-status filter. SYNTHETIC data only.
import { cleanup, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { json, renderAws } from "./test-support";
import { clientRows } from "./client-utilisation-model";
import { kpiTotals, multiServiceCount } from "./dashboard-kpi-model";
import type { ChainRow } from "./monthly-chain-report";

afterEach(() => cleanup());
const r = (o: Partial<ChainRow>): ChainRow => ({ clientId: "c1", clientCode: "K1", clientName: "Client One", serviceId: "s1", serviceCode: "PC", serviceName: "Personal care", authorizationLineageId: "a1", authorizationVersion: 1, periodStart: "2026-12-01", periodEnd: "2026-12-31", authorizedMinutes: 6000, workedMinutes: 3200, confirmedMinutes: 3000, billableMinutes: 3000, humanApprovedMinutes: 0, reservedMinutes: 600, remainingMinutes: 2400, ...o } as ChainRow);
const quiet = { "GET /v1/action-issues": () => json(200, { asOf: "x", matching: 0, limit: 50, offset: 0, counts: { total: 0, critical: 0, urgent: 0, routine: 0, actionNeeded: 0, byQueue: {} }, issues: [] }), "GET /v1/reports/utilisation": () => json(200, { services: [] }) };
const client = (id: string, first: string, status: string) => ({ clientId: id, clientCode: `K${id}`, caregiverDisplayCode: null, status, legalFirstName: first, legalLastName: "Test", city: null, clientTypeId: null, clientTypeName: null, currentAuthorizations: 1, openVisits: 0 });
const cg = (id: string, first: string, status: string) => ({ caregiverRecordId: id, caregiverCode: `G${id}`, firstName: first, lastName: "Aide", preferredName: null, status, hasSignIn: true, signInStatus: null, activeAssignments: 0, openVisits: 0 });

describe("model", () => {
  it("KPI totals equal the sum of the client rows (so a card always equals the table)", () => {
    const rows = clientRows([r({}), r({ clientId: "c2", serviceId: "s2", serviceName: "Respite", authorizedMinutes: 600, confirmedMinutes: 900, billableMinutes: 900, remainingMinutes: -300, hoursLeftMinutes: -300 })], "all");
    expect(kpiTotals(rows)).toMatchObject({ authorized: 6600, verified: 3900, billable: 3900, reserved: 1200, left: 2400, over: 300 });
    expect(kpiTotals([]).utilisation).toBeNull();
  });
  it("multi-service counts only active caregivers with two or more current approvals", () => {
    const ap = (g: string, s: string, state = "approved") => ({ caregiverRecordId: g, serviceId: s, serviceName: s, state, effectiveFrom: "2026-01-01", effectiveUntil: null });
    const people = [{ caregiverRecordId: "g1", status: "active" }, { caregiverRecordId: "g2", status: "active" }, { caregiverRecordId: "g3", status: "inactive" }];
    expect(multiServiceCount(people, [ap("g1", "a"), ap("g1", "b"), ap("g2", "a"), ap("g2", "b", "revoked"), ap("g3", "a"), ap("g3", "b")], "2026-12-21")).toBe(1);
  });
});

describe("Dashboard", () => {
  it("Utilisation tab: KPI cards with definitions and links; unavailable (not zero) when the report fails", async () => {
    renderAws("/?tab=utilisation", ["visits.read"], { ...quiet, "GET /v1/reports/monthly-chain": () => json(200, { rows: [r({})] }) });
    const kpi = await screen.findByTestId("kpi-hours", {}, { timeout: 20000 });
    expect(await within(kpi).findByTestId("kpi-authorized", {}, { timeout: 20000 })).toHaveTextContent("100 hr");
    expect(within(kpi).getByTestId("kpi-verified")).toHaveTextContent("50 hr");
    expect(within(kpi).getByTestId("kpi-utilisation")).toHaveTextContent("50%");
    expect(within(kpi).getAllByRole("link", { name: "See the rows" }).length).toBeGreaterThan(5);
    cleanup();
    renderAws("/?tab=utilisation", ["visits.read"], { ...quiet, "GET /v1/reports/monthly-chain": () => json(500, { error: { code: "x", message: "boom" } }) });
    const k2 = await screen.findByTestId("kpi-hours", {}, { timeout: 20000 });
    expect(await within(k2).findAllByText("Unavailable", {}, { timeout: 20000 })).not.toHaveLength(0);
  }, 60000);
  it("Workforce tab: active clients, active caregivers, multi-service caregivers", async () => {
    renderAws("/?tab=workforce", ["visits.read", "shifts.manage", "caregiver_services.read"], { ...quiet,
      "GET /v1/clients": () => json(200, { clients: [client("1", "Ann", "active"), client("2", "Bob", "discharged")] }),
      "GET /v1/caregivers": () => json(200, { caregivers: [cg("1", "Cy", "active"), cg("2", "Di", "active"), cg("3", "Ed", "inactive")] }),
      "GET /v1/caregiver-services": () => json(200, { approvals: [{ caregiverRecordId: "1", serviceId: "a", serviceName: "Respite", state: "approved", effectiveFrom: "2026-01-01", effectiveUntil: null }, { caregiverRecordId: "1", serviceId: "b", serviceName: "Personal Assistance", state: "approved", effectiveFrom: "2026-01-01", effectiveUntil: null }, { caregiverRecordId: "2", serviceId: "a", serviceName: "Respite", state: "approved", effectiveFrom: "2026-01-01", effectiveUntil: null }] }),
      "GET /v1/shifts": () => json(200, { shifts: [] }), "GET /v1/caregiver-load": () => json(200, { load: [] }), "GET /v1/work-hour-policy": () => json(200, { policy: { applies: false } }) });
    const box = await screen.findByTestId("kpi-people", {}, { timeout: 20000 });
    await within(box).findByText("2", { selector: "p" }, { timeout: 20000 });
    expect(within(box).getByTestId("kpi-active-clients")).toHaveTextContent("1");
    expect(within(box).getByTestId("kpi-active-caregivers")).toHaveTextContent("2");
    expect(await within(box).findByText("1", { selector: '[data-testid="kpi-multi"] p' }, { timeout: 20000 })).toBeInTheDocument();
  }, 60000);
  it("search finds clients and caregivers and links to the client's calendar; no match and failures are stated", async () => {
    renderAws("/", ["visits.read"], { ...quiet, "GET /v1/clients": () => json(200, { clients: [client("1", "Ann", "active")] }), "GET /v1/caregivers": () => json(200, { caregivers: [cg("1", "Cy", "active")] }) });
    const box = await screen.findByTestId("dash-search", {}, { timeout: 20000 });
    const input = within(box).getByLabelText("Search clients and caregivers");
    await new Promise((x) => setTimeout(x, 800));
    fireEvent.change(input, { target: { value: "ann" } });
    expect(within(box).getByRole("link", { name: "Calendar" })).toHaveAttribute("href", "/schedule?client=1");
    fireEvent.change(input, { target: { value: "cy a" } });
    expect(within(box).getByRole("link", { name: "Record" }).getAttribute("href")).toBe("/care-team/1");
    fireEvent.change(input, { target: { value: "zzzz" } });
    expect(within(box).getByTestId("dash-search-none")).toBeInTheDocument();
  }, 60000);
  it("the client-status filter narrows the table AND the cards together", async () => {
    renderAws("/?tab=utilisation", ["visits.read"], { ...quiet, "GET /v1/clients": () => json(200, { clients: [client("c1", "Ann", "active"), client("c2", "Bob", "discharged")] }), "GET /v1/reports/monthly-chain": () => json(200, { rows: [r({}), r({ clientId: "c2", clientCode: "K2", clientName: "Client Two" })] }) });
    const box = await screen.findByTestId("client-utilisation", {}, { timeout: 20000 });
    await within(box).findAllByTestId("client-util-row", {}, { timeout: 20000 });
    expect(await screen.findByTestId("kpi-authorized")).toHaveTextContent("200 hr");
    fireEvent.change(await screen.findByLabelText("Client status", {}, { timeout: 20000 }), { target: { value: "discharged" } });
    const rows = within(box).getAllByTestId("client-util-row");
    expect(rows.length).toBe(1);
    expect(rows[0]).toHaveTextContent("Client Two");
    expect(screen.getByTestId("kpi-authorized")).toHaveTextContent("100 hr");
    expect(screen.getByTestId("kpi-scope")).toHaveTextContent("Discharged clients");
  }, 60000);
  it("Workforce: one county selection filters the People cards, the unfilled shifts and the caregiver table together; no county data blocks instead of showing agency-wide numbers", async () => {
    const facets = { clientOffices: [], caregiverOffices: [], clientCounties: [{ clientId: "1", county: "Orange" }, { clientId: "2", county: "Los Angeles" }], caregiverCounties: [{ caregiverRecordId: "1", county: "Orange" }, { caregiverRecordId: "2", county: "Los Angeles" }, { caregiverRecordId: "2", county: "Orange" }], caregiverColors: [] };
    const handlers = { ...quiet, "GET /v1/people-facets": () => json(200, { facets }),
      "GET /v1/clients": () => json(200, { clients: [client("1", "Ann", "active"), client("2", "Bob", "active")] }),
      "GET /v1/caregivers": () => json(200, { caregivers: [cg("1", "Cy", "active"), cg("2", "Di", "active")] }),
      "GET /v1/caregiver-services": () => json(200, { approvals: [{ caregiverRecordId: "2", serviceId: "a", serviceName: "Respite", state: "approved", effectiveFrom: "2026-01-01", effectiveUntil: null }, { caregiverRecordId: "2", serviceId: "b", serviceName: "Personal Assistance", state: "approved", effectiveFrom: "2026-01-01", effectiveUntil: null }] }),
      "GET /v1/shifts": () => json(200, { shifts: [] }), "GET /v1/caregiver-load": () => json(200, { load: [] }), "GET /v1/work-hour-policy": () => json(200, { policy: { applies: false } }) };
    renderAws("/?tab=workforce&county=Los%20Angeles", ["visits.read", "shifts.manage", "caregiver_services.read"], handlers);
    const box = await screen.findByTestId("kpi-people", {}, { timeout: 20000 });
    await waitFor(() => expect(within(box).getByTestId("kpi-active-clients")).toHaveTextContent("1"), { timeout: 20000 });
    expect(within(box).getByTestId("kpi-active-caregivers")).toHaveTextContent("1");
    expect(within(box).getByTestId("kpi-multi")).toHaveTextContent("1");
    expect(screen.getByTestId("people-scope")).toHaveTextContent("Los Angeles County");
    expect((await screen.findAllByTestId("workforce-row", {}, { timeout: 20000 })).map((r) => r.textContent).join(" ")).toMatch(/Di/);
    expect(screen.getAllByTestId("workforce-row")).toHaveLength(1);
    cleanup();
    renderAws("/?tab=workforce&county=Orange", ["visits.read", "shifts.manage", "caregiver_services.read"], { ...handlers, "GET /v1/people-facets": () => json(404, { error: { code: "not_found", message: "no" } }) });
    expect(await screen.findByTestId("people-blocked", {}, { timeout: 20000 })).toBeInTheDocument();
    expect(screen.getByTestId("kpi-active-clients")).toHaveTextContent("Unavailable");
  }, 60000);
});
