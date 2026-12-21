// Workforce tab: approvals, capacity, compliance, filters, unfilled shifts with eligible caregivers; no assignment is ever made here. SYNTHETIC data only.
import { cleanup, fireEvent, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { json, renderAws } from "./test-support";
import { approvedServices, filterWorkforce, weekCapacity, weekStartOf, workforceRows, type ApprovalLite, type LoadLite } from "./workforce-model";

afterEach(() => cleanup());
const ap = (o: Partial<ApprovalLite>): ApprovalLite => ({ caregiverRecordId: "g1", serviceId: "s1", serviceName: "Personal Assistance", state: "approved", effectiveFrom: "2026-01-01", effectiveUntil: null, ...o });
const ld = (o: Partial<LoadLite>): LoadLite => ({ caregiverRecordId: "g1", weekStart: "2026-12-21", scheduledMinutes: 1800, busiestDayMinutes: 480, maxDailyMinutes: null, maxWeeklyMinutes: null, mode: null, overDaily: false, overWeekly: false, ...o });

describe("model", () => {
  it("week starts on Monday", () => {
    expect(weekStartOf("2026-12-21")).toBe("2026-12-21");   // a Monday
    expect(weekStartOf("2026-12-27")).toBe("2026-12-21");   // Sunday belongs to the week before
    expect(weekStartOf("2026-12-23")).toBe("2026-12-21");
  });
  it("only approved, started and not-ended approvals count; several services stay separate", () => {
    const list = [ap({}), ap({ serviceId: "s2", serviceName: "Respite" }), ap({ serviceId: "s3", serviceName: "Revoked", state: "revoked" }), ap({ serviceId: "s4", serviceName: "Future", effectiveFrom: "2027-01-01" }), ap({ serviceId: "s5", serviceName: "Ended", effectiveUntil: "2026-12-01" }), ap({ caregiverRecordId: "g2", serviceId: "s6", serviceName: "Other person" })];
    expect(approvedServices(list, "g1", "2026-12-21").map((s) => s.serviceName)).toEqual(["Personal Assistance", "Respite"]);
  });
  it("remaining capacity: own limit first, else the agency policy, else none (never unlimited); over the limit is negative, not hidden", () => {
    expect(weekCapacity(ld({ maxWeeklyMinutes: 2400, mode: "block" }), undefined)).toMatchObject({ remaining: 600, enforced: "blocks" });
    expect(weekCapacity(ld({ maxWeeklyMinutes: 2400, mode: "report" }), undefined)).toMatchObject({ remaining: 600, enforced: "reports" });
    expect(weekCapacity(ld({}), { applies: true, maxWeeklyMinutes: 2400 })).toMatchObject({ weeklyLimit: 2400, remaining: 600 });
    expect(weekCapacity(ld({ scheduledMinutes: 2700 }), { applies: true, maxWeeklyMinutes: 2400 })).toMatchObject({ remaining: -300, over: 300 });
    expect(weekCapacity(ld({}), { applies: false })).toMatchObject({ weeklyLimit: null, remaining: null, enforced: "none" });
    expect(weekCapacity(undefined, { applies: true, maxWeeklyMinutes: 2400 })).toMatchObject({ scheduled: 0, remaining: 2400 });
  });
  it("filters by text, service, status, capacity and hold", () => {
    const cg = (id: string, first: string, status: string) => ({ caregiverRecordId: id, caregiverCode: `C${id}`, firstName: first, lastName: "X", preferredName: null, status }) as never;
    const rows = workforceRows([cg("g1", "Ana", "active"), cg("g2", "Bo", "inactive")], [ap({}), ap({ caregiverRecordId: "g2", serviceId: "s2", serviceName: "Respite" })], [ld({ scheduledMinutes: 2400 })], { applies: true, maxWeeklyMinutes: 2400 }, [{ caregiverRecordId: "g2", reasons: [{ requirement: "cpr", message: "CPR expired" }] }], "2026-12-21", (c) => `${c.firstName} ${c.lastName}`);
    const base = { text: "", serviceId: "all", status: "all", hasCapacity: false, complianceIssue: false };
    expect(filterWorkforce(rows, { ...base, serviceId: "s2" }).map((r) => r.name)).toEqual(["Bo X"]);
    expect(filterWorkforce(rows, { ...base, hasCapacity: true }).map((r) => r.name)).toEqual(["Bo X"]);   // Ana is full (0 left)
    expect(filterWorkforce(rows, { ...base, complianceIssue: true }).map((r) => r.name)).toEqual(["Bo X"]);
    expect(filterWorkforce(rows, { ...base, text: "ana" }).map((r) => r.name)).toEqual(["Ana X"]);
    expect(filterWorkforce(rows, { ...base, status: "inactive" }).map((r) => r.name)).toEqual(["Bo X"]);
  });
});

const NOW = Date.now();
const iso = (h: number) => new Date(NOW + h * 3600_000).toISOString();
const day = (h: number) => iso(h).slice(0, 10);
const cgs = [
  { caregiverRecordId: "g1", caregiverCode: "C1", firstName: "Ana", lastName: "Lopez", preferredName: null, status: "active", hasSignIn: true, signInStatus: null, activeAssignments: 1, openVisits: 0 },
  { caregiverRecordId: "g2", caregiverCode: "C2", firstName: "Bo", lastName: "Chen", preferredName: null, status: "active", hasSignIn: true, signInStatus: null, activeAssignments: 0, openVisits: 0 },
];
const shift = { shiftId: "sh1", startsAt: iso(30), endsAt: iso(34), localDate: day(30), coverageState: "needs_coverage", clientId: "c1", clientCode: "K1", clientName: "Client One", serviceId: "s1", serviceName: "Respite", serviceCode: "R", caregiverRecordId: null, caregiverCode: null, caregiverName: null, hasSignIn: false, reservedMinutes: 240, fromCareRequest: false, hasVisit: false, lastCalloutReason: null };
const PERMS = ["visits.read", "shifts.manage", "caregiver_services.read", "readiness.read"];
const handlers = {
  "GET /v1/caregivers": () => json(200, { caregivers: cgs }),
  "GET /v1/caregiver-services": () => json(200, { approvals: [ap({ serviceName: "Respite" }), ap({ serviceId: "s2", serviceName: "Personal Assistance" }), ap({ caregiverRecordId: "g2", serviceId: "s2", serviceName: "Personal Assistance" })] }),
  "GET /v1/caregiver-load": () => json(200, { load: [] }),
  "GET /v1/work-hour-policy": () => json(200, { policy: { applies: true, maxDailyMinutes: 480, maxWeeklyMinutes: 2400 } }),
  "GET /v1/compliance/holds": () => json(200, { holds: [{ holdId: "h", caregiverRecordId: "g2", caregiverCode: "C2", caregiverName: "Bo Chen", openedAt: iso(-5), automatic: true, reasons: [{ requirement: "cpr", code: "expired", message: "CPR expired", dueDate: null }], affectedShifts: [], affectedAssignments: [], inProgressVisits: [] }], totals: { holds: 1, affectedShifts: 0, affectedAssignments: 0, inProgressVisits: 0 } }),
  "GET /v1/shifts": () => json(200, { shifts: [shift] }),
  "POST /v1/matching/candidates": () => json(200, { matches: { ruleVersion: "v1", ruleStatus: "draft", rankedByScore: false, note: null, candidates: [
    { caregiverRecordId: "g1", caregiverCode: "C1", name: "Ana Lopez", eligibility: "eligible", assignedToClient: true, scheduledMinutesThatWeek: 600, score: { ruleVersion: "v1", ruleStatus: "draft", complete: false, label: null, total: null, components: [] } },
    { caregiverRecordId: "g2", caregiverCode: "C2", name: "Bo Chen", eligibility: "not_eligible", assignedToClient: false, scheduledMinutesThatWeek: 0, score: { ruleVersion: "v1", ruleStatus: "draft", complete: false, label: null, total: null, components: [] } }] } }),
  "GET /v1/action-issues": () => json(200, { asOf: "x", matching: 0, limit: 50, offset: 0, counts: { total: 0, critical: 0, urgent: 0, routine: 0, actionNeeded: 0, byQueue: {} }, issues: [] }),
  "GET /v1/reports/utilisation": () => json(200, { services: [] }),
};

describe("Workforce tab", () => {
  it("lists caregivers with approved services, capacity from the policy and a compliance hold; filters narrow the list", async () => {
    renderAws("/?tab=workforce", PERMS, handlers);
    const box = await screen.findByTestId("workforce-tab", {}, { timeout: 20000 });
    const rows = await within(box).findAllByTestId("workforce-row", {}, { timeout: 20000 });
    expect(rows.length).toBe(2);
    await within(box).findByText(/On hold: CPR expired/, {}, { timeout: 20000 });
    const ana = rows.find((r) => /Ana/.test(r.textContent ?? ""))!;
    expect(ana).toHaveTextContent("Respite");
    expect(ana).toHaveTextContent("Personal Assistance");
    expect(ana).toHaveTextContent(/40 hr left of 40 hr/);
    fireEvent.click(within(box).getByLabelText("Compliance hold"));
    expect(within(box).getAllByTestId("workforce-row").length).toBe(1);
    expect(within(box).getByTestId("workforce-notes")).toHaveTextContent(/not unlimited/);
  }, 60000);
  it("an unfilled shift shows only eligible caregivers with their capacity, and a link to the shift; nothing is assigned", async () => {
    let posts = 0;
    renderAws("/?tab=workforce", PERMS, { ...handlers, "POST /v1/shifts/sh1/assign": () => { posts += 1; return json(200, {}); } });
    const box = await screen.findByTestId("workforce-tab", {}, { timeout: 20000 });
    const item = await within(box).findByTestId("unfilled-shift", {}, { timeout: 20000 });
    fireEvent.click(within(item).getByRole("button", { name: /Eligible caregivers/ }));
    const list = await within(item).findByTestId("eligible-list", {}, { timeout: 20000 });
    expect(list).toHaveTextContent("Ana Lopez");
    expect(list).not.toHaveTextContent("Bo Chen");
    expect(list).toHaveTextContent(/already works with this client/);
    expect(within(item).getByRole("link", { name: "Open the shift" }).getAttribute("href")).toMatch(/^\/schedule\?coverage=1&shift=sh1/);
    expect(posts).toBe(0);
  }, 60000);
  it("a failed list says unavailable, not none; the tab is hidden without shifts.manage or visits.manage", async () => {
    renderAws("/?tab=workforce", PERMS, { ...handlers, "GET /v1/caregiver-services": () => json(500, { error: { code: "x", message: "boom" } }), "GET /v1/shifts": () => json(500, { error: { code: "x", message: "boom" } }) });
    expect(await screen.findByTestId("workforce-failed", {}, { timeout: 20000 })).toHaveTextContent(/service approvals/);
    expect(await screen.findByTestId("unfilled-error", {}, { timeout: 20000 })).toBeInTheDocument();
    cleanup();
    renderAws("/", ["visits.read"], handlers);
    const tabs = await screen.findByTestId("dash-tabs", {}, { timeout: 20000 });
    expect(within(tabs).queryByRole("button", { name: "Workforce" })).toBeNull();
  }, 60000);
});
