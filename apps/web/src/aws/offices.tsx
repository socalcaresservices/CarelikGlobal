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
import { pillMain, pillOff, setupButton, setupCard, setupCardHead, setupCardTitle, setupLink, setupPrimary } from "./setup-ui";
import { CA_COUNTIES } from "./ca-counties";
import { AssignmentHistory, ClientServiceCountyControl, OfficeAssignmentsControl } from "./office-assignments";
import { officeAddressLine, useOffices, usePeopleFacets, type OfficeRow } from "./offices-data";
import { useCaregivers } from "./care-team-admin";
import { useClients } from "./client-admin";
import { useOfficeProfile, useRefreshOfficeProfile } from "./office-profile-data";
import { InvitationLook } from "./invitation-look";
import { InfoTip } from "./ui/info-tip";
import { HelpLine } from "./ui/help-line";
import { confirmLeave, saveFailed, useUnsavedChanges } from "./unsaved-changes";
import { LeaveGuard, UnsavedNote } from "./unsaved-changes-ui";

const inputClass = "mt-1 block w-full rounded-lg border border-slate-200 px-3 py-2 text-base";
const DEFAULT_ACCENT = "#0f172a";   // what the header uses when no accent colour is saved
const PART_SAVED = Symbol("part saved");   // marks an error whose message already says which part saved
const NOT_WORKING = new Set(["inactive", "applicant", "interview", "offer"]);

/** People working at or served by each office now: not inactive or still applying caregivers, and active clients. Null until every list has loaded. */
function useActiveCounts(enabled: boolean) {
  const facets = usePeopleFacets(enabled);
  const caregivers = useCaregivers();
  const clients = useClients();
  if (!facets.ready || !caregivers.isSuccess || !clients.isSuccess) return null;
  const tally = (ids: readonly string[], offices: Map<string, string[]>) => {
    const m = new Map<string, number>();
    for (const id of ids) for (const o of offices.get(id) ?? []) m.set(o, (m.get(o) ?? 0) + 1);
    return m;
  };
  return {
    caregivers: tally(caregivers.data.filter((c) => !NOT_WORKING.has(c.status)).map((c) => c.caregiverRecordId), facets.caregiverOffices),
    clients: tally(clients.data.filter((c) => c.status === "active").map((c) => c.clientId), new Map([...facets.clientOffices].map(([id, ids]) => [id, ids.slice(0, 1)]))),   // primary only: a client is counted once
  };
}

/** Setup > Agency and offices (mockup S4; agency Administrator): the offices, the agency's details and what prints on letters. */
export function OfficesPage() {
  const api = useAwsApi();
  const queryClient = useQueryClient();
  const { activeOrganizationId, activeOrganization, hasPermission } = useOrganization();
  const { offices, available, loading } = useOffices();
  const [name, setName] = useState("");
  const [adding, setAdding] = useState(false);
  const [editing, setEditing] = useState<{ id: string; kind: "edit" | "retire"; text: string; address: string; city: string; zip: string; county: string; main: boolean } | null>(null);
  const profile = useOfficeProfile(available);
  const refreshProfile = useRefreshOfficeProfile();
  const counts = useActiveCounts(available);
  const [draft, setDraft] = useState({ address: "", city: "", zip: "", county: "" });
  const [state, setState] = useState<{ busy: boolean; error: string | null; done: string | null }>({ busy: false, error: null, done: null });
  const createKey = useRef(newIdempotencyKey());
  const addDirty = adding && (name !== "" || draft.address !== "" || draft.city !== "" || draft.zip !== "" || draft.county !== "");
  const edited = editing ? offices.find((o) => o.officeId === editing.id) : undefined;
  const editDirty = !!editing && (editing.kind === "retire" ? editing.text !== ""
    : !edited || editing.text !== edited.name || editing.address !== (edited.addressLine1 ?? "") || editing.city !== (edited.city ?? "") || editing.zip !== (edited.postalCode ?? "")
      || editing.county !== (edited.county ?? "") || (!!profile && editing.main !== (profile.mainOfficeId === editing.id)));
  useUnsavedChanges(addDirty || editDirty);

  if (!hasPermission("organization.update")) return <p className="text-sm text-slate-600">Only the agency Administrator can manage offices.</p>;

  const refresh = async () => { await queryClient.invalidateQueries({ queryKey: ["offices"] }); await queryClient.invalidateQueries({ queryKey: ["client-offices"] }); await queryClient.invalidateQueries({ queryKey: ["people-facets"] }); await refreshProfile(); };
  async function run(task: () => Promise<unknown>, done: string) {
    setState({ busy: true, error: null, done: null });
    try { await task(); await refresh(); setState({ busy: false, error: null, done }); }
    catch (cause) { setState({ busy: false, error: cause instanceof Error && cause.cause === PART_SAVED ? cause.message : saveFailed(cause), done: null }); }
  }
  const add = () => {
    if (name.trim().length < 2) { setState({ busy: false, error: "Enter an office name of at least 2 characters.", done: null }); return; }
    void run(async () => {
      const created = await api.post<{ officeId: string }>("/v1/offices", { organizationId: activeOrganizationId, name: name.trim() }, { idempotencyKey: createKey.current });
      createKey.current = newIdempotencyKey();
      // The address and county are optional at creation; they are saved on the same office record with the edit route.
      if (draft.address.trim() || draft.city.trim() || draft.zip.trim() || draft.county) {
        try { await api.post(`/v1/offices/${created.officeId}/update`, { organizationId: activeOrganizationId, name: name.trim(), addressLine1: draft.address.trim() || null, city: draft.city.trim() || null, postalCode: draft.zip.trim() || null, county: draft.county || null }); }
        catch (cause) {
          // The office exists now; its address and county do not. Close the add form so a second office is not created, and say which part saved.
          setName(""); setDraft({ address: "", city: "", zip: "", county: "" }); setAdding(false); await refresh().catch(() => undefined);
          throw new Error(`Office added. Address and county not saved: use Edit on the new office to add them.${cause instanceof Error && cause.message ? ` ${cause.message}` : ""}`, { cause: PART_SAVED });
        }
      }
      setName(""); setDraft({ address: "", city: "", zip: "", county: "" }); setAdding(false);
    }, "Changes saved. Office added.");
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
    const main = profile && editing.kind === "edit" && editing.main !== (profile.mainOfficeId === editing.id)
      ? { organizationId: activeOrganizationId, ...(editing.main ? { mainOfficeId: editing.id } : { clearMainOffice: true }) } : null;
    const done = editing.kind === "edit" ? "Changes saved. Its clients and caregivers keep their assignments." : "Changes saved. Office retired.";
    if (!main) return void run(async () => { await api.post(path, body); setEditing(null); }, done);
    // Two saves (the office, then the agency's main office): when only the first lands, say which part saved and keep the form open.
    void (async () => {
      setState({ busy: true, error: null, done: null });
      try { await api.post(path, body); }
      catch (cause) { setState({ busy: false, error: saveFailed(cause), done: null }); return; }
      try { await api.post("/v1/office-profile", main); }
      catch (cause) {
        await refresh().catch(() => undefined);
        setState({ busy: false, error: `Office details saved. Main office not saved. Your unsaved entries are still here.${cause instanceof Error && cause.message ? ` Main office: ${cause.message}` : ""}`, done: null });
        return;
      }
      await refresh().catch(() => undefined); setEditing(null); setState({ busy: false, error: null, done });
    })();
  };
  const reactivate = (id: string) => void run(() => api.post(`/v1/offices/${id}/reactivate`, { organizationId: activeOrganizationId }), "Changes saved. Office reactivated.");
  const countyField = (value: string, onChange: (v: string) => void) => (
    <label className="text-sm font-medium text-slate-700">County
      <select value={value} onChange={(e) => onChange(e.target.value)} className={inputClass}><option value="">Not set</option>{CA_COUNTIES.map((c) => <option key={c} value={c}>{c}</option>)}</select>
    </label>
  );

  return (
    <div className="space-y-3.5">
      <LeaveGuard page="this page" />
      <div className="flex items-center gap-1.5"><h1 className="text-[22px] font-bold text-og-ink">Agency and offices</h1><InfoTip label="About Agency and offices">The agency&apos;s offices, contact details, letterhead and invitation look.</InfoTip></div>
      {state.error ? <p role="alert" className="text-sm text-red-700">{state.error}</p> : null}
      {state.done ? <p role="status" className="text-sm text-emerald-800">{state.done}</p> : null}
      <section className={setupCard}>
        <div className={setupCardHead}>
          <div className="flex items-center gap-1.5"><h2 className={setupCardTitle}>Offices</h2><InfoTip label="About Offices">Offices with their active caregivers and clients.</InfoTip></div>
          {available && !adding ? <button type="button" className={setupPrimary} onClick={() => confirmLeave(() => { setEditing(null); setAdding(true); setState({ busy: false, error: null, done: null }); })}>Add office</button> : null}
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
            <button type="submit" className={setupPrimary} disabled={state.busy || !addDirty}>{state.busy ? "Saving..." : "Add office"}</button>
            <button type="button" className={setupButton} disabled={state.busy} onClick={() => confirmLeave(() => { setAdding(false); setName(""); setDraft({ address: "", city: "", zip: "", county: "" }); })}>Cancel</button>
            <UnsavedNote show={addDirty && !state.busy} />
          </form>
        ) : null}
        {available && offices.length === 0 ? <p className="px-[18px] py-3 text-sm text-slate-600">No offices yet.</p> : null}
        {available && offices.length > 0 ? (
          <table className={ui.table} aria-label="Offices">
            <thead className={ui.thead}>
              <tr>
                <th scope="col" className={`${ui.th} w-[20%]`}>Office</th>
                <th scope="col" className={`${ui.th} w-[28%]`}>Address on letters</th>
                <th scope="col" className={`${ui.th} w-[18%]`}>Counties</th>
                <th scope="col" className={`${ui.th} w-[11%]`}>Caregivers</th>
                <th scope="col" className={`${ui.th} w-[11%]`}>Clients</th>
                <th scope="col" className={`${ui.th} w-[12%]`}>Action</th>
              </tr>
            </thead>
            <tbody className={ui.tbody}>
              {[...offices].sort((a, b) => Number(b.officeId === profile?.mainOfficeId) - Number(a.officeId === profile?.mainOfficeId)).map((o) => {
                const address = [o.addressLine1, o.city, o.postalCode].filter(Boolean).join(", ");
                return (
                  <Fragment key={o.officeId}>
                    <tr className={ui.tr}>
                      <th scope="row" className={ui.rowHead}>{o.name}{profile?.mainOfficeId === o.officeId ? <span className={`${pillMain} ml-2`}>Main</span> : null}{!o.isActive ? <span className={`${pillOff} ml-2`}>Retired</span> : null}</th>
                      <td className={ui.td} data-label="Address on letters">{address || <span className="text-[13px] text-og-sub">Not added yet</span>}</td>
                      <td className={ui.td} data-label="Counties">{o.county ?? <span className="text-[13px] text-og-sub">Not added yet</span>}</td>
                      <td className={`${ui.td} tabular-nums`} data-label="Caregivers">{counts ? counts.caregivers.get(o.officeId) ?? 0 : o.caregiverCount ?? 0}</td>
                      <td className={`${ui.td} tabular-nums`} data-label="Clients">{counts ? counts.clients.get(o.officeId) ?? 0 : o.clientCount}</td>
                      <td className={ui.td} data-label="Action">
                        <span>
                          {o.isActive
                            ? <button type="button" className={setupLink} aria-label={`Edit ${o.name}`} onClick={() => confirmLeave(() => { setAdding(false); setEditing({ id: o.officeId, kind: "edit", text: o.name, address: o.addressLine1 ?? "", city: o.city ?? "", zip: o.postalCode ?? "", county: o.county ?? "", main: profile?.mainOfficeId === o.officeId }); })}>Edit</button>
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
                                {profile ? <label className="flex min-h-[44px] items-center gap-2 text-sm font-medium text-slate-700"><input type="checkbox" checked={editing.main} onChange={(e) => setEditing({ ...editing, main: e.target.checked })} />Main office</label> : null}
                              </>
                            ) : <HelpLine>A retired office keeps its history and assignments but can no longer be chosen.</HelpLine>}
                            <button type="submit" className={setupPrimary} disabled={state.busy || !editDirty}>{state.busy ? "Saving..." : editing.kind === "edit" ? "Save office" : "Retire office"}</button>
                            <button type="button" className={setupButton} disabled={state.busy} onClick={() => confirmLeave(() => setEditing(null))}>Cancel</button>
                            {editing.kind === "edit" ? <button type="button" className={setupLink} onClick={() => confirmLeave(() => setEditing({ ...editing, kind: "retire", text: "" }))}>Retire</button> : null}
                            <UnsavedNote show={editDirty && !state.busy} />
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
        {available && offices.length > 0 ? <p className="flex items-center gap-1.5 border-t border-og-line px-3.5 py-2 text-[13px] text-og-sub md:px-[18px]">{counts ? <>About these counts<InfoTip label="About the office counts">Counts are active caregivers and active clients. A person in two offices counts in both.</InfoTip></> : "Counts include inactive records."}</p> : null}
      </section>
      <div className="grid items-start gap-3.5 lg:grid-cols-2">
        <AgencyDetails />
        <LetterheadPreview offices={offices.filter((o) => o.isActive)} mainOfficeId={profile?.mainOfficeId ?? null} />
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
        <div className="flex items-center gap-1.5"><h2 className={setupCardTitle}>Agency details</h2><InfoTip label="About Agency details">The agency name and contact details used on screens and reports.</InfoTip></div>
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
          <TravelDefault className={line} />
        </dl>
      ) : null}
    </section>
  );
}

/** The agency's starting travel radius for caregivers who have none of their own. A preference only. */
function TravelDefault({ className }: { className: string }) {
  const api = useAwsApi();
  const { activeOrganizationId } = useOrganization();
  const profile = useOfficeProfile();
  const refresh = useRefreshOfficeProfile();
  const [value, setValue] = useState<string | null>(null);
  const [state, setState] = useState<{ busy: boolean; error: string | null; done: boolean }>({ busy: false, error: null, done: false });
  const dirty = !!profile && value !== null && value !== String(profile.defaultTravelRadiusMiles);
  useUnsavedChanges(dirty);
  if (!profile) return null;
  async function save() {
    const miles = Number(value);
    if (!value?.trim() || !Number.isInteger(miles) || miles < 0 || miles > 200) return setState({ busy: false, error: "Enter a travel radius from 0 to 200 miles.", done: false });
    setState({ busy: true, error: null, done: false });
    try { await api.post("/v1/office-profile", { organizationId: activeOrganizationId, defaultTravelRadiusMiles: miles }); await refresh(); setValue(null); setState({ busy: false, error: null, done: true }); }
    catch (cause) { setState({ busy: false, error: saveFailed(cause), done: false }); }
  }
  return (
    <div className={className}>
      <dt className="text-[13px] font-medium text-og-sub">Travel radius</dt>
      <dd>
        {value === null ? (
          <span className="flex flex-wrap items-center gap-2.5">{profile.defaultTravelRadiusMiles} miles
            <button type="button" className={setupLink} aria-label="Change travel radius" onClick={() => { setValue(String(profile.defaultTravelRadiusMiles)); setState({ busy: false, error: null, done: false }); }}>Change</button></span>
        ) : (
          <form noValidate aria-label="Starting travel radius" className="flex flex-wrap items-center gap-2" onSubmit={(e) => { e.preventDefault(); void save(); }}>
            <input aria-label="Starting travel radius (miles)" type="number" min={0} max={200} value={value} onChange={(e) => setValue(e.target.value)} className="min-h-[44px] w-24 rounded-lg border border-slate-300 px-2.5 text-base" />
            <button type="submit" className={setupPrimary} disabled={state.busy || !dirty}>{state.busy ? "Saving..." : "Save"}</button>
            <button type="button" className={setupButton} disabled={state.busy} onClick={() => confirmLeave(() => setValue(null))}>Cancel</button>
            <UnsavedNote show={dirty && !state.busy} />
          </form>
        )}
        {state.error ? <p role="alert" className="text-[13px] font-medium text-red-700">{state.error}</p> : null}
        {state.done ? <p role="status" className="text-[13px] font-medium text-emerald-800">Changes saved</p> : null}
      </dd>
    </div>
  );
}

/** What a printed report for a client of the chosen office puts at the top: the agency's name, phone and email with that office's address. */
function LetterheadPreview({ offices, mainOfficeId }: { offices: OfficeRow[]; mainOfficeId: string | null }) {
  const b = useBranding().data;
  const [picked, setPicked] = useState<string | null>(null);
  const office = offices.find((o) => o.officeId === picked) ?? offices.find((o) => o.officeId === mainOfficeId) ?? offices[0];
  const agencyStreet = b ? [b.addressStreet, b.addressCity, [b.addressState, b.addressZip].filter(Boolean).join(" ")].filter(Boolean).join(", ") : "";
  const officeStreet = office ? officeAddressLine(office) : "";
  const street = officeStreet || agencyStreet;
  const officeLine = office ? (/office$/i.test(office.name) ? office.name : `${office.name} office`) : "";
  const contact = b ? [b.contactPhone, b.contactEmail].filter(Boolean).join(" · ") : "";
  return (
    <section className={setupCard} aria-label="Letterhead preview">
      <div className={setupCardHead}>
        <div className="flex items-center gap-1.5"><h2 className={setupCardTitle}>Letterhead preview</h2><InfoTip label="About Letterhead preview">How the printed report heading will look.</InfoTip></div>
        {offices.length > 1 ? (
          <label className="flex items-center gap-2 text-[13px] text-og-sub">Office<select aria-label="Letterhead for office" value={office!.officeId} onChange={(e) => setPicked(e.target.value)} className="min-h-[44px] max-w-[190px] rounded-lg border border-slate-300 px-2.5 text-sm md:min-h-[36px]">
            {offices.map((o) => <option key={o.officeId} value={o.officeId}>{o.name}</option>)}
          </select></label>
        ) : null}
      </div>
      {b ? (
        <div className="space-y-3 p-3.5 md:p-[18px]">
          <div className="rounded-md border border-t-4 border-og-line px-5 py-5" style={{ borderTopColor: b.accentColor ?? DEFAULT_ACCENT }}>
            <p className="text-base font-bold text-og-ink">{b.legalName || b.displayName}</p>
            {officeLine ? <p className="mt-1 break-words text-[13px] text-og-sub">{officeLine}</p> : null}
            {street ? <p className="break-words text-[13px] text-og-sub">{street}</p> : null}
            {contact ? <p className="text-[13px] text-og-sub">{contact}</p> : null}
            {!street && !contact ? <p className="mt-1 text-[13px] text-og-sub">No address, phone or email added yet.</p> : null}
          </div>
          {office && !officeStreet ? <p className="text-[13px] text-amber-900">{office.name} has no address yet, so its reports use the agency&apos;s address.</p> : null}
          <HelpLine label="Report addresses">A printed report for one client uses that client&apos;s office address. Other reports use the agency&apos;s address.</HelpLine>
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
