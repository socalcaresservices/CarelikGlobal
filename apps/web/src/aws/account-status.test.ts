import { describe, expect, it } from "vitest";
import { roleLabel } from "./account-status";

describe("account role labels", () => {
  it("never labels the Owner as Administrator (F1)", () => {
    expect(roleLabel("organization_owner")).toBe("Owner");
    expect(roleLabel("organization_admin")).toBe("Administrator");
  });
});
