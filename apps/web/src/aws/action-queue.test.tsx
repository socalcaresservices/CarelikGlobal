// One classification for "needs action": Dashboard, Schedule and the Action needed page describe the same records in the same terms. Regression for "Dashboard 0, Schedule 32". SYNTHETIC data only.
import { cleanup, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { json, renderAws } from "./test-support";
import { classifyIssue, tierCounts } from "./action-queue";

afterEach(() => cleanup());
const NOW = Date.parse("2026-12-21T12:00:00Z");
const iso = (hours: number) => new Date(NOW + hours * 3600_000).toISOString();
// Rendered pages classify against the real clock, so page tests build deadlines from the current time; classifyIssue tests keep the fixed NOW.
const isoLive = (hours: number) => new Date(Date.now() + hours * 3600_000).toISOString();
const issue = (o: Record<string, unknown>) => ({ issueKey: String(Math.random()), kind: "shift", reason: "x", queue: "upcoming_staffing", category: "coverage", severity: "routine", deadline: null, since: null, shiftId: "s", visitId: null, entityId: "e", caregiverRecordId: null, clientId: "c1", serviceId: null, clientCode: "K1", caregiverCode: null, serviceCode: null, status: "open", firstSeenAt: null, reopenCount: null, action: "assign_caregiver", recommendedAction: "Do it", ...o });

describe("classifyIssue", () => {
  it("urgent and critical are urgent whatever the date", () => {
    expect(classifyIssue({ severity: "urgent", queue: "x", deadline: null }, NOW)).toBe("urgent");
    expect(classifyIssue({ severity: "critical", queue: "x", deadline: iso(900) }, NOW)).toBe("urgent");
  });
  it("routine: ended-without-record is backlog; a past deadline is backlog; within 7 days is upcoming; beyond or undated is later", () => {
    expect(classifyIssue({ severity: "routine", queue: "reconciliation", deadline: null }, NOW)).toBe("backlog");
    expect(classifyIssue({ severity: "routine", queue: "x", deadline: iso(-1) }, NOW)).toBe("backlog");
    expect(classifyIssue({ severity: "routine", queue: "x", deadline: iso(1) }, NOW)).toBe("upcoming");
    expect(classifyIssue({ severity: "routine", queue: "x", deadline: iso(24 * 7) }, NOW)).toBe("upcoming");
    expect(classifyIssue({ severity: "routine", queue: "x", deadline: iso(24 * 7 + 1) }, NOW)).toBe("later");
    expect(classifyIssue({ severity: "routine", queue: "x", deadline: null }, NOW)).toBe("later");
    expect(classifyIssue({ severity: "routine", queue: "x", deadline: "not a date" }, NOW)).toBe("later");
  });
  it("every issue lands in exactly one tier, so the tiers add up to the total", () => {
    const list = [issue({ severity: "urgent" }), issue({ deadline: iso(5) }), issue({ queue: "reconciliation" }), issue({}), issue({ deadline: iso(-30) })] as never[];
    const c = tierCounts(list, NOW);
    expect(c).toEqual({ urgent: 1, upcoming: 1, backlog: 2, later: 1 });
    expect(c.urgent + c.upcoming + c.backlog + c.later).toBe(list.length);
  });
});

const PERMS = ["visits.read", "shifts.manage", "visits.manage", "clients.names.read", "readiness.read", "documents.read"];
const backlog = Array.from({ length: 32 }, () => issue({ queue: "reconciliation", action: "reconcile_shift" }));
const list = (issues: unknown[]) => ({ asOf: new Date().toISOString(), matching: issues.length, limit: 200, offset: 0, counts: { total: issues.length, critical: 0, urgent: 0, routine: issues.length, actionNeeded: 0, byQueue: { reconciliation: 32 } }, issues });

describe("Dashboard and Action needed", () => {
  it("shows urgent 0 AND the 32-item historical backlog side by side, each tier opening its own list", async () => {
    renderAws("/", PERMS, { "GET /v1/action-issues": () => json(200, list(backlog)), "GET /v1/reports/utilisation": () => json(200, { services: [] }) });
    const tiers = await screen.findByTestId("queue-tiers", {}, { timeout: 15000 });
    await within(tiers).findByText("32", {}, { timeout: 15000 });
    expect(within(tiers).getByTestId("tier-urgent")).toHaveTextContent("0");
    expect(within(tiers).getByTestId("tier-backlog")).toHaveTextContent("32");
    expect(within(tiers).getByRole("link", { name: "Historical backlog" })).toHaveAttribute("href", "/action-needed?tier=backlog");
    expect(within(tiers).getByRole("link", { name: "Upcoming (next 7 days)" })).toHaveAttribute("href", "/action-needed?tier=upcoming");
  }, 30000);
  it("the Action needed page filters to a tier, keeps every backlog row, and each row opens its record", async () => {
    renderAws("/action-needed?tier=backlog", PERMS, { "GET /v1/action-issues": () => json(200, list([...backlog.slice(0, 2), issue({ severity: "urgent", queue: "needs_attention_now" })])) });
    const chip = await screen.findByTestId("tier-filter", {}, { timeout: 15000 });
    await waitFor(() => expect(chip).toHaveTextContent(/Historical backlog: 2/), { timeout: 15000 });
    expect((await screen.findAllByRole("link", { name: "Reconcile the shift" }, { timeout: 15000 })).length).toBe(2);
    expect(screen.queryByRole("link", { name: "Choose a caregiver" })).toBeNull();
    fireEvent.click(within(chip).getByRole("link", { name: "Show everything" }));
    expect((await screen.findAllByRole("link", { name: "Choose a caregiver" }, { timeout: 15000 })).length).toBe(1);
  }, 40000);
  it("every client issue row also opens that client's own calendar at the issue's date; a non-client issue has no calendar link", async () => {
    renderAws("/action-needed?tier=upcoming", PERMS, { "GET /v1/action-issues": () => json(200, list([issue({ deadline: isoLive(5), clientId: "c9" }), issue({ deadline: isoLive(6), clientId: null, kind: "business_document", action: "renew_document" })])) });
    const links = await screen.findAllByTestId("issue-calendar", {}, { timeout: 15000 });
    expect(links).toHaveLength(1);
    expect(links[0]!.getAttribute("href")).toMatch(/^\/schedule\?client=c9&at=/);
  }, 40000);
  it("the Schedule does not say agency-wide to someone limited to their offices", async () => {
    renderAws("/schedule", PERMS, { "GET /v1/action-issues": () => json(200, list(backlog)), "GET /v1/office-access": () => json(200, { access: { enforced: true, limited: true, canManage: false, canSwitch: false, offices: [], grantable: [], people: [] } }) });
    await waitFor(() => expect(screen.getByTestId("queue-tiers-scope")).toHaveTextContent(/Your offices/), { timeout: 15000 });
    expect(screen.getByTestId("schedule-scope")).toHaveTextContent(/counts above are for your offices/);
    expect(screen.queryByText(/agency-wide/i)).toBeNull();
  });
  it("the Schedule says its tier counts are agency-wide and its list is for the visible period", async () => {
    renderAws("/schedule", PERMS, { "GET /v1/action-issues": () => json(200, list(backlog)) });
    expect(await screen.findByTestId("queue-tiers-scope", {}, { timeout: 15000 })).toHaveTextContent(/Agency-wide/);
  }, 40000);
});
