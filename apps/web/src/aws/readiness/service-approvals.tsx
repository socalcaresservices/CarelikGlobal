import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { nameInList, sharedNames } from "../name-label";
import { useRef, useState } from "react";
import { Link } from "react-router-dom";
import { Button, Card } from "@carelik/ui";
import { newIdempotencyKey } from "@/lib/sv-backend";
import { useOrganization } from "@/providers/organization-provider";
import { formatDateOnly } from "@/lib/service-verification";
import { reportDate } from "../report-format";
import { ServiceSwatch } from "../service-color";
import { useServiceColor, useServiceOrder } from "../service-color-data";
import { useAwsApi } from "../aws-workspace";
import { useServices } from "../client-admin";
import { SERVICE_STATE_LABEL, actionError } from "./format";
import { useGuardedMutate } from "./use-guarded";
import { useReadiness, useServiceApprovals } from "./queries";
import { NoRestriction, RecordRow, RecordTable, StatusChip, cardClass, linkButton } from "../profile-ui";
import { SummarySection } from "../ui/summary-section";
import { useCgT } from "../cg-shell-i18n";
import type { MessageKey } from "@/i18n/en";
import { InfoTip } from "../ui/info-tip";
import { HelpLine } from "../ui/help-line";

export interface ServiceApproval {
  approvalId: string;
  caregiverRecordId: string;
  caregiverCode: string;
  caregiverName: string;
  serviceId: string;
  serviceCode: string;
  serviceName: string;
  state: "approved" | "revoked" | "expired" | "not_started";
  effectiveFrom: string;
  effectiveUntil: string | null;
  approvalReason: string;
  approvedByName: string | null;
  revokedEffectiveOn: string | null;
  revocationReason: string | null;
}

const inputClass = "mt-1 block w-full rounded-md border border-slate-300 px-2.5 py-1.5 text-sm";
const STATE_BADGE: Record<string, string> = {
  approved: "bg-emerald-100 text-emerald-950",
  revoked: "bg-red-100 text-red-950",
  expired: "bg-slate-100 text-slate-800",
  not_started: "bg-sky-100 text-sky-950",
};

function RevokeForm({ approval, onDone }: { approval: ServiceApproval; onDone: (note: string) => void }) {
  const api = useAwsApi();
  const { activeOrganizationId } = useOrganization();
  const [reason, setReason] = useState("");
  const key = useRef(newIdempotencyKey());
  const revoke = useMutation({
    mutationFn: () => api.post<{ result: { affectedShifts: unknown[]; affectedAssignments: unknown[]; note: string } }>(
      `/v1/caregiver-services/${encodeURIComponent(approval.approvalId)}/revoke`, { organizationId: activeOrganizationId, reason: reason.trim() }, { idempotencyKey: key.current }),
    onSuccess: (r) => onDone(`Revoked. ${r.result.affectedShifts.length} future shift${r.result.affectedShifts.length === 1 ? "" : "s"} and ${r.result.affectedAssignments.length} standing assignment${r.result.affectedAssignments.length === 1 ? "" : "s"} flagged for review. ${r.result.note}`),
  });
  const send = useGuardedMutate(revoke);
  return (
    <form className="mt-2 space-y-2" onSubmit={(e) => { e.preventDefault(); if (reason.trim().length >= 3 && !revoke.isPending) send(); }} aria-label="Revoke approval">
      <label className="block text-sm font-medium text-slate-800">Reason for revoking
        <textarea value={reason} onChange={(e) => { setReason(e.target.value); key.current = newIdempotencyKey(); }} rows={2} maxLength={500} className={inputClass} />
      </label>
      <InfoTip label="Help">Past visits, shifts and billing approvals are unchanged. Affected future work is flagged for review.</InfoTip>
      {revoke.isError ? <p role="alert" className="text-sm text-red-700">{actionError(revoke.error, "The approval could not be revoked.")}</p> : null}
      <Button type="submit" variant="danger" disabled={revoke.isPending || reason.trim().length < 3}>{revoke.isPending ? "Revoking…" : "Revoke approval"}</Button>
    </form>
  );
}

function ApproveForm({ caregiverRecordId, service = "", onDone }: { caregiverRecordId: string; service?: string; onDone: () => void }) {
  const api = useAwsApi();
  const { activeOrganizationId } = useOrganization();
  const services = useServices();
  const [serviceId, setServiceId] = useState(service);
  const [from, setFrom] = useState(() => new Date().toLocaleDateString("en-CA"));
  const [until, setUntil] = useState("");
  const [reason, setReason] = useState("");
  const key = useRef(newIdempotencyKey());
  const touch = () => { key.current = newIdempotencyKey(); };
  const approve = useMutation({
    mutationFn: () => api.post("/v1/caregiver-services", { organizationId: activeOrganizationId, caregiverRecordId, serviceId, effectiveFrom: from, effectiveUntil: until || null, reason: reason.trim() }, { idempotencyKey: key.current }),
    onSuccess: () => { key.current = newIdempotencyKey(); setReason(""); setServiceId(""); onDone(); },
  });
  const send = useGuardedMutate(approve);
  const disabled = approve.isPending || !serviceId || !from || reason.trim().length < 3;
  return (
    <form className="space-y-2" aria-label="Approve a service" onSubmit={(e) => { e.preventDefault(); if (!disabled) send(); }}>
      <label className="block text-sm font-medium text-slate-800">Service
        <select value={serviceId} onChange={(e) => { setServiceId(e.target.value); touch(); }} className={inputClass}>
          <option value="">Choose a service</option>
          {(services.data ?? []).filter((s) => s.isActive).map((s) => <option key={s.serviceId} value={s.serviceId}>{s.name} ({s.code})</option>)}
        </select>
      </label>
      <div className="grid gap-3 sm:grid-cols-2">
        <label className="block text-sm font-medium text-slate-800">Starts<input type="date" value={from} onChange={(e) => { setFrom(e.target.value); touch(); }} className={inputClass} /></label>
        <label className="block text-sm font-medium text-slate-800">Ends (optional)<input type="date" value={until} min={from} onChange={(e) => { setUntil(e.target.value); touch(); }} className={inputClass} /></label>
      </div>
      <label className="block text-sm font-medium text-slate-800">Reason
        <textarea value={reason} onChange={(e) => { setReason(e.target.value); touch(); }} rows={2} maxLength={500} className={inputClass} />
      </label>
      {approve.isError ? <p role="alert" className="text-sm text-red-700">{actionError(approve.error, "The approval could not be saved.")}</p> : null}
      <Button type="submit" disabled={disabled}>{approve.isPending ? "Saving..." : "Approve"}</Button>
    </form>
  );
}

/**
 * Approved services for one caregiver. Staff get the table of mockup C3 (every active service, approved or not); a caregiver
 * sees only their own list and cannot approve. An approval is NOT a client authorization, an assignment or an employment fact,
 * and nothing here is inferred from them.
 */
export function CaregiverServices({ caregiverRecordId, own = false }: { caregiverRecordId?: string; own?: boolean }) {
  return own ? <MyServices /> : <ServiceTable caregiverRecordId={caregiverRecordId!} />;
}

const STATE_TONE = { approved: "ok", revoked: "bad", expired: "neutral", not_started: "saved" } as const;

function ServiceTable({ caregiverRecordId }: { caregiverRecordId: string }) {
  const qc = useQueryClient();
  const { hasPermission } = useOrganization();
  const q = useServiceApprovals(caregiverRecordId);
  const services = useServices();
  const agency = useReadiness();   // whether a missing approval blocks is the server's answer: always (0170), else checks activated AND Service checks On
  const [open, setOpen] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const [revoking, setRevoking] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const color = useServiceColor();
  const serviceOrder = useServiceOrder();
  const canApprove = hasPermission("caregiver_services.approve");
  const refresh = () => void qc.invalidateQueries({ queryKey: ["caregiver-services"] });
  const list = q.data ?? [];
  // What a missing approval really does. A server with 0170 always refuses the assignment; an older one only when the checks are activated and Service checks are on.
  const missing = !agency.data ? null : agency.data.serviceChecks.alwaysBlocksAssignment ? "" : !agency.data.serviceChecks.enabled ? "Not blocked: service checks are off" : !agency.data.enforcementActive ? "Not blocked: readiness checks are not switched on" : "";
  const rows = new Map<string, { id: string; name: string; code: string }>();
  for (const s of services.data ?? []) if (s.isActive) rows.set(s.serviceId, { id: s.serviceId, name: s.name, code: s.code });
  for (const a of list) if (!rows.has(a.serviceId)) rows.set(a.serviceId, { id: a.serviceId, name: a.serviceName, code: a.serviceCode });
  return (
    <div className={cardClass}>
      <div className="flex items-center gap-1.5 border-b border-og-line px-[18px] py-[17px] max-[900px]:px-3.5"><h2 className="text-[15px] font-bold">Services this caregiver may work</h2></div>
      {message ? <p role="status" className="px-[18px] py-2 text-sm text-emerald-900">{message}</p> : null}
      {q.isLoading ? <p className="px-[18px] py-2 text-sm text-slate-500">Loading…</p> : null}
      {q.isError ? <p role="alert" className="px-[18px] py-2 text-sm text-red-700">{actionError(q.error, "Approvals could not be loaded.")}</p> : null}
      {q.data ? (
        <RecordTable label="Services" first="Service">
          {[...rows.values()].sort((a, b) => serviceOrder(a.id, b.id)).map((s) => {
            const mine = list.filter((a) => a.serviceId === s.id);
            const a = mine.find((x) => x.state === "approved") ?? mine.find((x) => x.state === "not_started") ?? mine[0];
            const approved = a?.state === "approved";
            const date = !a ? "" : a.state === "revoked" ? `Revoked from ${reportDate(a.revokedEffectiveOn)}`
              : a.effectiveUntil ? `${reportDate(a.effectiveFrom)} to ${reportDate(a.effectiveUntil)}` : `From ${reportDate(a.effectiveFrom)}`;
            const isOpen = open === s.id;
            return (
              <RecordRow key={s.id} testId={`service-${s.id}`} name={<><ServiceSwatch color={color(s.id)} />{s.name}</>}
                status={a ? <StatusChip tone={STATE_TONE[a.state]}>{approved ? <span aria-hidden="true">✓ </span> : null}{SERVICE_STATE_LABEL[a.state]}</StatusChip> : <StatusChip tone="neutral">Not approved</StatusChip>}
                date={date}
                effect={approved ? <NoRestriction /> : missing === null ? <span className="text-og-sub">—</span> : missing === "" ? <StatusChip tone="bad">Blocks shifts</StatusChip> : <span className="text-[13px] text-og-sub">{missing}</span>}
                action={canApprove || a ? <button type="button" className={linkButton} aria-expanded={isOpen} aria-label={`${canApprove ? "Manage" : "View"} ${s.name}`} onClick={() => { setOpen(isOpen ? null : s.id); setAdding(false); setRevoking(null); }}>{canApprove ? "Manage" : "View"}</button> : null}
                panel={isOpen ? (
                  <div className="space-y-2 text-sm">
                    <ul className="space-y-1">
                      {mine.map((x) => (
                        <li key={x.approvalId}>
                          <p>{SERVICE_STATE_LABEL[x.state]} from {formatDateOnly(x.effectiveFrom)}{x.effectiveUntil ? ` to ${formatDateOnly(x.effectiveUntil)}` : ""}{x.approvedByName ? ` · by ${x.approvedByName}` : ""}{x.approvalReason ? ` · ${x.approvalReason}` : ""}</p>
                          {x.state === "revoked" ? <p>Revoked from {formatDateOnly(x.revokedEffectiveOn)}{x.revocationReason ? `: ${x.revocationReason}` : ""}. Visits before that date keep their approval.</p> : null}
                          {canApprove && (x.state === "approved" || x.state === "not_started") ? (
                            revoking === x.approvalId
                              ? <RevokeForm approval={x} onDone={(m) => { setRevoking(null); setOpen(null); setMessage(m); refresh(); }} />
                              : <Button type="button" variant="secondary" className="mt-1 max-md:min-h-[44px]" onClick={() => setRevoking(x.approvalId)}>Revoke</Button>
                          ) : null}
                        </li>
                      ))}
                    </ul>
                    {canApprove && approved && !adding ? <Button type="button" variant="secondary" className="max-md:min-h-[44px]" onClick={() => setAdding(true)}>Approve a new period</Button> : null}
                    {canApprove && (!approved || adding) ? <ApproveForm caregiverRecordId={caregiverRecordId} service={s.id} onDone={() => { setOpen(null); setAdding(false); setMessage("Service approved."); refresh(); }} /> : null}
                  </div>
                ) : null} />
            );
          })}
        </RecordTable>
      ) : null}
      {q.data && rows.size === 0 ? <p className="px-[18px] py-3 text-sm text-slate-600">No services are set up.</p> : null}
    </div>
  );
}

/** The caregiver's own read-only list. */
function MyServices() {
  const { t, cg } = useCgT(true);
  const q = useServiceApprovals(undefined);
  const list = q.data ?? [];
  const current = list.filter((a) => a.state === "approved").length;
  return (
    <SummarySection title={t("cg.svc.title")} help={cg ? t("cg.help.services") : "The services this caregiver is approved to work."} helpLabel={`${t("cg.help.about")} ${t("cg.svc.title")}`} defaultOpen
      status={q.data ? <span className={`rounded-full px-2 py-0.5 text-xs font-semibold ${current > 0 ? STATE_BADGE.approved : STATE_BADGE.not_started}`}>{current > 0 ? t("cg.svc.count", { n: current }) : t("cg.svc.none")}</span> : undefined}
      summary={q.data && list.length > current ? t("cg.svc.onRecord", { n: list.length }) : undefined}>
      {q.isLoading ? <p className="text-sm text-slate-500">{t("cg.exp.loading")}</p> : null}
      {q.isError ? <p role="alert" className="text-sm text-red-700">{cg ? t("cg.svc.loadFail") : actionError(q.error, t("cg.svc.loadFail"))}</p> : null}
      {q.data && q.data.length === 0 ? <p className="text-sm text-slate-600">{t("cg.svc.empty")}</p> : null}
      <ul className="mt-1 divide-y divide-slate-100">
        {list.map((a) => (
          <li key={a.approvalId} className="py-1 text-sm">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="font-medium text-slate-900">{a.serviceName} <span className="font-normal text-slate-600">({a.serviceCode})</span></p>
              <span className={`rounded-full px-2 py-0.5 text-xs font-semibold ${STATE_BADGE[a.state]}`}>{cg ? t(`cg.svc.st.${a.state}` as MessageKey) : SERVICE_STATE_LABEL[a.state]}</span>
            </div>
            <p className="text-slate-700">{a.effectiveUntil ? t("cg.svc.fromTo", { from: formatDateOnly(a.effectiveFrom), to: formatDateOnly(a.effectiveUntil) }) : t("cg.svc.from", { from: formatDateOnly(a.effectiveFrom) })}{a.approvedByName ? t("cg.svc.by", { name: a.approvedByName }) : ""}</p>
            {a.state === "revoked" ? <p className="text-slate-800">{t("cg.svc.revokedFrom", { date: formatDateOnly(a.revokedEffectiveOn) })}{a.revocationReason ? `: ${a.revocationReason}` : ""}. {t("cg.svc.revokedKeep")}</p> : null}
          </li>
        ))}
      </ul>
    </SummarySection>
  );
}

interface ReviewPair {
  caregiverRecordId: string;
  caregiverCode: string;
  caregiverName: string;
  serviceId: string;
  serviceCode: string;
  serviceName: string;
  activeAssignments: number;
  futureShifts: number;
  pastVisits: number;
  lastVisitOn: string | null;
  approvalState: string;
}

/** The review list for the move to approved services: pairs that already work together, none selected by default. */
export function ServicesReviewPage() {
  const api = useAwsApi();
  const qc = useQueryClient();
  const { activeOrganizationId, hasPermission } = useOrganization();
  const canApprove = hasPermission("caregiver_services.approve");
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [from, setFrom] = useState(() => new Date().toLocaleDateString("en-CA"));
  const [reason, setReason] = useState("");
  const [confirming, setConfirming] = useState(false);
  const [done, setDone] = useState<string | null>(null);
  const key = useRef(newIdempotencyKey());
  const q = useQuery({
    queryKey: ["service-review", activeOrganizationId],
    queryFn: async () => (await api.get<{ pairs: ReviewPair[] }>("/v1/caregiver-services/review", { organizationId: activeOrganizationId })).pairs,
    enabled: !!activeOrganizationId && hasPermission("caregiver_services.read"),
  });
  const pairKey = (p: ReviewPair) => `${p.caregiverRecordId}|${p.serviceId}`;
  const approve = useMutation({
    mutationFn: () => api.post<{ result: { approved: number; alreadyApproved: number } }>("/v1/caregiver-services/bulk-approve", {
      organizationId: activeOrganizationId,
      pairs: (q.data ?? []).filter((p) => picked.has(pairKey(p))).map((p) => ({ caregiverRecordId: p.caregiverRecordId, serviceId: p.serviceId })),
      expectedCount: picked.size, effectiveFrom: from, reason: reason.trim(),
    }, { idempotencyKey: key.current }),
    onSuccess: (r) => {
      key.current = newIdempotencyKey(); setDone(`${r.result.approved} approved${r.result.alreadyApproved ? `, ${r.result.alreadyApproved} already approved` : ""}.`);
      setPicked(new Set()); setConfirming(false); setReason("");
      void qc.invalidateQueries({ queryKey: ["service-review"] }); void qc.invalidateQueries({ queryKey: ["caregiver-services"] }); void qc.invalidateQueries({ queryKey: ["readiness"] });
    },
  });
  if (!hasPermission("caregiver_services.read")) return <p className="text-sm text-slate-600">You do not have access to service approvals.</p>;
  const toggle = (p: ReviewPair) => { key.current = newIdempotencyKey(); setConfirming(false); setPicked((s) => { const n = new Set(s); if (n.has(pairKey(p))) n.delete(pairKey(p)); else n.add(pairKey(p)); return n; }); };
  return (
    <div className="max-w-4xl space-y-3">
      <Link to="/care-team" className="text-sm text-slate-700 underline">← Care Team</Link>
      <div className="flex items-center gap-1.5">
        <h1 className="text-xl font-bold tracking-tight text-slate-950">Review services</h1>
        <InfoTip label="About Review services">Being on this list is not an approval. Nothing is approved unless you tick it. These pairs already have an assignment, a booked shift or past visits, but no current approval.</InfoTip>
      </div>
      {done ? <p role="status" className="text-sm font-medium text-emerald-900">{done}</p> : null}
      {q.isLoading ? <p className="text-sm text-slate-500">Loading…</p> : null}
      {q.isError ? <p role="alert" className="text-sm text-red-700">{actionError(q.error, "The list could not be loaded.")}</p> : null}
      {q.data && q.data.length === 0 ? <HelpLine>Nothing to review. Every caregiver and service pair in use has a current approval.</HelpLine> : null}
      <ul className="space-y-1">
        {(q.data ?? []).map((p) => (
          <li key={pairKey(p)} className="rounded-lg border border-slate-200 bg-og-card px-3 py-1">
            <label className="flex min-h-[44px] items-start gap-3 text-sm">
              {canApprove ? <input type="checkbox" className="mt-1 h-5 w-5" checked={picked.has(pairKey(p))} onChange={() => toggle(p)} aria-label={`Select ${p.caregiverName} for ${p.serviceName}`} /> : null}
              <span>
                <span className="font-medium text-slate-900">{nameInList(p.caregiverName, p.caregiverCode, sharedNames(q.data ?? [], (x) => x.caregiverRecordId, (x) => x.caregiverName))} · {p.serviceName}</span>
                <span className="block text-slate-700">{p.activeAssignments} assignment{p.activeAssignments === 1 ? "" : "s"} · {p.futureShifts} future shift{p.futureShifts === 1 ? "" : "s"} · {p.pastVisits} past visit{p.pastVisits === 1 ? "" : "s"}{p.lastVisitOn ? ` (last ${formatDateOnly(p.lastVisitOn)})` : ""}</span>
                {p.approvalState === "revoked" || p.approvalState === "expired" ? <span className="block font-medium text-amber-900">{SERVICE_STATE_LABEL[p.approvalState]}</span> : null}
              </span>
            </label>
          </li>
        ))}
      </ul>
      {canApprove && picked.size > 0 ? (
        <Card className="space-y-2">
          <div className="flex items-center gap-1.5"><h2 className="text-sm font-semibold text-slate-950">Approve {picked.size} selected</h2><InfoTip label="About this section">Confirm the pairs you ticked before they are approved.</InfoTip></div>
          <div className="grid gap-3 sm:grid-cols-2">
            <label className="block text-sm font-medium text-slate-800">Starts<input type="date" value={from} onChange={(e) => { setFrom(e.target.value); key.current = newIdempotencyKey(); }} className={inputClass} /></label>
          </div>
          <label className="block text-sm font-medium text-slate-800">Reason
            <textarea value={reason} onChange={(e) => { setReason(e.target.value); key.current = newIdempotencyKey(); }} rows={2} className={inputClass} placeholder="For example: reviewed against training records" />
          </label>
          {confirming ? <p role="alert" className="text-sm font-medium text-amber-950">You are approving exactly {picked.size} caregiver and service pair{picked.size === 1 ? "" : "s"}. Nothing else is approved.</p> : null}
          {approve.isError ? <p role="alert" className="text-sm text-red-700">{actionError(approve.error, "The approvals could not be saved.")}</p> : null}
          {confirming
            ? <Button type="button" disabled={approve.isPending || reason.trim().length < 3} onClick={() => approve.mutate()}>{approve.isPending ? "Saving..." : `Confirm ${picked.size}`}</Button>
            : <Button type="button" disabled={reason.trim().length < 3 || !from} onClick={() => setConfirming(true)}>Approve</Button>}
        </Card>
      ) : null}
    </div>
  );
}
