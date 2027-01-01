// One scope for every Utilisation figure: range months, filters, Unassigned buckets, and cards = table = export. SYNTHETIC data only.
import { cleanup, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { json, renderAws } from "./test-support";
import { agencyMonth } from "./agency-clock";
import { clientRows } from "./client-utilisation-model";
import { kpiTotals } from "./dashboard-kpi-model";
import { DEFAULT_SCOPE, MULTIPLE, UNASSIGNED, applyScope, programKey, rangeMonths, scopeFromParams, scopeText, scopeToParams, type Scope, type ScopeContext, type TaggedRow } from "./utilisation-scope";

// The Utilisation tab takes "this month" from the real date in the agency's time zone, and the fixtures below treat 2026-12 as the current month.
// Pin only the clock's Date to mid-December 2026 (noon in Los Angeles), so the suite does not change with the calendar (it failed from 2027-01-01).
vi.useFakeTimers({ toFake: ["Date"] });
vi.setSystemTime(new Date("2026-12-15T20:00:00Z"));

afterEach(() => cleanup());
const r = (o: Partial<TaggedRow>): TaggedRow => ({ month: "2026-12", clientId: "c1", clientCode: "K1", clientName: "Client One", serviceId: "s1", serviceCode: "PC", serviceName: "Personal care", authorizationLineageId: "a1", authorizationVersion: 1, periodStart: "2026-12-01", periodEnd: "2026-12-31", authorizedMinutes: 6000, workedMinutes: 3200, confirmedMinutes: 3000, billableMinutes: 3000, humanApprovedMinutes: 0, reservedMinutes: 600, remainingMinutes: 2400, ...o } as TaggedRow);
const ctx = (o: Partial<ScopeContext> = {}): ScopeContext => ({ clientCounty: new Map([["c1", "Orange"], ["c2", "Los Angeles"]]), clientPrimaryOffice: new Map([["c1", "o1"]]), clientStatus: new Map([["c1", "active"], ["c2", "discharged"]]), program: null, ...o });
const sc = (o: Partial<Scope>): Scope => ({ ...DEFAULT_SCOPE, ...o });
const quiet = { "GET /v1/action-issues": () => json(200, { asOf: "x", matching: 0, limit: 50, offset: 0, counts: { total: 0, critical: 0, urgent: 0, routine: 0, actionNeeded: 0, byQueue: {} }, issues: [] }), "GET /v1/reports/utilisation": () => json(200, { services: [] }) };

describe("rangeMonths", () => {
  it("presets: this, last, and N COMPLETED months before the current one", () => {
    expect(rangeMonths(sc({ range: "this" }), "2026-12")).toEqual(["2026-12"]);
    expect(rangeMonths(sc({ range: "last" }), "2026-12")).toEqual(["2026-11"]);
    expect(rangeMonths(sc({ range: "3" }), "2026-12")).toEqual(["2026-09", "2026-10", "2026-11"]);
    expect(rangeMonths(sc({ range: "12" }), "2026-12")).toHaveLength(12);
    expect(rangeMonths(sc({ range: "12" }), "2026-12")[0]).toBe("2025-12");
  });
  it("custom is inclusive across a year end, swapped if reversed, capped at 24, and empty when incomplete or invalid", () => {
    expect(rangeMonths(sc({ range: "custom", from: "2026-11", to: "2027-02" }), "2026-12")).toEqual(["2026-11", "2026-12", "2027-01", "2027-02"]);
    expect(rangeMonths(sc({ range: "custom", from: "2026-03", to: "2026-01" }), "2026-12")).toEqual(["2026-01", "2026-02", "2026-03"]);
    expect(rangeMonths(sc({ range: "custom", from: "2020-01", to: "2026-12" }), "2026-12")).toHaveLength(24);
    expect(rangeMonths(sc({ range: "custom", from: "", to: "2026-12" }), "2026-12")).toEqual([]);
    expect(rangeMonths(sc({ range: "custom", from: "2026-13", to: "2026-12" }), "2026-12")).toEqual([]);
  });
});

describe("applyScope", () => {
  const rows = [r({}), r({ clientId: "c2", clientCode: "K2", serviceId: "s2", serviceName: "Respite" }), r({ clientId: "c3", clientCode: "K3" })];
  it("county, status and service filter; a client with no county is matched only by 'No county set'", () => {
    expect(applyScope(rows, sc({ county: "Orange" }), ctx()).map((x) => x.clientId)).toEqual(["c1"]);
    expect(applyScope(rows, sc({ county: "none" }), ctx()).map((x) => x.clientId)).toEqual(["c3"]);
    expect(applyScope(rows, sc({ status: "discharged" }), ctx()).map((x) => x.clientId)).toEqual(["c2"]);
    expect(applyScope(rows, sc({ service: "s2" }), ctx()).map((x) => x.clientId)).toEqual(["c2"]);
  });
  it("office is the client PRIMARY office only; 'none' is Unassigned; a client is never counted under two offices", () => {
    expect(applyScope(rows, sc({ office: "o1" }), ctx()).map((x) => x.clientId)).toEqual(["c1"]);
    expect(applyScope(rows, sc({ office: "o2" }), ctx()).map((x) => x.clientId)).toEqual([]);
    expect(applyScope(rows, sc({ office: "none" }), ctx()).map((x) => x.clientId)).toEqual(["c2", "c3"]);
  });
  it("payer comes only from the authorization; Multiple payers and Not recorded are separate buckets; with no payer data a selected payer shows NOTHING, never the unfiltered rows", () => {
    const program = new Map([[programKey("2026-12", "c1", "s1"), "IRC"], [programKey("2026-12", "c2", "s2"), "Medi-Cal"]]);
    expect(applyScope(rows, sc({ programme: "IRC" }), ctx({ program })).map((x) => x.clientId)).toEqual(["c1"]);
    expect(applyScope(rows, sc({ programme: UNASSIGNED }), ctx({ program })).map((x) => x.clientId)).toEqual(["c3"]);
    expect(applyScope(rows, sc({ programme: "IRC" }), ctx({ program: null }))).toHaveLength(0);
    expect(applyScope(rows, sc({}), ctx({ program: null }))).toHaveLength(3);
    const mixed = new Map([[programKey("2026-12", "c1", "s1"), MULTIPLE]]);
    expect(applyScope(rows, sc({ programme: MULTIPLE }), ctx({ program: mixed })).map((x) => x.clientId)).toEqual(["c1"]);
    expect(applyScope(rows, sc({ programme: "IRC" }), ctx({ program: mixed }))).toHaveLength(0);
  });
  it("reconciliation: the sum of the filtered rows' totals equals the total of the matching rows, whatever the filter", () => {
    for (const s of [sc({}), sc({ county: "Orange" }), sc({ status: "active" }), sc({ service: "s1" })]) {
      const picked = applyScope(rows, s, ctx());
      const cards = kpiTotals(clientRows(picked, "all"));
      const table = clientRows(picked, "all").reduce((a, c) => a + c.authorized, 0);
      expect(cards.authorized).toBe(table);
      expect(cards.authorized).toBe(picked.reduce((a, x) => a + x.authorizedMinutes, 0));
    }
  });
  it("a range's figures are the sum of the single-month figures (hours left is per month, never netted across months)", () => {
    const dec = [r({ remainingMinutes: 2400, hoursLeftMinutes: 2400 })];
    const nov = [r({ month: "2026-11", remainingMinutes: -300, hoursLeftMinutes: -300 })];
    const both = kpiTotals(clientRows([...dec, ...nov], "all"));
    const a = kpiTotals(clientRows(dec, "all")), b = kpiTotals(clientRows(nov, "all"));
    expect(both.authorized).toBe(a.authorized + b.authorized);
    expect(both.left).toBe(2400);
    expect(both.over).toBe(300);
  });
});

describe("scope text and address", () => {
  it("names the range and every filter; round-trips through the address; the office param does not collide with the Dashboard's ?office=", () => {
    const s = sc({ range: "custom", from: "2026-09", to: "2026-11", county: "Orange", office: "o1", status: "active", programme: UNASSIGNED });
    expect(scopeText(s, ["2026-09", "2026-10", "2026-11"], { office: "North" })).toBe("September 2026 to November 2026 (3 months) · Orange County · Client primary office: North · All services · Active clients · Payer: Not recorded");
    const p = scopeToParams(new URLSearchParams("tab=utilisation&office=zz"), s);
    expect(p.get("office")).toBe("zz");
    expect(p.get("primaryOffice")).toBe("o1");
    expect(scopeFromParams(p)).toEqual(s);
    expect(scopeToParams(p, DEFAULT_SCOPE).toString()).toBe("tab=utilisation&office=zz");
  });
});

describe("Utilisation tab", () => {
  const chain = (m: string) => [r({ month: m, periodStart: `${m}-01` }), r({ month: m, clientId: "c2", clientCode: "K2", clientName: "Client Two", periodStart: `${m}-01` })];
  const client = (id: string, status: string) => ({ clientId: id, clientCode: `K${id}`, caregiverDisplayCode: null, status, legalFirstName: id, legalLastName: "T", city: null, clientTypeId: null, clientTypeName: null, currentAuthorizations: 1, openVisits: 0 });
  it("Last 3 months adds three monthly reports; cards, table and scope line agree; a failed month makes the totals unavailable, not smaller", async () => {
    let calls = 0;
    renderAws("/?tab=utilisation&range=3", ["visits.read"], { ...quiet, "GET /v1/clients": () => json(200, { clients: [client("c1", "active"), client("c2", "discharged")] }),
      "GET /v1/reports/monthly-chain": ({ url }) => { calls += 1; return json(200, { rows: chain(new URL(url, "http://x").searchParams.get("monthStart")!.slice(0, 7)) }); } });
    const box = await screen.findByTestId("client-utilisation", {}, { timeout: 20000 });
    await within(box).findAllByTestId("client-util-row", {}, { timeout: 20000 });
    expect(calls).toBe(4); // the three months plus the current month, read for "Currently available"
    expect(await screen.findByTestId("kpi-authorized")).toHaveTextContent("600 hr");
    expect(screen.getByTestId("kpi-scope")).toHaveTextContent("3 months");
    const one = within(box).getAllByTestId("client-util-row")[0]!;
    expect(one).toHaveTextContent("300 hr");
    fireEvent.change(await screen.findByLabelText("Client status", {}, { timeout: 20000 }), { target: { value: "active" } });
    expect(screen.getByTestId("kpi-authorized")).toHaveTextContent("300 hr");
    expect(within(box).getAllByTestId("client-util-row")).toHaveLength(1);
  }, 60000);
  it("a failed month: totals Unavailable and the table says so", async () => {
    renderAws("/?tab=utilisation&range=custom&from=2026-11&to=2026-12", ["visits.read"], { ...quiet, "GET /v1/reports/monthly-chain": ({ url }) => (url.href.includes("2026-11") ? json(500, { error: { code: "x", message: "boom" } }) : json(200, { rows: chain("2026-12") })) });
    expect(await screen.findByTestId("client-util-failed", {}, { timeout: 20000 })).toHaveTextContent("could not be loaded for November 2026.");
    expect((await screen.findAllByText("Unavailable", {}, { timeout: 20000 })).length).toBeGreaterThan(0);
  }, 60000);
  it("Currently available (this month) and Historical unused (completed months) are separate; neither is the sum", async () => {
    // "This month" is the agency's real current month (the harness agency has no time zone, so the app's default applies). A fixed month here broke when the calendar moved on.
    const now = agencyMonth("America/Los_Angeles");
    const left = (m: string) => [r({ month: m, periodStart: `${m}-01`, remainingMinutes: m === now ? 600 : 1800, hoursLeftMinutes: m === now ? 600 : 1800 })];
    renderAws("/?tab=utilisation&range=3", ["visits.read"], { ...quiet, "GET /v1/reports/monthly-chain": ({ url }) => json(200, { rows: left(url.searchParams.get("monthStart")!.slice(0, 7)) }) });
    await waitFor(() => expect(screen.getByTestId("kpi-unused")).toHaveTextContent("90 hr"), { timeout: 20000 });
    expect(screen.getByTestId("kpi-available")).toHaveTextContent("10 hr");
    expect(screen.getByTestId("kpi-available")).toHaveTextContent(/Currently available/);
    expect(screen.getByTestId("kpi-reserved")).toHaveTextContent(/in period/);
    expect(screen.getByTestId("kpi-unused")).toHaveTextContent(/Historical unused/);
  }, 60000);
  it("a selected payer with no payer data shows no totals and says why; it is not silently unfiltered", async () => {
    renderAws("/?tab=utilisation&payer=IRC", ["visits.read"], { ...quiet, "GET /v1/reports/monthly-chain": () => json(200, { rows: chain("2026-12") }) });
    expect(await screen.findByTestId("kpi-blocked", {}, { timeout: 20000 })).toHaveTextContent(/payer data is not available/);
    expect(await screen.findByTestId("client-util-blocked")).toBeInTheDocument();
    expect(screen.queryAllByTestId("client-util-row")).toHaveLength(0);
    expect((await screen.findAllByText("Unavailable")).length).toBeGreaterThan(0);
  }, 60000);
  it("the payer filter says it is unavailable when the worklist is not live, rather than guessing from client type", async () => {
    renderAws("/?tab=utilisation", ["visits.read"], { ...quiet, "GET /v1/reports/monthly-chain": () => json(200, { rows: chain("2026-12") }) });
    expect(await screen.findByTestId("programme-unavailable", {}, { timeout: 20000 })).toHaveTextContent(/Payer filter: not available in this environment/);
  }, 40000);
});
