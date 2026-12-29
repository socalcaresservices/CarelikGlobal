import { useState } from "react";
import { Button } from "@carelik/ui";
import { useOrganization } from "@/providers/organization-provider";
import { actionError } from "./format";
import { AvailabilityRequestForm, CurrentAvailability, RequestHistory } from "./availability-section";
import { useAvailability } from "./queries";
import { AvailabilityReview } from "./availability-review";
import { CaregiverDocuments } from "./documents-readiness";
import { CaregiverQualifications } from "./caregiver-qualifications";
import { CaregiverServices } from "./service-approvals";
import { CaregiverExperience } from "./matching-inputs";
import { MyExperience } from "./my-experience";
import { SummarySection } from "../ui/summary-section";
import { InfoTip } from "../ui/info-tip";

/**
 * The caregiver record's readiness sections, each kept separate: Availability, Approved services, Documents.
 * Approved hours are shown apart from pending changes; an administrator can review a request or edit directly
 * (a reason is required and the edit is audited).
 */
export function CaregiverReadiness({ caregiverRecordId, employmentStatus }: { caregiverRecordId: string; employmentStatus?: string }) {
  const { hasPermission } = useOrganization();
  const q = useAvailability(caregiverRecordId);
  const [editing, setEditing] = useState(false);
  const canSee = hasPermission("availability.read");
  return (
    <>
      <CaregiverQualifications caregiverRecordId={caregiverRecordId} {...(employmentStatus ? { employmentStatus } : {})} />
      {canSee ? (
        <SummarySection title="Availability" help="The caregiver's approved hours and pending availability changes." defaultOpen={(q.data?.pending.length ?? 0) > 0}
          status={q.data && q.data.pending.length > 0 ? <span className="rounded-full bg-amber-100 px-2 py-0.5 text-xs font-semibold text-amber-950">{q.data.pending.length} pending</span> : undefined}>
          {hasPermission("availability.review") ? <div className="mb-2 text-right"><Button type="button" variant="secondary" aria-expanded={editing} onClick={() => setEditing((e) => !e)}>{editing ? "Close" : "Edit availability"}</Button></div> : null}
          {q.isLoading ? <p className="text-sm text-slate-500">Loading…</p> : null}
          {q.isError ? <p role="alert" className="text-sm text-red-700">{actionError(q.error, "Availability could not be loaded.")}</p> : null}
          {q.data ? (
            <div className="space-y-3">
              <section aria-label="Approved hours"><div className="flex items-center gap-1.5"><h3 className="text-sm font-semibold text-slate-900">Approved</h3><InfoTip label="About Approved">Hours currently approved.</InfoTip></div><div className="mt-1"><CurrentAvailability state={q.data} /></div></section>
              <section aria-label="Pending changes"><div className="flex items-center gap-1.5"><h3 className="text-sm font-semibold text-slate-900">Pending</h3><InfoTip label="About Pending">Requested changes waiting for a decision.</InfoTip></div><div className="mt-1"><RequestHistory rows={q.data.pending} /></div></section>
              {editing ? <div className="border-t border-slate-200 pt-3"><InfoTip label="Help">An administrator edit takes effect immediately and is recorded with your reason.</InfoTip><AvailabilityRequestForm state={q.data} mode="administrator" /></div> : null}
            </div>
          ) : null}
        </SummarySection>
      ) : null}
      <AvailabilityReview caregiverRecordId={caregiverRecordId} />
      {hasPermission("matching.read") ? <CaregiverExperience caregiverRecordId={caregiverRecordId} /> : null}
    </>
  );
}

/** A caregiver's own profile sections (read-only): Approved services and Documents. Availability has its own page. */
export function MyReadiness() {
  const { hasPermission } = useOrganization();
  return (
    <>
      {hasPermission("caregiver_services.read_own") ? <CaregiverServices own /> : null}
      {hasPermission("documents.manage_own") ? <CaregiverDocuments /> : null}
      <MyExperience />
    </>
  );
}
