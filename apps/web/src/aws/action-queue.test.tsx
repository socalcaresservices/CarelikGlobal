// One vocabulary for "needs action": the Dashboard and the Schedule describe the same records in the same terms. Regression for "Dashboard 0, Schedule 32". SYNTHETIC data only.
import { cleanup, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { json, renderAws } from "./test-support";
import { queueSummary } from "./action-queue";

afterEach(() => cleanup());
const counts = (over: Record<string, unknown>) => ({ total: 0, critical: 0, urgent: 0, routine: 0, actionNeeded: 0, byQueue: {}, ...over }) as Parameters<typeof queueSummary>[0];
const list = (c: Record<string, unknown>) => ({ asOf: new Date().toISOString(), matching: 0, limit: 50, offset: 0, counts: counts(c), issues: [] });
const PERMS = ["visits.read", "shifts.manage", "visits.manage", "clients.names.read", "readiness.read", "documents.read"];

describe("queueSummary", () => {
  it("separates the urgent items from the historical backlog and the other routine items; nothing is dropped", () => {
    expect(queueSummary(counts({ actionNeeded: 3, routine: 40, total: 43, byQueue: { reconciliation: 32 } }))).toEqual({ urgent: 3, upcomingRoutine: 8, historicalBacklog: 32 });
  });
  it("no backlog queue means no backlog; a missing answer is null, never zero", () => {
    expect(queueSummary(counts({ routine: 5 }))).toEqual({ urgent: 0, upcomingRoutine: 5, historicalBacklog: 0 });
    expect(queueSummary(null)).toBeNull();
  });
});

describe("Dashboard", () => {
  it("shows urgent 0 AND the 32-item historical backlog side by side, so 0 is not read as nothing to do", async () => {
    renderAws("/", PERMS, { "GET /v1/action-issues": () => json(200, list({ routine: 32, total: 32, byQueue: { reconciliation: 32 } })), "GET /v1/reports/utilisation": () => json(200, { services: [] }) });
    const tiers = await screen.findByTestId("queue-tiers", {}, { timeout: 15000 });
    expect(within(tiers).getByTestId("tier-urgent")).toHaveTextContent("0");
    expect(within(tiers).getByTestId("tier-backlog")).toHaveTextContent("32");
    expect(within(tiers).getByRole("link", { name: "Historical backlog" })).toHaveAttribute("href", "/schedule?reconcile=1");
    expect(screen.getByTestId("headline-count")).toHaveTextContent("0");
  }, 30000);
});
