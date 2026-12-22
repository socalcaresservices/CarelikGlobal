// Automated reconciliation across Dashboard, Client utilisation, Reports, Authorisations and Scheduling. SYNTHETIC data only.
import { cleanup, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { json, renderAws } from "./test-support";
import { buildChecks, summarise, type Inputs } from "./reconciliation-model";

afterEach(() => cleanup());
const dash = (o: Record<string, unknown> = {}) => ({ serviceId: "s1", serviceCode: "PC", serviceName: "Personal care", clientCount: 2, authorizedMinutes: 12000, scheduledMinutes: 0, reservedMinutes: 1200, workedMinutes: 6400, billableMinutes: 6000, reviewMinutes: 0, approvedMinutes: 0, remainingMinutes: 4800, lineagesWithoutRate: 0, billableValueCents: null, approvedValueCents: null, unusedValueCents: null, ...o });
const ch = (o: Record<string, unknown> = {}) => ({ clientId: "c1", clientCode: "K1", clientName: "One", serviceId: "s1", serviceName: "Personal care", authorizationLineageId: "a1", periodStart: "2026-12-01", authorizedMinutes: 6000, workedMinutes: 3200, confirmedMinutes: 3000, billableMinutes: 3000, humanApprovedMinutes: 0, reservedMinutes: 600, remainingMinutes: 2400, ...o });
const base = (o: Partial<Inputs> = {}): Inputs => ({ month: "2026-12", dash: [dash()] as never, chain: [ch(), ch({ clientId: "c2", clientCode: "K2", authorizationLineageId: "a2" })] as never, worklist: null, shiftMinutes: 5000, tier: { urgent: 2, actionNeeded: 2, partial: false }, ...o });
const get = (cs: ReturnType<typeof buildChecks>, id: string) => cs.find((c) => c.id === id)!;

describe("buildChecks", () => {
  it("views that measure the same thing agree when the totals match", () => {
    const cs = buildChecks(base());
    for (const id of ["dash-auth", "dash-worked", "dash-billable", "table-auth", "table-verified", "tier"]) expect(get(cs, id).status, id).toBe("agrees");
    expect(summarise(cs)).toEqual({ agreeing: 6, differing: 0, unavailable: 1 });   // the worklist is not available in this environment
    expect(get(cs, "worklist-auth").status).toBe("unavailable");
  });
  it("a difference is reported with its size, never hidden", () => {
    const cs = buildChecks(base({ dash: [dash({ billableMinutes: 5400 })] as never }));
    expect(get(cs, "dash-billable")).toMatchObject({ status: "differs", diff: -600 });
    expect(summarise(cs).differing).toBe(1);
  });
  it("the Authorisations worklist is compared when available; a difference names the likely cause", () => {
    const wl = [{ authorizedMinutes: 6000 }, { authorizedMinutes: 5000 }] as never;
    const c = get(buildChecks(base({ worklist: wl })), "worklist-auth");
    expect(c).toMatchObject({ status: "differs", diff: -1000 });
    expect(c.why).toMatch(/starts or ends mid-month/);
    expect(get(buildChecks(base({ worklist: [{ authorizedMinutes: 12000 }] as never })), "worklist-auth").status).toBe("agrees");
  });
  it("a source that could not be read is 'could not check', never an assumed agreement", () => {
    expect(get(buildChecks(base({ tier: null })), "tier").status).toBe("unavailable");
    expect(get(buildChecks(base({ dash: null })), "dash-auth").status).toBe("unavailable");
  });
  it("Scheduling versus reserved hours is explained, not pass/fail; a truncated queue is not called a fault", () => {
    const s = get(buildChecks(base()), "sched-reserved");
    expect(s).toMatchObject({ kind: "explained", status: "info" });
    expect(s.why).toMatch(/Different things/);
    expect(get(buildChecks(base({ tier: { urgent: 3, actionNeeded: 9, partial: true } })), "tier").status).toBe("info");
  });
  it("every check links to its supporting records", () => {
    for (const c of buildChecks(base())) { expect(c.left.to.startsWith("/")).toBe(true); expect(c.right.to.startsWith("/")).toBe(true); }
  });
});

describe("Reports hub panel", () => {
  it("lists each check with its status, reason and links; a mismatch turns the headline to 'differ'", async () => {
    renderAws("/reports", ["visits.read", "shifts.manage"], {
      "GET /v1/reports/utilisation": () => json(200, { services: [dash({ authorizedMinutes: 6000, billableMinutes: 6000 })] }),
      "GET /v1/reports/monthly-chain": () => json(200, { rows: [ch({ billableMinutes: 2400 })] }),
      "GET /v1/shifts": () => json(200, { shifts: [] }),
      "GET /v1/action-issues": () => json(200, { asOf: "x", matching: 0, limit: 200, offset: 0, counts: { total: 0, critical: 0, urgent: 0, routine: 0, actionNeeded: 0, byQueue: {} }, issues: [] }),
    });
    const panel = await screen.findByTestId("reconcile", {}, { timeout: 20000 });
    expect(await within(panel).findByTestId("check-dash-billable", {}, { timeout: 20000 })).toHaveAttribute("data-status", "differs");
    expect(within(panel).getByTestId("check-dash-auth")).toHaveAttribute("data-status", "agrees");
    expect(panel).toHaveTextContent(/differ for this month/);
    expect(within(panel).getByTestId("check-sched-reserved")).toHaveTextContent(/Different things/);
    expect(within(within(panel).getByTestId("check-dash-auth")).getAllByRole("link").length).toBe(2);
  }, 60000);
});
