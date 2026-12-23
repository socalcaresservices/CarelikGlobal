// Workforce compliance summary: built ONLY from the existing readiness records (GET /v1/document-readiness/all = required CPR and TB per caregiver,
// GET /v1/compliance/holds = active holds, GET /v1/caregiver-services = service approvals). No second compliance system, no new rule.
// A caregiver can be in more than one group (for example one expiring document and one pending review), so the groups are NOT added together.
// "Training": the readiness system's required work documents are CPR and TB. No other training records exist in it, so none are shown or implied.
import { addDays } from "./schedule-model";

export interface DocReadinessRow { caregiverRecordId: string; cprStatus: string | null; cprValidUntil: string | null; tbStatus: string | null; tbValidUntil: string | null; futureShiftsAtRisk?: number | null }
export type ComplianceGroup = "compliant" | "expiring" | "missing" | "pending" | "hold";
export const COMPLIANCE_GROUPS: ReadonlyArray<{ key: ComplianceGroup; label: string; hint: string }> = [
  { key: "compliant", label: "Fully compliant", hint: "CPR and TB verified and valid, not expiring within 30 days, no active hold" },
  { key: "expiring", label: "Expiring credentials", hint: "A verified CPR or TB record ends within 30 days (or ends during a scheduled shift)" },
  { key: "missing", label: "Missing required documents", hint: "CPR or TB is missing, rejected or already expired" },
  { key: "pending", label: "Pending review", hint: "A CPR or TB record was uploaded and awaits an administrator's review (or has no expiry date)" },
  { key: "hold", label: "Active compliance holds", hint: "The server's own compliance hold (from Compliance); the reason is listed on the row" },
];
const MISSING = new Set(["missing", "rejected", "expired"]);
const PENDING = new Set(["awaiting_review", "expiry_missing"]);

/** Groups one caregiver belongs to. null when the document records could not be read: never "compliant" by default. */
export function complianceGroups(doc: DocReadinessRow | undefined, held: boolean, today: string): ComplianceGroup[] | null {
  if (!doc) return null;
  const soon = addDays(today, 30);
  const reqs: Array<[string | null, string | null]> = [[doc.cprStatus, doc.cprValidUntil], [doc.tbStatus, doc.tbValidUntil]];
  const out: ComplianceGroup[] = [];
  if (held) out.push("hold");
  if (reqs.some(([s]) => s !== null && MISSING.has(s))) out.push("missing");
  if (reqs.some(([s]) => s !== null && PENDING.has(s))) out.push("pending");
  if (reqs.some(([s, until]) => s === "expires_during" || (s === "ok" && until !== null && until.slice(0, 10) <= soon))) out.push("expiring");
  // "setup" statuses (document type or policy not chosen) are neither compliant nor a caregiver gap: the caregiver is not called compliant.
  const setup = reqs.some(([s]) => s === "type_not_set" || s === "policy_not_set" || s === null);
  if (out.length === 0 && !setup) out.push("compliant");
  return out;
}
export function complianceCounts(rows: ReadonlyArray<{ groups: ComplianceGroup[] | null }>): { counts: Record<ComplianceGroup, number>; unknown: number } {
  const counts: Record<ComplianceGroup, number> = { compliant: 0, expiring: 0, missing: 0, pending: 0, hold: 0 };
  let unknown = 0;
  for (const r of rows) { if (r.groups === null) { unknown += 1; continue; } for (const g of r.groups) counts[g] += 1; }
  return { counts, unknown };
}
