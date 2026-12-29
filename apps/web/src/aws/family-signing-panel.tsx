// 0143 (R65, switch familySigning): the agency's view of visits waiting for an authorised family signer, and the reminder intervals. Shown under Visits & EVV > Checked out without signature.
// It appears only when the server answers (the feature is on and the person may read visits). It reads and sets reminders; it never changes hours, payroll, billing or Sandata.
import { useEffect, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "react-router-dom";
import { Button } from "@carelik/ui";
import { useOrganization } from "@/providers/organization-provider";
import { useAwsApi } from "./aws-workspace";
import { relationshipLabel } from "./family-portal";
import { ClientCell, CaregiverCell } from "./report-cells";
import { reportDate, reportDateTime } from "./report-format";
import { InfoTip } from "./ui/info-tip";
import { HelpLine } from "./ui/help-line";

interface Row { clientName?: string | null; duplicateName?: boolean; visitId: string; visitNumber: string | null; serviceDate: string; clientCode: string; caregiverName: string | null; serviceName: string; timeIn: string; timeOut: string; workedMinutes: number | null; status: string; signerName: string | null; signerRelationship: string | null; lastReminderAt: string | null; lastReminderStage: string | null; nextReminderAt: string | null; signedAt: string | null; needsOfficeFollowup: boolean }
interface Settings { firstReminderHours: number; secondReminderHours: number; emailEnabled: boolean }
const STATUS: Record<string, string> = { needs_signature: "Awaiting signer", reported: "Problem reported", signed: "Signed (portal)" };
const STAGE: Record<string, string> = { initial: "Notified", first: "1st reminder", second: "2nd reminder" };
const stamp = (iso: string | null) => (iso ? reportDateTime(iso) : "—");
const hours = (m: number | null) => (m ? `${Math.floor(m / 60)} h ${m % 60} min` : "—");
const input = "min-h-11 rounded-lg border border-slate-300 bg-white px-2";
const rel = (s: string | null) => (s ? s.split(", ").map((r) => relationshipLabel(r)).join(", ") : "—");

export function FamilySigningPanel() {
  const api = useAwsApi();
  const { activeOrganizationId } = useOrganization();
  const org = activeOrganizationId;
  const list = useQuery({ queryKey: ["family-signing-unsigned", org], retry: false, enabled: !!org, queryFn: async () => (await api.get<{ visits: Row[] }>("/v1/family-signing/unsigned", { organizationId: org })).visits });
  if (!list.isSuccess) return null;
  // A signed visit is finished work: it is listed apart, never under "Waiting".
  const waiting = list.data.filter((r) => r.status !== "signed");
  const signed = list.data.filter((r) => r.status === "signed");
  const table = (label: string, rows: Row[]) => <div className="overflow-x-auto"><table className="w-full text-left text-sm" aria-label={label}>
    <thead><tr>{["Client", "Caregiver", "Service date", "Hours", "Status", "Signer", "Reminders", rows.length > 0 && rows.every((r) => r.status === "signed") ? "Signed" : "Follow-up"].map((h) => <th key={h} scope="col" className="whitespace-nowrap border-b border-slate-300 px-2 py-2 font-semibold">{h}</th>)}</tr></thead>
    <tbody>{rows.map((r) => <tr key={r.visitId} className="align-top odd:bg-slate-50">
      <td className="px-2 py-2"><ClientCell name={r.clientName} code={r.clientCode} duplicate={r.duplicateName} /></td><td className="px-2 py-2"><CaregiverCell name={r.caregiverName} /></td><td className="whitespace-nowrap px-2 py-2">{reportDate(r.serviceDate)}</td><td className="whitespace-nowrap px-2 py-2">{hours(r.workedMinutes)}</td>
      <td className="whitespace-nowrap px-2 py-2">{STATUS[r.status] ?? r.status}</td>
      <td className="px-2 py-2">{r.signerName ? <><p className="whitespace-nowrap">{r.signerName}</p><p className="text-xs text-slate-500">{rel(r.signerRelationship)}</p></> : <span className="whitespace-nowrap">No authorised signer</span>}</td>
      <td className="whitespace-nowrap px-2 py-2"><p>Last: {r.lastReminderStage ? `${STAGE[r.lastReminderStage] ?? r.lastReminderStage}, ${stamp(r.lastReminderAt)}` : "none yet"}</p><p className="text-xs text-slate-500">Next: {stamp(r.nextReminderAt)}</p></td>
      <td className="whitespace-nowrap px-2 py-2">{r.status === "signed" ? stamp(r.signedAt) : r.needsOfficeFollowup || (r.status === "needs_signature" && !r.signerName) ? <strong className="text-amber-800">Office follow-up</strong> : "—"}</td>
    </tr>)}</tbody></table></div>;
    return (
    <section className="space-y-3 border-t border-slate-200 pt-4" aria-label="Family signature reminders">
      <div className="flex items-center gap-1.5"><h2 className="text-lg font-semibold">Waiting for a family signer</h2><InfoTip label="About Waiting for a family signer">Visits a family member can sign in the Parent Portal. A signature is a response for office review; it changes no hours, payroll, billing approval or Sandata record. Reminder settings are in <Link className="font-semibold underline" to="/settings/family-signing">Settings</Link>.</InfoTip></div>
      {waiting.length === 0 ? <p className="text-sm">No visits are waiting for a family signer.</p> : table("Waiting for a family signer", waiting)}
      {signed.length > 0 ? <details className="rounded-lg border border-slate-200 bg-white px-3 py-2" data-testid="recently-signed">
        <summary className="min-h-11 cursor-pointer text-sm font-semibold leading-[2.75rem]">Recently signed through the family portal ({signed.length})</summary>
        <HelpLine>Signed in the last 30 days. Nothing more is needed for these visits; they are kept here so the office can see the signature arrived.</HelpLine>
        {table("Recently signed through the family portal", signed)}
      </details> : null}
    </section>
  );
}

/** Reminder timing and email for family signers (moved here from the Signatures view: configuration belongs in Settings). It changes no hours, payroll, billing or Sandata record. */
export function FamilySigningSettings() {
  const api = useAwsApi();
  const cache = useQueryClient();
  const { activeOrganizationId, hasPermission } = useOrganization();
  const org = activeOrganizationId;
  const settings = useQuery({ queryKey: ["family-signing-settings", org], retry: false, enabled: !!org, queryFn: async () => (await api.get<{ settings: Settings }>("/v1/family-signing/settings", { organizationId: org })).settings });
  const [first, setFirst] = useState("24"); const [second, setSecond] = useState("48"); const [email, setEmail] = useState(true);
  useEffect(() => { if (settings.data) { setFirst(String(settings.data.firstReminderHours)); setSecond(String(settings.data.secondReminderHours)); setEmail(settings.data.emailEnabled); } }, [settings.data]);
  const save = useMutation({
    mutationFn: () => api.post("/v1/family-signing/settings", { organizationId: org, firstReminderHours: Number(first), secondReminderHours: Number(second), emailEnabled: email }),
    onSuccess: () => void cache.invalidateQueries({ queryKey: ["family-signing-settings", org] }),
  });
  const invalid = !(Number(first) >= 1 && Number(second) > Number(first) && Number(second) <= 720);
  return (
    <section className="max-w-3xl space-y-3" aria-label="Family signature reminders">
      <div className="flex items-center gap-1.5"><h1 className="text-xl font-bold tracking-tight text-og-ink">Family signature reminders</h1><InfoTip label="About Family signature reminders">Reminder timing for visits waiting on a family signature.</InfoTip></div>
      {settings.isError ? <p role="alert" className="text-sm text-slate-700">Family signing is not turned on for your agency yet.</p> : null}
      {settings.data ? <div className="flex flex-wrap items-end gap-3">
        <label className="text-sm font-medium">First reminder after (hours)<input type="number" min={1} max={719} value={first} onChange={(e) => setFirst(e.target.value)} disabled={!hasPermission("visits.manage")} className={`${input} block w-28`} /></label>
        <label className="text-sm font-medium">Second reminder, then office follow-up (hours)<input type="number" min={2} max={720} value={second} onChange={(e) => setSecond(e.target.value)} disabled={!hasPermission("visits.manage")} className={`${input} block w-28`} /></label>
        <label className="flex min-h-11 items-center gap-2 text-sm"><input type="checkbox" checked={email} onChange={(e) => setEmail(e.target.checked)} disabled={!hasPermission("visits.manage")} className="h-5 w-5" /> Email verified signers (no client details)</label>
        {hasPermission("visits.manage") ? <Button type="button" disabled={invalid || save.isPending} onClick={() => save.mutate()}>Save reminders</Button> : null}
        {invalid ? <p role="alert" className="text-sm text-red-700">The second reminder must come after the first, within 30 days.</p> : null}
        {save.isError ? <p role="alert" className="text-sm text-red-700">Not saved. Try again.</p> : null}
        {save.isSuccess ? <p role="status" className="text-sm text-teal-800">Changes saved.</p> : null}
      </div> : null}
    </section>
  );
}
