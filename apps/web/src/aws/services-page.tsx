import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useRef, useState } from "react";
import { confirmLeave, saveFailed, useUnsavedChanges } from "./unsaved-changes";
import { LeaveGuard, UnsavedNote } from "./unsaved-changes-ui";
import { Button } from "@carelik/ui";
import { newIdempotencyKey } from "@/lib/sv-backend";
import { useOrganization } from "@/providers/organization-provider";
import { useAwsApi } from "./aws-workspace";
import { useServices, type AgencyService } from "./client-admin";
import { useCaregivers } from "./care-team-admin";
import { useOffices, type OfficeRow } from "./offices-data";
import { useOfficeProfile, useRefreshOfficeProfile } from "./office-profile-data";
import { ServiceSwatch } from "./service-color";
import { useServiceColor, useServiceOrder } from "./service-color-data";
import { useServiceDeliveryAvailable } from "./home-labels-data";
import { ConcurrentCarePanel } from "./concurrent-care-panel";
import { useConcurrentCare, useConcurrentCareHours } from "./concurrent-care-data";
import type { ApprovalLite } from "./workforce-model";
import * as ui from "./setup-ui";
import { pillOff, pillOk, setupButton, setupCard, setupLink, setupPrimary } from "./setup-ui";
import { InfoTip } from "./ui/info-tip";
import { HelpLine } from "./ui/help-line";

const inputClass = "mt-1 block w-full rounded-lg border border-slate-200 px-2.5 py-1.5 text-sm";

function useRefreshServices() {
  const queryClient = useQueryClient();
  return async () => {
    for (const k of ["aws-services", "service-visit-report"]) await queryClient.invalidateQueries({ queryKey: [k] });
  };
}

function AddServiceForm({ onClose }: { onClose: () => void }) {
  const api = useAwsApi();
  const refresh = useRefreshServices();
  const { activeOrganizationId } = useOrganization();
  const [code, setCode] = useState("");
  const [name, setName] = useState("");
  const [state, setState] = useState<{ busy: boolean; error: string | null; done: boolean }>({ busy: false, error: null, done: false });
  const key = useRef(newIdempotencyKey());
  const dirty = code !== "" || name !== "";
  useUnsavedChanges(dirty);
  async function submit() {
    if (!/^[A-Za-z0-9][A-Za-z0-9._-]{0,19}$/.test(code.trim())) return setState({ busy: false, error: "The code must be 1 to 20 letters, numbers, dots, dashes or underscores.", done: false });
    if (name.trim().length < 2) return setState({ busy: false, error: "Enter the service name.", done: false });
    setState({ busy: true, error: null, done: false });
    try {
      await api.post("/v1/services", { organizationId: activeOrganizationId, code: code.trim(), name: name.trim() }, { idempotencyKey: key.current });
      key.current = newIdempotencyKey();
      setCode(""); setName("");
      await refresh();
      setState({ busy: false, error: null, done: true });
    } catch (cause) {
      setState({ busy: false, error: saveFailed(cause), done: false });
    }
  }
  return (
    <section className={`${setupCard} p-3.5`} aria-label="Add a service">
      <div className="flex items-center gap-1.5"><h2 className="text-[15px] font-bold text-og-ink">Add a service</h2><InfoTip label="About Add a service">Adds a service to the agency&apos;s list. The code cannot be changed later. Use the code your payer uses.</InfoTip></div>
      <form onSubmit={(e) => { e.preventDefault(); void submit(); }} className="mt-2 grid gap-2 sm:grid-cols-3">
        <div><label htmlFor="svc-code" className="block text-sm font-medium text-slate-700">Code</label><input id="svc-code" value={code} maxLength={20} autoComplete="off" onChange={(e) => { setCode(e.target.value); key.current = newIdempotencyKey(); }} className={inputClass} /></div>
        <div className="sm:col-span-2"><label htmlFor="svc-name" className="block text-sm font-medium text-slate-700">Name</label><input id="svc-name" value={name} maxLength={80} onChange={(e) => { setName(e.target.value); key.current = newIdempotencyKey(); }} className={inputClass} /></div>
        {state.error ? <p role="alert" className="text-sm text-red-700 sm:col-span-3">{state.error}</p> : null}
        {state.done ? <p role="status" className="text-sm text-emerald-800 sm:col-span-3">Changes saved. Service added.</p> : null}
        <div className="flex flex-wrap gap-2 sm:col-span-3"><button type="submit" className={setupPrimary} disabled={state.busy || !dirty}>{state.busy ? "Saving..." : "Add service"}</button><button type="button" className={setupButton} disabled={state.busy} onClick={() => confirmLeave(onClose)}>Close</button><UnsavedNote show={dirty && !state.busy} /></div>
      </form>
    </section>
  );
}

/** 0154: may two caregivers be scheduled at the same time for one client on this service? Off unless an administrator turns it on, with a reason. Each overlapping shift still uses its own authorised minutes. */
function ConcurrentCareControl({ s, allowed }: { s: AgencyService; allowed: boolean }) {
  const api = useAwsApi();
  const queryClient = useQueryClient();
  const { activeOrganizationId } = useOrganization();
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState("");
  const [state, setState] = useState<{ busy: boolean; error: string | null }>({ busy: false, error: null });
  const key = useRef(newIdempotencyKey());
  const dirty = open && reason !== "";
  useUnsavedChanges(dirty);
  async function save() {
    if (reason.trim().length < 3) return setState({ busy: false, error: "Give a reason for the change." });
    setState({ busy: true, error: null });
    try {
      await api.post(`/v1/services/${encodeURIComponent(s.serviceId)}/concurrent-care`, { organizationId: activeOrganizationId, allowed: !allowed, reason: reason.trim() }, { idempotencyKey: key.current });
      key.current = newIdempotencyKey();
      await queryClient.invalidateQueries({ queryKey: ["service-concurrent-care"] });
      setOpen(false); setReason(""); setState({ busy: false, error: null });
    } catch (cause) { setState({ busy: false, error: saveFailed(cause) }); }
  }
  return (
    <div className="mt-2 text-sm" data-testid="concurrent-care">
      <p className="text-slate-800">Two caregivers at once: <strong>{allowed ? "Allowed" : "Not allowed"}</strong>{" "}
        {!open ? <button type="button" className="font-medium text-slate-800 underline" onClick={() => setOpen(true)}>{allowed ? "Turn off" : "Turn on"}</button> : null}</p>
      {open ? (
        <form onSubmit={(e) => { e.preventDefault(); void save(); }} className="mt-1 flex flex-wrap items-end gap-2">
          <label className="min-w-[200px] flex-1 text-xs font-medium text-slate-600">Reason<input className={inputClass} value={reason} maxLength={300} onChange={(e) => setReason(e.target.value)} /></label>
          <Button type="submit" variant="secondary" disabled={state.busy || !dirty}>{state.busy ? "Saving..." : allowed ? "Turn off" : "Turn on"}</Button>
          <button type="button" className="text-sm underline" disabled={state.busy} onClick={() => confirmLeave(() => { setOpen(false); setReason(""); })}>Cancel</button>
          <UnsavedNote show={dirty && !state.busy} />
        </form>
      ) : null}
      {state.error ? <p role="alert" className="mt-1 text-red-700">{state.error}</p> : null}
    </div>
  );
}

interface ServiceFacts { offered: string; approved: string; concurrent: string }

/** Where this service is offered. No box ticked means every office. Information for the agency: it approves nobody and blocks no shift. */
function OfficeOfferingForm({ s, offices, saved }: { s: AgencyService; offices: OfficeRow[]; saved: string[] }) {
  const api = useAwsApi();
  const refresh = useRefreshOfficeProfile();
  const { activeOrganizationId } = useOrganization();
  const [picked, setPicked] = useState<string[]>(saved);
  const [state, setState] = useState<{ busy: boolean; error: string | null; done: boolean }>({ busy: false, error: null, done: false });
  const changed = [...picked].sort().join() !== [...saved].sort().join();
  useUnsavedChanges(changed);
  async function save() {
    setState({ busy: true, error: null, done: false });
    try {
      await api.post(`/v1/services/${encodeURIComponent(s.serviceId)}/offices`, { organizationId: activeOrganizationId, officeIds: picked });
      await refresh();
      setState({ busy: false, error: null, done: true });
    } catch (cause) { setState({ busy: false, error: saveFailed(cause), done: false }); }
  }
  return (
    <form aria-label={`Offices offering ${s.name}`} className="mt-3 text-sm" onSubmit={(e) => { e.preventDefault(); void save(); }}>
      <fieldset>
        <legend className="text-xs font-medium text-slate-600">Offered at (none ticked means all offices)</legend>
        <div className="flex flex-wrap gap-x-4">
          {offices.map((o) => (
            <label key={o.officeId} className="flex min-h-[44px] items-center gap-2 md:min-h-[32px]">
              <input type="checkbox" checked={picked.includes(o.officeId)} onChange={(e) => { setPicked((p) => (e.target.checked ? [...p, o.officeId] : p.filter((x) => x !== o.officeId))); setState({ busy: false, error: null, done: false }); }} />{o.name}
            </label>
          ))}
        </div>
      </fieldset>
      <HelpLine>This is for your agency&apos;s information. It approves nobody and blocks no shift.</HelpLine>
      <button type="submit" className={`${setupButton} mt-1`} disabled={state.busy || !changed}>{state.busy ? "Saving..." : "Save offices"}</button>
      <UnsavedNote show={changed && !state.busy} />
      {state.error ? <p role="alert" className="mt-1 text-red-700">{state.error}</p> : null}
      {state.done ? <p role="status" className="mt-1 text-emerald-800">Changes saved</p> : null}
    </form>
  );
}

function ServiceRow({ s, canManage, concurrent, facts, color, offering }: { s: AgencyService; canManage: boolean; concurrent: boolean | null; facts: ServiceFacts; color: string; offering: { offices: OfficeRow[]; saved: string[] } | null }) {
  const api = useAwsApi();
  const refresh = useRefreshServices();
  const { activeOrganizationId } = useOrganization();
  const [open, setOpen] = useState(false);
  const [mode, setMode] = useState<"view" | "rename" | "status">("view");
  const [name, setName] = useState(s.name);
  const [reason, setReason] = useState("");
  const [state, setState] = useState<{ busy: boolean; error: string | null; done: string | null }>({ busy: false, error: null, done: null });
  const key = useRef(newIdempotencyKey());
  const dirty = (mode === "rename" && name !== s.name) || (mode === "status" && reason !== "");
  useUnsavedChanges(dirty);
  const back = () => confirmLeave(() => { setMode("view"); setName(s.name); setReason(""); });
  async function run(path: string, body: Record<string, unknown>, done: string) {
    setState({ busy: true, error: null, done: null });
    try {
      await api.post(`/v1/services/${encodeURIComponent(s.serviceId)}/${path}`, { organizationId: activeOrganizationId, ...body }, { idempotencyKey: key.current });
      key.current = newIdempotencyKey();
      await refresh();
      setMode("view");
      setReason("");
      setState({ busy: false, error: null, done: `Changes saved. ${done}` });
    } catch (cause) {
      setState({ busy: false, error: saveFailed(cause), done: null });
    }
  }
  const id = `svc-${s.serviceId.slice(0, 8)}`;
  return (
    <>
      <tr className={ui.tr}>
        <th scope="row" className={ui.rowHead}><ServiceSwatch color={color} />{s.name} <span>({s.code})</span></th>
        <td className={ui.td} data-label="Offered at">{facts.offered}</td>
        <td className={`${ui.td} tabular-nums`} data-label="Approved caregivers">{facts.approved}</td>
        <td className={ui.td} data-label="Two caregivers at once">{facts.concurrent}</td>
        <td className={ui.td} data-label="Status"><span className={s.isActive ? pillOk : pillOff}>{s.isActive ? <><span aria-hidden="true">✓</span>Active</> : "Inactive"}</span></td>
        <td className={ui.td} data-label="Action">
          <span>{canManage ? <button type="button" className={setupLink} aria-label={`Edit ${s.name}`} aria-expanded={open} onClick={() => confirmLeave(() => { setOpen((o) => !o); setMode("view"); setName(s.name); setReason(""); setState({ busy: false, error: null, done: null }); })}>Edit</button> : "—"}</span>
        </td>
      </tr>
      {canManage && open ? (
        <tr className={ui.openRow}>
          <td colSpan={6} className={ui.openCell}>
            {mode === "view" ? (
              <div className="flex flex-wrap gap-2">
                <button type="button" className={setupButton} onClick={() => { setMode("rename"); setName(s.name); setState({ busy: false, error: null, done: null }); }}>Rename</button>
                <button type="button" className={setupButton} onClick={() => { setMode("status"); setState({ busy: false, error: null, done: null }); }}>{s.isActive ? "Deactivate" : "Reactivate"}</button>
              </div>
            ) : null}
            {mode === "rename" ? (
              <form onSubmit={(e) => { e.preventDefault(); if (name.trim().length < 2) return setState({ busy: false, error: "Enter the service name.", done: null }); void run("name", { name: name.trim() }, "Renamed."); }} className="flex flex-wrap items-end gap-2">
                <div className="min-w-[200px] flex-1"><label htmlFor={`${id}-name`} className="block text-xs font-medium text-slate-600">New name for {s.code}</label><input id={`${id}-name`} value={name} maxLength={80} onChange={(e) => { setName(e.target.value); key.current = newIdempotencyKey(); }} className={inputClass} /></div>
                <button type="submit" className={setupPrimary} disabled={state.busy || !dirty}>{state.busy ? "Saving..." : "Save name"}</button>
                <button type="button" className={setupButton} disabled={state.busy} onClick={back}>Cancel</button>
                <UnsavedNote show={dirty && !state.busy} />
              </form>
            ) : null}
            {mode === "status" ? (
              <form onSubmit={(e) => { e.preventDefault(); if (reason.trim().length < 3) return setState({ busy: false, error: "Give a reason for the change.", done: null }); void run("status", { active: !s.isActive, reason: reason.trim() }, s.isActive ? "Deactivated." : "Reactivated."); }} className="flex flex-wrap items-end gap-2">
                <div className="min-w-[200px] flex-1"><label htmlFor={`${id}-reason`} className="block text-xs font-medium text-slate-600">Reason to {s.isActive ? "deactivate" : "reactivate"} {s.code}</label><input id={`${id}-reason`} value={reason} maxLength={500} onChange={(e) => { setReason(e.target.value); key.current = newIdempotencyKey(); }} className={inputClass} /></div>
                <button type="submit" className={setupPrimary} disabled={state.busy || !dirty}>{state.busy ? "Saving..." : s.isActive ? "Deactivate" : "Reactivate"}</button>
                <button type="button" className={setupButton} disabled={state.busy} onClick={back}>Cancel</button>
                <UnsavedNote show={dirty && !state.busy} />
              </form>
            ) : null}
            {s.isActive ? <HelpLine>Deactivating a service is refused while clients still have current authorizations for it.</HelpLine> : null}
            {offering && offering.offices.length > 0 ? <OfficeOfferingForm key={offering.saved.join()} s={s} offices={offering.offices} saved={offering.saved} /> : null}
            {concurrent !== null ? <ConcurrentCareControl s={s} allowed={concurrent} /> : null}
            {state.error ? <p role="alert" className="mt-1 text-sm text-red-700">{state.error}</p> : null}
            {state.done ? <p role="status" className="mt-1 text-sm text-emerald-800">{state.done}</p> : null}
          </td>
        </tr>
      ) : null}
    </>
  );
}

/** "Two caregivers at once" in one strip that says what is waiting (mockup S5); View approvals opens the approvals screen unchanged. */
function ConcurrentCareStrip() {
  const q = useConcurrentCare(true);
  const ov = q.data;
  const [open, setOpen] = useState(false);
  const mayHours = !!ov && (ov.permissions.approve || ov.permissions.billing);
  const hours = useConcurrentCareHours(`${new Date().toISOString().slice(0, 7)}-01`, mayHours);
  if (q.isLoading) return null;
  if (!ov) return <ConcurrentCarePanel />;   // switched off renders nothing; a real failure says so
  // Only an overlap that has no decision is pending; an approval that has ended or ends soon is reviewed on the approvals screen.
  const pending = (ov.attention ?? []).filter((a) => a.item === "urgent_waiting" || a.item === "approval_needed").length;
  const summary = [
    ov.permissions.approve ? (pending === 0 ? "Nothing is waiting for approval." : `${pending} waiting for approval.`) : null,
    mayHours && hours.data ? (hours.data.length === 0 ? "No overlapping care this month." : "Overlapping care is recorded this month.") : null,
  ].filter(Boolean).join(" ");
  return (
    <>
      <div className={`${setupCard} flex flex-col items-start gap-2 px-3.5 py-3 md:flex-row md:items-center md:gap-3 md:px-[18px] md:py-2.5`}>
        <div className="flex items-center gap-1.5"><h2 className="text-[15px] font-bold text-og-ink">Two caregivers at once</h2><InfoTip label="About Two caregivers at once">Which services allow two caregivers at once.</InfoTip></div>
        <p className="flex-1 text-[13px] text-og-sub">{summary}</p>
        <button type="button" className={setupButton} aria-expanded={open} onClick={() => setOpen((o) => !o)}>{open ? "Hide approvals" : "View approvals"}</button>
      </div>
      {open ? <ConcurrentCarePanel /> : null}
    </>
  );
}

/** Services (0023): the agency's own list (mockup S5). Administrator changes it; managers can see it. */
export function ServicesPage() {
  const { hasPermission } = useOrganization();
  const canManage = hasPermission("services.manage");
  const services = useServices();
  const api = useAwsApi();
  const { activeOrganizationId } = useOrganization();
  const [adding, setAdding] = useState(false);
  const { available } = useServiceDeliveryAvailable(!!activeOrganizationId);   // management mode: any permitted office role may see Concurrent Care; the server decides what each sees
  const cc = useQuery({
    queryKey: ["service-concurrent-care", activeOrganizationId],
    queryFn: async () => (await api.get<{ services: Array<{ serviceId: string; allowsConcurrentCare: boolean }> }>("/v1/service-concurrent-care", { organizationId: activeOrganizationId })).services,
    enabled: canManage && available && !!activeOrganizationId, retry: false,
  });
  const overview = useConcurrentCare(available);
  // The same read (and cache) the dashboard uses: who is approved for which service today. No permission or no route shows a dash, never a zero.
  const approvals = useQuery({
    queryKey: ["caregiver-services", activeOrganizationId, "all"],
    queryFn: async () => (await api.get<{ approvals: ApprovalLite[] }>("/v1/caregiver-services", { organizationId: activeOrganizationId })).approvals,
    enabled: !!activeOrganizationId && hasPermission("caregiver_services.read"), retry: false,
  });
  const concurrentOf = (id: string) => (cc.data ? (cc.data.find((x) => x.serviceId === id)?.allowsConcurrentCare ?? false) : null);
  const color = useServiceColor();
  const serviceOrder = useServiceOrder();
  const profile = useOfficeProfile();
  const { offices } = useOffices();
  const active = offices.filter((o) => o.isActive);
  const offeredOf = (id: string) => profile?.services.find((x) => x.serviceId === id)?.officeIds ?? [];
  // Approved caregivers counts people who can still work: an inactive caregiver's old approval is not counted.
  const caregivers = useCaregivers();
  const inactive = new Set((caregivers.data ?? []).filter((c) => c.status === "inactive").map((c) => c.caregiverRecordId));
  const factsOf = (id: string): ServiceFacts => {
    const allowed = concurrentOf(id) ?? overview.data?.services?.find((x) => x.id === id)?.allows_concurrent_care ?? null;
    return {
      offered: offeredOf(id).length ? offeredOf(id).map((o) => offices.find((x) => x.officeId === o)?.name ?? "Office").join(", ") : "All offices",
      approved: approvals.data ? String(new Set(approvals.data.filter((a) => a.serviceId === id && a.state === "approved" && !inactive.has(a.caregiverRecordId)).map((a) => a.caregiverRecordId)).size) : "—",
      concurrent: allowed === null ? "—" : allowed ? "Allowed with approval" : "Not allowed",
    };
  };
  if (!hasPermission("authorizations.read")) return <p className="text-sm text-slate-600">You do not have access to services.</p>;
  return (
    <div className="space-y-3.5">
      <LeaveGuard page="this page" />
      <header className="flex flex-wrap items-center gap-2">
        <div className="flex min-w-0 flex-[1_1_200px] items-center gap-1.5"><h1 className="text-[22px] font-bold text-og-ink">Services</h1><InfoTip label="About Services">The services the agency offers.</InfoTip></div>
        {canManage && !adding ? <button type="button" className={setupPrimary} onClick={() => setAdding(true)}>Add service</button> : null}
      </header>
      {!canManage ? <p className="text-[13px] text-og-sub">Only the agency Administrator can change this list.</p> : null}
      {canManage && adding ? <AddServiceForm onClose={() => setAdding(false)} /> : null}
      {services.isLoading ? <p className="text-sm text-slate-500">Loading…</p> : null}
      {services.isError ? <p role="alert" className="text-sm text-red-700">{(services.error as Error).message}</p> : null}
      {services.data && services.data.length > 0 ? (
        <div className={setupCard}>
          <table className={ui.table} aria-label="Services">
            <thead className={ui.thead}>
              <tr>
                <th scope="col" className={`${ui.th} w-[24%]`}>Service</th>
                <th scope="col" className={`${ui.th} w-[20%]`}>Offered at</th>
                <th scope="col" className={`${ui.th} w-[16%]`}>Approved caregivers</th>
                <th scope="col" className={`${ui.th} w-[18%]`}>Two caregivers at once</th>
                <th scope="col" className={`${ui.th} w-[11%]`}>Status</th>
                <th scope="col" className={`${ui.th} w-[11%]`}>Action</th>
              </tr>
            </thead>
            <tbody className={ui.tbody}>
              {[...services.data].sort((a, b) => serviceOrder(a.serviceId, b.serviceId)).map((s) => <ServiceRow key={s.serviceId} s={s} canManage={canManage} concurrent={concurrentOf(s.serviceId)} facts={factsOf(s.serviceId)} color={color(s.serviceId)} offering={canManage && profile ? { offices: active, saved: offeredOf(s.serviceId).filter((o) => active.some((x) => x.officeId === o)) } : null} />)}
            </tbody>
          </table>
        </div>
      ) : null}
      {available ? <ConcurrentCareStrip /> : null}
    </div>
  );
}
