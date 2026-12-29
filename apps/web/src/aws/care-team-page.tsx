import { CaregiverServices } from "./readiness/service-approvals";
import { SortTh } from "./ui/sort-th";
import { useSortedRows } from "./ui/table-sort";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useMemo, useRef, useState } from "react";
import { Link, useParams, useSearchParams } from "react-router-dom";
import { Button, Card } from "@carelik/ui";
import { newIdempotencyKey } from "@/lib/sv-backend";
import { useOrganization } from "@/providers/organization-provider";
import { AssignmentsCard } from "./assignments-card";
import { useAwsApi } from "./aws-workspace";
import {
  CAREGIVER_STATUS_LABEL, PIPELINE_STAGES, WORK_STATUS_BADGE, WORK_STATUS_LABEL, caregiverName, signInLabel, useCaregivers,
  type Caregiver, type CaregiverStatus, type WorkStatus,
} from "./care-team-admin";
import { formatDateTime } from "@/lib/service-verification";
import { reportDate } from "./report-format";
import type { StaffDocument } from "./document-status";
import { CaregiverReadiness } from "./readiness/caregiver-readiness";
import { ReadinessCard } from "./readiness/readiness-card";
import { AvailabilityReview } from "./readiness/availability-review";
import { ReadinessChecklist } from "./readiness/readiness-checklist";
import { useCaregiverReadiness, useSigninOverrides } from "./readiness/readiness-data";
import { OverrideBadge } from "./readiness/override-badge";
import { SendSignInLink } from "./readiness/send-signin-link";
import { SummarySection } from "./ui/summary-section";
import { InfoTip } from "./ui/info-tip";
import { ColorSwatch } from "./caregiver-color";
import { AssignmentHistory, CaregiverColorControl, NewRecordOffice, OfficeAssignmentsControl, OfficeCountyFilters, OfficeNames } from "./office-assignments";
import { ContactEmailNotes, SigninManager } from "./caregiver-signin-admin";
import { useSigninSummary } from "./caregiver-signin-data";
import { ChipPicker, EditableRow, editInput, Field, FieldRows, ProfileBlock, ProfileRow, ProfileTabs, StatusChip, cardClass, linkButton, rowButton, type Tone } from "./profile-ui";
import { caregiverColor } from "./caregiver-colors";
import { useAssignments } from "./assignments-data";
import { useMatchingLocation, useServiceApprovals } from "./readiness/queries";
import { useSchedulingHold } from "./readiness/readiness-holds";
import { chipFor } from "./readiness/readiness-chip";
import { documentStatusLabel } from "./readiness/format";
import { ExportMenu } from "./export-menu";
import { EmploymentStatusRow } from "./caregiver-employment";
import { EMPLOYMENT_BADGE, EMPLOYMENT_LABEL, useEmploymentSummaries, type EmploymentStatus } from "./caregiver-employment-data";
import { LeaveGuard, UnsavedNote } from "./unsaved-changes-ui";
import { confirmLeave } from "./unsaved-changes";
import { useProfileEdit } from "./caregiver-profile-edit";
import { CA_COUNTIES } from "./ca-counties";
import { COVERAGE_LABEL, useTravelPreference } from "./office-profile-data";
import { assignOfficeAfterCreate, countyMatches, officeMatches, useOffices, usePeopleFacets } from "./offices-data";

/** Phone: the four columns do not fit 390px, so each row wraps and the offices sit under the name. */
const PHONE_ROW = "max-sm:grid max-sm:grid-cols-[2.5rem_minmax(0,1fr)_auto] max-sm:items-center";
const message = (cause: unknown, fallback: string) => (cause instanceof Error ? cause.message : fallback);
const inputClass = "mt-0.5 block w-full rounded-lg border border-slate-200 px-2.5 py-1.5 text-sm";
const WORK_STATUSES: readonly WorkStatus[] = ["not_ready", "approved", "active", "inactive"];

function useRefreshCareTeam() {
  const queryClient = useQueryClient();
  return async () => {
    for (const k of ["aws-caregivers", "aws-document-people", "people-facets", "assignment-history"]) await queryClient.invalidateQueries({ queryKey: [k] });
  };
}

function NameFields({ v, set, idPrefix }: { v: { first: string; last: string; preferred: string }; set: (k: "first" | "last" | "preferred") => (x: string) => void; idPrefix: string }) {
  return (
    <>
      <div><label htmlFor={`${idPrefix}-first`} className="block text-xs font-medium text-slate-700">First name</label><input id={`${idPrefix}-first`} value={v.first} maxLength={80} autoComplete="off" onChange={(e) => set("first")(e.target.value)} className={inputClass} /></div>
      <div><label htmlFor={`${idPrefix}-last`} className="block text-xs font-medium text-slate-700">Last name</label><input id={`${idPrefix}-last`} value={v.last} maxLength={80} autoComplete="off" onChange={(e) => set("last")(e.target.value)} className={inputClass} /></div>
      <div className="sm:col-span-2"><label htmlFor={`${idPrefix}-preferred`} className="block text-xs font-medium text-slate-700">Preferred name (optional)</label><input id={`${idPrefix}-preferred`} value={v.preferred} maxLength={80} autoComplete="off" onChange={(e) => set("preferred")(e.target.value)} className={inputClass} /></div>
    </>
  );
}

function AddCaregiverForm({ onDone }: { onDone: (id: string, note?: string) => void }) {
  const api = useAwsApi();
  const refresh = useRefreshCareTeam();
  const { activeOrganizationId } = useOrganization();
  const [v, setV] = useState({ first: "", last: "", preferred: "" });
  const [zip, setZip] = useState("");
  const [city, setCity] = useState<string | null>(null);
  const lookup = useQuery({
    queryKey: ["matching-city-suggestion", activeOrganizationId, zip],
    enabled: !!activeOrganizationId && /^\d{5}$/.test(zip) && city === null,
    queryFn: () => api.get<{ city: string | null; candidates?: string[] }>("/v1/location-data", { organizationId: activeOrganizationId, suggestZip: zip }),
    retry: false,
  });
  const displayedCity = city ?? lookup.data?.city ?? "";
  const [status, setStatus] = useState<Exclude<CaregiverStatus, "inactive" | "interview" | "offer" | "pending_documents">>("applicant");
  const [state, setState] = useState<{ busy: boolean; error: string | null }>({ busy: false, error: null });
  const [office, setOffice] = useState("");
  const key = useRef(newIdempotencyKey());
  const set = (k: "first" | "last" | "preferred") => (x: string) => { setV((o) => ({ ...o, [k]: x })); key.current = newIdempotencyKey(); };
  async function submit() {
    if (!v.first.trim() || !v.last.trim()) return setState({ busy: false, error: "Enter the caregiver's first and last name." });
    if (lookup.isFetching) return;
    setState({ busy: true, error: null });
    try {
      const r = await api.post<{ caregiver: { caregiverRecordId: string } }>("/v1/caregivers", {
        organizationId: activeOrganizationId, firstName: v.first.trim(), lastName: v.last.trim(), preferredName: v.preferred.trim() || null, status,
        ...(zip ? { zip, city: displayedCity.trim() || null } : {}),
      }, { idempotencyKey: key.current });
      key.current = newIdempotencyKey();
      const note = await assignOfficeAfterCreate(api, activeOrganizationId, "caregiver", r.caregiver.caregiverRecordId, office);
      await refresh();
      setState({ busy: false, error: null });
      onDone(r.caregiver.caregiverRecordId, note ?? undefined);
    } catch (cause) {
      setState({ busy: false, error: message(cause, "The caregiver was not added.") });
    }
  }
  return (
    <Card>
      <div className="flex items-center gap-1.5">
        <h2 className="text-sm font-semibold text-slate-950">Add a caregiver</h2>
        <InfoTip>A new person starts as an Applicant or Onboarding. Open their record to see what is left; Approve for work is enabled once background check, training and app sign-in are done.</InfoTip>
      </div>
      <form onSubmit={(e) => { e.preventDefault(); void submit(); }} className="mt-2 grid gap-2 sm:grid-cols-2">
        <NameFields v={v} set={set} idPrefix="new-cg" />
        <label>ZIP code (optional)<input className={inputClass} inputMode="numeric" pattern="[0-9]{5}" maxLength={5} value={zip}
          onChange={(e) => { setZip(e.target.value); setCity(null); key.current = newIdempotencyKey(); }} /></label>
        <label>City (optional)<input className={inputClass} list="new-cg-cities" maxLength={100} value={displayedCity}
          onChange={(e) => { setCity(e.target.value); key.current = newIdempotencyKey(); }} /></label>
        <datalist id="new-cg-cities">{lookup.data?.candidates?.map((candidate) => <option key={candidate} value={candidate} />)}</datalist>
        {lookup.isFetching ? <p role="status">Looking up the city…</p> : null}
        {lookup.isError ? <p role="status">City lookup is unavailable. Enter the city manually.</p> : null}
        <div>
          <label htmlFor="new-cg-status" className="block text-xs font-medium text-slate-700">Starting status</label>
          <select id="new-cg-status" value={status} onChange={(e) => { setStatus(e.target.value as typeof status); key.current = newIdempotencyKey(); }} className="mt-1 rounded-lg border border-slate-200 px-2.5 py-1.5 text-sm">
            {(["applicant", "onboarding"] as const).map((s) => <option key={s} value={s}>{CAREGIVER_STATUS_LABEL[s]}</option>)}
          </select>
        </div>
        <NewRecordOffice kind="caregiver" value={office} onChange={setOffice} />
        {state.error ? <p role="alert" className="text-sm text-red-700 sm:col-span-2">{state.error}</p> : null}
        <div className="sm:col-span-2"><Button type="submit" disabled={state.busy || lookup.isFetching}>{state.busy ? "Adding…" : "Add caregiver"}</Button></div>
      </form>
    </Card>
  );
}

/** Care Team (0023): caregiver records, their status and whether they can sign in. */
export function CareTeamPage() {
  const { hasPermission } = useOrganization();
  const canManage = hasPermission("caregivers.manage");
  const caregivers = useCaregivers();
  const overrides = useSigninOverrides();
  const overridden = new Set((overrides.data ?? []).map((o) => o.caregiverRecordId));
  const [search, setSearch] = useState("");
  const [status, setStatus] = useState<WorkStatus | "current" | "all" | "former" | "on_leave" | "resigned" | "terminated">("current");
  const employment = useEmploymentSummaries();
  const employmentOf = (c: Caregiver): EmploymentStatus => employment.data?.get(c.caregiverRecordId)?.employmentStatus ?? (c.workStatus === "inactive" ? "inactive" : "active");
  const [params] = useSearchParams();
  const [adding, setAdding] = useState(() => params.get("add") === "1");
  const [added, setAdded] = useState<string | null>(null);
  const [addedNote, setAddedNote] = useState<string | null>(null);
  const { offices, available: officesOn } = useOffices();
  const facets = usePeopleFacets(officesOn);
  const peopleReady = officesOn && facets.ready;
  const [officeFilter, setOfficeFilter] = useState("");
  const [countyFilter, setCountyFilter] = useState("");
  const countiesInUse = useMemo(() => [...new Set([...facets.caregiverCounties.values()].flat())].sort(), [facets.caregiverCounties]);
  const shown = useMemo(() => {
    const s = search.trim().toLowerCase();
    // A caregiver appears once however many offices or counties match: the filters test "any of" their lists, never join rows.
    return (caregivers.data ?? []).filter((c) => (status === "all" || (status === "current" ? c.workStatus !== "inactive"
        : status === "former" ? ["inactive", "resigned", "terminated"].includes(employmentOf(c))
        : status === "on_leave" || status === "resigned" || status === "terminated" ? employmentOf(c) === status : c.workStatus === status))
      && (!s || [caregiverName(c), c.caregiverCode].some((x) => x.toLowerCase().includes(s)))
      && officeMatches(officeFilter, facets.caregiverOffices.get(c.caregiverRecordId))
      && countyMatches(countyFilter, facets.caregiverCounties.get(c.caregiverRecordId)));
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [caregivers.data, employment.data, search, status, officeFilter, countyFilter, facets.caregiverOffices, facets.caregiverCounties]);
  const { rows: sortedCaregivers, sort: cgSort } = useSortedRows(shown, {
    caregiver: { get: (c) => caregiverName(c) },
    status: { get: (c) => WORK_STATUS_LABEL[c.workStatus] },
  });
  if (!hasPermission("caregivers.manage") && !hasPermission("caregivers.read") && !hasPermission("visits.manage")) return <p className="text-sm text-slate-600">You do not have access to the Care Team.</p>;
  const counts = (caregivers.data ?? []).reduce<Record<string, number>>((acc, c) => ({ ...acc, [c.workStatus]: (acc[c.workStatus] ?? 0) + 1 }), {});
  return (
    <div className="w-full space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-1.5"><h1 className="text-xl font-bold tracking-tight text-og-ink">Caregivers</h1><InfoTip label="About Caregivers" title="Caregivers">Manage caregiver profiles, services and onboarding.</InfoTip></div>
        {canManage ? <Button type="button" onClick={() => setAdding((a) => !a)} aria-expanded={adding}>{adding ? "Close" : "Add caregiver"}</Button> : null}
      </div>
      {canManage && adding ? <AddCaregiverForm onDone={(id, note) => { setAdding(false); setAdded(id); setAddedNote(note ?? null); }} /> : null}
      {added ? <p role="status" className="text-sm text-emerald-800">Caregiver added. <Link className="underline" to={`/care-team/${added}`}>Open the record</Link>.{addedNote ? <span className="text-red-700"> {addedNote}</span> : null}</p> : null}
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <div className="flex min-w-[220px] flex-1 items-center gap-1.5">
          <label htmlFor="cg-search" className="text-xs font-medium text-slate-700">Search</label>
          <input id="cg-search" type="search" value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Name or code" className="block w-full rounded-lg border border-slate-200 px-2.5 py-1 text-sm md:min-h-8" />
        </div>
        <div className="flex items-center gap-1.5">
          <label htmlFor="cg-status" className="text-xs font-medium text-slate-700">Status</label>
          <select id="cg-status" value={status} onChange={(e) => setStatus(e.target.value as typeof status)} className="rounded-lg border border-slate-200 px-2 py-1 text-sm md:min-h-8">
            <option value="current">Current ({(caregivers.data ?? []).filter((c) => c.workStatus !== "inactive").length})</option>
            {WORK_STATUSES.map((s) => <option key={s} value={s}>{WORK_STATUS_LABEL[s]} ({counts[s] ?? 0})</option>)}
            {canManage ? <>
              <option value="former">Former: inactive, resigned or terminated ({(caregivers.data ?? []).filter((c) => ["inactive", "resigned", "terminated"].includes(employmentOf(c))).length})</option>
              <option value="on_leave">On leave ({(caregivers.data ?? []).filter((c) => employmentOf(c) === "on_leave").length})</option>
              <option value="resigned">Resigned ({(caregivers.data ?? []).filter((c) => employmentOf(c) === "resigned").length})</option>
              <option value="terminated">Terminated ({(caregivers.data ?? []).filter((c) => employmentOf(c) === "terminated").length})</option>
            </> : null}
            <option value="all">All ({caregivers.data?.length ?? 0})</option>
          </select>
        </div>
        {peopleReady ? <OfficeCountyFilters idPrefix="cg" offices={offices} counties={countiesInUse} office={officeFilter} onOffice={setOfficeFilter} county={countyFilter} onCounty={setCountyFilter} /> : null}
      </div>
      {shown.length > 0 ? <ExportMenu basename="caregiver-readiness" sheet="Caregiver readiness" rows={sortedCaregivers.map((c) => ({ caregiver: caregiverName(c), code: c.caregiverCode ?? "", status: WORK_STATUS_LABEL[c.workStatus], met: c.workStatus === "not_ready" ? c.readinessMet ?? 0 : "", total: c.workStatus === "not_ready" ? c.readinessTotal ?? "" : "", signedIn: c.signedIn ? "Yes" : "No", assignments: c.activeAssignments, openVisits: c.openVisits }))}
        columns={[["Caregiver", "caregiver"], ["Code", "code"], ["Work status", "status"], ["Requirements met", "met"], ["Requirements total", "total"], ["Signed in to the app", "signedIn"], ["Active assignments", "assignments"], ["Visits in progress", "openVisits"]]} /> : null}
      {caregivers.isLoading ? <p className="text-sm text-slate-500">Loading…</p> : null}
      {caregivers.isError ? <p role="alert" className="text-sm text-red-700">{(caregivers.error as Error).message}</p> : null}
      {caregivers.data && shown.length === 0 ? <p className="text-sm text-slate-600">No caregivers match.</p> : null}
      {shown.length > 0 ? (
        <div className="rounded-lg border border-slate-200 bg-og-card">
          <table className="w-full text-left text-sm" aria-label="Caregivers">
            <thead>
              <tr className={`border-b border-slate-200 text-xs uppercase tracking-wide text-slate-600 ${PHONE_ROW}`}>
                <th scope="col" className="w-10 px-3 py-1 text-right font-semibold">No.</th>
                <SortTh sort={cgSort} column="caregiver" className="px-3 py-0.5">Caregiver</SortTh>
                <SortTh sort={cgSort} column="status" className="px-3 py-0.5">Status</SortTh>
                {peopleReady ? <th scope="col" className="px-3 py-1 font-semibold max-sm:hidden">Offices</th> : null}
              </tr>
            </thead>
            <tbody>
              {sortedCaregivers.map((c, i) => (
                <tr key={c.caregiverRecordId} className={`border-b border-slate-100 last:border-0 ${PHONE_ROW}`}>
                  <td className="w-10 px-3 py-1 text-right align-middle tabular-nums text-slate-600" data-testid="row-no">{i + 1}</td>
                  <th scope="row" className="px-3 py-1 font-normal">
                    <Link to={`/care-team/${c.caregiverRecordId}`} className="inline-flex min-h-[44px] flex-wrap items-baseline gap-x-3 gap-y-0 py-0.5 md:min-h-[30px]">
                      {peopleReady ? <ColorSwatch color={facets.caregiverColor.get(c.caregiverRecordId)} /> : null}
                      <span className="font-semibold text-slate-950 underline">{caregiverName(c)}</span>
                      <span className={`text-xs font-normal ${c.hasSignIn ? "text-slate-700" : "text-amber-900"}`}>
                        {signInLabel(c)} · {c.activeAssignments} active assignment{c.activeAssignments === 1 ? "" : "s"}{c.openVisits > 0 ? ` · ${c.openVisits} visit in progress` : ""}
                      </span>
                      {!c.hasSignIn && overridden.has(c.caregiverRecordId) ? <OverrideBadge /> : null}
                    </Link>
                  </th>
                  <td className="px-3 py-1 align-middle">
                    {c.workStatus === "inactive" ? <span className={`inline-block whitespace-nowrap rounded-full px-2 py-0.5 text-xs font-semibold ${EMPLOYMENT_BADGE[employmentOf(c)]}`}>{EMPLOYMENT_LABEL[employmentOf(c)]}</span>
                      : <span className={`inline-block whitespace-nowrap rounded-full px-2 py-0.5 text-xs font-semibold ${WORK_STATUS_BADGE[c.workStatus]}`}>{WORK_STATUS_LABEL[c.workStatus]}</span>}
                    {c.onHold && (c.workStatus === "approved" || c.workStatus === "active") ? <span className="ml-2 inline-block whitespace-nowrap rounded-full bg-red-100 px-2 py-0.5 text-xs font-semibold text-red-800">On hold</span> : null}
                    {employment.data?.get(c.caregiverRecordId)?.pendingStatus ? <span className="ml-2 text-xs text-amber-900">{EMPLOYMENT_LABEL[employment.data.get(c.caregiverRecordId)!.pendingStatus!]} scheduled</span> : null}
                    {c.workStatus === "not_ready" && c.readinessTotal ? <span className="ml-2 text-xs text-slate-700">{c.readinessMet ?? 0} of {c.readinessTotal} done</span> : null}
                    {!c.signedIn && c.workStatus !== "inactive" ? <SendSignInLink caregiverRecordId={c.caregiverRecordId} hasContact={!!c.hasContact} canManage={canManage} lastSentAt={c.invitationLastSentAt ?? null} /> : null}
                  </td>
                  {peopleReady ? <td className="px-3 py-1 align-middle text-slate-800 max-sm:col-start-2 max-sm:col-span-2 max-sm:pt-0"><OfficeNames ids={facets.caregiverOffices.get(c.caregiverRecordId)} offices={offices} />{(facets.caregiverCounties.get(c.caregiverRecordId) ?? []).length > 0 ? <span className="block text-xs text-slate-600">{(facets.caregiverCounties.get(c.caregiverRecordId) ?? []).join(", ")}</span> : null}</td> : null}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : null}
      {/* Status first, then the list, then the control rows: readiness and availability requests are collapsed one-line summaries below the list. */}
      <div id="readiness-setup"><ReadinessCard /></div>
      <AvailabilityReview />
    </div>
  );
}

/** One caregiver record (0023). */
const HIRE_LABEL = { direct_hire: "Direct Hire", eor: "EOR (employer of record)" } as const;

/** Deactivate is the one manual status. Re-approval (Approve for work) reactivates. Ends assignments and suspends sign-in; refused during a visit. */
/** Documents are uploaded and reviewed on the Documents page. This is a plain file list: no review or status labels. */
function CaregiverFiles({ caregiverRecordId }: { caregiverRecordId: string }) {
  const api = useAwsApi();
  const { activeOrganizationId, hasPermission } = useOrganization();
  const docs = useQuery({
    queryKey: ["aws-documents", activeOrganizationId],
    queryFn: async () => (await api.get<{ documents: StaffDocument[] }>("/v1/documents", { organizationId: activeOrganizationId })).documents,
    enabled: !!activeOrganizationId && hasPermission("documents.read"),
  });
  if (!hasPermission("documents.read")) return null;
  const mine = (docs.data ?? []).filter((d) => d.caregiverRecordId === caregiverRecordId && d.latestVersionId);
  return (
    <SummarySection title="Documents" help="Documents for this caregiver and their review status." summary={docs.data ? `${mine.length} file${mine.length === 1 ? "" : "s"}` : undefined}>
      {docs.isLoading ? <p className="text-sm text-slate-500">Loading…</p> : null}
      {docs.isError ? <p role="alert" className="text-sm text-red-700">{message(docs.error, "Documents could not be loaded.")}</p> : null}
      {docs.data && mine.length === 0 ? <p className="text-sm text-slate-700">No files uploaded.</p> : null}
      <ul className="divide-y divide-slate-100">
        {mine.map((d) => <li key={d.documentId} className="py-1 text-sm text-slate-900">{d.documentTypeName}<span className="text-slate-600"> · version {d.latestVersionNumber}{d.latestUploadedAt ? `, uploaded ${formatDateTime(d.latestUploadedAt)}` : ""}</span></li>)}
      </ul>
      <p className="mt-1 text-sm"><Link to="/documents" className="inline-flex min-h-[44px] items-center font-semibold text-slate-900 underline md:min-h-[28px]">Open the Documents page</Link></p>
    </SummarySection>
  );
}

/** Initials in the caregiver's identification color (named for assistive technology), or neutral when none is chosen. */
function CaregiverAvatar({ c }: { c: Caregiver }) {
  const { available } = useOffices();
  const facets = usePeopleFacets(available);
  const color = facets.ready ? caregiverColor(facets.caregiverColor.get(c.caregiverRecordId)) : null;
  const dark = color && ["yellow", "orange", "green", "teal"].includes(color.key);
  return (
    <span {...(color ? { role: "img", "aria-label": `Caregiver Color: ${color.label}`, title: `Caregiver Color: ${color.label}`, "data-testid": "caregiver-swatch", "data-color": color.key } : { "aria-hidden": true })}
      className={`grid h-12 w-12 flex-none place-items-center rounded-full text-base font-bold ${color ? (dark ? "text-slate-950" : "text-white") : "bg-og-side text-og-accent"}`} style={color ? { backgroundColor: color.fill } : undefined}>
      {`${c.firstName.charAt(0)}${c.lastName.charAt(0)}`.toUpperCase()}
    </span>
  );
}

/** Profile header shared by every tab (mockup C1): name, employment status, hire type, offices and the four figures, each opening its tab. */
function ProfileHeader({ c, onOpen }: { c: Caregiver; onOpen: (tab: ProfileTabId) => void }) {
  const { hasPermission } = useOrganization();
  const canRead = hasPermission("caregivers.manage") || hasPermission("caregivers.compliance.manage") || hasPermission("readiness.read");
  const { readiness, reasons } = useSchedulingHold(c.caregiverRecordId, canRead);
  const assignments = useAssignments({ caregiverRecordId: c.caregiverRecordId });
  const approvals = useServiceApprovals(c.caregiverRecordId);
  const employment = useEmploymentSummaries();
  const overrides = useSigninOverrides();
  const { offices, available } = useOffices();
  const facets = usePeopleFacets(available);
  const officeIds = available && facets.ready ? facets.caregiverOffices.get(c.caregiverRecordId) ?? [] : [];
  const officeNames = officeIds.length > 1 ? officeIds.map((id) => offices.find((o) => o.officeId === id)?.name ?? "Office").join(", ") : null;
  const candidate = (PIPELINE_STAGES as readonly string[]).includes(c.status);
  const status: EmploymentStatus = employment.data?.get(c.caregiverRecordId)?.employmentStatus ?? (c.workStatus === "inactive" ? "inactive" : "active");
  const figures: { label: string; value: string | number; tab: ProfileTabId; bad?: boolean }[] = [];
  if (assignments.data) figures.push({ label: "Assigned clients", value: new Set(assignments.data.filter((a) => a.state === "current").map((a) => a.clientId)).size, tab: "assignments" });
  if (hasPermission("caregiver_services.read") && approvals.data) figures.push({ label: "Approved services", value: new Set(approvals.data.filter((a) => a.state === "approved").map((a) => a.serviceId)).size, tab: "readiness" });
  if (canRead && readiness.data) {
    figures.push({ label: "Needs attention", value: readiness.data.items.filter((i) => i.state !== "met").length, tab: "readiness" });
    figures.push({ label: "Compliance hold", value: reasons.length > 0 ? "On hold" : "No hold", tab: "readiness", bad: reasons.length > 0 });
  }
  return (
    <header className="flex flex-wrap items-center gap-x-3.5 gap-y-3">
      <div className="flex min-w-0 items-center gap-3.5">
        <CaregiverAvatar c={c} />
        <div className="min-w-0">
          <Link to="/care-team" className="inline-flex min-h-[44px] items-center text-[13px] font-semibold text-og-accent underline md:min-h-0">Caregivers</Link>
          <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1">
            <h1 className="text-[22px] font-bold leading-tight tracking-tight text-og-ink">{caregiverName(c)}</h1><InfoTip label="About this caregiver page">Profile, readiness, assignments, availability and documents for one caregiver.</InfoTip>
            <span className={`inline-block whitespace-nowrap rounded-full px-2.5 py-0.5 text-xs font-semibold ${candidate ? "bg-amber-100 text-amber-900" : EMPLOYMENT_BADGE[status]}`}>{candidate ? CAREGIVER_STATUS_LABEL[c.status] : status === "active" ? "Active employee" : EMPLOYMENT_LABEL[status]}</span>
            {!c.hasSignIn && (overrides.data ?? []).some((o) => o.caregiverRecordId === c.caregiverRecordId) ? <OverrideBadge /> : null}
          </div>
          <p className="text-[13px] text-og-sub">{c.hireType ? HIRE_LABEL[c.hireType] : "Hire type not recorded"}{officeNames ? ` · ${officeNames}` : ""}</p>
        </div>
      </div>
      {figures.length > 0 ? (
        <div className="ml-auto flex max-[900px]:ml-0 max-[900px]:grid max-[900px]:w-full max-[900px]:grid-cols-2 max-[900px]:gap-y-2.5">
          {figures.map((f) => (
            <button key={f.label} type="button" onClick={() => onOpen(f.tab)} className="group flex min-h-[44px] flex-col justify-center border-l border-og-line px-5 py-0.5 text-left last:pr-0 max-[900px]:px-3 max-[900px]:odd:border-l-0 max-[900px]:odd:pl-0">
              <span className="text-[13px] text-og-sub">{f.label}</span>
              <b className={`text-base leading-snug group-hover:underline ${f.bad ? "text-red-800" : "text-og-ink"}`}>{f.value}</b>
            </button>
          ))}
        </div>
      ) : null}
    </header>
  );
}

/** Tabs of the caregiver profile (CG redesign). Each row shows the saved value; the editor opens only on Edit or Manage. */
const PROFILE_TABS = [
  { id: "overview", label: "Overview" },
  { id: "readiness", label: "Readiness" },
  { id: "assignments", label: "Assignments & availability" },
  { id: "documents", label: "Documents" },
] as const;
type ProfileTabId = (typeof PROFILE_TABS)[number]["id"];
const isProfileTab = (v: string | null): v is ProfileTabId => PROFILE_TABS.some((t) => t.id === v);

const muted = (t: string) => <span className="font-medium text-og-sub">{t}</span>;
const SUMMARY_AS_LINK = "[&_summary]:font-semibold [&_summary]:text-og-accent [&_summary]:underline [&_summary]:underline-offset-[3px]";

/**
 * Overview (mockups C1 and C2): saved values in three columns; Edit profile turns the ordinary fields into one form with one Save changes.
 * Sign-in, employment status and primary office each open their own step from one link.
 */
function OverviewTab({ c, canManage, onManageSignIn }: { c: Caregiver; canManage: boolean; onManageSignIn: () => void }) {
  const { hasPermission, activeOrganizationId } = useOrganization();
  const refreshCareTeam = useRefreshCareTeam();
  const api = useAwsApi();
  const readiness = useCaregiverReadiness(c.caregiverRecordId, canManage || hasPermission("readiness.read"));
  const { offices, available } = useOffices();
  const facets = usePeopleFacets(available);
  const roster = useQuery({
    queryKey: ["aws-staff", activeOrganizationId],
    queryFn: () => api.get<{ staff: { caregiverRecordId: string | null; contactEmail: string | null }[] }>("/v1/staff", { organizationId: activeOrganizationId }),
    enabled: !!activeOrganizationId && hasPermission("staff.read"),
  });
  const admin = useSigninSummary(c.caregiverRecordId, canManage);
  const summary = admin.status === "ready" ? admin.summary : null;
  const contact = summary ? summary.contactEmail : roster.data?.staff.find((row) => row.caregiverRecordId === c.caregiverRecordId)?.contactEmail ?? null;
  const signInEmail = summary ? summary.signinEmail : c.invitationEmail ?? null;
  const differs = !!contact && !!signInEmail && contact.trim().toLowerCase() !== signInEmail.trim().toLowerCase();
  const signInState = summary ? summary.signinState : c.hasSignIn && c.signInStatus === "active" ? (c.invitedAt && !c.firstSignedInAt ? "pending" : "active") : "other";
  const hire = readiness.data?.hireDate ?? null;
  const counties = facets.ready ? facets.caregiverCounties.get(c.caregiverRecordId) ?? [] : null;
  const officeIds = available && facets.ready ? facets.caregiverOffices.get(c.caregiverRecordId) ?? [] : null;
  const officeName = (id: string) => { const o = offices.find((x) => x.officeId === id); return o ? `${o.name}${o.isActive ? "" : " (retired)"}` : "Office"; };
  const canLocate = hasPermission("matching.manage");
  const location = useMatchingLocation(`/v1/caregivers/${c.caregiverRecordId}/zip`, canLocate);
  const travel = useTravelPreference(c.caregiverRecordId, canManage || hasPermission("visits.manage"));
  const coverage = travel?.coverage ?? "approved_areas";
  const [editing, setEditing] = useState(false);
  const [signIn, setSignIn] = useState(false);
  const [office, setOffice] = useState(false);
  const [locationOpen, setLocationOpen] = useState(false);   // Home location reads as text until Change is chosen (mockup C2)
  const edit = useProfileEdit(c.caregiverRecordId, {
    first: c.firstName, last: c.lastName, preferred: c.preferredName ?? "", email: contact ?? "", hireDate: hire ?? "", hireType: c.hireType ?? "", mode: c.schedulingMode ?? "fixed",
    officeIds, zip: location.data?.zip ?? "", city: location.data?.city ?? "", counties, travel,
  }, editing);
  const distance = useQuery({
    queryKey: ["location-data", activeOrganizationId],
    queryFn: async () => (await api.get<{ status: { distanceDataLoaded: boolean } }>("/v1/location-data", { organizationId: activeOrganizationId })).status,
    enabled: editing && canLocate && !!activeOrganizationId,
  });
  const start = () => { edit.reset(); setLocationOpen(false); setEditing(true); };
  const cancel = () => confirmLeave(() => { edit.reset(); setEditing(false); });
  const save = async () => { if (await edit.save()) setEditing(false); };
  const off = edit.busy;
  const text = (label: string, value: string, key: "first" | "last" | "preferred") => (
    <input aria-label={label} value={value} maxLength={80} autoComplete="off" disabled={off} onChange={(e) => edit.set({ [key]: e.target.value })} className={editInput} />
  );
  const column = "min-w-0 border-og-line px-[18px] pb-[18px] pt-4 max-[900px]:p-3.5";
  const columnTitle = "mb-1.5 text-[13px] font-bold text-og-accent";
  const hint = "w-full text-xs font-normal text-og-sub";
  return (
    <section aria-label="Profile details" className={cardClass}>
      <LeaveGuard />
      <div className="flex min-h-[58px] flex-wrap items-center gap-x-3 gap-y-2 border-b border-og-line px-[18px] py-2.5 max-[900px]:px-3.5">
        <h2 className="text-[15px] font-bold">{editing ? "Edit profile" : "Profile details"}</h2><InfoTip label={`About ${editing ? "Edit profile" : "Profile details"}`}>The caregiver&apos;s name, contact, employment, offices and travel details.</InfoTip>
        <div className="min-w-0 flex-[1_1_60px] text-[13px]">
          {editing && edit.busy ? <p role="status" className="text-og-sub">Saving…</p> : null}
          {editing && edit.error ? <p role="alert" className="text-red-700">{edit.error}</p> : null}
          <UnsavedNote show={edit.dirty && !edit.busy && !edit.error} />
          {!editing && edit.done ? <p role="status" className="text-emerald-800">Changes saved</p> : null}
        </div>
        {!canManage ? null : editing ? (
          <>
            <button type="button" className={`${rowButton} md:min-h-[38px]`} disabled={off} onClick={cancel}>Cancel</button>
            <Button type="button" className="min-h-[38px] disabled:opacity-50 max-md:min-h-[44px]" disabled={off || !edit.dirty || edit.lookingUp} onClick={() => void save()}>{off ? "Saving…" : edit.error && edit.dirty ? "Try again" : "Save changes"}</Button>
          </>
        ) : <Button type="button" className="max-md:min-h-[44px]" aria-expanded={false} onClick={start}>Edit profile</Button>}
      </div>
      <div className={`grid divide-og-line max-[900px]:grid-cols-1 max-[900px]:divide-y ${canManage ? "min-[901px]:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_minmax(0,1.2fr)] min-[901px]:divide-x" : ""}`}>
        {canManage ? (
          <div className={column}>
            <div className="flex items-center gap-1.5"><h3 className={columnTitle}>Contact and access</h3><InfoTip label="About Contact and access">Contact details and the app sign-in.</InfoTip></div>
            {editing ? (
              <div data-testid="row-name">
                <Field label="First name">{text("First name", edit.first, "first")}</Field>
                <Field label="Last name">{text("Last name", edit.last, "last")}</Field>
                <Field label="Preferred name">{text("Preferred name (optional)", edit.preferred, "preferred")}<InfoTip label="About preferred name" title="Preferred name">Optional. Past visits keep the name they were recorded with.</InfoTip></Field>
              </div>
            ) : <Field label="Name" testId="row-name">{caregiverName(c)}</Field>}
            <Field label="Contact email" testId="row-contact-email">
              {editing ? (
                <>
                  <input type="email" aria-label={summary ? "Contact email" : "Caregiver contact email"} value={edit.email} maxLength={254} autoComplete="off" placeholder="Enter the caregiver's email" disabled={off}
                    onChange={(e) => edit.set({ email: e.target.value })} className={editInput} />
                  {summary ? <ContactEmailNotes caregiverRecordId={c.caregiverRecordId} summary={summary} onCleared={() => edit.set({ email: undefined })} />
                    : <span className={`${hint} flex items-center gap-1.5`}>{!hasPermission("staff.read") ? "Your role cannot view the saved contact. " : roster.isError ? "Saved contact could not be loaded. " : ""}<InfoTip label="About the contact email">Saving a contact address does not update an existing sign-in email.</InfoTip></span>}
                </>
              ) : summary ? contact ?? muted("Not recorded")
                : !hasPermission("staff.read") ? muted("Your role cannot view the saved contact.") : roster.isError ? <span role="alert" className="text-red-700">Saved contact could not be loaded.</span> : roster.isLoading ? "Loading…" : contact ?? muted("Not recorded")}
            </Field>
            <div data-testid="row-app-signin">
              <Field label="Sign-in email">
                {signInEmail ?? muted(summary ? (summary.signinState === "none" ? "No sign-in yet" : summary.signinState === "removed" ? "App access removed" : "Address held by the sign-in service") : c.hasSignIn ? "Address held by the sign-in service" : "No sign-in yet")}
                {differs ? <span className="flex items-center gap-1.5 text-xs font-medium text-amber-900" data-testid="signin-differs">Different from the contact email<InfoTip label="About the two addresses">{summary ? "Shift alerts go to the contact email; the sign-in stays as it is." : "Open-shift alerts go to the contact email; the sign-in stays as it is."}</InfoTip></span> : null}
              </Field>
              <Field label="App access" panel={signIn && summary ? <SigninManager caregiverRecordId={c.caregiverRecordId} summary={summary} onSendInvitation={onManageSignIn} /> : null}>
                <StatusChip tone={signInState === "active" ? "ok" : signInState === "pending" ? "warn" : "neutral"}>
                  {signInState === "active" ? <><span aria-hidden="true">✓ </span>Signed in</> : signInState === "pending" ? "Invited, not signed in yet" : summary ? (signInState === "removed" ? "App access removed" : "No sign-in") : signInLabel(c)}
                </StatusChip>
                {admin.status === "loading" ? null : <button type="button" className={linkButton} {...(summary ? { "aria-expanded": signIn } : {})} onClick={() => (summary ? setSignIn((v) => !v) : onManageSignIn())}>Manage sign-in</button>}
              </Field>
            </div>
          </div>
        ) : null}
        {canManage ? (
          <div className={column}>
            <div className="flex items-center gap-1.5"><h3 className={columnTitle}>Employment</h3><InfoTip label="About Employment">Employment status and dates.</InfoTip></div>
            <FieldRows names={{ "Employment status": "Status", "Manage employment status": "Change status" }}>
              <EmploymentStatusRow caregiverRecordId={c.caregiverRecordId} onChanged={refreshCareTeam} />
            </FieldRows>
            <Field label="Hire date" testId="row-hire-date">
              {editing ? <input type="date" aria-label="Hire date" value={edit.hireDate} disabled={off || readiness.isLoading} onChange={(e) => edit.set({ hireDate: e.target.value })} className={editInput} />
                : hire ? formatDateOnlyLabel(hire) : muted("Not recorded")}
            </Field>
            {editing && edit.hireDate !== (hire ?? "") ? (
              <Field label="Reason for hire date"><input aria-label="Reason" value={edit.reason} maxLength={500} disabled={off} onChange={(e) => edit.set({ reason: e.target.value })} className={editInput} /></Field>
            ) : null}
            <Field label="Hire type" testId="row-hire-type">
              {editing ? (
                <select aria-label="Hire type" value={edit.hireType} disabled={off} onChange={(e) => edit.set({ hireType: e.target.value })} className={editInput}>
                  <option value="">Not recorded</option><option value="direct_hire">{HIRE_LABEL.direct_hire}</option><option value="eor">{HIRE_LABEL.eor}</option>
                </select>
              ) : c.hireType ? HIRE_LABEL[c.hireType] : muted("Not recorded")}
            </Field>
            <Field label="Scheduling type" testId="row-scheduling-type">
              {editing ? (
                <>
                  <select aria-label="Scheduling type" value={edit.mode} disabled={off} onChange={(e) => edit.set({ mode: e.target.value })} className={editInput}>
                    <option value="fixed">Fixed</option><option value="flexible">Flexible</option>
                  </select>
                  <InfoTip label="About scheduling type" title="Scheduling type">Fixed works scheduled shifts; Flexible works authorized visits without a scheduled shift.</InfoTip>
                </>
              ) : c.schedulingMode === "flexible" ? "Flexible" : "Fixed"}
            </Field>
          </div>
        ) : null}
        <div className={column}>
          <div className="flex items-center gap-1.5"><h3 className={columnTitle}>Offices and travel</h3><InfoTip label="About Offices and travel">The caregiver&apos;s offices and where they are willing to travel.</InfoTip></div>
          <div data-testid="row-offices">
            <Field label="Primary office" panel={office ? <OfficeAssignmentsControl kind="caregiver" subjectId={c.caregiverRecordId} /> : null}>
              {officeIds === null ? muted("Not available yet") : officeIds[0] ? officeName(officeIds[0]) : muted("Unassigned")}
              {canManage && officeIds !== null ? <button type="button" className={linkButton} aria-expanded={office} onClick={() => setOffice((v) => !v)}>{office ? "Close" : "Change office"}</button> : null}
            </Field>
            <Field label="Additional offices">
              {officeIds === null ? muted("Not available yet") : editing ? (officeIds.length === 0 ? muted("Choose a primary office first") : (
                <ChipPicker label="Additional offices" search="Search offices to add" disabled={off} removeLabel={(n) => `Remove ${n}`}
                  chosen={edit.secondary.map((id) => ({ id, name: officeName(id) }))}
                  options={offices.filter((o) => o.isActive && o.officeId !== officeIds[0] && !edit.secondary.includes(o.officeId)).map((o) => ({ id: o.officeId, name: o.name }))}
                  onAdd={(id) => edit.set({ officesAdded: [...(edit.draft.officesAdded ?? []), id], officesRemoved: (edit.draft.officesRemoved ?? []).filter((x) => x !== id) })}
                  onRemove={(id) => edit.set({ officesRemoved: [...(edit.draft.officesRemoved ?? []), id], officesAdded: (edit.draft.officesAdded ?? []).filter((x) => x !== id) })} />
              )) : officeIds.length > 1 ? officeIds.slice(1).map(officeName).join(", ") : muted("None")}
            </Field>
          </div>
          {canLocate ? (
            <Field label="Home location" testId="row-location">
              {location.isError ? <span role="alert" className="text-red-700">Could not load.</span> : !location.data ? "Loading…" : editing && (locationOpen || edit.draft.zip !== undefined || edit.draft.city !== undefined) ? (
                <>
                  <input aria-label="ZIP code" placeholder="ZIP code" inputMode="numeric" autoComplete="off" maxLength={5} value={edit.zip} disabled={off} onChange={(e) => edit.set({ zip: e.target.value, city: undefined })} className={editInput} />
                  <input aria-label="City (optional)" placeholder="City (optional)" list="profile-cities" maxLength={100} value={edit.city} disabled={off} onChange={(e) => edit.set({ city: e.target.value })} className={editInput} />
                  <datalist id="profile-cities">{edit.cities.map((name) => <option key={name} value={name} />)}</datalist>
                  {edit.cityLookup ? <span role="status" className={hint}>{edit.cityLookup}</span> : null}
                  <InfoTip label="About distance" title="Distance">{distance.data ? distance.data.distanceDataLoaded ? "Approx. distance uses ZIP centres and is not a travel limit." : "Approx. distance unavailable. No distance dataset is loaded; a ZIP alone does not provide distance." : "Distance data has not been verified."}</InfoTip>
                </>
              ) : (
                <>
                  {location.data.zip ? [location.data.city, location.data.zip].filter(Boolean).join(" · ") : muted("Not provided")}
                  {editing ? <button type="button" className={linkButton} disabled={off} aria-label="Change home location" onClick={() => setLocationOpen(true)}>Change</button> : null}
                </>
              )}
            </Field>
          ) : null}
          <Field label="Travel radius" testId="row-travel-radius">
            {!travel ? muted("Not available yet") : editing ? (
              <input type="number" min={0} max={200} inputMode="numeric" aria-label="Travel radius (miles)" value={edit.radius} placeholder={`${travel.agencyDefaultRadiusMiles}`} disabled={off} onChange={(e) => edit.set({ radius: e.target.value })} className={editInput} />
            ) : travel.radiusMiles !== null ? `${travel.radiusMiles} miles` : <>{travel.agencyDefaultRadiusMiles} miles <span className="text-xs font-medium text-og-sub">Agency starting value</span></>}
          </Field>
          <Field label="Preferred counties" testId="row-counties">
            {counties === null ? muted("Not available yet") : editing ? (
              <ChipPicker label="Service Counties" search="Search counties to add" disabled={off} removeLabel={(n) => `Remove ${n} County`}
                chosen={edit.counties.map((n) => ({ id: n, name: n }))} options={CA_COUNTIES.filter((n) => !edit.counties.includes(n)).map((n) => ({ id: n, name: n }))}
                onAdd={(n) => edit.set({ countiesAdded: [...(edit.draft.countiesAdded ?? []), n], countiesRemoved: (edit.draft.countiesRemoved ?? []).filter((x) => x !== n) })}
                onRemove={(n) => edit.set({ countiesRemoved: [...(edit.draft.countiesRemoved ?? []), n], countiesAdded: (edit.draft.countiesAdded ?? []).filter((x) => x !== n) })} />
            ) : counties.length ? counties.join(", ") : muted("None chosen")}
          </Field>
          <Field label="Travel coverage" testId="row-travel-coverage">
            {!travel ? muted("Not available yet") : editing ? (
              <>
                <select aria-label="Travel coverage" value={edit.coverage} disabled={off} onChange={(e) => edit.set({ coverage: e.target.value })} className={editInput}>
                  {Object.entries(COVERAGE_LABEL).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
                </select>
                  <InfoTip label="About travel preferences" title="Travel radius and coverage">Blank radius uses the agency starting value, {travel.agencyDefaultRadiusMiles} miles. These are preferences: they do not block or assign shifts.</InfoTip>
              </>
            ) : COVERAGE_LABEL[coverage]}
            {!editing && travel && coverage === "preferred_counties" && counties?.length === 0 ? <span className="text-xs font-medium text-amber-900">No county chosen yet</span> : null}
          </Field>
          {available ? <div className={SUMMARY_AS_LINK} data-testid="row-assignment-history"><AssignmentHistory kind="caregiver" subjectId={c.caregiverRecordId} /></div> : null}
        </div>
      </div>
    </section>
  );
}
const formatDateOnlyLabel = (d: string) => reportDate(d);   // "Nov 23, 2026", as the approved profile mockups show it

function ReadinessTab({ c, canManage }: { c: Caregiver; canManage: boolean }) {
  const { hasPermission } = useOrganization();
  return (
    <div className="space-y-3">
      <ReadinessChecklist caregiverRecordId={c.caregiverRecordId} canManage={canManage} hasContact={!!c.hasContact} />
      {hasPermission("caregiver_services.read") ? <CaregiverServices caregiverRecordId={c.caregiverRecordId} /> : null}
    </div>
  );
}

function AssignmentsTab({ c, canManage }: { c: Caregiver; canManage: boolean }) {
  const { available } = useOffices();
  const facets = usePeopleFacets(available);
  const colorKey = facets.ready ? facets.caregiverColor.get(c.caregiverRecordId) ?? null : null;
  return (
    <div className="space-y-3">
      <AssignmentsCard caregiverRecordId={c.caregiverRecordId} />
      <CaregiverReadiness caregiverRecordId={c.caregiverRecordId} employmentStatus={c.status} />
      {canManage && available ? (
        <ProfileBlock title="Scheduling preferences">
          <EditableRow testId="row-schedule-color" label="Schedule color" canEdit
            value={colorKey ? <span className="inline-flex items-center gap-2"><ColorSwatch color={colorKey} />Chosen</span> : <span className="text-slate-600">Optional. None chosen.</span>}>
            <CaregiverColorControl caregiverRecordId={c.caregiverRecordId} />
          </EditableRow>
        </ProfileBlock>
      ) : null}
    </div>
  );
}

function DocumentsTab({ c }: { c: Caregiver }) {
  const api = useAwsApi();
  const { activeOrganizationId, hasPermission } = useOrganization();
  const canSee = hasPermission("documents.read") || hasPermission("readiness.read") || hasPermission("caregivers.manage");
  const q = useQuery({
    queryKey: ["document-readiness", activeOrganizationId, c.caregiverRecordId],
    queryFn: async () => (await api.get<{ readiness: { requirements: { requirement: "cpr" | "tb"; status: string; validUntil: string | null }[] } }>("/v1/document-readiness", { organizationId: activeOrganizationId, caregiverRecordId: c.caregiverRecordId })).readiness.requirements,
    enabled: !!activeOrganizationId && canSee,
  });
  const ready = useCaregiverReadiness(c.caregiverRecordId, canSee);
  const due = (req: "cpr" | "tb") => ready.data?.items.find((i) => i.requirement === req)?.dueDate ?? null;
  if (!canSee) return <p className="text-sm text-slate-600">Your role cannot view documents.</p>;
  return (
    <div className="space-y-3">
      <ProfileBlock title="Required documents">
        {q.isLoading ? <li className="px-3 py-2 text-sm text-slate-500">Loading…</li> : null}
        {q.isError ? <li role="alert" className="px-3 py-2 text-sm text-red-700">Document status could not be loaded.</li> : null}
        {(q.data ?? []).map((r) => {
          const s = documentStatusLabel(r.status, r.requirement);
          const tone: Tone = s.ok ? "ok" : s.label === "Setup incomplete" ? "warn" : s.label === "Needs review" ? "warn" : s.label === "Expired" || s.label === "Unverified" ? "bad" : "neutral";
          const item = ready.data?.items.find((i) => i.requirement === r.requirement);
          // The same words as the Readiness tab, from the same server item, once it has loaded.
          const label = s.label === "Setup incomplete" ? "Document type not set up" : item ? chipFor(item).label : s.label === "Needs review" ? "Needs verification" : s.label === "Missing" || s.label === "Not provided" ? "Not uploaded" : s.label;
          const date = r.validUntil && s.ok ? `Valid through ${formatDateOnlyLabel(r.validUntil)}` : due(r.requirement) ? `Due ${formatDateOnlyLabel(due(r.requirement)!)}` : "";
          return <ProfileRow key={r.requirement} testId={`doc-${r.requirement}`} label={r.requirement === "cpr" ? "CPR certificate" : "TB clearance"} status={<StatusChip tone={tone}>{label}</StatusChip>}
            value={date || <span className="text-slate-600">{s.detail ?? ""}</span>}
            action={hasPermission("documents.read") ? <Link to="/documents" className={rowButton}>Open documents</Link> : null} />;
        })}
      </ProfileBlock>
      <CaregiverFiles caregiverRecordId={c.caregiverRecordId} />
    </div>
  );
}

export function CaregiverDetailPage() {
  const { caregiverRecordId } = useParams<{ caregiverRecordId: string }>();
  const { hasPermission } = useOrganization();
  const caregivers = useCaregivers();
  const [params, setParams] = useSearchParams();
  const rawTab = params.get("tab");
  const tab: ProfileTabId = isProfileTab(rawTab) ? rawTab : "overview";
  const setTab = (id: string) => { const next = new URLSearchParams(params); next.set("tab", id); setParams(next, { replace: true }); };
  if (!hasPermission("caregivers.manage") && !hasPermission("caregivers.read") && !hasPermission("visits.manage")) return <p className="text-sm text-slate-600">You do not have access to the Care Team.</p>;
  if (caregivers.isLoading) return <p className="text-sm text-slate-500">Loading…</p>;
  if (caregivers.isError) return <p role="alert" className="text-sm text-red-700">{(caregivers.error as Error).message}</p>;
  const c = caregivers.data?.find((x) => x.caregiverRecordId === caregiverRecordId);
  if (!c) return <p className="text-sm text-slate-600">Caregiver not found. <Link to="/care-team" className="underline">Back to the Care Team</Link></p>;
  const canManage = hasPermission("caregivers.manage");
  return (
    <div className="w-full space-y-3.5">
      <ProfileHeader c={c} onOpen={setTab} />
      <ProfileTabs tabs={PROFILE_TABS} active={tab} onChange={setTab} />
      <div role="tabpanel" id={`panel-${tab}`} aria-labelledby={`tab-${tab}`} className="max-md:[&_button]:min-h-[44px]">   {/* phone: every button in the profile is at least 44 px tall */}
        {tab === "overview" ? <OverviewTab key={c.caregiverRecordId} c={c} canManage={canManage} onManageSignIn={() => setTab("readiness")} /> : null}
        {tab === "readiness" ? <ReadinessTab c={c} canManage={canManage} /> : null}
        {tab === "assignments" ? <AssignmentsTab c={c} canManage={canManage} /> : null}
        {tab === "documents" ? <DocumentsTab c={c} /> : null}
      </div>
    </div>
  );
}
