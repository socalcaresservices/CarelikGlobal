// 0155: the exported Monthly Chain separates Billable, Accepted late and Pending review and never labels the combined figure "Billable". SYNTHETIC data only.
import { describe, expect, it } from "vitest";
import { chainCsv } from "../src/exports";

const row = {
  clientCode: "CL-1", serviceCode: "RSP", authorizationVersion: 1, periodStart: "2026-12-01", periodEnd: "2026-12-31", authorizedMinutes: 600, workedMinutes: 7, confirmedMinutes: 3, billableMinutes: 7,
  hoursBillableMinutes: 4, signedMinutes: 0, lateAcceptedMinutes: 4, hoursRoundingMinutes: 0, hoursPendingMinutes: 3, pendingReviewMinutes: 3, pendingReviewerAcceptedMinutes: 2,
  hoursReservedMinutes: 0, hoursLeftMinutes: 593, hoursOverLimitMinutes: 0, hoursWorkedNotBillableMinutes: 0, hoursBalanceOk: true, categoriesOk: true, reservedOk: true, visitsOk: true, balanceOk: true,
};
const headers = (head: string) => [...head.matchAll(/"((?:[^"]|"")*)"/g)].map((m) => m[1]!.replace(/""/g, '"'));
const parse = (csv: string) => { const [head, body] = csv.split("\r\n"); const h = headers(head!); const b = body!.split(/,(?=(?:[^"]*"[^"]*")*[^"]*$)/).map((c) => c.replace(/^"|"$/g, "")); return (name: string) => b[h.indexOf(name)]; };

describe("monthly chain CSV (0155)", () => {
  const get = parse(chainCsv([row]));
  it("has separate Billable, Accepted late and Pending review columns whose figures reconcile", () => {
    expect(get("Billable on signed visits (min)")).toBe("0");
    expect(get("Accepted late (min)")).toBe("4");
    expect(get("Billable: signed + accepted late (min)")).toBe("4");
    expect(get("Pending review: visits awaiting a decision (min)")).toBe("3");
    expect(get("Pending review accepted by a reviewer and not yet approved (min)")).toBe("2");
    expect(get("Categories add up")).toBe("true");
    // signed + accepted late = Billable; Billable + pending review = the combined visit minutes: nothing counted twice, nothing folded into Billable.
    expect(Number(get("Billable on signed visits (min)")) + Number(get("Accepted late (min)"))).toBe(Number(get("Billable: signed + accepted late (min)")));
    expect(Number(get("Billable: signed + accepted late (min)")) + Number(get("Pending review: visits awaiting a decision (min)"))).toBe(Number(get("Visit minutes: signed + accepted late + pending review (min)")));
  });
  it("no column called just Billable (min) remains, so the combined figure cannot be read as billable", () => {
    const heads = headers(chainCsv([row]).split("\r\n")[0]!);
    expect(heads).not.toContain("Billable (min)");
    expect(heads).not.toContain("Billable - confirmed (min)");
  });
});
