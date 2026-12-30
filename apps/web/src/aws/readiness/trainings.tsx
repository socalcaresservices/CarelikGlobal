import { useQuery, useQueryClient } from "@tanstack/react-query";
import { BASE_TRAINING, trainingKey, useCaregiverTrainings, type OnboardingItem, type Requirement } from "./trainings-data";
import { useRef, useState } from "react";
import { Button } from "@carelik/ui";
import { newIdempotencyKey } from "@/lib/sv-backend";
import { useOrganization } from "@/providers/organization-provider";
import { useAwsApi } from "../aws-workspace";
import { reportDate } from "../report-format";
import { NoRestriction, RecordRow, RecordTable, StatusChip, cardClass, linkButton, rowButton } from "../profile-ui";
import { InfoTip } from "../ui/info-tip";
import { confirmLeave, saveFailed, useUnsavedChanges } from "../unsaved-changes";
import { UnsavedNote } from "../unsaved-changes-ui";

const TRAINING_FORM = "training-record-form";
const LIST_FORM = "training-list-form";
const inputClass = "mt-0.5 block w-full rounded-lg border border-slate-200 px-2.5 py-2 text-sm";
const labelClass = "block text-xs font-medium text-slate-700";

const REFRESH = ["caregiver-onboarding", "caregiver-readiness", "aws-caregivers", "caregiver-compliance", "compliance-holds"];

function chip(i: OnboardingItem) {
  if (i.state === "expired") return <StatusChip tone="bad">Expired</StatusChip>;
  if (i.state === "waived") return <StatusChip tone="neutral">Waived</StatusChip>;
  if (i.state === "done") return <><StatusChip tone="ok"><span aria-hidden="true">✓ </span>Done</StatusChip>{i.expiringSoon ? <StatusChip tone="warn">Expires soon</StatusChip> : null}</>;
  return <StatusChip tone={i.required ? "warn" : "neutral"}>Not recorded</StatusChip>;
}

function TrainingRow({ item, caregiverRecordId, canManage }: { item: OnboardingItem; caregiverRecordId: string; canManage: boolean }) {
  const api = useAwsApi();
  const qc = useQueryClient();
  const { activeOrganizationId } = useOrganization();
  const [panel, setPanel] = useState<null | "record" | "reopen">(null);
  const [f, setF] = useState({ date: "", expires: "", reason: "" });
  const [state, setState] = useState<{ busy: boolean; error: string | null; done: string | null }>({ busy: false, error: null, done: null });
  const key = useRef(newIdempotencyKey());
  const set = (k: keyof typeof f) => (v: string) => { setF((o) => ({ ...o, [k]: v })); key.current = newIdempotencyKey(); };
  const dirty = panel !== null && Object.values(f).some((v) => v.trim() !== "");
  useUnsavedChanges(dirty, TRAINING_FORM);
  const toggle = (p: "record" | "reopen") => confirmLeave(() => { setState({ busy: false, error: null, done: null }); setF({ date: "", expires: "", reason: "" }); setPanel(panel === p ? null : p); }, TRAINING_FORM);
  const recorded = item.state === "done" || item.state === "waived";
  const id = `${item.key}-${caregiverRecordId}`;

  async function save() {
    const reopen = panel === "reopen";
    if (reopen && f.reason.trim().length < 3) return setState({ busy: false, error: "Give a reason to reopen.", done: null });
    if (!reopen && f.date && f.expires && f.expires < f.date) return setState({ busy: false, error: "The expiry date is before the completion date.", done: null });
    setState({ busy: true, error: null, done: null });
    try {
      await api.post(`/v1/caregivers/${encodeURIComponent(caregiverRecordId)}/onboarding/items`, {
        organizationId: activeOrganizationId, requirementKey: item.key, action: reopen ? "reopen" : "complete",
        ...(reopen ? { reason: f.reason.trim() } : { completedOn: f.date || null, expiresOn: f.expires || null }),
      }, { idempotencyKey: key.current });
      for (const k of REFRESH) await qc.invalidateQueries({ queryKey: [k] });
      key.current = newIdempotencyKey();
      setPanel(null); setF({ date: "", expires: "", reason: "" });
      setState({ busy: false, error: null, done: "Changes saved." });
    } catch (cause) { setState({ busy: false, error: saveFailed(cause), done: null }); }
  }

  const effect = !item.required ? <NoRestriction />
    : item.key === BASE_TRAINING ? <span className="text-[13px] text-og-sub">Needed for work approval</span>
    : <><NoRestriction /><p className="text-xs font-normal text-og-sub">Needed to finish onboarding</p></>;
  return (
    <RecordRow requirement={item.key} testId={`training-${item.key}`} name={<>{item.label}{item.required ? null : <span className="ml-1.5 text-xs font-normal text-og-sub">Optional</span>}</>}
      status={<div className="flex flex-wrap items-center gap-1.5">{chip(item)}</div>}
      date={<>
        {item.completedOn ? `Completed ${reportDate(item.completedOn)}` : null}
        {item.expiresOn ? <p className="text-xs font-normal text-og-sub">Expires {reportDate(item.expiresOn)}</p> : null}
      </>}
      effect={effect}
      action={canManage ? (
        <div className="flex flex-wrap gap-x-3">
          {!recorded || item.expiringSoon ? <button type="button" className={linkButton} aria-expanded={panel === "record"} aria-label={`Record ${item.label}`} onClick={() => toggle("record")}>{recorded ? "Renew" : "Record"}</button> : null}
          {recorded || item.state === "expired" ? <button type="button" className={linkButton} aria-expanded={panel === "reopen"} aria-label={`Reopen ${item.label}`} onClick={() => toggle("reopen")}>Reopen</button> : null}
        </div>
      ) : null}
      panel={panel || state.error || state.done ? <>
        {panel === "record" ? (
          <form className="mt-2 grid gap-2 sm:grid-cols-[1fr_1fr_auto] sm:items-end" onSubmit={(e) => { e.preventDefault(); void save(); }}>
            <div><label htmlFor={`tr-on-${id}`} className={labelClass}>Completed on (blank = today)</label><input id={`tr-on-${id}`} type="date" value={f.date} onChange={(e) => set("date")(e.target.value)} className={inputClass} /></div>
            <div><label htmlFor={`tr-exp-${id}`} className={labelClass}>Expires on (optional)</label><input id={`tr-exp-${id}`} type="date" value={f.expires} min={f.date || undefined} onChange={(e) => set("expires")(e.target.value)} className={inputClass} /></div>
            <Button type="submit" disabled={state.busy}>{state.busy ? "Saving..." : "Save"}</Button>
          </form>
        ) : null}
        {panel === "reopen" ? (
          <form className="mt-2 grid gap-2 sm:grid-cols-[1fr_auto] sm:items-end" onSubmit={(e) => { e.preventDefault(); void save(); }}>
            <div><label htmlFor={`tr-why-${id}`} className={labelClass}>Reason (required). Reopening clears the recorded date.</label><input id={`tr-why-${id}`} value={f.reason} maxLength={500} onChange={(e) => set("reason")(e.target.value)} className={inputClass} /></div>
            <Button type="submit" disabled={state.busy}>{state.busy ? "Saving..." : "Save"}</Button>
          </form>
        ) : null}
        <UnsavedNote show={dirty && !state.busy} />
        {state.error ? <p role="alert" className="mt-1 text-sm text-red-700">{state.error}</p> : null}
        {state.done ? <p role="status" className="mt-1 text-sm text-emerald-800">{state.done}</p> : null}
      </> : null} />
  );
}

/** Readiness tab: every training the agency tracks, each with its own status, dates and record form. */
export function CaregiverTrainings({ caregiverRecordId, canManage }: { caregiverRecordId: string; canManage: boolean }) {
  const { hasPermission } = useOrganization();
  const q = useCaregiverTrainings(caregiverRecordId, canManage || hasPermission("readiness.read"));
  if (q.isError) return <div className={`${cardClass} px-[18px] py-3`}><p role="alert" className="text-sm text-red-700">Trainings could not be loaded. Reload the page.</p></div>;
  if (!q.data || q.data.length === 0) return null;
  return (
    <section aria-label="Trainings" data-testid="caregiver-trainings" className={cardClass}>
      <div className="flex items-center gap-1.5 border-b border-og-line px-[18px] py-[17px] max-[900px]:px-3.5">
        <h2 className="text-[15px] font-bold">Trainings</h2>
        <InfoTip label="About Trainings">Each training your agency tracks. Only the one marked Needed for work approval is part of the readiness check; the others do not block shifts.</InfoTip>
      </div>
      <RecordTable label="Trainings" first="Training">
        {q.data.map((i) => <TrainingRow key={i.key} item={i} caregiverRecordId={caregiverRecordId} canManage={canManage} />)}
      </RecordTable>
    </section>
  );
}

type Draft = { key: string | null; label: string; required: boolean; months: string; reason: string };

/** Agency list of trainings (Caregivers page, with the readiness setup): add a name, rename, set required and how long it stays valid. */
export function TrainingList() {
  const api = useAwsApi();
  const qc = useQueryClient();
  const { activeOrganizationId, hasPermission } = useOrganization();
  const canManage = hasPermission("caregivers.manage");
  const q = useQuery({
    queryKey: ["onboarding-requirements", activeOrganizationId],
    queryFn: async () => (await api.get<{ requirements: Requirement[] }>("/v1/onboarding/requirements", { organizationId: activeOrganizationId })).requirements,
    enabled: !!activeOrganizationId && (canManage || hasPermission("readiness.read")), retry: false, staleTime: 15_000,
  });
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [start, setStart] = useState<Draft | null>(null);
  const [state, setState] = useState<{ busy: boolean; error: string | null; done: string | null }>({ busy: false, error: null, done: null });
  const key = useRef(newIdempotencyKey());
  const [use, setUse] = useState<{ key: string; reason: string } | null>(null);   // "Stop using" / "Use again" asks for its reason in place
  const dirty = (!!use && use.reason.trim() !== "") || !!draft && !!start && (draft.label.trim() !== start.label || draft.required !== start.required || draft.months.trim() !== start.months || draft.reason.trim() !== "");
  useUnsavedChanges(dirty, LIST_FORM);
  if (q.isError || !q.data) return null;   // no access, or the list is not available: nothing to manage here
  const all = q.data.filter((r) => r.category === "training");
  const begin = (d: Draft) => confirmLeave(() => { setState({ busy: false, error: null, done: null }); setUse(null); setDraft(d); setStart(d); key.current = newIdempotencyKey(); }, LIST_FORM);
  const edit = (patch: Partial<Draft>) => { setDraft((d) => (d ? { ...d, ...patch } : d)); key.current = newIdempotencyKey(); };

  async function post(body: Record<string, unknown>, done: string) {
    setState({ busy: true, error: null, done: null });
    try {
      await api.post("/v1/onboarding/requirements", { organizationId: activeOrganizationId, ...body }, { idempotencyKey: key.current });
      for (const k of ["onboarding-requirements", "caregiver-onboarding", "caregiver-readiness"]) await qc.invalidateQueries({ queryKey: [k] });
      key.current = newIdempotencyKey();
      setDraft(null); setStart(null); setUse(null);
      setState({ busy: false, error: null, done });
    } catch (cause) { setState({ busy: false, error: saveFailed(cause), done: null }); }
  }
  function save() {
    if (!draft) return;
    const label = draft.label.trim();
    const months = draft.months.trim() === "" ? null : Number(draft.months);
    if (label.length < 2 || label.length > 80) return setState({ busy: false, error: "Enter the training's name (2 to 80 characters).", done: null });
    if (months !== null && (!Number.isInteger(months) || months < 1 || months > 120)) return setState({ busy: false, error: "Valid for is a whole number of months from 1 to 120, or blank for no expiry.", done: null });
    if (draft.reason.trim().length < 3) return setState({ busy: false, error: "Give the reason for the change.", done: null });
    if (all.some((r) => r.requirementKey !== draft.key && r.label.trim().toLowerCase() === label.toLowerCase())) return setState({ busy: false, error: "A training with this name is already on the list.", done: null });
    const old = all.find((r) => r.requirementKey === draft.key);
    // The server replaces the months and the hire type on every change, so both are always sent.
    void post({
      requirementKey: draft.key ?? trainingKey(label, q.data!.map((r) => r.requirementKey)), label, category: "training",
      required: draft.key === BASE_TRAINING ? true : draft.required, validityMonths: months, hireType: old?.hireType ?? null, reason: draft.reason.trim(),
    }, "Changes saved.");
  }
  function saveUse() {
    const r = all.find((x) => x.requirementKey === use?.key);
    if (!r || !use) return;
    if (use.reason.trim().length < 3) return setState({ busy: false, error: "Give the reason for the change.", done: null });
    void post({ requirementKey: r.requirementKey, label: r.label, required: r.required, validityMonths: r.validityMonths, hireType: r.hireType, isActive: !r.isActive, reason: use.reason.trim() }, "Changes saved.");
  }
  const using = all.find((x) => x.requirementKey === use?.key);

  const inUse = all.filter((r) => r.isActive).length;
  return (
    <section aria-label="Trainings" data-testid="training-list" className={cardClass}>
      <div className="flex min-h-[52px] flex-wrap items-center gap-x-3 gap-y-1 px-[18px] py-2 max-md:px-3.5">
        <h2 className="text-[15px] font-bold">Trainings</h2>
        <InfoTip label="About Trainings">The trainings your agency tracks for each caregiver. Only "{all.find((r) => r.requirementKey === BASE_TRAINING)?.label ?? "the first training"}" is part of the readiness check for work approval. The others are tracked on each caregiver's Readiness tab and do not block shifts.</InfoTip>
        <span className="text-[13px] text-og-sub">{inUse} in use</span>
        <button type="button" className={`${linkButton} ml-auto`} aria-expanded={open} onClick={() => confirmLeave(() => { setOpen((o) => !o); setDraft(null); setStart(null); setUse(null); }, LIST_FORM)}>{open ? "Close" : canManage ? "Manage" : "View"}</button>
      </div>
      {open ? (
        <div className="space-y-3 border-t border-og-line px-[18px] py-3 max-md:px-3.5">
          <ul className="divide-y divide-og-line">
            {all.map((r) => (
              <li key={r.requirementKey} className="flex flex-wrap items-center gap-x-3 gap-y-1 py-1.5 text-sm">
                <span className={`min-w-0 flex-1 font-medium ${r.isActive ? "" : "text-og-sub"}`}>{r.label}</span>
                <span className="text-[13px] text-og-sub">{!r.isActive ? "Not in use" : [r.required ? "Required" : "Optional", r.validityMonths ? `valid ${r.validityMonths} month${r.validityMonths === 1 ? "" : "s"}` : "no expiry"].join(", ")}</span>
                {canManage && r.isActive ? <button type="button" className={linkButton} aria-label={`Edit ${r.label}`} onClick={() => begin({ key: r.requirementKey, label: r.label, required: r.required, months: r.validityMonths ? String(r.validityMonths) : "", reason: "" })}>Edit</button> : null}
                {canManage && r.requirementKey !== BASE_TRAINING ? <button type="button" className={linkButton} disabled={state.busy} aria-label={r.isActive ? `Stop using ${r.label}` : `Use ${r.label} again`} onClick={() => confirmLeave(() => { setDraft(null); setStart(null); setState({ busy: false, error: null, done: null }); setUse({ key: r.requirementKey, reason: "" }); }, LIST_FORM)}>{r.isActive ? "Stop using" : "Use again"}</button> : null}
              </li>
            ))}
          </ul>
          {use && using ? (
            <form aria-label={using.isActive ? "Stop using training" : "Use training again"} className="grid gap-2 sm:grid-cols-[1fr_auto_auto] sm:items-end" onSubmit={(e) => { e.preventDefault(); saveUse(); }}>
              <div><label htmlFor="trn-use-reason" className={labelClass}>{using.isActive ? `Reason for no longer using ${using.label} (records already saved are kept)` : `Reason for using ${using.label} again`}</label>
                <input id="trn-use-reason" value={use.reason} maxLength={500} onChange={(e) => { setUse({ key: use.key, reason: e.target.value }); key.current = newIdempotencyKey(); }} className={inputClass} /></div>
              <Button type="submit" disabled={state.busy || use.reason.trim() === ""}>{state.busy ? "Saving..." : "Save changes"}</Button>
              <button type="button" className={rowButton} onClick={() => confirmLeave(() => setUse(null), LIST_FORM)}>Cancel</button>
              <UnsavedNote show={use.reason.trim() !== "" && !state.busy} className="sm:col-span-3" />
            </form>
          ) : null}
          {canManage && !draft && !use ? <button type="button" className={rowButton} onClick={() => begin({ key: null, label: "", required: true, months: "", reason: "" })}>Add training</button> : null}
          {draft ? (
            <form aria-label={draft.key ? "Edit training" : "Add training"} className="grid gap-2 sm:grid-cols-2" onSubmit={(e) => { e.preventDefault(); save(); }}>
              <div><label htmlFor="trn-name" className={labelClass}>Training name</label><input id="trn-name" value={draft.label} maxLength={80} onChange={(e) => edit({ label: e.target.value })} className={inputClass} /></div>
              <div><label htmlFor="trn-months" className={labelClass}>Valid for (months, blank = no expiry)</label><input id="trn-months" inputMode="numeric" value={draft.months} maxLength={3} onChange={(e) => edit({ months: e.target.value })} className={inputClass} /></div>
              <label className="flex min-h-[44px] items-center gap-2 text-sm sm:col-span-2">
                <input type="checkbox" className="h-5 w-5" checked={draft.key === BASE_TRAINING ? true : draft.required} disabled={draft.key === BASE_TRAINING} onChange={(e) => edit({ required: e.target.checked })} />
                Required{draft.key === BASE_TRAINING ? <span className="text-[13px] text-og-sub">(always: work approval reads this training)</span> : null}
              </label>
              <div className="sm:col-span-2"><label htmlFor="trn-reason" className={labelClass}>Reason for the change (required)</label><input id="trn-reason" value={draft.reason} maxLength={500} onChange={(e) => edit({ reason: e.target.value })} className={inputClass} /></div>
              <div className="flex flex-wrap items-center gap-2 sm:col-span-2">
                <Button type="submit" disabled={!dirty || state.busy}>{state.busy ? "Saving..." : "Save changes"}</Button>
                <button type="button" className={rowButton} onClick={() => confirmLeave(() => { setDraft(null); setStart(null); setState({ busy: false, error: null, done: null }); }, LIST_FORM)}>Cancel</button>
                <UnsavedNote show={dirty && !use && !state.busy} />
              </div>
            </form>
          ) : null}
          {state.error ? <p role="alert" className="text-sm text-red-700">{state.error}</p> : null}
          {state.done ? <p role="status" className="text-sm text-emerald-800">{state.done}</p> : null}
        </div>
      ) : null}
    </section>
  );
}
