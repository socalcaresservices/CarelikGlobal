// Owner/Management "Parent Portal" section (0157). One place for everything about parents: who has access, signatures and signed documents, care requests and reported problems, activity, and a READ-ONLY preview of the
// real Parent Portal. It reuses the existing pieces (Family access card, Family signing panel, Shift requests page, the signature evidence route); nothing here signs, requests or changes anything on a parent's behalf.
import { useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Button, Card } from "@carelik/ui";
import { useOrganization } from "@/providers/organization-provider";
import { formatDateTime } from "@/lib/service-verification";
import { useAwsApi } from "./aws-workspace";
import { FamilyAccessCard } from "./family-access-card";
import { FamilySigningPanel } from "./family-signing-panel";
import { CareRequestsPage } from "./care-requests-page";
import { FamilyPortalPreview } from "./family-app";
import { ClientCell } from "./report-cells";
import { relationshipLabel } from "./family-portal";
import { InfoTip } from "./ui/info-tip";

export interface ParentRow { representativeId: string; entitlementId: string; clientId: string; clientCode: string; clientName?: string | null; duplicateName?: boolean; displayName: string | null; loginEmail: string; status: string; canViewHours: boolean; canSign: boolean; relationship: string | null; relationshipOther: string | null; invitedAt: string; lastSentAt: string | null; sendCount: number; firstSignedInAt: string | null; lastSeenAt: string | null }
export interface ResponseRow { lateConfirmationId: string; visitId: string; visitNumber: string | null; serviceDate: string; clientCode: string; clientName?: string | null; duplicateName?: boolean; outcome: "confirmed" | "disputed"; method: string | null; signerName: string; signerRelationship: string | null; disputeReason: string | null; respondedAt: string; hasSignatureImage: boolean }
export interface ActivityRow { occurredAt: string; action: string; representativeId: string | null; representativeName: string | null; clientCode?: string; clientName?: string | null; outcome: string | null }

const TABS = [["parents", "Parents"], ["signatures", "Signatures"], ["requests", "Requests and problems"], ["activity", "Activity"]] as const;
type Tab = (typeof TABS)[number][0];
const stamp = (iso: string | null) => (iso ? formatDateTime(iso) : "—");
const ACTION: Record<string, string> = { "family_access.granted": "Access granted or invitation sent", "family_access.details_changed": "Relationship or signing authority changed", "family_access.hours_changed": "Hours visibility changed", "family_access.revoked": "Access ended", "family_access.previewed": "Portal previewed by staff (read-only)", "visit.family_confirmation_received": "Parent answered a visit" };
const label = (r: ActivityRow) => r.action === "visit.family_confirmation_received" ? (r.outcome === "disputed" ? "Parent reported a problem with a visit" : "Parent confirmed a visit") : ACTION[r.action] ?? r.action;
const field = "min-h-11 rounded-lg border border-slate-300 bg-white px-2";

export function ParentPortalPage() {
  const { hasPermission } = useOrganization();
  const [params, setParams] = useSearchParams();
  const tab = (TABS.find(([k]) => k === params.get("tab"))?.[0] ?? "parents") as Tab;
  const previewId = params.get("preview");
  const previewClient = params.get("client") ?? undefined;
  const api = useAwsApi();
  const canManage = hasPermission("care_requests.manage");
  if (!canManage) return <Card className="p-4"><p role="alert" className="text-sm">You do not have permission to manage parent access.</p></Card>;
  const go = (next: Record<string, string | null>) => { const p = new URLSearchParams(params); for (const [k, v] of Object.entries(next)) { if (v === null) p.delete(k); else p.set(k, v); } setParams(p); };
  if (previewId) {
    return (
      <div className="space-y-3" data-testid="parent-preview">
        <div role="status" className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-amber-300 bg-amber-50 p-3 text-sm">
          <span><strong>Read-only preview.</strong> You are seeing the Parent Portal exactly as this parent does, while still signed in as yourself. Nothing can be signed, requested or changed from here. This preview is recorded.</span>
          <Button type="button" variant="secondary" onClick={() => go({ preview: null, client: null })}>Close preview</Button>
        </div>
        <div className="overflow-hidden rounded-2xl border border-violet-200"><FamilyPortalPreview api={api} representativeId={previewId} {...(previewClient ? { clientId: previewClient } : {})} /></div>
      </div>
    );
  }
  return (
    <div className="space-y-4">
      <div className="flex items-center gap-1.5"><h1 className="text-xl font-semibold">Parent Portal</h1><InfoTip label="About Parent Portal">Parent access, signatures, documents and reported problems.</InfoTip></div>
      <div role="tablist" aria-label="Parent Portal" className="flex flex-wrap gap-1.5">
        {TABS.map(([k, name]) => (
          <button key={k} type="button" role="tab" id={`pp-tab-${k}`} aria-selected={tab === k} aria-controls="pp-panel" onClick={() => go({ tab: k })}
            className={`min-h-11 rounded-full border px-3 text-sm ${tab === k ? "border-slate-900 bg-slate-900 text-white" : "border-slate-300 bg-white text-slate-900"}`}>{name}</button>
        ))}
      </div>
      <div role="tabpanel" id="pp-panel" aria-labelledby={`pp-tab-${tab}`} className="space-y-4">
        {tab === "parents" ? <ParentsTab onPreview={(p) => go({ preview: p.representativeId, client: p.clientId })} /> : null}
        {tab === "signatures" ? <SignaturesTab /> : null}
        {tab === "requests" ? <RequestsTab /> : null}
        {tab === "activity" ? <ActivityTab /> : null}
      </div>
    </div>
  );
}

function Unavailable({ what }: { what: string }) {
  return <p role="status" className="text-sm text-slate-700">{what} is not available here yet. It appears once the Parent Portal is switched on for this environment.</p>;
}

function ParentsTab({ onPreview }: { onPreview: (p: ParentRow) => void }) {
  const api = useAwsApi();
  const cache = useQueryClient();
  const { activeOrganizationId } = useOrganization();
  const key = ["family-office-parents", activeOrganizationId];
  const q = useQuery({ queryKey: key, retry: false, enabled: !!activeOrganizationId, queryFn: async () => (await api.get<{ parents: ParentRow[] }>("/v1/family-office/parents", { organizationId: activeOrganizationId })).parents });
  const clients = useQuery({ queryKey: ["care-portal-clients", activeOrganizationId], retry: false, enabled: !!activeOrganizationId, queryFn: () => api.get<{ clients: Array<{ clientId: string; clientCode: string; clientName?: string | null }> }>("/v1/care-portals/clients", { organizationId: activeOrganizationId }) });
  const [clientId, setClientId] = useState("");
  const [note, setNote] = useState<string | null>(null);
  const refresh = () => { void cache.invalidateQueries({ queryKey: key }); void cache.invalidateQueries({ queryKey: ["family-access", activeOrganizationId] }); };
  const resend = useMutation({ mutationFn: (p: ParentRow) => api.post(`/v1/family-access/${p.representativeId}/resend`, { organizationId: activeOrganizationId }), onSuccess: () => { setNote("Invitation sent again."); refresh(); } });
  const revoke = useMutation({ mutationFn: (p: ParentRow) => api.post(`/v1/family-access/entitlements/${p.entitlementId}/revoke`, { organizationId: activeOrganizationId }), onSuccess: () => { setNote("Access ended."); refresh(); } });
  if (q.isPending) return <p role="status" className="text-sm text-slate-600">Loading…</p>;
  if (q.isError) return <Unavailable what="The parent list" />;
  const err = resend.error ?? revoke.error;
  return (
    <>
      <Card className="p-3">
        <div className="flex items-center gap-1.5"><h2 className="text-base font-semibold">Parents with access</h2><InfoTip label="About Parents with access">Parents who have been invited and their access.</InfoTip></div>
        {q.data.length === 0 ? <p className="mt-2 text-sm text-slate-700">Nobody has been invited yet. Choose a client below to invite a parent.</p> : (
          <div className="mt-2 overflow-x-auto">
            <table className="w-full text-left text-sm" aria-label="Parents with access">
              <thead><tr>{["Parent", "Client", "Relationship", "Status", "Can sign", "Sees hours", "Invited", "First sign-in", "Last seen", ""].map((h) => <th key={h} scope="col" className="px-2 py-1 font-semibold">{h}</th>)}</tr></thead>
              <tbody>{q.data.map((p) => (
                <tr key={p.entitlementId} className="align-top odd:bg-slate-50">
                  <td className="px-2 py-1"><span className="font-medium">{p.displayName || p.loginEmail}</span>{p.displayName ? <span className="block text-xs text-slate-600">{p.loginEmail}</span> : null}</td>
                  <td className="px-2 py-1"><ClientCell name={p.clientName} code={p.clientCode} duplicate={p.duplicateName} /></td>
                  <td className="px-2 py-1">{relationshipLabel(p.relationship === "other" && p.relationshipOther ? p.relationshipOther : p.relationship)}</td>
                  <td className="px-2 py-1">{p.status === "invited" ? "Invited, not signed in yet" : "Active"}</td>
                  <td className="px-2 py-1">{p.canSign ? "Yes" : "No"}</td>
                  <td className="px-2 py-1">{p.canViewHours ? "Yes" : "No"}</td>
                  <td className="px-2 py-1">{stamp(p.invitedAt)}{p.sendCount > 1 ? <span className="block text-xs text-slate-600">sent {p.sendCount} times</span> : null}</td>
                  <td className="px-2 py-1">{stamp(p.firstSignedInAt)}</td>
                  <td className="px-2 py-1">{stamp(p.lastSeenAt)}</td>
                  <td className="px-2 py-1"><div className="flex flex-wrap gap-1">
                    <Button type="button" variant="secondary" onClick={() => onPreview(p)}>Preview portal</Button>
                    <Button type="button" variant="secondary" disabled={resend.isPending} onClick={() => { setNote(null); resend.mutate(p); }}>Resend</Button>
                    <Button type="button" variant="secondary" disabled={revoke.isPending} onClick={() => { if (window.confirm(`End ${p.displayName || p.loginEmail}'s access to this client?`)) { setNote(null); revoke.mutate(p); } }}>Revoke</Button>
                  </div></td>
                </tr>))}</tbody>
            </table>
          </div>)}
        {note ? <p role="status" className="mt-2 text-sm text-teal-800">{note}</p> : null}
        {err ? <p role="alert" className="mt-2 text-sm text-red-700">{err instanceof Error ? err.message : "That did not work. Please try again."}</p> : null}
      </Card>
      <Card className="p-3">
        <div className="flex items-center gap-1.5"><h2 className="text-base font-semibold">Invite or change access for a client</h2><InfoTip label="About Invite or change access for a client">Invite a parent or change their access to a client.</InfoTip></div>
        <label className="mt-2 block text-sm font-medium">Client
          <select value={clientId} onChange={(e) => setClientId(e.target.value)} className={`mt-1 block w-full ${field}`}>
            <option value="">Choose a client…</option>
            {(clients.data?.clients ?? []).map((c) => <option key={c.clientId} value={c.clientId}>{c.clientName || c.clientCode}</option>)}
          </select>
        </label>
        {clientId ? <div className="mt-3"><FamilyAccessCard clientId={clientId} /></div> : null}
      </Card>
    </>
  );
}

function SignaturesTab() {
  const api = useAwsApi();
  const { activeOrganizationId } = useOrganization();
  const q = useQuery({ queryKey: ["family-office-responses", activeOrganizationId], retry: false, enabled: !!activeOrganizationId, queryFn: async () => (await api.get<{ responses: ResponseRow[] }>("/v1/family-office/responses", { organizationId: activeOrganizationId })).responses });
  return (
    <>
      <Card className="p-3"><div className="flex items-center gap-1.5"><h2 className="text-base font-semibold">Waiting for a signature, and signed visits</h2><InfoTip label="About Waiting for a signature, and signed visits">Visits waiting for a parent&apos;s signature and visits already signed.</InfoTip></div><div className="mt-2"><FamilySigningPanel /></div></Card>
      <Card className="p-3">
        <div className="flex items-center gap-1.5"><h2 className="text-base font-semibold">Signed documents</h2><InfoTip label="About Signed documents">Documents parents have signed.</InfoTip></div>
        {q.isPending ? <p role="status" className="mt-2 text-sm text-slate-600">Loading…</p> : q.isError ? <div className="mt-2"><Unavailable what="The signed documents list" /></div>
          : <ResponseList rows={q.data.filter((r) => r.outcome === "confirmed")} empty="No parent has signed a visit yet." />}
      </Card>
    </>
  );
}

function ResponseList({ rows, empty }: { rows: ResponseRow[]; empty: string }) {
  const api = useAwsApi();
  const { activeOrganizationId } = useOrganization();
  const [file, setFile] = useState<{ id: string; url: string } | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  async function view(id: string) {
    setFailed(null);
    try { const f = await api.get<{ contentType: string; fileBase64: string }>(`/v1/late-confirmations/${encodeURIComponent(id)}/evidence`, { organizationId: activeOrganizationId }); setFile({ id, url: `data:${f.contentType};base64,${f.fileBase64}` }); }
    catch { setFailed(id); }
  }
  if (rows.length === 0) return <p className="mt-2 text-sm text-slate-700">{empty}</p>;
  return (
    <ul className="mt-2 divide-y divide-slate-100">
      {rows.map((r) => (
        <li key={r.lateConfirmationId} className="space-y-1 py-2 text-sm">
          <p><span className="font-medium"><ClientCell name={r.clientName} code={r.clientCode} duplicate={r.duplicateName} /></span> · visit {r.visitNumber ?? ""} on {r.serviceDate} · {stamp(r.respondedAt)}</p>
          <p className="text-slate-700">{r.outcome === "confirmed" ? `Signed by ${r.signerName}${r.signerRelationship ? ` (${relationshipLabel(r.signerRelationship)})` : ""} · ${r.method === "draw" ? "drawn signature" : "typed name"}` : `Problem reported by ${r.signerName}${r.signerRelationship ? ` (${relationshipLabel(r.signerRelationship)})` : ""}`}</p>
          {r.disputeReason ? <p className="rounded-lg bg-amber-50 p-2">“{r.disputeReason}”</p> : null}
          <div className="flex flex-wrap gap-2">
            <Link to={`/visits/${r.visitId}`} className="underline">Open the visit record</Link>
            {r.hasSignatureImage ? <button type="button" className="min-h-11 underline" onClick={() => void view(r.lateConfirmationId)}>View signature</button> : null}
          </div>
          {failed === r.lateConfirmationId ? <p role="alert" className="text-red-700">The signature could not be loaded.</p> : null}
          {file?.id === r.lateConfirmationId ? <img src={file.url} alt={`Signature of ${r.signerName}`} className="max-h-40 rounded border border-slate-200 bg-white" /> : null}
        </li>))}
    </ul>
  );
}

function RequestsTab() {
  const api = useAwsApi();
  const { activeOrganizationId } = useOrganization();
  const q = useQuery({ queryKey: ["family-office-responses", activeOrganizationId], retry: false, enabled: !!activeOrganizationId, queryFn: async () => (await api.get<{ responses: ResponseRow[] }>("/v1/family-office/responses", { organizationId: activeOrganizationId })).responses });
  return (
    <>
      <Card className="p-3">
        <div className="flex items-center gap-1.5"><h2 className="text-base font-semibold">Problems reported by parents</h2><InfoTip label="About Problems reported by parents">Visits a parent reported instead of signing. A parent who disagrees with a visit reports it here instead of signing. Open the visit record to review it.</InfoTip></div>
        {q.isPending ? <p role="status" className="mt-2 text-sm text-slate-600">Loading…</p> : q.isError ? <div className="mt-2"><Unavailable what="Reported problems" /></div>
          : <ResponseList rows={q.data.filter((r) => r.outcome === "disputed")} empty="No problems have been reported." />}
      </Card>
      <CareRequestsPage api={api} />
    </>
  );
}

function ActivityTab() {
  const api = useAwsApi();
  const { activeOrganizationId } = useOrganization();
  const q = useQuery({ queryKey: ["family-office-activity", activeOrganizationId], retry: false, enabled: !!activeOrganizationId, queryFn: async () => (await api.get<{ activity: ActivityRow[] }>("/v1/family-office/activity", { organizationId: activeOrganizationId })).activity });
  if (q.isPending) return <p role="status" className="text-sm text-slate-600">Loading…</p>;
  if (q.isError) return <Unavailable what="Activity" />;
  return (
    <Card className="p-3">
      <div className="flex items-center gap-1.5"><h2 className="text-base font-semibold">Access and activity</h2><InfoTip label="About Access and activity">Parent sign-ins and activity. Newest first. Last sign-in for each parent is on the Parents tab.</InfoTip></div>
      {q.data.length === 0 ? <p className="mt-2 text-sm text-slate-700">Nothing recorded yet.</p> : (
        <ul className="mt-2 divide-y divide-slate-100">
          {q.data.map((a, i) => <li key={`${a.occurredAt}-${i}`} className="py-2 text-sm"><span className="font-medium">{label(a)}</span>{a.representativeName ? ` · ${a.representativeName}` : ""}{a.clientName ? ` · ${a.clientName}` : ""}<span className="block text-xs text-slate-600">{stamp(a.occurredAt)}</span></li>)}
        </ul>)}
    </Card>
  );
}
