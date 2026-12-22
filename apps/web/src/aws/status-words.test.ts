// Owner decision 2026-12-22: one set of status words, read from the server's own states (nothing is recomputed in the browser).
import { describe, expect, it } from "vitest";
import { DISPLAY_LABEL } from "./schedule-model";
import { APPROVAL_STATUS_LABEL } from "./billing-format";

describe("status words", () => {
  it("shifts and visits use the approved words", () => {
    expect(DISPLAY_LABEL.covered).toBe("Scheduled");
    expect(DISPLAY_LABEL.needs_coverage).toBe("Needs coverage");
    expect(DISPLAY_LABEL.completed).toBe("Completed");
    expect(DISPLAY_LABEL.verification_pending).toBe("Awaiting signature");
    expect(DISPLAY_LABEL.in_review).toBe("In review");
    expect(DISPLAY_LABEL.missed).toBe("No visit recorded");
  });
  it("billing words keep review and approval apart, and approval is never payment", () => {
    expect(APPROVAL_STATUS_LABEL.ready_for_review).toBe("Ready for Billing Review");
    expect(APPROVAL_STATUS_LABEL.approved_for_billing).toBe("Approved for Billing");
    expect(Object.values(APPROVAL_STATUS_LABEL).join(" ")).not.toMatch(/paid|payment|billed/i);
  });
});
