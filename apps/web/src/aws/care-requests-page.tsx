import { LongShiftNotice } from "./long-shift-notice";
import { LONG_SHIFT_MINUTES } from "./shift-length";
import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Button, Card } from "@carelik/ui";
import type { AwsApiClient } from "@/lib/aws-api";
import { useOrganization } from "@/providers/organization-provider";
import { formatDateTime } from "@/lib/service-verification";
import { MatchingPanel } from "./readiness/matching-panel";
import { Hint } from "./hint";
import { SummarySection } from "./ui/summary-section";
import { clientLabel } from "./name-label";
import { ApiRequestError } from "@/lib/aws-api";
import { SortButton, SortTh } from "./ui/sort-th";
import { useSortedRows } from "./ui/table-sort";
import { InfoTip } from "./ui/info-tip";


type RequestRow = { requestId: string; clientCode: string; clientName?: string | null; duplicateName?: boolean; serviceCode: string; serviceName: string; startsAt: string; endsAt: string; requestedMinutes: number; status: string; shortNotice: boolean; availableCount: number; awaitingCount: number; assignedCaregiverName: string | null; officeReviewFlag?: string | null; decision?: "approved" | "rejected" | "closed" | null; decisionReason?: string | null };
type Offer = { offerId: string; caregiverRecordId: string; caregiverName: string; status: string; respondedAt: string | null };
type ClientOption = { clientId: string; clientCode: string; clientName?: string | null; duplicateName?: boolean };
type AlertStaff = { userId: string; displayName: string; selected: boolean };

type CareAlert = { notificationId: string; careRequestId?: string; eventKey: string; createdAt?: string };
type View = "unresolved" | "all" | "closed";

/** A request in one of these states needs no more action from the office: it is shown only under Closed (or All). */
const RESOLVED_STATUSES = new Set(["assigned", "filled", "closed", "client_cancelled"]);
const isResolved = (status: string) => RESOLVED_STATUSES.has(status);
/** Plain-language status for every request state, in the order a request moves through them. */
const STATUS_LABELS: Array<[string, string]> = [
  ["requested", "New request"], ["offering", "Offered to caregivers"], ["accepted_pending_assignment", "Caregiver available, needs assignment"], ["coverage_needed", "Coverage needed"],
  ["assigned", "Assigned"], ["filled", "Filled"], ["closed", "Closed"], ["client_cancelled", "Cancelled by family"],
];
/** The status filter: the plain states plus the two decisions. */
const FILTER_LABELS: Array<[string, string]> = [["requested", "New request"], ["approved", "Approved, finding coverage"], ...STATUS_LABELS.slice(1, 4), ["assigned", "Assigned"], ["filled", "Filled"], ["rejected", "Rejected"], ["closed_office", "Closed by the office"], ["closed", "Closed"], ["client_cancelled", "Cancelled by family"]];
const statusText = (status: string) => STATUS_LABELS.find(([k]) => k === status)?.[1] ?? status.replaceAll("_", " ");
/** 0138: Approve and Reject sit beside the status. "Approved" and "Rejected" are what the office sees as the status of a request that has been decided. */
const DECISION_LABELS: Array<[string, string]> = [["approved", "Approved, finding coverage"], ["rejected", "Rejected"], ["closed_office", "Closed by the office"]];
const statusKey = (r: Pick<RequestRow, "status" | "decision">) => r.decision === "rejected" ? "rejected" : r.decision === "closed" ? "closed_office" : r.decision === "approved" && r.status === "requested" ? "approved" : r.status;
const requestStatusText = (r: RequestRow) => {
  const key = statusKey(r);
  const decided = DECISION_LABELS.find(([k]) => k === key)?.[1];
  if (decided) return decided;
  return r.decision === "approved" ? `${statusText(r.status)} (approved)` : statusText(r.status);
};
/** Approve and Reject are offered only on a New request and on a request where a caregiver said they are available and nobody is assigned yet. The server enforces the same rule. */
// The request list carries a "decision" key (null until decided) ONLY on a database that has 0138; without that key the buttons are not offered, so an environment that does not have
// Approve/Reject yet never shows buttons that cannot work.
const canDecide = (r: Pick<RequestRow, "status" | "decision">) => "decision" in r && (r.status === "requested" || r.status === "accepted_pending_assignment") && r.decision !== "rejected";
/** 0159: Close request ends an UNASSIGNED request nobody can cover (an assigned one owns a shift and is cancelled through the shift). The reason is internal: the family sees only "Closed". The server enforces the same rule. */
const CLOSABLE = new Set(["requested", "offering", "accepted_pending_assignment", "coverage_needed"]);
// A request whose caregiver called out is Coverage needed but still owns its shift and reserved time (assignedCaregiverName stays): it is not closed here; the server refuses it too (0160).
const canClose = (r: Pick<RequestRow, "status" | "decision" | "assignedCaregiverName">) => "decision" in r && CLOSABLE.has(r.status) && r.decision !== "rejected" && r.decision !== "closed" && !r.assignedCaregiverName;
const ALERT_LABEL: Record<string, string> = {
  care_request_created: "New request", client_cancelled: "Client cancelled", client_cancelled_short_notice: "Client cancelled (short notice)",
  caregiver_available: "Caregiver is available", caregiver_unavailable: "Caregiver declined", assignment_confirmed: "Assignment confirmed", coverage_needed: "Coverage needed",
};
const alertLabel = (key: string) => ALERT_LABEL[key] ?? key.replaceAll("_", " ");
const when = (value: string) => formatDateTime(value);
const duration = (minutes: number) => minutes % 60 ? Math.floor(minutes / 60) + " hr " + (minutes % 60) + " min" : (minutes / 60) + " hr";

/** Why a button's action was refused, in the server's own words for business rules (for example "Not enough authorized time remains for this assignment"). A failed click must never be silent. */
function failureText(e: unknown): string {
  if (e instanceof ApiRequestError) {
    if (e.status === 404 && e.code !== "not_found") return "This is not available in this environment yet.";
    if (e.status < 500) return e.message;
  }
  return "That was not saved. Try again.";
}

export function CareRequestsPage({ api }: { api: AwsApiClient }) {
  const { activeOrganizationId, hasPermission } = useOrganization();
  const canManage = hasPermission("care_requests.manage");
  const qc = useQueryClient();
  const [selectedRequestId, setSelectedRequestIdRaw] = useState<string | null>(null);
  const setSelectedRequestId = (id: string | null) => { setSelectedRequestIdRaw(id); setLongOk(false); sendOffer.reset(); assign.reset(); };
  const [clientId, setClientId] = useState("");
  const [portalLink, setPortalLink] = useState("");
  const [offerLink, setOfferLink] = useState("");
  const [longOk, setLongOk] = useState(false);   // 0133: assigning a request longer than 12 hours needs the same one confirmation as a shift entered on the Schedule
  const [view, setView] = useState<View>("unresolved");
  const [statusFilter, setStatusFilter] = useState("");
  const [alertsOpen, setAlertsOpen] = useState(false);
  const [rejecting, setRejecting] = useState<string | null>(null);   // the request whose Reject form is open
  const [rejectReason, setRejectReason] = useState("");
  const [closing, setClosing] = useState<string | null>(null);   // 0159: the request whose Close form is open
  const [closeReason, setCloseReason] = useState("");
  const [decisionNote, setDecisionNote] = useState("");

  const requests = useQuery({
    queryKey: ["care-requests", activeOrganizationId],
    queryFn: () => api.get<{ requests: RequestRow[] }>("/v1/care-requests", { organizationId: activeOrganizationId }),
    enabled: !!activeOrganizationId,
    refetchInterval: 15_000,
  });
  const notifications = useQuery({
    queryKey: ["care-notifications", activeOrganizationId],
    queryFn: () => api.get<{ notifications: CareAlert[] }>("/v1/care-notifications", { organizationId: activeOrganizationId }),
    enabled: !!activeOrganizationId,
    refetchInterval: 15_000,
  });
  const clients = useQuery({
    queryKey: ["care-portal-clients", activeOrganizationId],
    queryFn: () => api.get<{ clients: ClientOption[] }>("/v1/care-portals/clients", { organizationId: activeOrganizationId }),
    enabled: !!activeOrganizationId,
  });
  const staff = useQuery({
    queryKey: ["care-alert-staff", activeOrganizationId],
    queryFn: () => api.get<{ staff: AlertStaff[] }>("/v1/care-alert-staff", { organizationId: activeOrganizationId }),
    enabled: !!activeOrganizationId,
  });
  const offers = useQuery({
    queryKey: ["care-offers", activeOrganizationId, selectedRequestId],
    queryFn: () => api.get<{ offers: Offer[] }>("/v1/care-requests/" + selectedRequestId + "/offers", { organizationId: activeOrganizationId }),
    enabled: !!activeOrganizationId && !!selectedRequestId,
    refetchInterval: selectedRequestId ? 10_000 : false,
  });

  // One permanent family link per client: asking again returns the same link; replace: true revokes the old one and makes a new one.
  const [portalNote, setPortalNote] = useState("");
  const createPortal = useMutation({
    mutationFn: (replace: boolean) => api.post<{ portal: { portalId: string; token: string | null; created: boolean; needsReplace: boolean } }>("/v1/care-portals", { organizationId: activeOrganizationId, clientId, replace }),
    onSuccess: ({ portal }) => {
      setPortalLink(portal.token ? window.location.origin + "/family#" + portal.token : "");
      setPortalNote(portal.needsReplace ? "This client's link was created before permanent links, so it cannot be shown again. Replace it once; after that the link can always be copied from here." : portal.created ? "Link created. Share it once; it never changes." : "This client already has a family link. It is shown below; no new link was created.");
    },
  });
  const revokePortals = useMutation({
    mutationFn: () => api.post<{ revoked: number }>("/v1/care-portals/revoke", { organizationId: activeOrganizationId, clientId }),
    onSuccess: () => { setPortalLink(""); setPortalNote(""); },
  });
  const sendOffer = useMutation({
    mutationFn: (caregiverRecordId: string) => api.post<{ offer: { offerId: string; token: string } }>("/v1/care-requests/" + selectedRequestId + "/offers", { organizationId: activeOrganizationId, caregiverRecordId }),
    onSuccess: ({ offer }) => {
      setOfferLink(window.location.origin + "/care-offer#" + offer.token);
      void qc.invalidateQueries({ queryKey: ["care-offers", activeOrganizationId, selectedRequestId] });
      void qc.invalidateQueries({ queryKey: ["care-requests", activeOrganizationId] });
    },
  });
  const assign = useMutation({
    mutationFn: (offerId: string) => api.post("/v1/care-requests/" + selectedRequestId + "/assign", { organizationId: activeOrganizationId, offerId, ...(longOk ? { confirmLongShift: true } : {}) }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ["care-offers", activeOrganizationId, selectedRequestId] });
      void qc.invalidateQueries({ queryKey: ["care-requests", activeOrganizationId] });
    },
  });
  // 0138: Approve or Reject. The server decides who may and from which statuses; repeating a decision changes nothing.
  const decide = useMutation({
    mutationFn: (v: { requestId: string; decision: "approve" | "reject" | "close"; reason?: string }) =>
      api.post<{ request: { decision: string } }>("/v1/care-requests/" + v.requestId + "/decision", { organizationId: activeOrganizationId, decision: v.decision, ...(v.reason ? { reason: v.reason } : {}) }),
    onSuccess: (_r, v) => {
      setDecisionNote(v.decision === "approve" ? "Approved. Nobody is assigned yet: find coverage, then assign a caregiver." : v.decision === "close" ? "Closed. The family sees the request as Closed; your reason stays in the office record." : "Rejected. The request is closed and the family can see your reason.");
      setRejecting(null); setRejectReason(""); setClosing(null); setCloseReason("");
      void qc.invalidateQueries({ queryKey: ["care-requests", activeOrganizationId] });
      void qc.invalidateQueries({ queryKey: ["care-offers", activeOrganizationId] });
    },
    onError: () => setDecisionNote(""),
  });
  const decideError = decide.isError
    ? decide.variables?.decision === "close" ? (decide.error instanceof ApiRequestError && (decide.error.status === 404 || decide.error.status === 422 || decide.error.code === "not_available") ? "Close request is not available in this environment yet." : failureText(decide.error))
    : decide.error instanceof ApiRequestError && decide.error.status === 404 && decide.error.code !== "not_found" ? "Approve and Reject are not available in this environment yet."   // the route is behind a release switch
      : decide.error instanceof ApiRequestError && decide.error.status === 409 ? (decide.error.code === "not_available" ? "Approve and Reject are not available in this environment yet." : "This request has changed and can no longer be approved or rejected. Reload the page.")
      : decide.error instanceof ApiRequestError && decide.error.status === 403 ? "You do not have permission to approve or reject requests."
      : decide.error instanceof Error ? decide.error.message : "That was not saved. Try again."
    : null;
  // 0109 (behind the requestCleanup switch): the caller's own alerts are marked read, all at once or one when it is opened.
  const markRead = useMutation({
    mutationFn: (ids: string[] | null) => api.post<{ marked: number }>("/v1/care-notifications/read", { organizationId: activeOrganizationId, ids }),
    onSuccess: () => void qc.invalidateQueries({ queryKey: ["care-notifications", activeOrganizationId] }),
  });
  const staffRows = staff.data?.staff ?? [];

  const all = requests.data?.requests ?? [];
  const open = all.filter((r) => !isResolved(r.status));
  const closed = all.filter((r) => isResolved(r.status));
  const byView = view === "unresolved" ? open : view === "closed" ? closed : all;
  const viewRows = statusFilter ? byView.filter((r) => statusKey(r) === statusFilter) : byView;
  const { rows: queue, sort } = useSortedRows(viewRows, {
    client: { get: (r) => clientLabel(r) },
    when: { get: (r) => r.startsAt, kind: "date" },
    status: { get: (r) => statusKey(r) },
  });
  const alerts = notifications.data?.notifications ?? [];
  const alertCount = alerts.length;
  const shortNotice = open.filter((r) => r.shortNotice).length;
  const selected = all.find((r) => r.requestId === selectedRequestId) ?? null;
  const byId = new Map(all.map((r) => [r.requestId, r]));
  const openRequest = (id: string) => { setSelectedRequestId(id); if (!open.some((r) => r.requestId === id)) setView("all"); };
  const markReadError = markRead.isError
    ? markRead.error instanceof ApiRequestError && markRead.error.status === 404 && markRead.error.code !== "not_found" ? "Clearing alerts is not available in this environment yet." : "The alerts were not cleared. Try again."
    : null;
  return (
    <section className="space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold text-slate-950">Care requests</h1>
          {requests.data ? <p className="mt-1 text-sm text-slate-700">{open.length === 0 ? "No requests need action." : `${open.length} request${open.length === 1 ? "" : "s"} need${open.length === 1 ? "s" : ""} action${shortNotice > 0 ? `, ${shortNotice} short notice` : ""}.`}</p> : null}
        </div>
        {alertCount > 0 ? <button type="button" aria-expanded={alertsOpen} aria-controls="care-alerts" onClick={() => setAlertsOpen((v) => !v)} className="min-h-[44px] rounded-full bg-amber-100 px-3 py-1 text-sm font-semibold text-amber-900 underline-offset-2 hover:underline md:min-h-[32px]">{alertCount} new alert{alertCount === 1 ? "" : "s"}</button> : null}
      </div>

      {alertsOpen && alertCount > 0 ? (
        <div id="care-alerts" className="rounded-og border border-amber-200 bg-amber-50 p-3" aria-label="New alerts">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-sm font-semibold text-slate-950">New alerts</h2>
            <Button size="sm" variant="secondary" loading={markRead.isPending} onClick={() => markRead.mutate(null)}>Mark all read</Button>
          </div>
          <ul className="mt-2 divide-y divide-amber-200 text-sm">
            {alerts.map((a) => {
              const r = a.careRequestId ? byId.get(a.careRequestId) : undefined;
              return (
                <li key={a.notificationId} className="flex flex-wrap items-center justify-between gap-2 py-1.5">
                  <span><span className="font-semibold">{alertLabel(a.eventKey)}</span>{r ? ` · ${clientLabel(r)} · ${r.serviceName} · ${when(r.startsAt)}` : ""}{a.createdAt ? <span className="text-slate-600"> · {when(a.createdAt)}</span> : null}</span>
                  <span className="flex gap-2">
                    {r ? <Button size="sm" variant="secondary" onClick={() => { openRequest(r.requestId); markRead.mutate([a.notificationId]); }}>Open request</Button> : null}
                    <Button size="sm" variant="secondary" onClick={() => markRead.mutate([a.notificationId])}>Mark read</Button>
                  </span>
                </li>
              );
            })}
          </ul>
          {markReadError ? <p role="alert" className="mt-2 text-sm text-red-700">{markReadError}</p> : null}
        </div>
      ) : null}

      {requests.data && all.length > 0 ? (
        <div className="flex flex-wrap gap-2" role="group" aria-label="Show requests">
          {([["unresolved", "Needs action", open.length], ["closed", "Closed", closed.length], ["all", "All", all.length]] as const).map(([key, label, n]) => (
            <button key={key} type="button" aria-pressed={view === key} onClick={() => setView(key)} className={`min-h-[44px] rounded-lg px-3 text-sm font-medium md:min-h-[32px] ${view === key ? "bg-og-accent text-og-on-accent" : "border border-og-line text-og-ink hover:bg-og-page"}`}>{label} {n}</button>
          ))}
        </div>
      ) : null}

      {requests.data && all.length > 0 ? (
        <label className="flex items-center gap-2 text-sm text-slate-800">Status
          <select className="min-h-[44px] rounded-lg border border-og-line px-2 md:min-h-[32px]" value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)} aria-label="Filter by status">
            <option value="">All statuses ({byView.length})</option>
            {FILTER_LABELS.map(([key, label]) => <option key={key} value={key}>{label} ({byView.filter((r) => statusKey(r) === key).length})</option>)}
          </select>
        </label>
      ) : null}

      {requests.isError ? <p role="alert" className="text-sm text-red-700">The request queue could not be loaded. Reload the page.</p> : null}
      {requests.data && all.length > 0 && queue.length === 0 ? <p className="text-sm text-slate-700">{view === "unresolved" ? `Nothing needs action.${closed.length > 0 ? ` ${closed.length} closed request${closed.length === 1 ? " is" : "s are"} under Closed.` : ""}` : "No requests here."}</p> : null}
      {queue.length > 0 ? (
        <table className="w-full text-left text-sm" aria-label="Request queue">
          <thead><tr className="text-xs uppercase tracking-wide text-slate-600"><th scope="col" className="pb-1 pr-2 font-semibold" aria-sort={sort.key === "client" || sort.key === "when" ? (sort.dir === "asc" ? "ascending" : "descending") : "none"}><span className="flex flex-wrap gap-x-3"><SortButton sort={sort} column="client">Request</SortButton><SortButton sort={sort} column="when" kind="date">Date</SortButton></span></th><SortTh sort={sort} column="status" className="pb-1 pr-2">Status</SortTh><th scope="col" className="pb-1"><span className="sr-only">Action</span></th></tr></thead>
          <tbody>
            {queue.map((r) => (
              <tr key={r.requestId} className="border-t border-slate-100 align-top">
                <th scope="row" className="py-1.5 pr-2 text-left font-normal">
                  <span className="block font-semibold text-slate-950">{clientLabel(r)} · {r.serviceName}</span>
                  <span className="block text-slate-700">{when(r.startsAt)} · {duration(r.requestedMinutes)}{r.shortNotice ? <span className="ml-1 font-semibold text-amber-900">short notice</span> : null}</span>
                  {r.officeReviewFlag ? <span className="block font-semibold text-red-800" data-testid="office-review-flag">Office review: {r.officeReviewFlag}</span> : null}
                </th>
                <td className="py-1.5 pr-2"><span className="block font-medium text-slate-900" data-testid="request-status">{requestStatusText(r)}{r.status === "assigned" && r.assignedCaregiverName ? ` to ${r.assignedCaregiverName}` : ""}</span><span className="block text-slate-700">{r.availableCount} available · {r.awaitingCount} waiting</span></td>
                <td className="py-2">
                  <div className="flex flex-wrap gap-2">
                    {canManage && canDecide(r) && r.decision !== "approved" ? <Button size="sm" className="min-h-[44px] md:min-h-[36px]" loading={decide.isPending && decide.variables?.requestId === r.requestId} onClick={() => { setDecisionNote(""); decide.reset(); decide.mutate({ requestId: r.requestId, decision: "approve" }); }}>Approve</Button> : null}
                    {canManage && canDecide(r) ? <Button size="sm" variant="secondary" className="min-h-[44px] md:min-h-[36px]" onClick={() => { setSelectedRequestId(r.requestId); setRejecting(r.requestId); setClosing(null); setRejectReason(""); setDecisionNote(""); decide.reset(); }}>Reject</Button> : null}
                    {canManage && canClose(r) ? <Button size="sm" variant="secondary" className="min-h-[44px] md:min-h-[36px]" onClick={() => { setSelectedRequestId(r.requestId); setClosing(r.requestId); setCloseReason(""); setRejecting(null); setDecisionNote(""); decide.reset(); }}>Close request</Button> : null}
                    <Button size="sm" variant="secondary" className="min-h-[44px] md:min-h-[36px]" aria-expanded={selectedRequestId === r.requestId} onClick={() => setSelectedRequestId(selectedRequestId === r.requestId ? null : r.requestId)}>{selectedRequestId === r.requestId ? "Hide details" : "Open"}</Button>
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : null}

      {decisionNote ? <p role="status" className="rounded-lg bg-emerald-50 p-3 text-sm text-emerald-900" data-testid="decision-note">{decisionNote}</p> : null}
      {decideError ? <p role="alert" className="rounded-lg bg-red-50 p-3 text-sm text-red-800">{decideError}</p> : null}
      {selected && rejecting === selected.requestId && canManage && canDecide(selected) ? (
        <Card>
          <h2 className="font-semibold text-slate-950">Reject this request</h2>
          <p className="mt-1 text-sm text-slate-700">The request closes and the family sees your reason exactly as you write it. Keep it kind and plain, and leave out private details.</p>
          <label className="mt-2 block text-sm font-medium text-slate-800">Reason (shown to the family)
            <textarea className="mt-1 block min-h-20 w-full rounded-lg border border-slate-300 p-2 text-base" value={rejectReason} maxLength={300} onChange={(e) => setRejectReason(e.target.value)} />
          </label>
          <div className="mt-2 flex flex-wrap gap-2">
            <Button size="sm" disabled={rejectReason.trim().length < 3} loading={decide.isPending} onClick={() => decide.mutate({ requestId: selected.requestId, decision: "reject", reason: rejectReason.trim() })}>Reject request</Button>
            <Button size="sm" variant="secondary" onClick={() => { setRejecting(null); setRejectReason(""); }}>Cancel</Button>
          </div>
        </Card>
      ) : null}
      {selected && closing === selected.requestId && canManage && canClose(selected) ? (
        <Card>
          <h2 className="font-semibold text-slate-950">Close this request</h2>
          <p className="mt-1 text-sm text-slate-700">Use this when nobody can cover the request. It closes and any offers still waiting are cancelled. Nobody is assigned and no authorized time changes. The family sees the request as Closed and <span className="font-semibold">does not see your reason</span>; it stays in the office record.</p>
          <label className="mt-2 block text-sm font-medium text-slate-800">Reason (office only)
            <textarea className="mt-1 block min-h-20 w-full rounded-lg border border-slate-300 p-2 text-base" value={closeReason} maxLength={300} onChange={(e) => setCloseReason(e.target.value)} />
          </label>
          <div className="mt-2 flex flex-wrap gap-2">
            <Button size="sm" disabled={closeReason.trim().length < 3} loading={decide.isPending} onClick={() => decide.mutate({ requestId: selected.requestId, decision: "close", reason: closeReason.trim() })}>Confirm close</Button>
            <Button size="sm" variant="secondary" onClick={() => { setClosing(null); setCloseReason(""); }}>Cancel</Button>
          </div>
        </Card>
      ) : null}
      {selected && isResolved(selected.status) ? (
        <Card>
          <h2 className="font-semibold text-slate-950">{clientLabel(selected)} · {selected.serviceName}</h2>
          <p className="mt-1 text-sm text-slate-700">This request is <span className="font-semibold">{selected.status.replaceAll("_", " ")}</span>{selected.assignedCaregiverName ? ` (${selected.assignedCaregiverName})` : ""}. Nothing to match or assign.</p>
          {selected.decision === "rejected" && selected.decisionReason ? <p className="mt-1 text-sm text-slate-800" data-testid="rejected-reason">Rejected. Reason shown to the family: {selected.decisionReason}</p> : null}
          {selected.decision === "closed" && selected.decisionReason ? <p className="mt-1 text-sm text-slate-800" data-testid="closed-reason">Closed by the office. Reason (not shown to the family): {selected.decisionReason}</p> : null}
          {(offers.data?.offers ?? []).length > 0 ? <ul className="mt-2 space-y-1 text-sm text-slate-700">{(offers.data?.offers ?? []).map((o) => <li key={o.offerId}>{o.caregiverName}: {o.status.replaceAll("_", " ")}</li>)}</ul> : null}
        </Card>
      ) : null}
      {selected && !isResolved(selected.status) ? <div className="grid gap-3 lg:grid-cols-2">
        <Card>
          <h2 className="font-semibold text-slate-950">Matches</h2>
          <Hint details="Checks: approved hours, documents, conflicts, and services where required.">Caregivers are checked first, then ranked. A score never makes a blocked caregiver assignable.</Hint>
          <div className="mt-3"><MatchingPanel requestId={selected.requestId} onOffer={(id) => sendOffer.mutate(id)} offering={sendOffer.isPending} /></div>
          {sendOffer.isError ? <p role="alert" className="mt-2 rounded-lg bg-red-50 p-3 text-sm text-red-800" data-testid="offer-error">The offer was not sent. {failureText(sendOffer.error)}</p> : null}
          {offerLink ? <div className="mt-3 rounded-lg bg-slate-50 p-3"><InfoTip label="Help">Secure fallback link. Caregivers with Ogevia access also see the opportunity in-app.</InfoTip><div className="mt-2 flex gap-2"><input readOnly value={offerLink} className="min-w-0 flex-1 rounded-lg border border-slate-200 px-2 py-1 text-xs" /><Button size="sm" variant="secondary" onClick={() => void navigator.clipboard.writeText(offerLink)}>Copy</Button></div></div> : null}
        </Card>
        <Card>
          <h2 className="font-semibold text-slate-950">Responses</h2>
          {selected && selected.requestedMinutes > LONG_SHIFT_MINUTES ? <div className="mt-2"><LongShiftNotice minutes={selected.requestedMinutes} confirmed={longOk} onChange={setLongOk} /></div> : null}
          <div className="mt-3 space-y-2">{(offers.data?.offers ?? []).map((o) => <div key={o.offerId} className="flex items-center justify-between rounded-lg border border-slate-100 p-3"><div><p className="text-sm font-medium">{o.caregiverName}</p><p className="text-xs text-slate-500">{o.status.replaceAll("_"," ")}</p></div>{o.status==="available" ? <Button size="sm" loading={assign.isPending} disabled={!!selected && selected.requestedMinutes > LONG_SHIFT_MINUTES && !longOk} onClick={() => assign.mutate(o.offerId)}>Assign</Button> : null}</div>)}</div>
          {assign.isError ? <p role="alert" className="mt-2 rounded-lg bg-red-50 p-3 text-sm text-red-800" data-testid="assign-error">Nobody was assigned. {failureText(assign.error)}</p> : null}
        </Card>
      </div> : null}

      <SummarySection title="Client family link" summary="Show, replace or revoke a family's permanent link">
        <Hint>One permanent link per family. They bookmark it to see the schedule and coverage, request care and track requests. Showing it again never creates a second link.</Hint>
        <div className="mt-3 flex flex-wrap gap-2">
          <select aria-label="Client" value={clientId} onChange={(e) => { setClientId(e.target.value); setPortalLink(""); setPortalNote(""); }} className="min-w-56 rounded-lg border border-slate-200 px-3 py-2 text-base">
            <option value="">Select client</option>{(clients.data?.clients ?? []).map((c) => <option key={c.clientId} value={c.clientId}>{clientLabel(c)}</option>)}
          </select>
          <Button disabled={!clientId} loading={createPortal.isPending && createPortal.variables === false} onClick={() => createPortal.mutate(false)}>Show family link</Button>
          <Button variant="secondary" disabled={!clientId} loading={createPortal.isPending && createPortal.variables === true} onClick={() => { if (window.confirm("Replace this client's family link? The old link stops working and the family needs the new one.")) createPortal.mutate(true); }}>Replace link</Button>
          <Button variant="secondary" disabled={!clientId} loading={revokePortals.isPending} onClick={() => revokePortals.mutate()}>Revoke this client's links</Button>
        </div>
        {portalNote ? <p role="status" className="mt-3 text-sm text-slate-700">{portalNote}</p> : null}
        {revokePortals.isSuccess ? <p role="status" className="mt-3 text-sm text-slate-700">{revokePortals.data.revoked} link(s) revoked. Old links no longer work; use Show family link to make a new one.</p> : null}
        {revokePortals.isError ? <p role="alert" className="mt-3 text-sm text-red-700">{revokePortals.error instanceof Error ? revokePortals.error.message : "Links were not revoked. Try again."}</p> : null}
        {createPortal.isError ? <p role="alert" className="mt-3 text-sm text-red-700">{createPortal.error instanceof Error ? createPortal.error.message : "The link was not created. Try again."}</p> : null}
        {portalLink ? <div className="mt-3 flex items-center gap-2"><input readOnly aria-label="Family link" value={portalLink} className="min-w-0 flex-1 rounded-lg border border-slate-200 px-3 py-2 text-sm" /><Button variant="secondary" onClick={() => void navigator.clipboard.writeText(portalLink)}>Copy</Button></div> : null}
      </SummarySection>

      <SummarySection title="New-request alerts" summary={staff.data ? `${staffRows.length} ${staffRows.length === 1 ? "person" : "people"} alerted` : undefined}>
        <p className="text-sm text-slate-800">Everyone with Owner, Administrator, Manager or Scheduler access is alerted automatically about new and cancelled requests, and can see and act on them. Nothing needs to be selected.</p>
        {staffRows.length > 0 ? <ul className="mt-2 flex flex-wrap gap-x-4 text-sm text-slate-900" aria-label="People alerted">{staffRows.map((p) => <li key={p.userId}>{p.displayName}</li>)}</ul> : null}
      </SummarySection>
    </section>
  );
}
