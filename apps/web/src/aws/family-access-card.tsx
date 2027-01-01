// Agency side of 0140 (switch familyAccess): who may sign in to see THIS client. Invite by email, resend, allow or hide hours, revoke. The database decides who may manage
// (care_requests.manage: Owner, Administrator, Manager, Scheduler, Coordinator); the card only reflects it. Where the feature is not switched on the card does not appear.
import { InviteLanguageSelect } from "./invite-language";
import { inviteLanguageBody, type InviteLanguage } from "./invite-language-model";
import { useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Button, Card } from "@carelik/ui";
import { useOrganization } from "@/providers/organization-provider";
import { useAwsApi } from "./aws-workspace";
import { FAMILY_RELATIONSHIPS, relationshipLabel } from "./family-portal";
import { InfoTip } from "./ui/info-tip";
import { saveFailed, useUnsavedChanges } from "./unsaved-changes";
import { UnsavedNote } from "./unsaved-changes-ui";

interface Person { representativeId: string; entitlementId: string; displayName: string | null; loginEmail: string; status: "invited" | "active"; canViewHours: boolean; invitedAt: string; sendCount: number; firstSignedInAt: string | null; relationship?: string | null; relationshipOther?: string | null; canSign?: boolean }
interface Details { relationship: string; relationshipOther: string; canSign: boolean; canViewHours: boolean }

/** A shortcut near the top of the client profile to the one Family access card below. It shares the card's query (one request) and shows only where the card itself shows: no second record, no second list. */
export function FamilyAccessShortcut({ clientId }: { clientId: string }) {
  const api = useAwsApi();
  const { activeOrganizationId, hasPermission } = useOrganization();
  const q = useQuery({ queryKey: ["family-access", activeOrganizationId, clientId], retry: false, enabled: hasPermission("care_requests.manage"), queryFn: () => api.get<{ people: Person[] }>(`/v1/clients/${clientId}/family-access`, { organizationId: activeOrganizationId }) });
  if (!hasPermission("care_requests.manage") || q.isError || q.isPending || !Array.isArray(q.data?.people)) return null;
  const go = () => { const el = document.getElementById("family-access"); el?.scrollIntoView?.({ behavior: "smooth", block: "start" }); el?.focus?.({ preventScroll: true }); };
  return <button type="button" onClick={go} data-testid="manage-family-access" className="min-h-11 rounded-lg border border-violet-300 bg-violet-50 px-3 text-sm font-semibold text-violet-900">Manage Family Access ({q.data!.people.length})</button>;
}

export function FamilyAccessCard({ clientId }: { clientId: string }) {
  const api = useAwsApi();
  const cache = useQueryClient();
  const { activeOrganizationId, hasPermission } = useOrganization();
  const key = ["family-access", activeOrganizationId, clientId];
  const q = useQuery({ queryKey: key, retry: false, enabled: hasPermission("care_requests.manage"), queryFn: () => api.get<{ people: Person[] }>(`/v1/clients/${clientId}/family-access`, { organizationId: activeOrganizationId }) });
  const [email, setEmail] = useState(""); const [name, setName] = useState(""); const [hours, setHours] = useState(false); const [rel, setRel] = useState(""); const [other, setOther] = useState(""); const [sign, setSign] = useState(false); const [lang, setLang] = useState<InviteLanguage>(""); const [note, setNote] = useState<string | null>(null);
  const done = useRef<HTMLParagraphElement>(null);
  const inviteDirty = email !== "" || name !== "" || rel !== "" || other !== "" || sign || hours;
  useUnsavedChanges(inviteDirty);
  const refresh = () => cache.invalidateQueries({ queryKey: key });
  const invite = useMutation({
    mutationFn: () => api.post(`/v1/clients/${clientId}/family-access`, { organizationId: activeOrganizationId, email, displayName: name || undefined, canViewHours: hours, relationship: rel, relationshipOther: rel === "other" ? other : undefined, canSign: sign, ...inviteLanguageBody(lang) }),
    onSuccess: () => { setNote(`Invitation sent to ${email.trim()}.`); setEmail(""); setName(""); setHours(false); setRel(""); setOther(""); setSign(false); void refresh(); },
  });
  const resend = useMutation({ mutationFn: (p: Person) => api.post(`/v1/family-access/${p.representativeId}/resend`, { organizationId: activeOrganizationId }), onSuccess: () => { setNote("Invitation sent again."); void refresh(); } });
  const saveDetails = useMutation({ mutationFn: (v: { p: Person; d: Details }) => api.post(`/v1/family-access/entitlements/${v.p.entitlementId}/details`, { organizationId: activeOrganizationId, relationship: v.d.relationship, relationshipOther: v.d.relationship === "other" ? v.d.relationshipOther : undefined, canSign: v.d.canSign, canViewHours: v.d.canViewHours }), onSuccess: () => { setNote("Changes saved. The change is recorded in the history."); void refresh(); } });
  const revoke = useMutation({ mutationFn: (p: Person) => api.post(`/v1/family-access/entitlements/${p.entitlementId}/revoke`, { organizationId: activeOrganizationId }), onSuccess: () => { setNote("Access removed. They can no longer sign in to this client."); void refresh(); } });
  if (!hasPermission("care_requests.manage") || q.isError || q.isPending || !Array.isArray(q.data?.people)) return null;      // not allowed, or the feature is not switched on in this environment
  const err = invite.error ?? resend.error ?? saveDetails.error ?? revoke.error;
  return (
    <Card className="p-3" id="family-access" tabIndex={-1}>
      <div className="flex items-center gap-1.5"><h2 className="text-base font-semibold">Family access</h2><InfoTip label="About Family access">People who may sign in to see this client&apos;s schedule and request care. People who may sign in to see this client's schedule and make care requests. Each person has their own sign-in. Old shared links keep working until you replace them.</InfoTip></div>
      {q.data!.people.length === 0 ? <p className="mt-3 text-sm text-slate-700">Nobody has been invited yet.</p> : (
        <ul className="mt-3 divide-y divide-slate-100">
          {q.data!.people.map((p) => (
            <PersonRow key={p.entitlementId} p={p} saving={saveDetails.isPending} resending={resend.isPending} removing={revoke.isPending} onSave={(d) => saveDetails.mutate({ p, d })} onResend={() => resend.mutate(p)} onRemove={() => { if (window.confirm(`Remove ${p.displayName || p.loginEmail}'s access to this client?`)) revoke.mutate(p); }} />))}
        </ul>)}
      <form className="mt-3 grid gap-2 sm:grid-cols-2" onSubmit={(e) => { e.preventDefault(); setNote(null); invite.mutate(); }}>
        <label className="block text-sm font-medium">Name<input value={name} onChange={(e) => setName(e.target.value)} maxLength={120} className="mt-1 block min-h-11 w-full rounded-lg border border-slate-300 px-3" /></label>
        <label className="block text-sm font-medium">Email<input required type="email" value={email} onChange={(e) => setEmail(e.target.value)} className="mt-1 block min-h-11 w-full rounded-lg border border-slate-300 px-3" /></label>
        <label className="block text-sm font-medium">Relationship to the client<select required value={rel} onChange={(e) => setRel(e.target.value)} className="mt-1 block min-h-11 w-full rounded-lg border border-slate-300 bg-white px-3"><option value="">Choose…</option>{FAMILY_RELATIONSHIPS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></label>
        {rel === "other" ? <label className="block text-sm font-medium">Specify the relationship<input required value={other} onChange={(e) => setOther(e.target.value)} maxLength={100} className="mt-1 block min-h-11 w-full rounded-lg border border-slate-300 px-3" /></label> : null}
        <label className="inline-flex min-h-11 items-center gap-2 text-sm sm:col-span-2"><input type="checkbox" checked={sign} onChange={(e) => setSign(e.target.checked)} /> Authorized to sign completed visits (a relationship alone never allows this)</label>
        <label className="inline-flex min-h-11 items-center gap-2 text-sm sm:col-span-2"><input type="checkbox" checked={hours} onChange={(e) => setHours(e.target.checked)} /> Allow this person to see authorized and remaining hours (hours only, never rates)</label>
        <div className="sm:col-span-2"><InviteLanguageSelect id="family-invite-language" value={lang} onChange={setLang} /></div>
        <Button type="submit" disabled={invite.isPending || !email || !rel || (rel === "other" && other.trim().length < 2)} className="min-h-11">{invite.isPending ? "Saving..." : "Send invitation"}</Button>
        <div className="flex items-center"><UnsavedNote show={inviteDirty && !invite.isPending} /></div>
      </form>
      {note ? <p ref={done} role="status" className="mt-2 text-sm text-teal-800">{note}</p> : null}
      {err ? <p role="alert" className="mt-2 rounded-xl bg-red-50 p-2 text-sm">{saveFailed(err)}</p> : null}
    </Card>
  );
}

/** One authorized person for this client: relationship, signing authority and hours are saved together and recorded in the audit history. */
function PersonRow({ p, saving, resending, removing, onSave, onResend, onRemove }: { p: Person; saving: boolean; resending: boolean; removing: boolean; onSave: (d: Details) => void; onResend: () => void; onRemove: () => void }) {
  const start: Details = { relationship: p.relationship ?? "", relationshipOther: p.relationshipOther ?? "", canSign: p.canSign === true, canViewHours: p.canViewHours };
  const [d, setD] = useState<Details>(start);
  const dirty = d.relationship !== start.relationship || d.relationshipOther !== start.relationshipOther || d.canSign !== start.canSign || d.canViewHours !== start.canViewHours;
  useUnsavedChanges(dirty);
  const valid = d.relationship !== "" && (d.relationship !== "other" || d.relationshipOther.trim().length >= 2);
  return (
    <li className="space-y-2 py-3 text-sm" data-testid="family-person">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <span className="min-w-0 flex-1"><strong>{p.displayName || p.loginEmail}</strong>{p.displayName ? <span className="text-slate-600"> · {p.loginEmail}</span> : null}
          <span className="ml-2 rounded-full bg-slate-100 px-2 py-0.5 text-xs">{p.status === "active" ? "Signed in" : "Invited"}</span>
          <span className="ml-2 text-xs text-slate-600">{relationshipLabel(p.relationship, p.relationshipOther)} · {p.canSign ? "May sign visits" : "May not sign visits"}</span></span>
        {p.status === "invited" ? <button type="button" className="min-h-11 px-2 underline" disabled={resending} onClick={onResend}>Resend</button> : null}
        <button type="button" className="min-h-11 px-2 text-red-700 underline" disabled={removing} onClick={onRemove}>Remove access</button>
      </div>
      <div className="grid gap-2 sm:grid-cols-2">
        <label className="block text-xs font-medium">Relationship<select value={d.relationship} onChange={(e) => setD({ ...d, relationship: e.target.value, canSign: e.target.value === "" ? false : d.canSign })} className="mt-1 block min-h-11 w-full rounded-lg border border-slate-300 bg-white px-3 text-sm"><option value="">Choose…</option>{FAMILY_RELATIONSHIPS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></label>
        {d.relationship === "other" ? <label className="block text-xs font-medium">Specify<input value={d.relationshipOther} onChange={(e) => setD({ ...d, relationshipOther: e.target.value })} maxLength={100} className="mt-1 block min-h-11 w-full rounded-lg border border-slate-300 px-3 text-sm" /></label> : null}
        <label className="inline-flex min-h-11 items-center gap-2"><input type="checkbox" checked={d.canSign} disabled={d.relationship === ""} onChange={(e) => setD({ ...d, canSign: e.target.checked })} /> Authorized to sign completed visits</label>
        <label className="inline-flex min-h-11 items-center gap-2"><input type="checkbox" checked={d.canViewHours} onChange={(e) => setD({ ...d, canViewHours: e.target.checked })} /> Can see hours</label>
      </div>
      <div className="flex flex-wrap items-center gap-2"><Button type="button" className="min-h-11" disabled={saving || !dirty || !valid} onClick={() => onSave(d)}>{saving ? "Saving..." : "Save changes"}</Button><UnsavedNote show={dirty && !saving} /></div>
    </li>
  );
}
