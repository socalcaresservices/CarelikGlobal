// Agency side of 0140 (switch familyAccess): who may sign in to see THIS client. Invite by email, resend, allow or hide hours, revoke. The database decides who may manage
// (care_requests.manage: Owner, Administrator, Manager, Scheduler, Coordinator); the card only reflects it. Where the feature is not switched on the card does not appear.
import { useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Button, Card } from "@carelik/ui";
import { useOrganization } from "@/providers/organization-provider";
import { useAwsApi } from "./aws-workspace";

interface Person { representativeId: string; entitlementId: string; displayName: string | null; loginEmail: string; status: "invited" | "active"; canViewHours: boolean; invitedAt: string; sendCount: number; firstSignedInAt: string | null }
const msg = (e: unknown, fallback: string) => (e instanceof Error && e.message ? e.message : fallback);

export function FamilyAccessCard({ clientId }: { clientId: string }) {
  const api = useAwsApi();
  const cache = useQueryClient();
  const { activeOrganizationId, hasPermission } = useOrganization();
  const key = ["family-access", activeOrganizationId, clientId];
  const q = useQuery({ queryKey: key, retry: false, enabled: hasPermission("care_requests.manage"), queryFn: () => api.get<{ people: Person[] }>(`/v1/clients/${clientId}/family-access`, { organizationId: activeOrganizationId }) });
  const [email, setEmail] = useState(""); const [name, setName] = useState(""); const [hours, setHours] = useState(false); const [note, setNote] = useState<string | null>(null);
  const done = useRef<HTMLParagraphElement>(null);
  const refresh = () => cache.invalidateQueries({ queryKey: key });
  const invite = useMutation({
    mutationFn: () => api.post(`/v1/clients/${clientId}/family-access`, { organizationId: activeOrganizationId, email, displayName: name || undefined, canViewHours: hours }),
    onSuccess: () => { setNote(`Invitation sent to ${email.trim()}.`); setEmail(""); setName(""); setHours(false); void refresh(); },
  });
  const resend = useMutation({ mutationFn: (p: Person) => api.post(`/v1/family-access/${p.representativeId}/resend`, { organizationId: activeOrganizationId }), onSuccess: () => { setNote("Invitation sent again."); void refresh(); } });
  const setHoursFor = useMutation({ mutationFn: (p: Person) => api.post(`/v1/family-access/entitlements/${p.entitlementId}/hours`, { organizationId: activeOrganizationId, canViewHours: !p.canViewHours }), onSuccess: () => void refresh() });
  const revoke = useMutation({ mutationFn: (p: Person) => api.post(`/v1/family-access/entitlements/${p.entitlementId}/revoke`, { organizationId: activeOrganizationId }), onSuccess: () => { setNote("Access removed. They can no longer sign in to this client."); void refresh(); } });
  if (!hasPermission("care_requests.manage") || q.isError || q.isPending || !Array.isArray(q.data?.people)) return null;      // not allowed, or the feature is not switched on in this environment
  const err = invite.error ?? resend.error ?? setHoursFor.error ?? revoke.error;
  return (
    <Card className="p-3" id="family-access">
      <h2 className="text-base font-semibold">Family access</h2>
      <p className="mt-1 text-sm text-slate-600">People who may sign in to see this client's schedule and make care requests. Each person has their own sign-in. Old shared links keep working until you replace them.</p>
      {q.data!.people.length === 0 ? <p className="mt-3 text-sm text-slate-700">Nobody has been invited yet.</p> : (
        <ul className="mt-3 divide-y divide-slate-100">
          {q.data!.people.map((p) => (
            <li key={p.entitlementId} className="flex flex-wrap items-center gap-x-3 gap-y-1 py-2 text-sm">
              <span className="min-w-0 flex-1"><strong>{p.displayName || p.loginEmail}</strong>{p.displayName ? <span className="text-slate-600"> · {p.loginEmail}</span> : null}
                <span className="ml-2 rounded-full bg-slate-100 px-2 py-0.5 text-xs">{p.status === "active" ? "Signed in" : "Invited"}</span></span>
              <label className="inline-flex min-h-11 items-center gap-1"><input type="checkbox" checked={p.canViewHours} disabled={setHoursFor.isPending} onChange={() => setHoursFor.mutate(p)} /> Can see hours</label>
              {p.status === "invited" ? <button type="button" className="min-h-11 px-2 underline" disabled={resend.isPending} onClick={() => resend.mutate(p)}>Resend</button> : null}
              <button type="button" className="min-h-11 px-2 text-red-700 underline" disabled={revoke.isPending} onClick={() => { if (window.confirm(`Remove ${p.displayName || p.loginEmail}'s access to this client?`)) revoke.mutate(p); }}>Remove access</button>
            </li>))}
        </ul>)}
      <form className="mt-3 grid gap-2 sm:grid-cols-2" onSubmit={(e) => { e.preventDefault(); setNote(null); invite.mutate(); }}>
        <label className="block text-sm font-medium">Name<input value={name} onChange={(e) => setName(e.target.value)} maxLength={120} className="mt-1 block min-h-11 w-full rounded-lg border border-slate-300 px-3" /></label>
        <label className="block text-sm font-medium">Email<input required type="email" value={email} onChange={(e) => setEmail(e.target.value)} className="mt-1 block min-h-11 w-full rounded-lg border border-slate-300 px-3" /></label>
        <label className="inline-flex min-h-11 items-center gap-2 text-sm sm:col-span-2"><input type="checkbox" checked={hours} onChange={(e) => setHours(e.target.checked)} /> Allow this person to see authorised and remaining hours (hours only, never rates)</label>
        <Button type="submit" disabled={invite.isPending || !email} className="min-h-11 sm:col-span-2">{invite.isPending ? "Sending…" : "Send invitation"}</Button>
      </form>
      {note ? <p ref={done} role="status" className="mt-2 text-sm text-teal-800">{note}</p> : null}
      {err ? <p role="alert" className="mt-2 rounded-xl bg-red-50 p-2 text-sm">{msg(err, "That did not work. Nothing was changed.")}</p> : null}
    </Card>
  );
}
