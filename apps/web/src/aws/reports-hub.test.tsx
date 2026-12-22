// One reporting hub: every report listed once under six groups, role-restricted, searchable, and a live Dashboard-versus-Reports check. SYNTHETIC data only.
import { cleanup, fireEvent, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { json, renderAws } from "./test-support";
import { REPORTS, REPORT_GROUPS, reconcile, visibleReports } from "./reports-catalog";

afterEach(() => cleanup());
const row = { serviceId: "s1", serviceCode: "PC", serviceName: "Personal care", clientCount: 1, authorizedMinutes: 6000, scheduledMinutes: 0, reservedMinutes: 0, workedMinutes: 4000, billableMinutes: 3000, reviewMinutes: 0, approvedMinutes: 0, remainingMinutes: 3000, lineagesWithoutRate: 0, billableValueCents: null, approvedValueCents: null, unusedValueCents: null };
const chain = (o: Record<string, unknown> = {}) => ({ clientId: "c1", clientCode: "K1", serviceId: "s1", serviceName: "Personal care", authorizationLineageId: "a", periodStart: "2026-12-01", periodEnd: "2026-12-31", authorizedMinutes: 6000, workedMinutes: 4000, billableMinutes: 3000, ...o });

describe("catalog", () => {
  it("every report is listed once, in one of the six groups, with an internal link", () => {
    expect(new Set(REPORTS.map((r) => r.id)).size).toBe(REPORTS.length);
    expect(new Set(REPORTS.map((r) => r.group))).toEqual(new Set(REPORT_GROUPS));
    for (const r of REPORTS) expect(r.to.startsWith("/")).toBe(true);
  });
  it("what a role sees follows its permissions; search matches title, text and group", () => {
    const only = (...p: string[]) => (x: string) => p.includes(x);
    const caregiverish = visibleReports(only(), "");
    expect(caregiverish).toEqual([]);
    const viewer = visibleReports(only("visits.read"), "").map((r) => r.id);
    expect(viewer).toContain("hours"); expect(viewer).not.toContain("billing-readiness"); expect(viewer).not.toContain("audit"); expect(viewer).not.toContain("exports");
    expect(visibleReports(only("visits.read", "billing.visits.read"), "").map((r) => r.id)).toContain("billing-readiness");
    expect(visibleReports(only("visits.read"), "unused").map((r) => r.id)).toEqual(["util-month"]);
  });
  it("reconcile reports any difference and never hides it", () => {
    expect(reconcile({ authorized: 10, billable: 5 }, { authorized: 10, billable: 5 }).agrees).toBe(true);
    expect(reconcile({ authorized: 10, billable: 5 }, { authorized: 10, billable: 4 })).toEqual({ authorizedDiff: 0, billableDiff: 1, agrees: false });
  });
});

describe("page", () => {
  const dash = (services: unknown[]) => ({ "GET /v1/reports/utilisation": ({ url }: { url: URL }) => (/^\d{4}-\d{2}-\d{2}$/.test(url.searchParams.get("monthStart") ?? "") ? json(200, { services }) : json(400, { error: { code: "bad_request", message: "monthStart must be a date (YYYY-MM-DD)." } })), "GET /v1/reports/monthly-chain": undefined });
  it("lists the groups and links, filters by search, and reports agreement when both sources match", async () => {
    renderAws("/reports", ["visits.read", "billing.visits.read"], { ...dash([row]), "GET /v1/reports/monthly-chain": () => json(200, { rows: [chain()] }) } as never);
    const hub = await screen.findByTestId("reports-hub", {}, { timeout: 20000 });
    expect((await within(hub).findAllByTestId("report-entry", {}, { timeout: 20000 })).length).toBeGreaterThan(8);
    expect(within(hub).getByRole("link", { name: "Billing readiness" })).toHaveAttribute("href", "/reporting?tab=billing");
    expect(await within(hub).findByTestId("reconcile", {}, { timeout: 20000 })).toHaveTextContent(/agree for this month/);
    fireEvent.change(within(hub).getByLabelText("Find a report"), { target: { value: "unused" } });
    expect(within(hub).getAllByTestId("report-entry").length).toBe(1);
    fireEvent.change(within(hub).getByLabelText("Find a report"), { target: { value: "zzzz" } });
    expect(within(hub).getByTestId("reports-none")).toBeInTheDocument();
  }, 60000);
  it("a mismatch is shown, not hidden; a failed report says the check could not run", async () => {
    renderAws("/reports", ["visits.read"], { ...dash([row]), "GET /v1/reports/monthly-chain": () => json(200, { rows: [chain({ billableMinutes: 2400 })] }) } as never);
    expect(await screen.findByTestId("reconcile", {}, { timeout: 20000 })).toHaveTextContent(/differ/);
    cleanup();
    renderAws("/reports", ["visits.read"], { ...dash([row]), "GET /v1/reports/monthly-chain": () => json(500, { error: { code: "x", message: "boom" } }) } as never);
    expect(await screen.findByTestId("reconcile-failed", {}, { timeout: 20000 })).toHaveTextContent(/Nothing is assumed to agree/);
  }, 60000);
});
