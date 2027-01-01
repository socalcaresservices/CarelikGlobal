import { useQuery } from "@tanstack/react-query";
import { useOrganization } from "@/providers/organization-provider";
import { useAwsApi } from "../aws-workspace";
import { useCaregiverReadiness, type ReadinessItem } from "./readiness-data";

interface ComplianceRead {
  eligible: boolean;
  background: { qualifies: boolean; state: string };
  requirements: { requirement: string; blocking: boolean; message: string | null }[];
  hold: { reasons: { requirement: string; message: string }[] } | null;
}

const DOC_NAME: Record<string, string> = { cpr: "CPR", tb: "TB" };

/** CPR and TB as the agency names them: the document type set for each requirement. The plain words show until that is read, or to a role that may not read it. */
export function useRequirementNames(enabled: boolean): Record<string, string> {
  const api = useAwsApi();
  const { activeOrganizationId, hasPermission } = useOrganization();
  const q = useQuery({
    queryKey: ["document-requirements", activeOrganizationId],
    queryFn: async () => (await api.get<{ setup: { requirements: { requirement: string; documentTypeName?: string | null }[] } }>("/v1/document-requirements", { organizationId: activeOrganizationId })).setup.requirements,
    enabled: !!activeOrganizationId && enabled && hasPermission("documents.read"), retry: false,
  });
  return { ...DOC_NAME, ...Object.fromEntries((q.data ?? []).filter((r) => r.documentTypeName).map((r) => [r.requirement, r.documentTypeName!])) };
}
const bare = (s: string) => s.replace(/[.!?]+$/, "");

/** One blocking item in a few words for the banner's single sentence. Only the server decides THAT it blocks; what releases it is offered on its row. */
function reason(i: ReadinessItem, names: Record<string, string>): string {
  if (i.requirement === "background") return "background check not verified";
  const d = i.detail ?? "";
  const name = names[i.requirement];
  if (!name) return `${i.label}: ${bare(d || "needs attention")}`;
  const waiver = (i.extra as { waiver?: string | null }).waiver;
  const status = i.extra.issueStatus ?? "";
  if (waiver === "extended") return `${name} date extended, not verified`;
  if (waiver === "received") return `${name} received but not uploaded`;
  if (waiver === "awaiting_review" || /waiting for review/i.test(d)) return `${name} waiting for review`;
  if (status === "expired" || /^expired/i.test(d)) return `${name} expired`;
  if (status === "rejected" || /^rejected/i.test(d)) return `${name} rejected`;
  if (i.state === "overdue") return `${name} overdue`;
  if (/not uploaded/i.test(d)) return `${name} not uploaded`;
  return `${name}: ${bare(d || "needs attention")}`;
}

/**
 * The one scheduling answer for a caregiver, read by the profile header and the Readiness tab: the server's blocking readiness items plus its own compliance read.
 * A failed compliance read only hides the extra reasons; it never shows or hides a hold by guess.
 */
export function useSchedulingHold(caregiverRecordId: string, enabled: boolean) {
  const api = useAwsApi();
  const { activeOrganizationId } = useOrganization();
  const readiness = useCaregiverReadiness(caregiverRecordId, enabled);
  const comp = useQuery({
    queryKey: ["caregiver-compliance", activeOrganizationId, caregiverRecordId],
    queryFn: async () => (await api.get<{ compliance: ComplianceRead }>(`/v1/caregivers/${encodeURIComponent(caregiverRecordId)}/compliance`, { organizationId: activeOrganizationId })).compliance,
    enabled: !!activeOrganizationId && enabled, retry: false,
  });
  const names = useRequirementNames(enabled);
  const items = readiness.data?.items ?? [];
  const blocked = new Set<string>(items.filter((i) => i.blocksShifts).map((i) => i.requirement));
  const reasons = items.filter((i) => i.blocksShifts).map((i) => reason(i, names));
  const c = comp.data;
  if (c && !c.eligible) {
    if (!c.background.qualifies && !blocked.has("background")) {
      blocked.add("background");
      reasons.push("background check not verified");
    }
    const extra = [...c.requirements.filter((x) => x.blocking), ...(c.hold?.reasons ?? [])].filter((x) => x.message && !blocked.has(x.requirement));
    for (const x of extra) reasons.push(`${names[x.requirement] ?? "scheduling"}: ${bare(x.message!)}`);
    for (const x of extra) blocked.add(x.requirement);
  }
  return { readiness, blocked, reasons: [...new Set(reasons)] };
}
