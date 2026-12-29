import { useUnsavedChanges } from "./unsaved-changes";
import { UnsavedNote } from "./unsaved-changes-ui";
import { useState } from "react";
import { Button, Card } from "@carelik/ui";
import { isSwitchedOff } from "./home-labels-data";
import { ATTENTION_LABEL, BILLING_LABEL, STATUS_LABEL, useConcurrentCare, useConcurrentCareHours, useCcCommand, type CcApproval, type CcOverview } from "./concurrent-care-data";
import { InfoTip } from "./ui/info-tip";
import { HelpLine } from "./ui/help-line";

const CC_FORM = "concurrent-care-form";
const field = "mt-1 block w-full rounded-lg border border-slate-200 px-2.5 py-1.5 text-sm";
const lab = "block text-xs font-medium text-slate-600";
const err = (e: unknown, fallback: string) => (e instanceof Error ? e.message : fallback);
const when = (iso: string | null) => (iso ? new Date(iso).toLocaleString(undefined, { month: "2-digit", day: "2-digit", year: "numeric", hour: "numeric", minute: "2-digit" }) : "");
const today = () => new Date().toISOString().slice(0, 10);
const EVIDENCE: Array<[string, string]> = [["authorization_number", "Payer authorization number"], ["payer_letter", "Payer letter or approval"], ["portal_confirmation", "Payer portal confirmation"], ["other_documented", "Other documentation"]];

function ReasonSelect({ reasons, value, onChange }: { reasons: NonNullable<CcOverview["reasons"]>; value: string; onChange: (id: string) => void }) {
  // No reason is ever preselected: the person must choose one.
  return (
    <label className={lab}>Reason
      <select className={field} value={value} onChange={(e) => onChange(e.target.value)} required>
        <option value="">Choose a reason</option>
        {reasons.filter((r) => r.active).map((r) => <option key={r.id} value={r.id}>{r.label}</option>)}
      </select>
    </label>
  );
}

/** Payer evidence fields: shown only for Payer-authorized concurrent billing. A tick box never establishes reimbursement eligibility. */
function PayerEvidence({ type, setType, reference, setReference, text, setText }: { type: string; setType: (v: string) => void; reference: string; setReference: (v: string) => void; text: string; setText: (v: string) => void }) {
  return (
    <fieldset className="mt-2 space-y-2 rounded-lg border border-amber-200 bg-amber-50 p-2">
      <legend className="px-1 text-xs font-semibold text-amber-900">Payer evidence (required for concurrent billing)</legend>
      <label className={lab}>Kind of evidence
        <select className={field} value={type} onChange={(e) => setType(e.target.value)}><option value="">Choose</option>{EVIDENCE.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select>
      </label>
      <label className={lab}>Authorization number or document reference<input className={field} value={reference} maxLength={120} onChange={(e) => setReference(e.target.value)} /></label>
      <label className={lab}>What the payer authorized and where the documentation is kept<textarea className={field} rows={2} maxLength={1000} value={text} onChange={(e) => setText(e.target.value)} /></label>
    </fieldset>
  );
}

function BillingChoice({ value, onChange, canPayer, children }: { value: CcApproval["billing_class"]; onChange: (v: CcApproval["billing_class"]) => void; canPayer: boolean; children?: React.ReactNode }) {
  return (
    <fieldset className="mt-2">
      <legend className="text-xs font-medium text-slate-600">Billing (separate from the operational approval)</legend>
      {(["pending_review", "nonbillable", "payer_authorized"] as const).map((c) => (
        <label key={c} className="mt-1 flex items-start gap-2 text-sm text-slate-800">
          <input type="radio" name="billing-class" checked={value === c} disabled={c === "payer_authorized" && !canPayer} onChange={() => onChange(c)} />
          <span>{BILLING_LABEL[c]}{c === "pending_review" ? " (default)" : ""}{c === "payer_authorized" && !canPayer ? " (needs billing approval permission)" : ""}</span>
        </label>
      ))}
      {value === "payer_authorized" ? children : null}
    </fieldset>
  );
}

function ApprovalForm({ ov, urgent }: { ov: CcOverview; urgent: boolean }) {
  const run = useCcCommand();
  const reasons = ov.reasons ?? [];
  const services = (ov.services ?? []).filter((s) => s.allows_concurrent_care);
  const [f, setF] = useState({ clientId: "", serviceId: "", kind: "standing", reasonId: "", detail: "", from: today(), to: "", max: "120", what: "", why: "" });
  const [bc, setBc] = useState<CcApproval["billing_class"]>("pending_review");
  const [ev, setEv] = useState({ type: "", ref: "", text: "" });
  const [st, setSt] = useState<{ busy: boolean; error: string | null; done: boolean }>({ busy: false, error: null, done: false });
  const reason = reasons.find((r) => r.id === f.reasonId);
  const set = (k: keyof typeof f) => (v: string) => { setSt((x) => (x.done ? { ...x, done: false } : x)); setF((x) => ({ ...x, [k]: v })); };
  // Entries that would be lost on leaving. The dates and the overlap limit start filled in, so they do not count.
  const dirty = !st.done && [f.clientId, f.serviceId, f.reasonId, f.detail, f.what, f.why].some((v) => v.trim() !== "");
  useUnsavedChanges(dirty, CC_FORM);
  async function submit() {
    if (!f.clientId || !f.serviceId || !reason) return setSt({ busy: false, error: "Choose the client, the service and a reason.", done: false });
    if (reason.requires_detail && f.detail.trim().length < 3) return setSt({ busy: false, error: "This reason needs an explanation.", done: false });
    setSt({ busy: true, error: null, done: false });
    try {
      if (urgent) await run({ action: "request_urgent", clientId: f.clientId, serviceId: f.serviceId, reasonId: f.reasonId, reasonDetail: f.detail.trim() || null, what: f.what.trim(), whyNoAdvance: f.why.trim() });
      else await run({ action: "create_approval", clientId: f.clientId, serviceId: f.serviceId, kind: f.kind, reasonId: f.reasonId, reasonDetail: f.detail.trim() || null, effectiveFrom: f.from, reviewBy: f.kind === "single" ? f.from : f.to, maxOverlapMinutes: Number(f.max), billingClass: bc, ...(bc === "payer_authorized" ? { payerEvidenceType: ev.type, payerReference: ev.ref.trim(), payerEvidence: ev.text.trim() } : {}), note: "Approved on the Services screen" });
      setSt({ busy: false, error: null, done: true });
    } catch (e) { setSt({ busy: false, error: err(e, "Not saved."), done: false }); }
  }
  return (
    <form onSubmit={(e) => { e.preventDefault(); void submit(); }} className="space-y-2" data-testid={urgent ? "cc-urgent-form" : "cc-approval-form"}>
      <div className="grid gap-2 sm:grid-cols-2">
        <label className={lab}>Client<select className={field} value={f.clientId} onChange={(e) => set("clientId")(e.target.value)}><option value="">Choose a client</option>{(ov.clients ?? []).map((c) => <option key={c.id} value={c.id}>{c.code}</option>)}</select></label>
        <label className={lab}>Service<select className={field} value={f.serviceId} onChange={(e) => set("serviceId")(e.target.value)}><option value="">Choose a service</option>{services.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</select></label>
        <ReasonSelect reasons={reasons} value={f.reasonId} onChange={set("reasonId")} />
        <label className={lab}>{reason?.requires_detail ? "Explanation (required)" : "Note (optional)"}<input className={field} value={f.detail} maxLength={500} onChange={(e) => set("detail")(e.target.value)} /></label>
      </div>
      {urgent ? (
        <div className="grid gap-2 sm:grid-cols-2">
          <label className={lab}>What happened<textarea className={field} rows={2} maxLength={500} value={f.what} onChange={(e) => set("what")(e.target.value)} /></label>
          <label className={lab}>Why advance approval was not practical<textarea className={field} rows={2} maxLength={500} value={f.why} onChange={(e) => set("why")(e.target.value)} /></label>
          <HelpLine className="sm:col-span-2">The overlap can go ahead today. Management is notified now and must review it within {ov.review_hours ?? 24} hours. Billing starts as Pending Billing Review; caregivers still record their actual time.</HelpLine>
        </div>
      ) : (
        <>
          <div className="grid gap-2 sm:grid-cols-4">
            <label className={lab}>Type<select className={field} value={f.kind} onChange={(e) => set("kind")(e.target.value)}><option value="standing">Standing</option><option value="single">One date</option></select></label>
            <label className={lab}>Starts<input type="date" className={field} value={f.from} onChange={(e) => set("from")(e.target.value)} required /></label>
            {f.kind === "standing" ? <label className={lab}>Review or expires<input type="date" className={field} value={f.to} onChange={(e) => set("to")(e.target.value)} required /></label> : <span />}
            <label className={lab}>Longest overlap (minutes)<input type="number" min={1} max={1440} className={field} value={f.max} onChange={(e) => set("max")(e.target.value)} required /></label>
          </div>
          <BillingChoice value={bc} onChange={setBc} canPayer={ov.permissions.billing}>
            <PayerEvidence type={ev.type} setType={(v) => setEv((x) => ({ ...x, type: v }))} reference={ev.ref} setReference={(v) => setEv((x) => ({ ...x, ref: v }))} text={ev.text} setText={(v) => setEv((x) => ({ ...x, text: v }))} />
          </BillingChoice>
          <HelpLine>Approving overlapping care does not make either caregiver's time billable and does not use extra payer-authorized hours.</HelpLine>
        </>
      )}
      {st.error ? <p role="alert" className="text-sm text-red-700">{st.error}</p> : null}
      {st.done ? <p role="status" className="text-sm text-green-800">Changes saved.</p> : null}
      <div className="flex flex-wrap items-center gap-2">
        <Button type="submit" disabled={st.busy || !dirty}>{st.busy ? "Saving..." : urgent ? "Record urgent overlap" : "Approve overlapping care"}</Button>
        <UnsavedNote show={dirty && !st.busy} />
      </div>
    </form>
  );
}

function ApprovalRow({ a, ov }: { a: CcApproval; ov: CcOverview }) {
  const run = useCcCommand();
  const [note, setNote] = useState("");
  const [open, setOpen] = useState<"" | "billing">("");
  const [bc, setBc] = useState<CcApproval["billing_class"]>("nonbillable");
  const [ev, setEv] = useState({ type: "", ref: "", text: "" });
  const [st, setSt] = useState<{ busy: boolean; error: string | null }>({ busy: false, error: null });
  async function go(body: Record<string, unknown>) {
    if (note.trim().length < 3) return setSt({ busy: false, error: "Add a short note for the record." });
    setSt({ busy: true, error: null });
    try { await run({ ...body, note: note.trim() }); setNote(""); setOpen(""); setSt({ busy: false, error: null }); } catch (e) { setSt({ busy: false, error: err(e, "Not saved.") }); }
  }
  const approve = ov.permissions.approve;
  return (
    <li className="rounded-lg border border-slate-200 p-3 text-sm" data-testid="cc-approval">
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
        <strong>{a.client_code}</strong><span>{a.service_name}</span>
        <span className="rounded-full bg-slate-100 px-2 py-0.5 text-xs">{STATUS_LABEL[a.status]}</span>
        {a.overdue ? <span className="rounded-full bg-red-100 px-2 py-0.5 text-xs font-semibold text-red-800">Overdue</span> : null}
        {a.expired ? <span className="rounded-full bg-amber-100 px-2 py-0.5 text-xs font-semibold text-amber-900">Ended</span> : null}
      </div>
      <p className="mt-1 text-slate-700">{a.reason_label}{a.reason_detail ? `: ${a.reason_detail}` : ""}</p>
      <p className="text-xs text-slate-600">{a.kind === "single" ? `On ${a.effective_from}` : `${a.effective_from} to ${a.review_by}`} · up to {a.max_overlap_minutes} minutes · {BILLING_LABEL[a.billing_class]}
        {a.billing_class === "payer_authorized" && a.payer_reference ? ` · reference ${a.payer_reference}` : ""}</p>
      {a.kind === "urgent" ? <p className="text-xs text-slate-600">{a.urgent_what} · Review due {when(a.review_due_at)}{a.decision_note ? ` · Decision: ${a.decision_note}` : ""}</p> : null}
      {(approve || ov.permissions.billing) && (a.status === "active" || a.status === "pending_retro" || a.status === "retro_approved") ? (
        <div className="mt-2 space-y-2">
          <label className={lab}>Note for the record<input className={field} value={note} maxLength={300} onChange={(e) => setNote(e.target.value)} /></label>
          <div className="flex flex-wrap gap-2">
            {approve && a.status === "pending_retro" ? <><Button variant="secondary" disabled={st.busy} onClick={() => void go({ action: "decide_urgent", approvalId: a.id, approve: true })}>Approve urgent overlap</Button>
              <Button variant="secondary" disabled={st.busy} onClick={() => void go({ action: "decide_urgent", approvalId: a.id, approve: false })}>Do not approve</Button></> : null}
            {approve && a.status === "active" ? <Button variant="secondary" disabled={st.busy} onClick={() => void go({ action: "deactivate_approval", approvalId: a.id })}>Deactivate</Button> : null}
            {a.billing_class === "pending_review" ? <Button variant="secondary" disabled={st.busy} onClick={() => setOpen(open ? "" : "billing")}>Decide billing</Button> : null}
          </div>
          {open === "billing" ? (
            <div className="rounded-lg bg-slate-50 p-2">
              <fieldset><legend className="text-xs font-medium text-slate-600">Billing decision (final)</legend>
                <label className="mt-1 flex gap-2"><input type="radio" name={`b-${a.id}`} checked={bc === "nonbillable"} onChange={() => setBc("nonbillable")} />Additional caregiver time is nonbillable (releases the extra reservation)</label>
                <label className="mt-1 flex gap-2"><input type="radio" name={`b-${a.id}`} disabled={!ov.permissions.billing} checked={bc === "payer_authorized"} onChange={() => setBc("payer_authorized")} />Payer-authorized concurrent billing{ov.permissions.billing ? "" : " (needs billing approval permission)"}</label>
              </fieldset>
              {bc === "payer_authorized" ? <PayerEvidence type={ev.type} setType={(v) => setEv((x) => ({ ...x, type: v }))} reference={ev.ref} setReference={(v) => setEv((x) => ({ ...x, ref: v }))} text={ev.text} setText={(v) => setEv((x) => ({ ...x, text: v }))} /> : null}
              <Button className="mt-2" disabled={st.busy} onClick={() => void go({ action: "set_billing_class", approvalId: a.id, billingClass: bc, ...(bc === "payer_authorized" ? { payerEvidenceType: ev.type, payerReference: ev.ref.trim(), payerEvidence: ev.text.trim() } : {}) })}>Save billing decision</Button>
            </div>
          ) : null}
          {st.error ? <p role="alert" className="text-red-700">{st.error}</p> : null}
        </div>
      ) : null}
    </li>
  );
}

function ReasonsEditor({ ov }: { ov: CcOverview }) {
  const run = useCcCommand();
  const [label, setLabel] = useState(""); const [needs, setNeeds] = useState(false); const [note, setNote] = useState(""); const [edit, setEdit] = useState<string | null>(null);
  const [st, setSt] = useState<{ busy: boolean; error: string | null }>({ busy: false, error: null });
  async function save(body: Record<string, unknown>) {
    if (note.trim().length < 3) return setSt({ busy: false, error: "Add a short note for the record." });
    setSt({ busy: true, error: null });
    try { await run({ ...body, note: note.trim() }); setLabel(""); setNote(""); setEdit(null); setNeeds(false); setSt({ busy: false, error: null }); } catch (e) { setSt({ busy: false, error: err(e, "Not saved.") }); }
  }
  return (
    <div className="space-y-2" data-testid="cc-reasons">
      <ul className="space-y-1 text-sm">
        {(ov.reasons ?? []).map((r) => (
          <li key={r.id} className={`flex flex-wrap items-center gap-2 ${r.active ? "" : "text-slate-400 line-through"}`}>
            <span>{r.label}</span>{r.requires_detail ? <span className="text-xs text-slate-500">explanation required</span> : null}{!r.active ? <span className="text-xs">(inactive, kept in history)</span> : null}
            {r.active ? <><button type="button" className="text-xs underline" onClick={() => { setEdit(r.id); setLabel(r.label); setNeeds(r.requires_detail); }}>Edit</button>
              <button type="button" className="text-xs underline" onClick={() => void save({ action: "deactivate_reason", reasonId: r.id })}>Deactivate</button></> : null}
          </li>
        ))}
      </ul>
      <div className="grid gap-2 sm:grid-cols-3">
        <label className={lab}>{edit ? "Edit reason (saved as a new version)" : "Add an agency reason"}<input className={field} value={label} maxLength={80} onChange={(e) => setLabel(e.target.value)} /></label>
        <label className={`${lab} flex items-end gap-2`}><input type="checkbox" checked={needs} onChange={(e) => setNeeds(e.target.checked)} />Needs an explanation</label>
        <label className={lab}>Note for the record<input className={field} value={note} maxLength={300} onChange={(e) => setNote(e.target.value)} /></label>
      </div>
      <Button variant="secondary" disabled={st.busy || label.trim().length < 3} onClick={() => void save({ action: "save_reason", reasonId: edit, label: label.trim(), requiresDetail: needs })}>{edit ? "Save new version" : "Add reason"}</Button>
      {edit ? <button type="button" className="ml-2 text-sm underline" onClick={() => { setEdit(null); setLabel(""); }}>Cancel</button> : null}
      {st.error ? <p role="alert" className="text-sm text-red-700">{st.error}</p> : null}
    </div>
  );
}

function ReviewHours({ ov }: { ov: CcOverview }) {
  const run = useCcCommand();
  const saved = String(ov.review_hours ?? 24);
  const [hours, setHours] = useState(saved); const [note, setNote] = useState("");
  const dirty = hours !== saved || note.trim() !== "";
  useUnsavedChanges(dirty, CC_FORM);
  const [st, setSt] = useState<{ busy: boolean; error: string | null; done: boolean }>({ busy: false, error: null, done: false });
  async function save() {
    setSt({ busy: true, error: null, done: false });
    try { await run({ action: "set_review_hours", hours: Number(hours), note: note.trim() || "Review time updated" }); setNote(""); setSt({ busy: false, error: null, done: true }); } catch (e) { setSt({ busy: false, error: err(e, "Not saved."), done: false }); }
  }
  return (
    <form onSubmit={(e) => { e.preventDefault(); void save(); }} className="flex flex-wrap items-end gap-2" data-testid="cc-review-hours">
      <label className={lab}>Urgent overlaps must be reviewed within (hours)<input type="number" min={1} max={168} className={field} value={hours} onChange={(e) => setHours(e.target.value)} /></label>
      <label className={lab}>Note<input className={field} value={note} onChange={(e) => setNote(e.target.value)} /></label>
      <Button type="submit" variant="secondary" disabled={st.busy || !dirty}>{st.busy ? "Saving..." : "Save changes"}</Button>
      <UnsavedNote show={dirty && !st.busy} />
      {st.error ? <p role="alert" className="w-full text-sm text-red-700">{st.error}</p> : null}{st.done ? <p role="status" className="w-full text-sm text-green-800">Changes saved.</p> : null}
      <HelpLine>This is the agency's internal review time. It is separate from any incident-reporting deadline that applies to an event.</HelpLine>
    </form>
  );
}

const mins = (m: number) => `${Math.floor(m / 60)}h ${String(m % 60).padStart(2, "0")}m`;
function HoursTable() {
  const month = `${new Date().toISOString().slice(0, 7)}-01`;
  const q = useConcurrentCareHours(month, true);
  if (q.isLoading) return <p className="text-sm text-slate-500">Loading hours…</p>;
  if (q.isError || !q.data) return null;
  if (q.data.length === 0) return <p className="text-sm text-slate-600">No overlapping care this month.</p>;
  return (
    <div className="overflow-x-auto" data-testid="cc-hours">
      <table className="w-full min-w-[560px] text-left text-sm">
        <thead className="text-xs text-slate-600"><tr><th className="py-1 pr-3">Billing</th><th className="pr-3">Extra shifts</th><th className="pr-3">Scheduled</th><th className="pr-3">Reserved now</th><th className="pr-3">Reservation released</th><th className="pr-3">Worked</th><th>Kept off payer hours</th></tr></thead>
        <tbody>{q.data.map((r) => <tr key={r.billing_class} className="border-t border-slate-100"><td className="py-1 pr-3">{BILLING_LABEL[r.billing_class]}</td><td className="pr-3">{r.additional_shifts}</td><td className="pr-3">{mins(r.scheduled_minutes)}</td><td className="pr-3">{mins(r.live_reserved_minutes)}</td><td className="pr-3">{mins(r.released_reservation_minutes)}</td><td className="pr-3">{mins(r.worked_minutes)}</td><td>{mins(r.held_from_authorization_minutes)}</td></tr>)}</tbody>
      </table>
    </div>
  );
}

/** Concurrent Care on the Services screen: approvals, urgent overlaps, reasons, review time, the management queue and the hours picture. Each part shows only what the person's permissions allow. */
export function ConcurrentCarePanel() {
  const q = useConcurrentCare(true);
  const [tab, setTab] = useState<"queue" | "approvals" | "reasons">("queue");
  if (q.isLoading) return <p className="text-sm text-slate-500">Loading Concurrent Care…</p>;
  if (q.isError || !q.data) return isSwitchedOff(q.error) ? null : <p role="alert" className="text-sm text-red-700">{err(q.error, "Concurrent Care could not be loaded.")}</p>;
  const ov = q.data;
  const mayApprove = ov.permissions.approve;
  const approvals = ov.approvals ?? [];
  const attention = ov.attention ?? [];
  const nameOf = (id: string, kind: "client" | "service") => (kind === "client" ? ov.clients?.find((c) => c.id === id)?.code : ov.services?.find((s) => s.id === id)?.name) ?? "";
  return (
    <Card className="space-y-3 p-3" data-testid="cc-panel">
      <div>
        <div className="flex items-center gap-1.5"><h2 className="text-base font-semibold text-slate-950">Concurrent Care (two caregivers at once)</h2><InfoTip label="About Concurrent Care (two caregivers at once)">Lets two caregivers work with one client at once. Each client and service also needs approval from authorized management, which does not make either caregiver's time billable or use extra payer-authorized hours.</InfoTip></div>
      </div>
      <div role="tablist" className="flex gap-3 border-b border-slate-200 text-sm">
        {([["queue", `Needs attention${attention.length ? ` (${attention.length})` : ""}`], ["approvals", "Approvals"], ["reasons", "Reasons and settings"]] as const).map(([k, l]) => (
          <button key={k} role="tab" aria-selected={tab === k} className={`pb-1 ${tab === k ? "border-b-2 border-slate-900 font-semibold" : "text-slate-600"}`} onClick={() => setTab(k)}>{l}</button>
        ))}
      </div>
      {tab === "queue" ? (
        <div className="space-y-2" data-testid="cc-queue">
          {!mayApprove ? <p className="text-sm text-slate-600">Only authorized management sees this queue.</p> : attention.length === 0 ? <HelpLine>Nothing is waiting.</HelpLine> : (
            <ul className="space-y-1 text-sm">{attention.map((a, i) => (
              <li key={`${a.approval_id ?? a.shift_id}-${i}`} className="flex flex-wrap gap-x-2"><strong>{ATTENTION_LABEL[a.item]}</strong><span>{nameOf(a.client_id, "client")} · {nameOf(a.service_id, "service")}</span>{a.due_at ? <span className="text-slate-600">due {when(a.due_at)}</span> : null}{a.overdue ? <span className="font-semibold text-red-700">Overdue</span> : null}</li>
            ))}</ul>
          )}
          {ov.permissions.billing || mayApprove ? <><div className="flex items-center gap-1.5"><h3 className="pt-2 text-sm font-semibold">This month's hours</h3><InfoTip label="About This month's hours">Hours for this client and service in the current month.</InfoTip></div><HoursTable /></> : null}
        </div>
      ) : null}
      {tab === "approvals" ? (
        <div className="space-y-4">
          {mayApprove ? <section><div className="flex items-center gap-1.5 mb-1"><h3 className="text-sm font-semibold">New approval</h3><InfoTip label="About New approval">Records an approval before the overlap happens.</InfoTip></div><ApprovalForm ov={ov} urgent={false} /></section> : null}
          {ov.permissions.record_urgent ? <section><div className="flex items-center gap-1.5 mb-1"><h3 className="text-sm font-semibold">Urgent safety overlap (approved afterwards)</h3><InfoTip label="About Urgent safety overlap (approved afterwards)">Records an overlap that had to start before approval.</InfoTip></div><ApprovalForm ov={ov} urgent /></section> : null}
          {ov.approvals ? <section><div className="flex items-center gap-1.5 mb-1"><h3 className="text-sm font-semibold">Approvals and history</h3><InfoTip label="About Approvals and history">Current and earlier approvals for this client and service.</InfoTip></div>{approvals.length === 0 ? <p className="text-sm text-slate-600">No approvals yet.</p> : <ul className="space-y-2">{approvals.map((a) => <ApprovalRow key={a.id} a={a} ov={ov} />)}</ul>}</section> : null}
        </div>
      ) : null}
      {tab === "reasons" ? (
        <div className="space-y-4">
          {ov.review_hours !== null && ov.permissions.configure ? <section><div className="flex items-center gap-1.5 mb-1"><h3 className="text-sm font-semibold">Review time</h3><InfoTip label="About Review time">How long management has to review an urgent overlap.</InfoTip></div><ReviewHours ov={ov} /></section> : ov.review_hours !== null ? <HelpLine>Urgent overlaps are reviewed within {ov.review_hours} hours.</HelpLine> : null}
          {ov.reasons ? <section><div className="flex items-center gap-1.5 mb-1"><h3 className="text-sm font-semibold">Reasons</h3><InfoTip label="About Reasons">The reasons that can be chosen for an approval.</InfoTip></div>{ov.permissions.reasons ? <ReasonsEditor ov={ov} /> : <ul className="list-disc pl-5 text-sm">{ov.reasons.filter((r) => r.active).map((r) => <li key={r.id}>{r.label}</li>)}</ul>}</section> : null}
        </div>
      ) : null}
    </Card>
  );
}

/** Action needed: the Concurrent Care items waiting for authorized management (urgent overlaps to decide, approvals ending, overlaps without an approval). Shown only to people who may decide them. */
export function ConcurrentCareActionSection({ enabled }: { enabled: boolean }) {
  const q = useConcurrentCare(enabled);
  const items = q.data?.attention ?? [];
  if (items.length === 0) return null;
  const ov = q.data!;
  const nameOf = (id: string, kind: "client" | "service") => (kind === "client" ? ov.clients?.find((c) => c.id === id)?.code : ov.services?.find((s) => s.id === id)?.name) ?? "";
  const overdue = items.filter((i) => i.overdue).length;
  return (
    <section aria-label="Concurrent care approvals" className="space-y-0.5" data-testid="cc-action-section">
      <div className="flex items-center gap-1.5"><h2 className="text-sm font-semibold text-og-ink">Concurrent care approvals <span className="font-og-mono tabular-nums">{items.length}</span>{overdue ? <span className="ml-2 text-red-700">{overdue} overdue</span> : null}</h2><InfoTip label="About this section">Overlap requests and approvals that management can act on.</InfoTip></div>
      <ul className="divide-y divide-og-line rounded-og border border-og-line bg-og-card">
        {items.map((a, i) => (
          <li key={`${a.approval_id ?? a.shift_id}-${i}`} className="flex flex-wrap items-center gap-x-3 px-2 py-1 text-sm">
            <span className="font-semibold">{ATTENTION_LABEL[a.item]}</span><span>{nameOf(a.client_id, "client")} · {nameOf(a.service_id, "service")}</span>
            {a.due_at ? <span className="text-xs text-og-sub">due {when(a.due_at)}</span> : null}
            <a className="ml-auto font-semibold text-og-link underline" href="/services">Open approvals</a>
          </li>
        ))}
      </ul>
    </section>
  );
}
