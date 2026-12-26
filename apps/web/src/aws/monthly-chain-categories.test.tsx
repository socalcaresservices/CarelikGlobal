// 0155 Monthly Chain: Billable (signed), Accepted late and Pending review are separate columns, and minutes still in review are NEVER shown as Billable. SYNTHETIC data only.
import { cleanup, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { json, renderAws } from "./test-support";

afterEach(() => cleanup());
// The December shape: one 4-minute visit accepted late, three 1-minute visits in review (two already accepted by a reviewer).
const december = (over: Record<string, unknown> = {}) => ({
  clientId: "c1", clientCode: "CL-1", serviceId: "s1", serviceCode: "RSP", serviceName: "Respite", authorizationLineageId: "l1", authorizationVersion: 1, periodStart: "2026-12-01", periodEnd: "2026-12-31",
  authorizedMinutes: 600, scheduledMinutes: 0, heldReviewMinutes: 0, needsReconciliationMinutes: 0, reservedMinutes: 0, workedMinutes: 7, confirmedMinutes: 3, billableMinutes: 7,
  needsCorrectionMinutes: 1, waitingMinutes: 0, readyForReviewMinutes: 0, approvedForBillingMinutes: 6, reviewedNotBillableMinutes: 0, humanApprovedMinutes: 6,
  needsCorrectionVisits: 1, waitingVisits: 0, readyForReviewVisits: 0, approvedVisits: 3, voidedApprovals: 0, adjustmentMinutes: 0, committedMinutes: 7, remainingMinutes: 593, overLimitMinutes: 0,
  reservedOk: true, visitsOk: true, balanceOk: true, differenceMinutes: 0,
  hoursBillableMinutes: 4, hoursRoundingMinutes: 0, hoursPendingMinutes: 3, hoursReservedMinutes: 0, hoursLeftMinutes: 593, hoursOverLimitMinutes: 0, hoursWorkedNotBillableMinutes: 0, hoursBalanceOk: true,
  signedMinutes: 0, lateAcceptedMinutes: 4, pendingReviewMinutes: 3, pendingReviewerAcceptedMinutes: 2, categoriesOk: true, ...over,
});
const PERMS = ["visits.read", "billing.visits.read", "reports.export"];
const open = (row: Record<string, unknown>) => renderAws("/service-verification/reports?view=reconciliation", PERMS, { "GET /v1/reports/monthly-chain": () => json(200, { rows: [row] }) });
describe("Monthly Chain categories", () => {
  it("shows Billable (signed), Accepted late and Pending review as separate columns; the combined 7 is not shown as Billable", async () => {
    open(december());
    const table = await screen.findByRole("table", { name: /Full chain by client/ }, { timeout: 15000 });
    const heads = within(table).getAllByRole("columnheader").map((h) => h.textContent);
    expect(heads).toEqual(expect.arrayContaining(["Billable (signed)", "Accepted late", "Pending review", "Billing adjustments", "Pending", "Hours left"]));
    expect(heads.some((h) => /incl\. in review/.test(h ?? ""))).toBe(false);          // the old combined column is gone from the screen
    const body = within(table).getAllByRole("row")[1]!;
    expect(body).toHaveTextContent("4 min");                                           // accepted late
    expect(body).toHaveTextContent("2 min accepted by a reviewer");                    // the part of Pending review a reviewer already accepted: shown, but not as Billable
    expect(screen.getByTestId("chain-checks")).toHaveTextContent("All checks pass");
  }, 30000);

  it("a row whose categories do not add up is flagged and not trusted", async () => {
    open(december({ categoriesOk: false }));
    expect(await screen.findByTestId("chain-checks", {}, { timeout: 15000 })).toHaveTextContent("does not add up");
  }, 30000);

  it("without billing access the billing categories are unavailable (a dash), never zero", async () => {
    renderAws("/service-verification/reports?view=reconciliation", ["visits.read"], { "GET /v1/reports/monthly-chain": () => json(200, { rows: [december({ signedMinutes: null, lateAcceptedMinutes: null, pendingReviewerAcceptedMinutes: null, categoriesOk: null, readyForReviewMinutes: null, approvedForBillingMinutes: null, humanApprovedMinutes: null })] }) });
    const table = await screen.findByRole("table", { name: /Full chain by client/ }, { timeout: 15000 });
    expect(within(table).getAllByRole("row")[1]!).toHaveTextContent("—");
    expect(within(table).getAllByRole("row")[1]!).not.toHaveTextContent("accepted by a reviewer");
  }, 30000);
});
