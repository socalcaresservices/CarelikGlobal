// Offices (0110, behind the offices release switch): the agency's list of offices, and a client's responsible office.
// Where the switch is off the routes do not exist and the browser sees a failed request, not a clean 404, so every office control stays out of sight
// unless the list actually loaded (`available`). Nothing here changes an hour calculation or a record's status.
import { useQueryClient } from "@tanstack/react-query";
import { Fragment, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { newIdempotencyKey } from "@/lib/sv-backend";
import { useOrganization } from "@/providers/organization-provider";
import { useAwsApi, useBranding, useLogo } from "./aws-workspace";
import * as ui from "./setup-ui";
import { pillOff, setupButton, setupCard, setupCardHead, setupCardTitle, setupLink, setupPrimary, setupTitle } from "./setup-ui";
import { CA_COUNTIES } from "./ca-counties";
import { AssignmentHistory, ClientServiceCountyControl, OfficeAssignmentsControl } from "./office-assignments";
import { useOffices } from "./offices-data";
import { InvitationLook } from "./invitation-look";

const message = (cause: unknown, fallback: string) => (cause instanceof Error ? cause.message : fallback);
const inputClass = "mt-1 block w-full rounded-lg border border-slate-200 px-3 py-2 text-base";
const DEFAULT_ACCENT = "#0f172a";   // what the header uses when no accent colour is saved

/** Setup > Agency and offices (mockup S4; agency Administrator): the offices, the agency's details and what prints on letters. */
export function OfficesPage() {
  const api = useAwsApi();
  const queryClient = useQueryClient();
  const { activeOrganizationId, activeOrganization, hasPermission } = useOrganization();
  const { offices, available, loading } = useOffices();
  const [name, setName] = useState("");
  const [adding, setAdding] = useState(false);
  const [editing, setEditing] = useState<{ id: string; kind: "edit" | "retire"; text: string; address: string; city: string; zip: string; county: string } | null>(null);
  const [draft, setDraft] = useState({ address: "", city: "", zip: "", county: "" });
  const [state, setState] = useState<{ busy: boolean; error: string | null; done: string | null }>({ busy: false, error: null, done: null });
  const createKey = useRef(newIdempotencyKey());

  if (!hasPermission("organization.update")) return <p className="text-sm text-slate-600">Only the agency Administrator can manage offices.</p>;

  const refresh = async () => { await queryClient.invalidateQueries({ queryKey: ["offices"] }); await queryClient.invalidateQueries({ queryKey: ["client-offices"] }); await queryClient.invalidateQueries({ queryKey: ["people-facets"] }); };
  async function run(task: () => Promise<unknown>, done: string) {
    setState({ busy: true, error: null, done: null });
    try { await task(); await refresh(); setState({ busy: false, error: null, done }); }
    catch (cause) { setState({ busy: false, error: message(cause, "Could not save. Check your connection and try again."), done: null }); }
  }
  const add = () => {
    if (name.trim().length < 2) { setState({ busy: false, error: "Enter an office name of at least 2 characters.", done: null }); return; }
    void run(async () => {
      const created = await api.post<{ officeId: string }>("/v1/offices", { organizationId: activeOrganizationId, name: name.trim() }, { idempotencyKey: createKey.current });
      createKey.current = newIdempotencyKey();
      // The address and county are optional at creation; they are saved on the same office record with the edit route.
      if (draft.address.trim() || draft.city.trim() || draft.zip.trim() || draft.county) {
        await api.post(`/v1/offices/${created.officeId}/update`, { organizationId: activeOrganizationId, name: name.trim(), addressLine1: draft.address.trim() || null, city: draft.city.trim() || null, postalCode: draft.zip.trim() || null, county: draft.county || null });
      }
      setName(""); setDraft({ address: "", city: "", zip: "", county: "" }); setAdding(false);
    }, "Office added.");
  };
  const submitEdit = () => {
    if (!editing) return;
    const text = editing.text.trim();
    if (editing.kind === "edit" && text.length < 2) { setState({ busy: false, error: "Enter an office name of at least 2 characters.", done: null }); return; }
    if (editing.kind === "retire" && text.length < 3) { setState({ busy: false, error: "A reason is required.", done: null }); return; }
    const path = editing.kind === "edit" ? `/v1/offices/${editing.id}/update` : `/v1/offices/${editing.id}/retire`;
    const body = editing.kind === "edit"
      ? { organizationId: activeOrganizationId, name: text, addressLine1: editing.address.trim() || null, city: editing.city.trim() || null, postalCode: editing.zip.trim() || null, county: editing.county || null }
      : { organizationId: activeOrganizationId, reason: text };
    void run(async () => { await api.post(path, body); setEditing(null); }, editing.kind === "edit" ? "Office saved. Its clients and caregivers keep their assignments." : "Office retired.");
  };
  const reactivate = (id: string) => void run(() => api.post(`/v1/offices/${id}/reactivate`, { organizationId: activeOrganizationId }), "Office reactivated.");
  const countyField = (value: string, onChange: (v: string) => void) => (
    <label className="text-sm font-medium text-slate-700">County
      <select value={value} onChange={(e) => onChange(e.target.value)} className={inputClass}><option value="">Not set</option>{CA_COUNTIES.map((c) => <option key={c} value={c}>{c}</option>)}</select>
    </label>
  );

  return (
    <div className="space-y-3.5">
      <h1 className={setupTitle}>Agency and offices</h1>
      {state.error ? <p role="alert" className="text-sm text-red-700">{state.error}</p> : null}
      {state.done ? <p role="status" className="text-sm text-emerald-800">{state.done}</p> : null}
      <section className={setupCard}>
        <div className={setupCardHead}>
          <h2 className={setupCardTitle}>Offices</h2>
          {available && !adding ? <button type="button" className={setupPrimary} onClick={() => { setAdding(true); setState({ busy: false, error: null, done: null }); }}>Add office</button> : null}
        </div>
        {loading ? <p className="px-[18px] py-3 text-sm text-slate-500">Loading…</p> : null}
        {!loading && !available ? <p role="status" className="px-[18px] py-3 text-sm text-slate-700">Offices are not available in this environment yet.</p> : null}
        {available && adding ? (
          <form onSubmit={(e) => { e.preventDefault(); add(); }} className="flex flex-wrap items-end gap-2 border-b border-og-line bg-og-page px-3.5 py-3 md:px-[18px]">
            <label className="min-w-[220px] flex-1 text-sm font-medium text-slate-700">New office
              <input value={name} maxLength={80} onChange={(e) => setName(e.target.value)} placeholder="e.g. North Office" className={inputClass} />
            </label>
            <label className="min-w-[220px] flex-1 text-sm font-medium text-slate-700">Address (optional)
              <input value={draft.address} maxLength={200} onChange={(e) => setDraft({ ...draft, address: e.target.value })} className={inputClass} />
            </label>
            <label className="min-w-[140px] text-sm font-medium text-slate-700">City
              <input value={draft.city} maxLength={80} onChange={(e) => setDraft({ ...draft, city: e.target.value })} className={inputClass} />
            </label>
            <label className="w-28 text-sm font-medium text-slate-700">ZIP
              <input value={draft.zip} maxLength={10} onChange={(e) => setDraft({ ...draft, zip: e.target.value })} className={inputClass} />
            </label>
            {countyField(draft.county, (county) => setDraft({ ...draft, county }))}
            <button type="submit" className={setupPrimary} disabled={state.busy}>Add office</button>
            <button type="button" className={setupButton} onClick={() => setAdding(false)}>Cancel</button>
          </form>
        ) : null}
        {available && offices.length === 0 ? <p className="px-[18px] py-3 text-sm text-slate-600">No offices yet.</p> : null}
        {available && offices.length > 0 ? (
          <table className={ui.table} aria-label="Offices">
            <thead className={ui.thead}>
              <tr>
                <th scope="col" className={`${ui.th} w-[20%]`}>Office</th>
                <th scope="col" className={`${ui.th} w-[28%]`}>Address</th>
                <th scope="col" className={`${ui.th} w-[18%]`}>Counties</th>
                <th scope="col" className={`${ui.th} w-[11%]`}>Caregivers</th>
                <th scope="col" className={`${ui.th} w-[11%]`}>Clients</th>
                <th scope="col" className={`${ui.th} w-[12%]`}>Action</th>
              </tr>
            </thead>
            <tbody className={ui.tbody}>
              {offices.map((o) => {
                const address = [o.addressLine1, o.city, o.postalCode].filter(Boolean).join(", ");
                return (
                  <Fragment key={o.officeId}>
                    <tr className={ui.tr}>
                      <th scope="row" className={ui.rowHead}>{o.name}{!o.isActive ? <span className={`${pillOff} ml-2`}>Retired</span> : null}</th>
                      <td className={ui.td} data-label="Address">{address || <span className="text-[13px] text-og-sub">Not added yet</span>}</td>
                      <td className={ui.td} data-label="Counties">{o.county ?? <span className="text-[13px] text-og-sub">Not added yet</span>}</td>
                      <td className={`${ui.td} tabular-nums`} data-label="Caregivers">{o.caregiverCount ?? 0}</td>
                      <td className={`${ui.td} tabular-nums`} data-label="Clients">{o.clientCount}</td>
                      <td className={ui.td} data-label="Action">
                        <span>
                          {o.isActive
                            ? <button type="button" className={setupLink} aria-label={`Edit ${o.name}`} onClick={() => setEditing({ id: o.officeId, kind: "edit", text: o.name, address: o.addressLine1 ?? "", city: o.city ?? "", zip: o.postalCode ?? "", county: o.county ?? "" })}>Edit</button>
                            : <button type="button" className={setupLink} aria-label={`Reactivate ${o.name}`} disabled={state.busy} onClick={() => reactivate(o.officeId)}>Reactivate</button>}
                        </span>
                      </td>
                    </tr>
                    {editing?.id === o.officeId ? (
                      <tr className={ui.openRow}>
                        <td colSpan={6} className={ui.openCell}>
                          <form onSubmit={(e) => { e.preventDefault(); submitEdit(); }} className="flex flex-wrap items-end gap-2">
                            <label className="min-w-[220px] flex-1 text-sm font-medium text-slate-700">{editing.kind === "edit" ? "Office name" : "Reason for retiring (required)"}
                              <input value={editing.text} maxLength={editing.kind === "edit" ? 80 : 500} onChange={(e) => setEditing({ ...editing, text: e.target.value })} className={inputClass} />
                            </label>
                            {editing.kind === "edit" ? (
                              <>
                                <label className="min-w-[220px] flex-1 text-sm font-medium text-slate-700">Address
                                  <input value={editing.address} maxLength={200} onChange={(e) => setEditing({ ...editing, address: e.target.value })} className={inputClass} />
                                </label>
                                <label className="min-w-[140px] text-sm font-medium text-slate-700">City
                                  <input value={editing.city} maxLength={80} onChange={(e) => setEditing({ ...editing, city: e.target.value })} className={inputClass} />
                                </label>
                                <label className="w-28 text-sm font-medium text-slate-700">ZIP
                                  <input value={editing.zip} maxLength={10} onChange={(e) => setEditing({ ...editing, zip: e.target.value })} className={inputClass} />
                                </label>
                                {countyField(editing.county, (county) => setEditing({ ...editing, county }))}
                              </>
                            ) : <p className="w-full text-[13px] text-og-sub">A retired office keeps its history and assignments but can no longer be chosen.</p>}
                            <button type="submit" className={setupPrimary} disabled={state.busy}>{editing.kind === "edit" ? "Save office" : "Retire office"}</button>
                            <button type="button" className={setupButton} onClick={() => setEditing(null)}>Cancel</button>
                            {editing.kind === "edit" ? <button type="button" className={setupLink} onClick={() => setEditing({ ...editing, kind: "retire", text: "" })}>Retire</button> : null}
                          </form>
                        </td>
                      </tr>
                    ) : null}
                  </Fragment>
                );
              })}
            </tbody>
          </table>
        ) : null}
      </section>
      <div className="grid items-start gap-3.5 lg:grid-cols-2">
        <AgencyDetails />
        <LetterheadPreview />
      </div>
      {available ? (
        <details className="[&:not(:has(>div>*))]:hidden">
          <summary className={`${setupLink} cursor-pointer text-[13px]`}>Invitation emails</summary>
          <div className="mt-2"><InvitationLook companyName={activeOrganization?.displayName ?? "Your agency"} /></div>
        </details>
      ) : null}
      <p><Link className={`${setupLink} text-[13px]`} to="/settings">All settings</Link></p>
    </div>
  );
}

const notAdded = <span className="text-[13px] text-og-sub">Not added yet</span>;

/** The agency's saved details, read only here; Edit opens the page that changes them. */
function AgencyDetails() {
  const branding = useBranding();
  const logo = useLogo();
  const b = branding.data;
  const line = "grid min-h-[42px] grid-cols-[128px_minmax(0,1fr)] items-center gap-3";
  return (
    <section className={setupCard} aria-label="Agency details">
      <div className={setupCardHead}>
        <h2 className={setupCardTitle}>Agency details</h2>
        <Link className={setupLink} to="/settings/branding" aria-label="Edit agency details">Edit</Link>
      </div>
      {branding.isError ? <p role="alert" className="px-[18px] py-3 text-sm text-red-700">The agency details could not be loaded.</p> : null}
      {b ? (
        <dl className="px-3.5 py-3 text-sm font-semibold text-og-ink md:px-[18px]">
          <div className={line}><dt className="text-[13px] font-medium text-og-sub">Name in Ogevia</dt><dd>{b.displayName}</dd></div>
          <div className={line}><dt className="text-[13px] font-medium text-og-sub">Legal name</dt><dd>{b.legalName || notAdded}</dd></div>
          <div className={line}><dt className="text-[13px] font-medium text-og-sub">Logo</dt><dd>{logo.data ? <img src={logo.data} alt="Current agency logo" className="h-9 max-w-[160px] object-contain" /> : notAdded}</dd></div>
          <div className={line}><dt className="text-[13px] font-medium text-og-sub">Accent color</dt>
            <dd className="flex items-center gap-2.5"><span aria-hidden="true" className="h-[11px] w-[11px] rounded-[3px]" style={{ backgroundColor: b.accentColor ?? DEFAULT_ACCENT }} />{b.accentColor ?? "Default"}</dd></div>
        </dl>
      ) : null}
    </section>
  );
}

/** What the printed reports put at the top today: the agency's own name and address. Only what is entered is printed; offices do not print their own address. */
function LetterheadPreview() {
  const b = useBranding().data;
  const street = b ? [b.addressStreet, b.addressCity, [b.addressState, b.addressZip].filter(Boolean).join(" ")].filter(Boolean).join(", ") : "";
  const contact = b ? [b.contactPhone, b.contactEmail].filter(Boolean).join(" · ") : "";
  return (
    <section className={setupCard} aria-label="Letterhead preview">
      <div className={setupCardHead}><h2 className={setupCardTitle}>Letterhead preview</h2></div>
      {b ? (
        <div className="space-y-3 p-3.5 md:p-[18px]">
          <div className="rounded-md border border-t-4 border-og-line px-5 py-5" style={{ borderTopColor: b.accentColor ?? DEFAULT_ACCENT }}>
            <p className="text-base font-bold text-og-ink">{b.legalName || b.displayName}</p>
            {street ? <p className="mt-1 text-[13px] text-og-sub">{street}</p> : null}
            {contact ? <p className="text-[13px] text-og-sub">{contact}</p> : null}
            {!street && !contact ? <p className="mt-1 text-[13px] text-og-sub">No address, phone or email added yet.</p> : null}
          </div>
          <p className="text-[13px] text-og-sub">Printed reports use the agency&apos;s address. Office addresses are not printed yet.</p>
        </div>
      ) : null}
    </section>
  );
}

/** A client's Assigned Offices and Service County (clients.manage to change). Renders nothing where offices are not available. */
export function ClientOfficeControl({ clientId }: { clientId: string }) {
  return (
    <div className="space-y-3">
      <OfficeAssignmentsControl kind="client" subjectId={clientId} />
      <ClientServiceCountyControl clientId={clientId} />
      <AssignmentHistory kind="client" subjectId={clientId} />
    </div>
  );
}
