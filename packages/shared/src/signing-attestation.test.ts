import { describe, expect, it } from "vitest";
import { PORTAL_ATTESTATION_VERSION, renderPortalAttestation } from "./signing-attestation";

const visit = { caregiverName: "Dana Lee", serviceName: "Respite (synthetic)", timeIn: "2026-12-10T17:00:00.000Z", timeOut: "2026-12-10T19:30:00.000Z", timezone: "America/Los_Angeles" };
describe("portal signing attestation", () => {
  it("renders the same facts in English and US Spanish and never translates the recorded names", () => {
    const en = renderPortalAttestation("en", visit); const es = renderPortalAttestation("es", visit);
    expect(en).toBe("I confirm that Dana Lee provided Respite (synthetic) on Thursday, December 10, 2026 from 9:00 AM to 11:30 AM. These details are correct.");
    expect(es).toMatch(/^Confirmo que Dana Lee brindó Respite \(synthetic\) el jueves, 10 de diciembre de 2026, de /); expect(es).toMatch(/Estos datos son correctos\.$/);
    expect(es).toContain("9:00"); expect(es).toContain("11:30");
  });
  it("handles a visit with no end time or caregiver, and carries a version tag", () => {
    expect(renderPortalAttestation("en", { ...visit, caregiverName: null, timeOut: null })).toMatch(/the caregiver provided .* starting at 9:00 AM/);
    expect(PORTAL_ATTESTATION_VERSION).toBe("portal-signing-v1");
  });
});
