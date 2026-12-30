import { useState } from "react";
import { Button, Card } from "@carelik/ui";
import { isSwitchedOff } from "./home-labels-data";
import { useOrganization } from "@/providers/organization-provider";
import { Link } from "react-router-dom";
import { caregiverName, useCaregivers } from "./care-team-admin";
import { FAMILY_LABEL, FLAG_LABEL, REASON_LABEL, REVIEW_LABEL, useOperationalOverrides, useOverrideCommand, type OoGap, type OverrideFamily } from "./operational-overrides-data";
import { InfoTip } from "./ui/info-tip";

const field = "mt-1 block w-full rounded-lg border border-slate-200 px-2.5 py-1.5 text-sm";
const lab = "block text-xs font-medium text-slate-600";
const err = (e: unknown, fallback: string) => (e instanceof Error ? e.message : fallback);
const when = (iso: string | null) => (iso ? new Date(iso).toLocaleString(undefined, { month: "2-digit", day: "2-digit", year: "numeric", hour: "numeric", minute: "2-digit" }) : "");

/** Caregivers whose background clearance, or its paperwork, is missing: each one named and linked to the record where it is fixed. */
function RequirementGaps({ gaps }: { gaps: OoGap[] }) {
  const names = new Map((useCaregivers().data ?? []).map((c) => [c.caregiverRecordId, caregiverName(c)] as const));
  if (gaps.length === 0) return null;
  // The server sends these rows with camel-case keys; the older spelling is read too so nothing goes blank.
  const idOf = (g: OoGap) => (g as OoGap & { caregiverRecordId?: string }).caregiverRecordId ?? g.caregiver_record_id;
  return (
    <div data-testid="requirement-gaps"><h3 className="text-sm font-medium">Worker requirements</h3>
      <ul className="text-sm">{gaps.map((g) => { const id = idOf(g); return (
        <li key={`${id}-${g.requirement}`} className="flex flex-wrap items-center gap-x-2 border-t border-slate-100 py-1">
          {id ? <Link className="font-semibold text-og-link underline" to={`/care-team/${id}?tab=readiness`}>{names.get(id) ?? "Open the caregiver"}</Link> : null}
          <span>{g.gap === "clearance_missing" ? "Clearance missing" : "Clearance obtained, paperwork missing"} ({g.requirement}){g.statement ? `: ${g.statement}` : ""}</span>
        </li>); })}</ul></div>
  );
}

function FlagRow({ id, text }: { id: string; text: string }) {
  const run = useOverrideCommand();
  const [note, setNote] = useState(""); const [error, setError] = useState<string | null>(null); const [busy, setBusy] = useState(false);
  return (
    <li className="space-y-1 border-t border-slate-100 py-2 text-sm">
      <p>{text}</p>
      <div className="flex flex-wrap items-end gap-2">
        <label className={lab + " grow"}>Note<input className={field} value={note} maxLength={1000} onChange={(e) => setNote(e.target.value)} /></label>
        <Button type="button" variant="secondary" className="min-h-11" disabled={busy} onClick={async () => { setBusy(true); setError(null); try { await run({ action: "resolve_flag", flagId: id, note }); } catch (c) { setError(err(c, "Not saved.")); } finally { setBusy(false); } }}>Mark handled</Button>
      </div>
      {error ? <p role="alert" className="text-red-700">{error}</p> : null}
    </li>
  );
}

function ReportRow({ r }: { r: { id: string; reason_code: string; reason: string | null; notes: string | null; started_at: string; ended_at: string | null; status: string; time_source: string } }) {
  const run = useOverrideCommand();
  const [decision, setDecision] = useState("recorded_non_billable"); const [note, setNote] = useState(""); const [error, setError] = useState<string | null>(null); const [busy, setBusy] = useState(false);
  return (
    <li className="space-y-1 border-t border-slate-100 py-2 text-sm">
      <p>Care reported by a caregiver: {REASON_LABEL[r.reason_code] ?? r.reason_code}. {when(r.started_at)}{r.ended_at ? ` to ${when(r.ended_at)}` : " (not finished)"}{r.time_source === "stated_by_caregiver" ? " (times stated by the caregiver)" : ""}.</p>
      {r.reason ? <p className="text-slate-600">{r.reason}</p> : null}
      {r.status === "submitted" ? (
        <div className="flex flex-wrap items-end gap-2">
          <label className={lab}>Outcome<select className={field} value={decision} onChange={(e) => setDecision(e.target.value)}>{Object.entries(REVIEW_LABEL).map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select></label>
          <label className={lab + " grow"}>Note<input className={field} value={note} maxLength={1000} onChange={(e) => setNote(e.target.value)} /></label>
          <Button type="button" variant="secondary" className="min-h-11" disabled={busy} onClick={async () => { setBusy(true); setError(null); try { await run({ action: "review_care_report", reportId: r.id, decision, note }); } catch (c) { setError(err(c, "Not saved.")); } finally { setBusy(false); } }}>Save review</Button>
        </div>
      ) : <p className="text-xs text-slate-600">Waiting for the caregiver to finish.</p>}
      {error ? <p role="alert" className="text-red-700">{error}</p> : null}
    </li>
  );
}

/** Action Needed: care that continued despite an administrative exception, and care the caregiver reported. Nothing here stops care; a note closes each item. */
export function OperationalExceptionsSection({ enabled }: { enabled: boolean }) {
  const q = useOperationalOverrides(enabled);
  if (!enabled || q.isLoading) return null;
  if (q.isError) return isSwitchedOff(q.error) ? null : <p role="alert" className="text-sm text-red-700">Operational exceptions could not be loaded.</p>;
  const c = q.data?.continuity; const s = q.data?.scheduling;
  const flags = c?.flags ?? []; const reports = c?.reports ?? []; const unreserved = s?.unreserved_shifts ?? [];
  if (flags.length + reports.length + unreserved.length === 0) return null;
  return (
    <Card data-testid="operational-exceptions" className="space-y-2 p-4">
      <div className="flex items-center gap-1.5"><h2 className="text-base font-semibold text-slate-900">Care exceptions to review</h2><InfoTip label="About Care exceptions to review">Care that went ahead under an exception and still needs a review. Care was not stopped for any of these. Reviewing them does not authorize future care or make anything billable.</InfoTip></div>
      {flags.length ? <ul>{flags.map((f) => <FlagRow key={f.id} id={f.id} text={`${FLAG_LABEL[f.kind] ?? f.kind}. ${f.detail ?? ""}`.trim()} />)}</ul> : null}
      {reports.length ? <ul>{reports.map((r) => <ReportRow key={r.id} r={r} />)}</ul> : null}
      {unreserved.length ? <p className="text-sm">{unreserved.length} upcoming shift{unreserved.length === 1 ? " is" : "s are"} scheduled without reserved authorized time, by a recorded decision.</p> : null}
    </Card>
  );
}

const ROLES = ["organization_admin", "manager", "scheduler", "coordinator"] as const;
const FAMILIES = Object.keys(FAMILY_LABEL) as OverrideFamily[];
// Record authorizations (migration 0170), separate from scheduling overrides. They exist once the server has 0170.
const AUTHORIZATIONS = [
  { family: "background_check", label: "Approve background checks", roles: ["organization_admin", "manager"] },
  { family: "cpr_tb_extension", label: "Extend CPR/TB dates", roles: ["manager"] },
] as const;

/** Owner only: who may decide each kind of override, the agency's work-hour limits, and worker requirements that are missing or only missing paperwork. */
export function OverrideSettingsSection({ enabled }: { enabled: boolean }) {
  const q = useOperationalOverrides(enabled);
  const run = useOverrideCommand();
  const newRules = useOrganization().hasPermission("caregivers.compliance.extend"); // true for the Owner once migration 0170 is applied
  const [mode, setMode] = useState<"off" | "warn" | "block">("warn");
  const [daily, setDaily] = useState("8"); const [weekly, setWeekly] = useState("40"); const [basis, setBasis] = useState("");
  const [error, setError] = useState<string | null>(null); const [msg, setMsg] = useState<string | null>(null);
  if (!enabled || !q.data || !q.data.families.includes("worker_documentation")) return null;
  const d = q.data;
  const act = async (body: Record<string, unknown>, ok: string) => { setError(null); setMsg(null); try { await run(body); setMsg(ok); } catch (c) { setError(err(c, "Not saved. Try again.")); } };
  const has = (f: string, r: string) => d.delegations.some((x) => x.family === f && x.role === r);
  return (
    <Card data-testid="override-settings" className="space-y-3 p-4">
      <div className="flex items-center gap-1.5"><h2 className="text-base font-semibold text-slate-900">Who can decide, and work-hour limits</h2><InfoTip label="About Who can decide, and work-hour limits">Who may approve scheduling overrides and the work-hour limits. Legally required background clearance cannot be overridden by anyone. A missing clearance and missing paperwork for a clearance already obtained are shown separately below.</InfoTip></div>
      {newRules ? <p className="text-xs text-slate-600">Only you, the Owner, can make scheduling overrides.</p> : <fieldset className="space-y-1"><legend className="text-sm font-medium">Managers who may record decisions</legend>
        {FAMILIES.map((f) => <div key={f} className="flex flex-wrap items-center gap-3 text-sm"><span className="w-48">{FAMILY_LABEL[f]}</span>{ROLES.map((r) => <label key={r} className="flex items-center gap-1"><input type="checkbox" checked={has(f, r)} onChange={(e) => void act({ action: "set_delegation", family: f, role: r, enabled: e.target.checked, reason: "Changed in settings" }, "Saved.")} />{r.replace("organization_", "").replace("_", " ")}</label>)}</div>)}
      </fieldset>}
      {newRules ? <fieldset className="space-y-1"><legend className="text-sm font-medium">Who may approve records (besides you)</legend>
        {AUTHORIZATIONS.map((a) => <div key={a.family} className="flex flex-wrap items-center gap-3 text-sm"><span className="w-48">{a.label}</span>{a.roles.map((r) => <label key={r} className="flex items-center gap-1"><input type="checkbox" checked={has(a.family, r)} onChange={(e) => void act({ action: "set_delegation", family: a.family, role: r, enabled: e.target.checked, reason: "Changed in settings" }, "Saved.")} />{r.replace("organization_", "").replace("_", " ")}</label>)}</div>)}
      </fieldset> : null}
      <form className="grid gap-2 sm:grid-cols-4" onSubmit={(e) => { e.preventDefault(); void act({ action: "set_work_hour_policy", mode, maxDailyMinutes: Math.round(Number(daily) * 60), maxWeeklyMinutes: Math.round(Number(weekly) * 60), basis }, "Work-hour policy saved."); }}>
        <label className={lab}>Limits<select className={field} value={mode} onChange={(e) => setMode(e.target.value as typeof mode)}><option value="off">Off</option><option value="warn">Warn</option><option value="block">Block unless decided</option></select></label>
        <label className={lab}>Hours per day<input className={field} inputMode="decimal" value={daily} onChange={(e) => setDaily(e.target.value)} /></label>
        <label className={lab}>Hours per week<input className={field} inputMode="decimal" value={weekly} onChange={(e) => setWeekly(e.target.value)} /></label>
        <label className={lab}>Reason<input className={field} value={basis} maxLength={1000} onChange={(e) => setBasis(e.target.value)} /></label>
        <Button type="submit" variant="secondary" className="min-h-11">Save limits</Button>
      </form>
      {d.workHourPolicy?.applies ? <p className="text-xs text-slate-600">Current: {Math.round((d.workHourPolicy.max_daily_minutes ?? 0) / 60)} h per day, {Math.round((d.workHourPolicy.max_weekly_minutes ?? 0) / 60)} h per week.</p> : null}
      <RequirementGaps gaps={d.requirementGaps} />
      {error ? <p role="alert" className="text-sm text-red-700">{error}</p> : null}
      {msg ? <p role="status" className="text-sm text-green-800">{msg}</p> : null}
    </Card>
  );
}
