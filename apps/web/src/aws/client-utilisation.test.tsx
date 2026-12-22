// Client utilisation table: per-client sums, bands, search, sort, the scheduling-review panel and its calendar link, failure and role handling. SYNTHETIC data only.
import { cleanup, fireEvent, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { json, renderAws } from "./test-support";
import { clientRows, inBand } from "./client-utilisation-model";
import type { ChainRow } from "./monthly-chain-report";

afterEach(() => cleanup());
const r = (o: Partial<ChainRow>): ChainRow => ({ clientId: "c1", clientCode: "K1", clientName: "Client One", serviceId: "s1", serviceCode: "PC", serviceName: "Personal care", authorizationLineageId: "a1", authorizationVersion: 1, periodStart: "2026-12-01", periodEnd: "2026-12-31", authorizedMinutes: 6000, workedMinutes: 3200, confirmedMinutes: 3000, billableMinutes: 3000, humanApprovedMinutes: 0, reservedMinutes: 600, remainingMinutes: 2400, ...o } as ChainRow);
const quiet = { "GET /v1/action-issues": () => json(200, { asOf: "x", matching: 0, limit: 50, offset: 0, counts: { total: 0, critical: 0, urgent: 0, routine: 0, actionNeeded: 0, byQueue: {} }, issues: [] }) };

describe("model", () => {
  it("keeps worked, verified, billable and approved apart; a negative balance is Over limit and is never netted against another authorization's hours", () => {
    const [c] = clientRows([
      r({ workedMinutes: 3300, confirmedMinutes: 3100, billableMinutes: 3000, humanApprovedMinutes: 2400, remainingMinutes: 2400 }),
      r({ serviceId: "s2", serviceName: "Respite", authorizedMinutes: 600, workedMinutes: 900, confirmedMinutes: 900, billableMinutes: 900, humanApprovedMinutes: null, remainingMinutes: -300, hoursLeftMinutes: -300 }),
    ], "all");
    expect(c).toMatchObject({ authorized: 6600, worked: 4200, verified: 4000, billable: 3900, approved: 2400, reserved: 1200, left: 2400, over: 300 });
    expect(c!.utilisation).toBeCloseTo(4000 / 6600);
    expect(c!.services.map((x) => [x.serviceName, x.over])).toEqual([["Personal care", 0], ["Respite", 300]]);
    expect(c!.services[1]!.approved).toBeNull();
  });
  it("approved is null (not 0) when the role cannot see it; service filter limits rows; no authorised time gives null utilisation and matches no band", () => {
    expect(clientRows([r({ humanApprovedMinutes: null })], "all")[0]!.approved).toBeNull();
    expect(clientRows([r({}), r({ serviceId: "s2", clientId: "c2" })], "s2").map((x) => x.clientId)).toEqual(["c2"]);
    const [z] = clientRows([r({ authorizedMinutes: 0, confirmedMinutes: 0 })], "all");
    expect(z!.utilisation).toBeNull();
    expect(inBand(null, "lt60")).toBe(false);
    expect(inBand(null, "all")).toBe(true);
    expect(inBand(0.59, "lt60")).toBe(true); expect(inBand(0.6, "lt60")).toBe(false); expect(inBand(0.91, "gt90")).toBe(true); expect(inBand(0.9, "gt90")).toBe(false);
  });
});

describe("Dashboard section", () => {
  const rows = [r({}), r({ clientId: "c2", clientCode: "K2", clientName: "Client Two", confirmedMinutes: 5700, billableMinutes: 5700, remainingMinutes: 300, reservedMinutes: 0 })];
  const open = async (perms = ["visits.read"]) => {
    renderAws("/?tab=utilisation", perms, { ...quiet, "GET /v1/reports/monthly-chain": () => json(200, { rows }), "GET /v1/reports/utilisation": () => json(200, { services: [] }) });
    return screen.findByTestId("client-utilisation", {}, { timeout: 20000 });
  };
  it("lowest utilisation first; a band filters; search narrows", async () => {
    const box = await open();
    await within(box).findAllByTestId("client-util-row", {}, { timeout: 20000 });
    expect(within(box).getAllByTestId("client-util-row").map((x) => within(x).getByRole("rowheader").textContent?.slice(0, 10))).toEqual(["Client One", "Client Two"]);
    fireEvent.change(within(box).getByLabelText("Utilisation"), { target: { value: "gt90" } });
    expect(within(box).getAllByTestId("client-util-row").length).toBe(1);
    expect(within(box).getByRole("rowheader")).toHaveTextContent("Client Two");
    fireEvent.change(within(box).getByLabelText("Search"), { target: { value: "zzz" } });
    expect(within(box).getByTestId("client-util-empty")).toBeInTheDocument();
  }, 40000);
  it("every client row links straight to that client's own calendar", async () => {
    const box = await open();
    const rowEls = await within(box).findAllByTestId("client-util-row", {}, { timeout: 20000 });
    expect(rowEls.map((x) => within(x).getByTestId("client-util-calendar").getAttribute("href"))).toEqual(["/schedule?client=c1", "/schedule?client=c2"]);
  }, 40000);
  it("with matching.read the review panel offers the one Care Match finder for that client (C5.5)", async () => {
    const box = await open(["visits.read", "matching.read"]);
    const rowEl = (await within(box).findAllByTestId("client-util-row", {}, { timeout: 20000 }))[0]!;
    fireEvent.click(within(rowEl).getByRole("button", { name: /Review/ }));
    expect(within(await within(box).findByTestId("scheduling-review")).queryByTestId("caregiver-finder")).not.toBeNull();
  }, 40000);
  it("Review opens the panel with the calendar link and says nothing is scheduled or sent", async () => {
    const box = await open();
    const rowEl = (await within(box).findAllByTestId("client-util-row", {}, { timeout: 20000 }))[0]!;
    fireEvent.click(within(rowEl).getByRole("button", { name: /Review/ }));
    const panel = within(box).getByTestId("scheduling-review");
    expect(within(panel).queryByTestId("caregiver-finder")).toBeNull();   // no matching.read: no caregiver suggestions
    expect(within(panel).getByRole("link", { name: "Open calendar" })).toHaveAttribute("href", "/schedule?client=c1");
    expect(panel).toHaveTextContent(/Nothing is scheduled, called or messaged/);
  }, 40000);
  it("a failed load says unavailable, not zero; no visits.read hides the section", async () => {
    renderAws("/?tab=utilisation", ["visits.read"], { ...quiet, "GET /v1/reports/monthly-chain": () => json(500, { error: { code: "x", message: "boom" } }), "GET /v1/reports/utilisation": () => json(200, { services: [] }) });
    expect(await screen.findByTestId("client-util-failed", {}, { timeout: 20000 })).toHaveTextContent(/unavailable, not zero/);
    cleanup();
    renderAws("/", ["clients.read"], quiet);
    await new Promise((x) => setTimeout(x, 500));
    expect(screen.queryByTestId("client-utilisation")).toBeNull();
  }, 40000);
});

describe("Dashboard section: multi-service client", () => {
  it("shows each service under the client's totals, and Over limit in red text with a symbol, not hidden", async () => {
    const multi = [r({}), r({ serviceId: "s2", serviceName: "Respite", authorizedMinutes: 600, confirmedMinutes: 900, billableMinutes: 900, remainingMinutes: -300, hoursLeftMinutes: -300 })];
    renderAws("/?tab=utilisation", ["visits.read"], { ...quiet, "GET /v1/reports/monthly-chain": () => json(200, { rows: multi }), "GET /v1/reports/utilisation": () => json(200, { services: [] }) });
    const box = await screen.findByTestId("client-utilisation", {}, { timeout: 20000 });
    const svc = await within(box).findAllByTestId("client-util-service-row", {}, { timeout: 20000 });
    expect(svc.map((x) => within(x).getByRole("rowheader").textContent)).toEqual(["Personal care", "Respite"]);
    expect(svc[1]).toHaveTextContent("● 5 hr");
    expect(within(box).getByTestId("client-util-definitions")).toHaveTextContent(/never netted/);
  }, 40000);
});

describe("Dashboard tabs", () => {
  it("Operations is the default and keeps the existing Home; Utilisation and Trends hold the new tables; Financial is offered only with billing.read; a forbidden tab falls back", async () => {
    renderAws("/", ["visits.read"], { ...quiet, "GET /v1/reports/utilisation": () => json(200, { services: [] }) });
    const tabs = await screen.findByTestId("dash-tabs", {}, { timeout: 20000 });
    expect(within(tabs).getAllByRole("button").map((b) => b.textContent)).toEqual(["Operations", "Utilisation", "Trends"]);
    expect(within(tabs).getByRole("button", { name: "Operations" })).toHaveAttribute("aria-pressed", "true");
    expect(screen.queryByTestId("client-utilisation")).toBeNull();
    fireEvent.click(within(tabs).getByRole("button", { name: "Utilisation" }));
    expect(await screen.findByTestId("client-utilisation")).toBeInTheDocument();
    cleanup();
    renderAws("/?tab=financial", ["visits.read"], { ...quiet, "GET /v1/reports/utilisation": () => json(200, { services: [] }) });
    const t2 = await screen.findByTestId("dash-tabs", {}, { timeout: 20000 });
    expect(within(t2).getByRole("button", { name: "Operations" })).toHaveAttribute("aria-pressed", "true");
    expect(screen.queryByTestId("financial-tab")).toBeNull();
    cleanup();
    renderAws("/?tab=financial", ["visits.read", "billing.read"], { ...quiet, "GET /v1/reports/utilisation": () => json(200, { services: [] }) });
    await screen.findByTestId("financial-tab", {}, { timeout: 20000 });
    expect(await screen.findByRole("heading", { name: /potential revenue opportunities/i }, { timeout: 20000 })).toBeInTheDocument();
  }, 60000);
});

describe("County filter", () => {
  it("appears only where county data is live, uses each client's own county, and never changes a client's figures", async () => {
    const facets = { clientOffices: [], caregiverOffices: [], clientCounties: [{ clientId: "c1", county: "Orange" }, { clientId: "c2", county: "Los Angeles" }], caregiverCounties: [], caregiverColors: [] };
    renderAws("/?tab=utilisation", ["visits.read"], { ...quiet, "GET /v1/people-facets": () => json(200, { facets }), "GET /v1/reports/monthly-chain": () => json(200, { rows: [r({}), r({ clientId: "c2", clientCode: "K2", clientName: "Client Two", confirmedMinutes: 5700, billableMinutes: 5700 })] }), "GET /v1/reports/utilisation": () => json(200, { services: [] }) });
    const box = await screen.findByTestId("client-utilisation", {}, { timeout: 20000 });
    const sel = await screen.findByLabelText("County", {}, { timeout: 20000 });
    await within(box).findAllByTestId("client-util-row", {}, { timeout: 20000 });
    fireEvent.change(sel, { target: { value: "Orange" } });
    const rows = within(box).getAllByTestId("client-util-row");
    expect(rows.length).toBe(1);
    expect(rows[0]).toHaveTextContent("Client One");
    expect(rows[0]).toHaveTextContent("50%");
  }, 40000);
  it("without county data the filter is absent (not an empty list)", async () => {
    renderAws("/?tab=utilisation", ["visits.read"], { ...quiet, "GET /v1/people-facets": () => json(404, { error: { code: "not_found", message: "no" } }), "GET /v1/reports/monthly-chain": () => json(200, { rows: [r({})] }), "GET /v1/reports/utilisation": () => json(200, { services: [] }) });
    const box = await screen.findByTestId("client-utilisation", {}, { timeout: 20000 });
    await within(box).findAllByTestId("client-util-row", {}, { timeout: 20000 });
    expect(screen.queryByLabelText("County")).toBeNull();
  }, 40000);
});
