import type { Tone } from "../profile-ui";
import type { ReadinessItem } from "./readiness-data";

/** The word a row shows as its status (the mockup rules sheet). An agency setup gap is never shown as a failure of the caregiver. */
export function chipFor(i: ReadinessItem): { label: string; tone: Tone; mark?: "✓" | "!" } {
  const d = i.detail ?? "";
  const doc = i.requirement === "cpr" || i.requirement === "tb";
  if (doc && /not set up/i.test(d)) return { label: "Setup needed", tone: "warn" };
  // 0123: an admin override is shown, never mistaken for a verification
  if (i.extra.override && typeof i.extra.override === "object") return { label: "Owner exception", tone: "override" };
  if (i.state === "met") return { label: i.requirement === "training" ? "Complete" : i.requirement === "signin" ? "Signed in" : "Verified", tone: "ok", mark: "✓" };
  const waiver = (i.extra as { waiver?: string | null }).waiver;
  if (waiver === "received") return { label: "Received, upload needed", tone: "warn" };
  if (waiver === "extended") return { label: "Extended", tone: "warn" };
  if (waiver === "awaiting_review" || /waiting for review/i.test(d)) return { label: "Needs verification", tone: "warn" };
  if (i.state === "overdue") return { label: "Overdue", tone: "warn", mark: "!" };
  if (i.state === "problem") return { label: /rejected/i.test(d) ? "Rejected" : /expired/i.test(d) ? "Expired" : "Needs attention", tone: "bad" };
  if (i.requirement === "background" && /requested/i.test(d)) return { label: "Requested", tone: "saved" };
  if (i.requirement === "background" && /not approved/i.test(d)) return { label: "Not approved", tone: "bad" };
  if (i.requirement === "signin") return { label: "Not signed in", tone: "neutral" };
  if (doc && /not uploaded/i.test(d) && (i.state === "unmet" || i.blocksShifts)) return { label: "Not uploaded", tone: "neutral" };
  if (i.state === "pending") return { label: "Due soon", tone: "warn" };
  return { label: "Not recorded", tone: "neutral" };
}
