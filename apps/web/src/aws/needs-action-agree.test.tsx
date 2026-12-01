// Needs action: the chip, its count, the list, the empty state and "View all" are one set of numbers, and the Action needed page opens on the same group. SYNTHETIC data only.
import { cleanup, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { json, renderAws } from "./test-support";

const soon = (h: number) => new Date(Date.now() + h * 3600e3).toISOString();
const issue = (over: Record<string, unknown>) => ({ issueKey: "k", kind: "shift", reason: "uncovered_open", queue: "needs_attention_now", category: "coverage", severity: "critical", deadline: soon(-1), since: null, shiftId: "s1", visitId: null, entityId: "s1",
  caregiverRecordId: null, clientId: "c1", serviceId: "sv1", clientCode: "CL-1", caregiverCode: null, serviceCode: "PCS", status: "open", firstSeenAt: null, reopenCount: 0, action: "assign_caregiver", recommendedAction: "Assign a caregiver", ...over });
const list = (issues: unknown[], extra: Record<string, unknown> = {}) => ({ asOf: new Date().toISOString(), matching: issues.length, limit: 50, offset: 0, counts: { total: issues.length, critical: 1, urgent: issues.length - 1, routine: 0, actionNeeded: issues.length, byQueue: {} }, issues, ...extra });
const util = { services: [] };
const PERMS = ["visits.read", "shifts.manage", "visits.manage", "clients.names.read", "readiness.read", "documents.read"];
beforeEach(() => { try { window.localStorage.clear(); } catch { /* none */ } });
afterEach(() => cleanup());
const ISSUES = [
  issue({ issueKey: "a" }),
  issue({ issueKey: "b", kind: "document", reason: "document_overdue", category: "documents", severity: "urgent", shiftId: null, entityId: "d1", action: "review_document" }),
  issue({ issueKey: "b2", kind: "document", reason: "document_overdue", category: "compliance", severity: "urgent", shiftId: null, entityId: "d2", action: "review_document" }),
  issue({ issueKey: "c", kind: "visit", reason: "missing_clock_out", category: "visits", queue: "visit_review", severity: "urgent", shiftId: null, visitId: "v1", entityId: "v1", action: "review_visit" }),
];

describe("Needs action: one set of numbers", () => {
  it("each chip shows its own count, and the headline and View all follow the chosen chip", async () => {
    renderAws("/", PERMS, { "GET /v1/action-issues": () => json(200, list(ISSUES)), "GET /v1/reports/utilisation": () => json(200, util) });
    const queue = await screen.findByTestId("top-issues", {}, { timeout: 15000 });
    expect(within(queue).getByTestId("chip-count-all")).toHaveTextContent("4");
    expect(within(queue).getByTestId("chip-count-unfilled")).toHaveTextContent("1");
    expect(within(queue).getByTestId("chip-count-documents")).toHaveTextContent("2");   // documents + compliance
    expect(within(queue).getByTestId("chip-count-visits")).toHaveTextContent("1");
    expect(within(queue).getByTestId("chip-count-authorization")).toHaveTextContent("0");
    expect(within(queue).getByTestId("headline-count")).toHaveTextContent("4");
    expect(within(queue).getByRole("link", { name: /View all/ })).toHaveAttribute("href", "/action-needed");
    fireEvent.click(within(queue).getByRole("button", { name: /^Documents\b/ }));
    expect(within(queue).getByTestId("headline-count")).toHaveTextContent("2");
    expect(within(queue).getAllByTestId("top-issue")).toHaveLength(2);
    expect(within(queue).getByRole("link", { name: /View all/ })).toHaveAttribute("href", "/action-needed?group=documents");
    // an empty group: count 0, the empty text, headline 0
    fireEvent.click(within(queue).getByRole("button", { name: /^Authorization\b/ }));
    expect(within(queue).getByTestId("headline-count")).toHaveTextContent("0");
    expect(within(queue).getByText("Nothing in this group is critical or urgent.")).toBeInTheDocument();
  }, 30000);

  it("when the server holds more than it sent, a group count says 'at least' instead of presenting a partial number as exact", async () => {
    renderAws("/", PERMS, { "GET /v1/action-issues": () => json(200, list(ISSUES, { matching: 120 })), "GET /v1/reports/utilisation": () => json(200, util) });
    const queue = await screen.findByTestId("top-issues", {}, { timeout: 15000 });
    expect(within(queue).getByTestId("chip-count-documents")).toHaveTextContent("2+");
  }, 30000);

  it("the Action needed page opens on the chosen group and lists exactly that group's rows, with the same count", async () => {
    renderAws("/action-needed?group=documents", PERMS, { "GET /v1/action-issues": () => json(200, list(ISSUES)) });
    const banner = await screen.findByTestId("group-filter", {}, { timeout: 15000 });
    await waitFor(() => expect(screen.getAllByTestId("issue-card")).toHaveLength(2));
    expect(banner).toHaveTextContent("Documents: 2");
    expect(within(banner).getByRole("link", { name: "Show everything" })).toHaveAttribute("href", "/action-needed");
  }, 30000);
});

describe("Dashboard hours cards open the rows behind them", () => {
  it("each hours figure links to the Reports hours rows, sorted by that figure", async () => {
    const services = { services: [{ serviceId: "sv1", serviceCode: "PCS", serviceName: "Personal care", clientCount: 2, authorizedMinutes: 6000, scheduledMinutes: 0, workedMinutes: 3000, billableMinutes: 3000, reviewMinutes: 0, approvedMinutes: 0, remainingMinutes: 3000, linesWithoutRate: 0, committedMinutes: 3000, overLimitMinutes: 0, nearLimitAuthorizations: 0, criticalAuthorizations: 0, expiringAuthorizations: 0, needsReconciliationMinutes: 0, heldReviewMinutes: 0 }] };
    renderAws("/", [...PERMS, "billing.read"], { "GET /v1/action-issues": () => json(200, list(ISSUES)), "GET /v1/reports/utilisation": () => json(200, services) });
    expect(await screen.findByTestId("drill-available", {}, { timeout: 15000 })).toHaveAttribute("href", "/reporting?tab=hours&rows=left");
    expect(screen.getByTestId("drill-worked")).toHaveAttribute("href", "/reporting?tab=hours&rows=worked");
    expect(screen.getByTestId("drill-unused-value")).toHaveAttribute("href", "/reporting?tab=hours&rows=left");
  }, 30000);
});

describe("Dashboard hours by location (0132)", () => {
  const svc = (authorized: number) => ({ services: [{ serviceId: "sv1", serviceCode: "PCS", serviceName: "Personal care", clientCount: 1, authorizedMinutes: authorized, scheduledMinutes: 0, workedMinutes: 0, billableMinutes: 0, reviewMinutes: 0, approvedMinutes: 0, remainingMinutes: authorized, linesWithoutRate: 0, committedMinutes: 0, overLimitMinutes: 0, nearLimitAuthorizations: 0, criticalAuthorizations: 0, expiringAuthorizations: 0, needsReconciliationMinutes: 0, heldReviewMinutes: 0 }] });
  it("the Location choice asks the server for that office (or 'none'), the figure follows it, and a note says what the filter covers", async () => {
    const asked: string[] = [];
    renderAws("/", PERMS, {
      "GET /v1/action-issues": () => json(200, list(ISSUES)),
      "GET /v1/offices": () => json(200, { offices: [{ officeId: "o1", name: "North", isActive: true, clientCount: 1 }, { officeId: "o2", name: "South", isActive: true, clientCount: 1 }] }),
      "GET /v1/reports/utilisation": ({ url }) => { asked.push(url.search); return json(200, url.searchParams.get("officeId") === "o2" ? svc(1200) : url.searchParams.get("office") === "none" ? svc(60) : svc(6000)); },
    });
    const select = await screen.findByTestId("dashboard-location", {}, { timeout: 15000 });
    expect(within(select).getByRole("option", { name: "All locations" })).toBeInTheDocument();
    await screen.findByTestId("drill-available");
    expect(screen.queryByTestId("location-note")).not.toBeInTheDocument();
    const card = () => screen.getByTestId("drill-available").closest("article")!;
    expect(card()).toHaveTextContent("100 h");                                          // 6000 minutes
    fireEvent.change(select, { target: { value: "o2" } });
    await waitFor(() => expect(asked.some((s) => s.includes("officeId=o2"))).toBe(true));
    await waitFor(() => expect(card()).toHaveTextContent("20 h"));                       // 1200 minutes: South only
    expect(screen.getByTestId("location-note")).toHaveTextContent("Needs action, Today's visits and Hours ending soon show all locations");
    fireEvent.change(select, { target: { value: "none" } });
    await waitFor(() => expect(asked.some((s) => s.includes("office=none") && !s.includes("officeId"))).toBe(true));
    fireEvent.change(select, { target: { value: "" } });
    await waitFor(() => expect(screen.queryByTestId("location-note")).not.toBeInTheDocument());
  }, 30000);
});

describe("Dashboard hours cards with View breakdown (mockup)", () => {
  const svc = { services: [{ serviceId: "sv1", serviceCode: "PCS", serviceName: "Personal care", clientCount: 2, authorizedMinutes: 6000, scheduledMinutes: 0, workedMinutes: 3000, billableMinutes: 3000, reviewMinutes: 0, approvedMinutes: 0, remainingMinutes: 3000, linesWithoutRate: 0, committedMinutes: 3000, overLimitMinutes: 0, nearLimitAuthorizations: 0, criticalAuthorizations: 0, expiringAuthorizations: 0, needsReconciliationMinutes: 0, heldReviewMinutes: 0 }] };
  it("shows Authorized, Worked and Available to schedule, each with a link to the rows behind it that keeps the chosen location", async () => {
    renderAws("/?office=o2", PERMS, {
      "GET /v1/action-issues": () => json(200, list(ISSUES)), "GET /v1/reports/utilisation": () => json(200, svc),
      "GET /v1/offices": () => json(200, { offices: [{ officeId: "o2", name: "South", isActive: true, clientCount: 1 }] }),
    });
    const cards = await screen.findByTestId("hours-summary-cards", {}, { timeout: 15000 });
    expect(within(within(cards).getByTestId("summary-authorized")).getByText("100 h")).toBeInTheDocument();         // 6000 minutes
    expect(within(within(cards).getByTestId("summary-worked")).getByText("50 h")).toBeInTheDocument();             // 3000 minutes
    expect(within(cards).getByTestId("summary-worked")).toHaveTextContent("50% of authorized");
    expect(within(within(cards).getByTestId("summary-available")).getByText("50 h")).toBeInTheDocument();
    const hrefs = within(cards).getAllByRole("link", { name: /^View breakdown/ }).map((a) => a.getAttribute("href"));
    expect(hrefs).toEqual(["/reporting?tab=hours&rows=authorized&office=o2", "/reporting?tab=hours&rows=worked&office=o2", "/reporting?tab=hours&rows=left&office=o2"]);
  }, 30000);
  it("is absent (not zeros) when there are no authorizations this month", async () => {
    renderAws("/", PERMS, { "GET /v1/action-issues": () => json(200, list(ISSUES)), "GET /v1/reports/utilisation": () => json(200, { services: [] }) });
    await screen.findByTestId("top-issues", {}, { timeout: 15000 });
    expect(screen.queryByTestId("hours-summary-cards")).toBeNull();
  }, 30000);
});
