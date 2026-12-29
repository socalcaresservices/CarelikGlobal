// Workforce tab: approvals, capacity, compliance, filters, unfilled shifts with eligible caregivers; no assignment is ever made here. SYNTHETIC data only.
import { cleanup, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { json, renderAws } from "./test-support";
import { complianceCounts, complianceGroups } from "./workforce-compliance";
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

  const facets = { clientOffices: [], clientCounties: [{ clientId: "c1", county: "Orange" }], caregiverCounties: [{ caregiverRecordId: "g1", county: "Orange" }, { caregiverRecordId: "g2", county: "Los Angeles" }], caregiverColors: [],
    caregiverOffices: [{ caregiverRecordId: "g1", caregiverCode: "C1", officeId: "oT", isPrimary: true }, { caregiverRecordId: "g1", caregiverCode: "C1", officeId: "oM", isPrimary: false }, { caregiverRecordId: "g2", caregiverCode: "C2", officeId: "oM", isPrimary: true }] };
  const offices = { offices: [{ officeId: "oT", name: "Temecula", isActive: true, clientCount: 0 }, { officeId: "oM", name: "Moreno Valley", isActive: true, clientCount: 0 }] };
  it("a caregiver in two offices appears under each; All offices counts them once; the note says office totals overlap and workload is agency-wide", async () => {
    const h = { ...handlers, "GET /v1/people-facets": () => json(200, { facets }), "GET /v1/offices": () => json(200, offices) };
    renderAws("/?tab=workforce&cgoffice=oT", PERMS, h);
    const box = await screen.findByTestId("workforce-tab", {}, { timeout: 20000 });
    await waitFor(() => expect(within(box).getAllByTestId("workforce-row")).toHaveLength(1), { timeout: 20000 });
    expect(within(box).getByTestId("workforce-row")).toHaveTextContent("Ana");
    expect(within(box).getByTestId("workforce-row")).toHaveTextContent("Temecula, Moreno Valley");
    expect(within(box).getByTestId("workforce-county-note")).toHaveTextContent(/never add them/);
    expect(within(box).getByTestId("workforce-county-note")).toHaveTextContent(/not per office/);
    cleanup();
    renderAws("/?tab=workforce&cgoffice=oM", PERMS, h);
    await waitFor(async () => expect(await screen.findAllByTestId("workforce-row")).toHaveLength(2), { timeout: 20000 });
    cleanup();
    renderAws("/?tab=workforce", PERMS, h);
    await waitFor(async () => expect(await screen.findAllByTestId("workforce-row")).toHaveLength(2), { timeout: 20000 });
    expect(screen.getByTestId("cg-compliant")).toBeInTheDocument();
  }, 90000);
  it("an office or county filter whose data is unavailable shows Unavailable, not zero and not 'No caregivers match', and not the unfiltered table", async () => {
    renderAws("/?tab=workforce&cgoffice=oT", PERMS, { ...handlers, "GET /v1/people-facets": () => json(404, { error: { code: "not_found", message: "no" } }), "GET /v1/offices": () => json(404, { error: { code: "not_found", message: "no" } }) });
    expect(await screen.findByTestId("workforce-blocked", {}, { timeout: 20000 })).toHaveTextContent(/Unavailable.*could not be calculated/);
    expect(screen.queryByTestId("workforce-empty")).toBeNull();
    expect(screen.queryAllByTestId("workforce-row")).toHaveLength(0);
    expect(screen.getByTestId("kpi-active-caregivers")).toHaveTextContent("Unavailable");
  }, 60000);
  it("states whether the service-approval check is on, from the readiness setting; multi-service rows say eligibility is per shift", async () => {
    const ready = (state: "On" | "Off") => ({ "GET /v1/readiness": () => json(200, { readiness: { enforcementActive: true, serviceChecks: { label: "Service checks", state, enabled: state === "On", offHeadline: null, offMessage: null, action: "x" }, setupGaps: [], setupComplete: true, caregivers: { readyOrActive: 2, withDocumentGaps: 0, availabilityNotProvided: 0, servicePairsToReview: 0 }, futureWork: {}, affectedShiftsCount: 0 } }) });
    renderAws("/?tab=workforce", PERMS, { ...handlers, ...ready("Off") });
    const note = await screen.findByTestId("service-check-state", {}, { timeout: 20000 });
    await waitFor(() => expect(note).toHaveTextContent(/does NOT block/), { timeout: 20000 });
    expect((await screen.findAllByText(/eligibility is decided per shift/)).length).toBeGreaterThan(0);
    cleanup();
    renderAws("/?tab=workforce", PERMS, { ...handlers, ...ready("On") });
    await waitFor(() => expect(screen.getByTestId("service-check-state")).toHaveTextContent(/refuses to assign/), { timeout: 20000 });
    cleanup();
    // 0170: the server says assignment is always blocked, whatever the switch says.
    renderAws("/?tab=workforce", PERMS, { ...handlers, "GET /v1/readiness": () => json(200, { readiness: { enforcementActive: false, serviceChecks: { label: "Service checks", state: "Off", enabled: false, alwaysBlocksAssignment: true, offHeadline: null, offMessage: null, action: "x" }, setupGaps: [], setupComplete: true, caregivers: { readyOrActive: 2, withDocumentGaps: 0, availabilityNotProvided: 0, servicePairsToReview: 0 }, futureWork: {}, affectedShiftsCount: 0 } }) });
    await waitFor(() => expect(screen.getByTestId("service-check-state")).toHaveTextContent(/refuses to assign/), { timeout: 20000 });
    expect(screen.getByTestId("service-check-state")).not.toHaveTextContent(/does NOT block/);
  }, 60000);
  it("the compliance summary comes from the document-readiness records: expiring, missing, pending, hold, fully compliant; unavailable without documents.read", async () => {
    const future = (n: number) => new Date(NOW + n * 86400_000).toISOString().slice(0, 10);
    renderAws("/?tab=workforce", [...PERMS, "documents.read"], { ...handlers, "GET /v1/document-readiness/all": () => json(200, { caregivers: [
      { caregiverRecordId: "g1", cprStatus: "ok", cprValidUntil: future(10), tbStatus: "ok", tbValidUntil: future(300), futureShiftsAtRisk: 0 },
      { caregiverRecordId: "g2", cprStatus: "missing", cprValidUntil: null, tbStatus: "awaiting_review", tbValidUntil: null, futureShiftsAtRisk: 0 }] }) });
    await waitFor(() => expect(screen.getByTestId("cg-expiring")).toHaveTextContent("1"), { timeout: 20000 });
    expect(screen.getByTestId("cg-missing")).toHaveTextContent("1");
    expect(screen.getByTestId("cg-pending")).toHaveTextContent("1");
    expect(screen.getByTestId("cg-hold")).toHaveTextContent("1");
    expect(screen.getByTestId("cg-compliant")).toHaveTextContent("0");
    fireEvent.click(screen.getByTestId("cg-missing"));
    expect(screen.getAllByTestId("workforce-row")).toHaveLength(1);
    expect(screen.getByTestId("workforce-row")).toHaveTextContent("Bo");
    cleanup();
    renderAws("/?tab=workforce", PERMS, handlers);
    expect(await screen.findByTestId("docs-unavailable", {}, { timeout: 20000 })).toBeInTheDocument();
    expect(screen.getByTestId("cg-missing")).toHaveTextContent("—");
  }, 90000);
});

describe("Caregiver record", () => {
  // Owner-approved mockup C5 and row P7: the Services and qualifications copy is gone from Assignments. The same facts are read where they live.
  it("keeps employment status, documents and hold apart without a copy on Assignments, and never says the caregiver is eligible", async () => {
    const item = (requirement: string, state: string, detail: string, over: Record<string, unknown> = {}) =>
      ({ requirement, label: requirement, kind: "flexible", state, detail, dueDate: null, metOn: null, actorName: null, blocksShifts: false, nextAction: "none", extra: {}, ...over });
    renderAws("/care-team/g2?tab=assignments", [...PERMS, "documents.read", "caregivers.manage"], { ...handlers,
      "GET /v1/document-readiness": () => json(200, { readiness: { requirements: [{ requirement: "cpr", status: "expired", validUntil: null }, { requirement: "tb", status: "ok", validUntil: "2027-06-01" }] } }),
      "GET /v1/caregivers/g2/readiness": () => json(200, { readiness: { caregiverRecordId: "g2", status: "approved", met: 1, total: 2, waitingOn: [], items: [
        item("cpr", "problem", "Expired", { blocksShifts: true }), item("tb", "met", "Verified", { metOn: "2027-06-01" })] } }) });
    expect(await screen.findByRole("heading", { name: "Current assignments" }, { timeout: 20000 })).toBeInTheDocument();
    expect(screen.queryByTestId("qualifications")).toBeNull();
    expect(await screen.findByText("Active employee")).toBeInTheDocument();
    expect(await screen.findByRole("button", { name: /Compliance hold\s*On hold/ }, { timeout: 20000 })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("tab", { name: "Documents" }));
    const cpr = await screen.findByTestId("doc-cpr", {}, { timeout: 20000 });
    await waitFor(() => expect(cpr).toHaveTextContent(/Expired/), { timeout: 20000 });
    await waitFor(() => expect(screen.getByTestId("doc-tb")).toHaveTextContent(/Verified/), { timeout: 20000 });
    expect(screen.queryByText(/^Eligible$/)).toBeNull();
  }, 60000);
});

describe("compliance model", () => {
  const doc = (o: object) => ({ caregiverRecordId: "g", cprStatus: "ok", cprValidUntil: "2027-12-01", tbStatus: "ok", tbValidUntil: "2027-12-01", ...o });
  it("groups are independent; unknown documents are never 'compliant'; setup gaps are not compliant", () => {
    expect(complianceGroups(doc({}), false, "2026-12-21")).toEqual(["compliant"]);
    expect(complianceGroups(doc({ cprValidUntil: "2027-01-10" }), false, "2026-12-21")).toEqual(["expiring"]);
    expect(complianceGroups(doc({ cprStatus: "expired" }), true, "2026-12-21")).toEqual(["hold", "missing"]);
    expect(complianceGroups(doc({ tbStatus: "awaiting_review" }), false, "2026-12-21")).toEqual(["pending"]);
    expect(complianceGroups(doc({ cprStatus: "type_not_set" }), false, "2026-12-21")).toEqual([]);
    expect(complianceGroups(undefined, false, "2026-12-21")).toBeNull();
    expect(complianceCounts([{ groups: ["expiring", "pending"] }, { groups: null }, { groups: ["compliant"] }])).toEqual({ counts: { compliant: 1, expiring: 1, missing: 0, pending: 1, hold: 0 }, unknown: 1 });
  });
});
