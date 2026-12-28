// "Services and qualifications" on a caregiver's record (staff view, read-only). It puts side by side, for each service, the things that stay SEPARATE:
// employment status, the service approval, the required documents (CPR and TB) and any active compliance hold. It never says a caregiver is "eligible":
// eligibility is decided for one shift at a time by the server (service approval check, availability, compliance, overlap, hour limits).
// Built only from existing records; nothing here approves, revokes or assigns.
import { useQuery } from "@tanstack/react-query";
import { useOrganization } from "@/providers/organization-provider";
import { formatDateOnly } from "@/lib/service-verification";
import { useAwsApi } from "../aws-workspace";
import { useComplianceHolds } from "../compliance/queries";
import { SummarySection } from "../ui/summary-section";
import { SERVICE_STATE_LABEL, documentStatusLabel } from "./format";
import { useReadiness, useServiceApprovals } from "./queries";

interface Req { requirement: "cpr" | "tb"; status: string; validUntil: string | null }

export function CaregiverQualifications({ caregiverRecordId, employmentStatus }: { caregiverRecordId: string; employmentStatus?: string }) {
  const api = useAwsApi();
  const { activeOrganizationId, hasPermission } = useOrganization();
  const approvals = useServiceApprovals(caregiverRecordId);
  const docs = useQuery({ queryKey: ["document-readiness", activeOrganizationId, caregiverRecordId], enabled: !!activeOrganizationId && hasPermission("documents.read"), retry: false,
    queryFn: async () => (await api.get<{ readiness: { requirements: Req[] } }>("/v1/document-readiness", { organizationId: activeOrganizationId, caregiverRecordId })).readiness.requirements });
  const holds = useComplianceHolds();
  const readiness = useReadiness();
  if (!hasPermission("caregiver_services.read")) return null;
  const hold = holds.data?.holds.find((h) => h.caregiverRecordId === caregiverRecordId) ?? null;
  const docText = (r: Req) => { const s = documentStatusLabel(r.status, r.requirement); return `${r.requirement.toUpperCase()}: ${s.ok ? `valid${r.validUntil ? ` to ${formatDateOnly(r.validUntil)}` : ""}` : s.label}`; };
  const rows = approvals.data ?? [];
  const service = readiness.data?.serviceChecks;
  const checks = service?.alwaysBlocksAssignment ? "On" : service?.state;
  return (
    <SummarySection title="Services and qualifications" testId="qualifications" defaultOpen
      summary={approvals.data ? `${rows.filter((a) => a.state === "approved").length} approved service${rows.filter((a) => a.state === "approved").length === 1 ? "" : "s"}` : undefined}>
      <dl className="mb-2 grid gap-x-4 gap-y-1 text-sm sm:grid-cols-3">
        <div><dt className="text-xs font-semibold text-slate-600">Employment status</dt><dd className="capitalize" data-testid="q-employment">{employmentStatus ? employmentStatus.replace("_", " ") : "—"}</dd></div>
        <div><dt className="text-xs font-semibold text-slate-600">Required documents</dt><dd data-testid="q-docs">{!hasPermission("documents.read") ? "Not visible to your role" : docs.isError ? "Could not be loaded" : docs.data ? docs.data.map(docText).join(" · ") : "Loading…"}</dd></div>
        <div><dt className="text-xs font-semibold text-slate-600">Compliance hold</dt><dd data-testid="q-hold">{holds.isError ? "Could not be loaded" : !holds.data ? (hasPermission("readiness.read") ? "Loading…" : "Not visible to your role") : hold ? <span className="font-semibold text-red-700">● On hold: {hold.reasons.map((r) => r.message || r.requirement).join("; ")}</span> : "No active hold"}</dd></div>
      </dl>
      {approvals.isLoading ? <p className="text-sm text-slate-500">Loading…</p> : null}
      {approvals.isError ? <p role="alert" className="text-sm text-red-700">Service approvals could not be loaded. They are not shown as none.</p> : null}
      {approvals.data && rows.length === 0 ? <p className="text-sm text-slate-700" data-testid="q-none">No services have been approved for this caregiver.</p> : null}
      {rows.length > 0 ? (
        <table className="w-full text-sm"><caption className="sr-only">Service approvals for this caregiver</caption>
          <thead><tr className="border-b border-slate-200 text-left text-xs font-semibold text-slate-600"><th scope="col" className="py-1 pr-2">Service</th><th scope="col" className="px-2 py-1">Approval</th><th scope="col" className="px-2 py-1">Effective</th></tr></thead>
          <tbody>{rows.map((a) => (
            <tr key={a.approvalId} className="border-b border-slate-100" data-testid="q-row"><th scope="row" className="py-1 pr-2 text-left font-medium">{a.serviceName}</th><td className="px-2 py-1">{SERVICE_STATE_LABEL[a.state] ?? a.state}</td><td className="px-2 py-1 text-slate-700">{formatDateOnly(a.effectiveFrom)}{a.effectiveUntil ? ` to ${formatDateOnly(a.effectiveUntil)}` : " onward"}</td></tr>
          ))}</tbody></table>
      ) : null}
      <p className="mt-2 text-xs text-slate-700" data-testid="q-note">Approval for a service, employment status, documents and a hold are separate facts. None of them makes this caregiver eligible for a particular shift: eligibility is decided for one shift at a time (time, client, availability, compliance, overlap, hours).{" "}
        {checks === "On" ? "The service-approval check is ON: the server refuses to assign a service the caregiver is not approved for." : checks === "Off" ? "The service-approval check is OFF: the server does not block an assignment for a missing approval." : "Whether the service-approval check is on cannot be read with your access, so do not assume approvals block assignment."}</p>
    </SummarySection>
  );
}
