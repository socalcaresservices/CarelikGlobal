import { InviteLanguageSelect } from "./invite-language";
import { reportDate, reportTime } from "./report-format";
import { inviteLanguageBody, type InviteLanguage } from "./invite-language-model";
import { Fragment, useEffect, useState, type FormEvent } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { MobileSortControl, SortTh } from "./ui/sort-th";
import { useSortedRows } from "./ui/table-sort";
import { Button, Card } from "@carelik/ui";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { useOrganization } from "@/providers/organization-provider";
import { useAwsApi } from "./aws-workspace";
import { ImportButton } from "./import-drawer";
import { Drawer } from "./ui/drawer";
import { confirmLeave, saveFailed, useUnsavedChanges } from "./unsaved-changes";
import { LeaveGuard, UnsavedNote } from "./unsaved-changes-ui";
import { OfficeAccessSwitch, PersonOfficeAccess } from "./office-access";
import { PersonDelegations } from "./person-delegations";
import { PossibleDuplicates } from "./staff-duplicates";
import { PageHeader } from "./ui/page-header";
import { useCaregivers, type Caregiver } from "./care-team-admin";
import { useOffices, usePeopleFacets } from "./offices-data";
import { SendSignInLink } from "./readiness/send-signin-link";
import * as ui from "./setup-ui";
import { pillOff, pillOk, pillWarn, setupButton, setupCard, setupCardHead, setupCardTitle, setupLink, setupPrimary, setupTitle } from "./setup-ui";
import { InfoTip } from "./ui/info-tip";
import { HelpLine } from "./ui/help-line";

// People > Staff, Settings > Staff Types, Settings > Roles & Permissions (migration 0086).
// A staff TYPE is a label (job title). A system ROLE is what a person may do; only it grants access, and only an administrator changes it.
// Everything is authorized again in PostgreSQL; the screens only decide what to show.

export interface StaffRow {
  staffKey: string;
  profileId: string | null;
  caregiverRecordId: string | null;
  userId: string | null;
  displayName: string;
  staffTypeId: string | null;
  staffTypeName: string | null;
  contactEmail: string | null;
  phone: string | null;
  status: "active" | "inactive";
  systemRole: string | null;
  accessStatus: "none" | "invitation_pending" | "active" | "disabled";
  isSelf: boolean;
}
export interface StaffType { id: string; name: string; isActive: boolean; sortOrder: number; staffCount: number | string }
interface RoleRow { role: string; memberCount: number | string; assignable: boolean; permissions: { key: string; description: string }[] }
interface AuditEvent { occurredAt: string; action: string; actorName: string; reason: string | null }

/** The system roles an administrator can assign (never the Owner, a caregiver or a client-side role). */
const ASSIGNABLE_ROLES = ["organization_admin", "manager", "scheduler", "coordinator", "staff", "read_only"] as const;
const ROLE_NAME: Record<string, string> = {
  organization_owner: "Owner", organization_admin: "Administrator", manager: "Manager", scheduler: "Scheduler", coordinator: "Coordinator",
  staff: "Staff", read_only: "Read-only", caregiver: "Caregiver",
};
const roleName = (role: string | null) => (role ? ROLE_NAME[role] ?? role : "No access");
const ACCESS_LABEL: Record<StaffRow["accessStatus"], string> = { none: "No sign-in", invitation_pending: "Invited", active: "Active", disabled: "Disabled" };
const STATUS_CHOICES = ["Active", "Invited", "Disabled", "No sign-in"] as const;
const ACTION_LABEL: Record<string, string> = {
  "staff.created": "Added", "staff.updated": "Profile updated", "staff.invited": "Invited", "staff.invitation_resent": "Invitation resent", "staff.role_changed": "Role changed",
  "staff.profile_added": "Profile added", "account.disabled": "Access disabled", "account.enabled": "Access enabled",
  "staff_type.created": "Type added", "staff_type.renamed": "Type renamed", "staff_type.activated": "Type activated", "staff_type.deactivated": "Type deactivated",
};
const message = (cause: unknown, fallback: string) => (cause instanceof Error ? cause.message : fallback);
const inputClass = "mt-0.5 block w-full rounded-md border border-slate-300 bg-og-card px-2 py-1.5 text-sm";

const typeKey = (org: string | null) => ["aws-staff-types", org] as const;
const staffKey = (org: string | null) => ["aws-staff", org] as const;

/** Why a screen cannot be used: the same plain wording as Accounts. */
function NotAllowed() {
  return <Card><p className="text-sm text-slate-700">Only an administrator can manage staff.</p></Card>;
}

function useStaffTypes(enabled: boolean) {
  const api = useAwsApi();
  const { activeOrganizationId } = useOrganization();
  return useQuery({
    queryKey: typeKey(activeOrganizationId),
    queryFn: () => api.get<{ staffTypes: StaffType[] }>("/v1/staff-types", { organizationId: activeOrganizationId }),
    enabled: !!activeOrganizationId && enabled,
  });
}

// ---------------------------------------------------------------------------------------------------------------------------------------------------------
// Setup > People (mockup S1): one title, two tabs (People, Roles and access), filter chips and one row per person with one next step.
// ---------------------------------------------------------------------------------------------------------------------------------------------------------
type ActionKind = "manage" | "edit" | "invite" | "access" | "history";
type Panel = { kind: "add" } | { kind: ActionKind; row: StaffRow };

const ALL = "all";
const filterClass = "min-h-[44px] md:min-h-[36px] rounded-md border border-slate-300 bg-og-card px-2 text-sm";

/** Title, the two tabs, and the two page actions. Both tabs keep their own address. */
function PeopleHeader({ tab, onDone, onAddStaff }: { tab: "people" | "roles"; onDone: (text: string) => Promise<void>; onAddStaff?: (() => void) | undefined }) {
  const { hasPermission } = useOrganization();
  const navigate = useNavigate();
  const canManage = hasPermission("staff.manage");
  const canAddCaregiver = hasPermission("caregivers.manage");
  const [choosing, setChoosing] = useState(false);
  const addStaff = onAddStaff ?? (() => navigate("/staff?add=1"));
  const tabClass = (on: boolean) => `inline-flex min-h-[44px] items-center whitespace-nowrap border-b-2 px-3.5 text-sm font-semibold ${on ? "border-og-accent text-og-accent" : "border-transparent text-og-sub hover:text-og-ink"}`;
  return (
    <>
      <header className="flex flex-wrap items-center gap-x-2 gap-y-3">
        <div className="mr-auto flex items-center gap-1.5"><h1 className={setupTitle}>People</h1><InfoTip label="About People">Staff and caregivers, their roles and sign-in access.</InfoTip></div>
        {canManage ? (
          <>
            <span className={`contents [&>button]:inline-flex [&>button]:min-h-[44px] [&>button]:items-center [&>button]:rounded-lg [&>button]:border [&>button]:border-og-line [&>button]:bg-og-card [&>button]:px-3.5 [&>button]:text-sm [&>button]:font-semibold [&>button]:text-og-ink [&>button]:no-underline md:[&>button]:min-h-[38px]`}>
              <ImportButton kind="people" onDone={onDone} />
            </span>
            <span className="relative">
              <button type="button" className={setupPrimary} aria-expanded={canAddCaregiver ? choosing : undefined} onClick={() => (canAddCaregiver ? setChoosing((o) => !o) : addStaff())}>Add person</button>
              {choosing ? (
                <span className="absolute left-0 z-20 mt-1 flex min-w-[12rem] flex-col rounded-lg border border-og-line bg-og-card p-1 shadow-md md:left-auto md:right-0">
                  <button type="button" className="min-h-[44px] rounded px-2 text-left text-sm font-medium text-og-ink hover:bg-og-page md:min-h-[36px]" onClick={() => { setChoosing(false); addStaff(); }}>Add office staff</button>
                  <Link className="flex min-h-[44px] items-center rounded px-2 text-sm font-medium text-og-ink hover:bg-og-page md:min-h-[36px]" to="/care-team?add=1">Add caregiver</Link>
                </span>
              ) : null}
            </span>
          </>
        ) : null}
      </header>
      <nav aria-label="People pages" className="flex gap-1 overflow-x-auto border-b border-og-line">
        <Link to="/staff" aria-current={tab === "people" ? "page" : undefined} className={tabClass(tab === "people")}>People</Link>
        <Link to="/settings/roles" aria-current={tab === "roles" ? "page" : undefined} className={tabClass(tab === "roles")}>Roles and access</Link>
      </nav>
    </>
  );
}

type Chip = "all" | "step" | "staff" | "caregivers" | "off";
/** The one next step of a row. "manage" is the answer when nothing is waiting. */
type Step = "invite" | "resend" | "enable" | "manage";
const STEP_LABEL: Record<Step, string> = { invite: "Invite", resend: "Resend link", enable: "Turn on", manage: "Manage" };
const SIGN_IN: Record<StaffRow["accessStatus"], { label: string; pill: string }> = {
  none: { label: "Not invited", pill: pillOff }, invitation_pending: { label: "Invited", pill: pillWarn }, active: { label: "Active", pill: pillOk }, disabled: { label: "Off", pill: pillOff },
};
/** Caregiver in this list: a caregiver record and no office role. Everyone else is office staff. */
const isCaregiverOnly = (r: StaffRow) => r.caregiverRecordId !== null && (r.systemRole === null || r.systemRole === "caregiver");

export function StaffPage() {
  const api = useAwsApi();
  const qc = useQueryClient();
  const { activeOrganizationId, hasPermission } = useOrganization();
  const canRead = hasPermission("staff.read");
  const canManage = hasPermission("staff.manage");
  const canAccounts = hasPermission("accounts.manage");
  const canCaregivers = hasPermission("caregivers.manage");
  const [panel, setPanel] = useState<Panel | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const [params, setParams] = useSearchParams();
  const person = params.get("person");
  const [chip, setChip] = useState<Chip>("all");
  const [search, setSearch] = useState("");
  const [typeFilter, setTypeFilter] = useState(ALL);
  const [roleFilter, setRoleFilter] = useState(ALL);
  const [statusFilter, setStatusFilter] = useState(ALL);
  const [recordFilter, setRecordFilter] = useState(ALL);
  const [toolsOpen, setToolsOpen] = useState(false);
  const staff = useQuery({
    queryKey: staffKey(activeOrganizationId),
    queryFn: () => api.get<{ staff: StaffRow[] }>("/v1/staff", { organizationId: activeOrganizationId }),
    enabled: !!activeOrganizationId && canRead,
  });
  const types = useStaffTypes(canRead);
  // Work status and offices come from the same reads the Caregivers screens use; when one is not available the cell shows a dash, never a guess.
  const caregivers = useCaregivers();
  const { offices, available: officesOn } = useOffices(!!activeOrganizationId && canRead);
  const facets = usePeopleFacets(!!activeOrganizationId && canRead);

  const finish = async (text: string) => {
    setDone(text);
    setPanel(null);
    await qc.invalidateQueries({ queryKey: staffKey(activeOrganizationId) });
    await qc.invalidateQueries({ queryKey: typeKey(activeOrganizationId) });
  };
  const all = staff.data?.staff ?? [];
  const activeTypes = (types.data?.staffTypes ?? []).filter((t) => t.isActive);
  const caregiverOf = new Map((caregivers.data ?? []).map((c) => [c.caregiverRecordId, c] as const));

  const officeText = (r: StaffRow) => {
    if (r.systemRole === "organization_owner") return "All offices";
    if (!officesOn || !facets.ready) return "—";
    if (!r.caregiverRecordId) return "Not recorded";   // office assignments exist for caregivers and clients only
    const ids = facets.caregiverOffices.get(r.caregiverRecordId) ?? [];
    const active = offices.filter((o) => o.isActive);
    if (active.length > 1 && active.every((o) => ids.includes(o.officeId))) return "All offices";
    return ids.map((id) => offices.find((o) => o.officeId === id)?.name).filter(Boolean).join(", ") || "Not added yet";
  };
  const workText = (r: StaffRow) => {
    if (r.status === "inactive") return "Inactive";
    if (!r.caregiverRecordId) return "Office";
    const c = caregiverOf.get(r.caregiverRecordId);
    if (!c?.workStatus) return "—";
    if (c.workStatus === "inactive") return "Inactive";
    // "On hold" only replaces "Ready": someone still onboarding keeps their progress.
    if (c.workStatus !== "not_ready") return c.onHold ? "On hold" : "Ready";
    return c.readinessTotal ? `${c.readinessMet ?? 0} of ${c.readinessTotal} done` : "Not ready";
  };
  const stepOf = (r: StaffRow): Step => {
    if (r.accessStatus === "disabled") return canAccounts && r.userId && !r.isSelf ? "enable" : "manage";
    if (r.status !== "active" || (r.accessStatus !== "invitation_pending" && r.accessStatus !== "none")) return "manage";
    const can = r.profileId ? canManage : !!r.caregiverRecordId && canCaregivers;
    return can ? (r.accessStatus === "none" ? "invite" : "resend") : "manage";
  };
  const chips: { key: Chip; label: string; match: (r: StaffRow) => boolean }[] = [
    { key: "all", label: "All", match: () => true },
    { key: "step", label: "Needs a step", match: (r) => ["invite", "resend"].includes(stepOf(r)) },
    { key: "staff", label: "Office staff", match: (r) => !isCaregiverOnly(r) },
    { key: "caregivers", label: "Caregivers", match: isCaregiverOnly },
    { key: "off", label: "Sign-in off", match: (r) => r.accessStatus === "disabled" },
  ];

  const needle = search.trim().toLowerCase();
  const chipMatch = chips.find((c) => c.key === chip)!.match;
  const matching = all.filter((r) =>
    (!person || r.userId === person)
    && chipMatch(r)
    && (!needle || [r.displayName, r.staffTypeName, r.contactEmail, r.phone].some((v) => v?.toLowerCase().includes(needle)))
    && (typeFilter === ALL || (typeFilter === "none" ? r.staffTypeId === null : r.staffTypeId === typeFilter))
    && (roleFilter === ALL || (r.systemRole ?? "none") === roleFilter)
    && (statusFilter === ALL || ACCESS_LABEL[r.accessStatus] === statusFilter)
    && (recordFilter === ALL || r.status === recordFilter));
  const { rows, sort } = useSortedRows(matching, {
    name: { get: (r) => r.displayName },
    type: { get: (r) => r.staffTypeName },
    role: { get: (r) => (r.systemRole ? roleName(r.systemRole) : null) },
    signin: { get: (r) => ACCESS_LABEL[r.accessStatus] },
    record: { get: (r) => r.status },
    email: { get: (r) => r.contactEmail },
    phone: { get: (r) => r.phone },
  });
  if (!canRead) return <NotAllowed />;
  const filtered = !!person || needle !== "" || typeFilter !== ALL || roleFilter !== ALL || statusFilter !== ALL || recordFilter !== ALL;
  const clear = () => { if (person) setParams({}); setChip("all"); setSearch(""); setTypeFilter(ALL); setRoleFilter(ALL); setStatusFilter(ALL); setRecordFilter(ALL); };
  const rolesPresent = [...new Set(all.map((r) => r.systemRole ?? "none"))].sort((x, y) => roleName(x === "none" ? null : x).localeCompare(roleName(y === "none" ? null : y)));
  const adding = panel?.kind === "add" || (canManage && params.get("add") === "1");
  const closeAdd = () => { setPanel(null); if (params.get("add")) setParams({}); };
  const heading = "[&_button]:normal-case [&_button]:tracking-normal [&_svg.opacity-40]:hidden [&_button]:min-h-0";

  return (
    <div className="space-y-3.5">
      <LeaveGuard page="this person" />
      <PeopleHeader tab="people" onDone={finish} onAddStaff={() => { setPanel({ kind: "add" }); setDone(null); }} />
      {done ? <p role="status" className="rounded-md bg-emerald-50 px-3 py-1.5 text-sm text-emerald-900">{done}</p> : null}
      {adding ? <div className={`${setupCard} p-3.5`}><ProfileForm title="Add office staff" types={activeTypes} onDone={async (t) => { closeAdd(); await finish(t); }} onCancel={closeAdd} /></div> : null}
      {all.length > 0 ? (
        <div role="group" aria-label="Show" className="flex flex-wrap gap-3">
          {chips.map((c) => (
            <button key={c.key} type="button" aria-pressed={chip === c.key} onClick={() => setChip(c.key)}
              className={`inline-flex min-h-[44px] items-center gap-1 rounded-full border px-3.5 text-[13px] font-semibold md:min-h-[34px] ${chip === c.key ? "border-transparent bg-og-accent text-og-on-accent" : "border-og-line bg-og-card text-og-ink hover:bg-og-page"}`}>
              {c.label} <span className="tabular-nums">{all.filter(c.match).length}</span>
            </button>
          ))}
        </div>
      ) : null}
      {staff.isLoading ? <p className="text-sm text-slate-500" role="status">Loading…</p> : null}
      {staff.isError ? <p role="alert" className="text-sm text-red-700">{message(staff.error, "The staff list could not be loaded.")}</p> : null}
      {staff.data && all.length === 0 ? <p className="text-sm text-slate-600">No staff yet.</p> : null}
      {all.length > 0 && rows.length === 0 ? <p className="text-sm text-slate-600" role="status">No staff match. <button type="button" className="underline" onClick={clear}>Clear Filters</button></p> : null}
      {filtered && rows.length > 0 ? <p className="text-xs text-slate-600" role="status">{rows.length} of {all.length}. <button type="button" className="underline" onClick={clear}>Show everyone</button></p> : null}
      {rows.length > 0 ? (
        <div className={setupCard}>
          <table className={ui.table} aria-label="People">
            <thead className={ui.thead}>
              <tr>
                <SortTh sort={sort} column="name" className={`${ui.th} ${heading} w-[26%]`}>Name</SortTh>
                <SortTh sort={sort} column="role" className={`${ui.th} ${heading} w-[15%]`}>Role</SortTh>
                <th scope="col" className={`${ui.th} w-[20%]`}>Offices</th>
                <SortTh sort={sort} column="signin" className={`${ui.th} ${heading} w-[13%]`}>Sign-in</SortTh>
                <th scope="col" className={`${ui.th} w-[13%]`}>Work status</th>
                <th scope="col" className={`${ui.th} w-[13%]`}>Next step</th>
              </tr>
            </thead>
            <tbody className={ui.tbody}>
              {rows.map((r) => {
                const open = panel && panel.kind !== "add" && panel.row.staffKey === r.staffKey ? panel : null;
                return (
                  <PersonRow key={r.staffKey} row={r} open={open} step={stepOf(r)} offices={officeText(r)} work={workText(r)} caregiver={r.caregiverRecordId ? caregiverOf.get(r.caregiverRecordId) : undefined}
                    canManage={canManage} canAccounts={canAccounts} canCaregivers={canCaregivers} types={activeTypes}
                    onOpen={(kind) => confirmLeave(() => { setPanel({ kind, row: r }); setDone(null); }, PERSON_FORM)} onClose={() => setPanel(null)} onDone={finish} />
                );
              })}
            </tbody>
          </table>
        </div>
      ) : null}
      <OfficeAccessSwitch />
      {canManage && all.length > 0 ? <BulkInvite rows={all} onDone={finish} /> : null}
      {canManage ? <PossibleDuplicates /> : null}
      {all.length > 0 ? (
        <div>
          <button type="button" className={`${setupLink} text-[13px]`} aria-expanded={toolsOpen || filtered} onClick={() => setToolsOpen((o) => !o)}>Search, sort and more</button>
          <div className={toolsOpen || filtered ? "mt-2 space-y-2" : "hidden"}>
            <div role="search" aria-label="Find staff" className="flex flex-wrap items-end gap-2">
              <label className="min-w-[12rem] flex-1 text-xs font-medium text-slate-700">Search
                <input type="search" value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Name, email or phone" className={`${filterClass} mt-0.5 block w-full`} autoComplete="off" />
              </label>
              <label className="text-xs font-medium text-slate-700">Staff type
                <select value={typeFilter} onChange={(e) => setTypeFilter(e.target.value)} className={`${filterClass} mt-0.5 block`}>
                  <option value={ALL}>All types</option>
                  {(types.data?.staffTypes ?? []).map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
                  {all.some((r) => r.staffTypeId === null) ? <option value="none">No type</option> : null}
                </select>
              </label>
              <label className="text-xs font-medium text-slate-700">Role
                <select value={roleFilter} onChange={(e) => setRoleFilter(e.target.value)} className={`${filterClass} mt-0.5 block`}>
                  <option value={ALL}>All roles</option>
                  {rolesPresent.map((r) => <option key={r} value={r}>{roleName(r === "none" ? null : r)}</option>)}
                </select>
              </label>
              <label className="text-xs font-medium text-slate-700">Sign-in status
                <select value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)} className={`${filterClass} mt-0.5 block`}>
                  <option value={ALL}>All sign-in statuses</option>
                  {STATUS_CHOICES.map((s) => <option key={s} value={s}>{s}</option>)}
                </select>
              </label>
              <label className="text-xs font-medium text-slate-700">Staff record status
                <select value={recordFilter} onChange={(e) => setRecordFilter(e.target.value)} className={`${filterClass} mt-0.5 block`}>
                  <option value={ALL}>All records</option>
                  <option value="active">Active record</option>
                  <option value="inactive">Inactive record</option>
                </select>
              </label>
              {filtered ? <Button type="button" variant="secondary" className="min-h-[44px] md:min-h-[36px]" onClick={clear}>Clear Filters</Button> : null}
            </div>
            <MobileSortControl sort={sort} className="max-w-md md:flex" options={[
              { column: "name", label: "Name" }, { column: "type", label: "Staff type" }, { column: "role", label: "Role" }, { column: "signin", label: "Sign-in status" },
              { column: "record", label: "Staff record" }, { column: "email", label: "Contact email" }, { column: "phone", label: "Phone" },
            ]} />
            <p className="flex flex-wrap gap-x-4 text-[13px]">
              <Link className={setupLink} to="/settings/staff-types">Staff types</Link>
              {canAccounts ? <Link className={setupLink} to="/accounts">Sign-in accounts</Link> : null}
            </p>
          </div>
        </div>
      ) : null}
    </div>
  );
}

function PersonRow({ row, open, step, offices, work, caregiver, canManage, canAccounts, canCaregivers, types, onOpen, onClose, onDone }: {
  row: StaffRow; open: Exclude<Panel, { kind: "add" }> | null; step: Step; offices: string; work: string; caregiver: Caregiver | undefined;
  canManage: boolean; canAccounts: boolean; canCaregivers: boolean; types: StaffType[];
  onOpen: (kind: ActionKind) => void; onClose: () => void; onDone: (text: string) => Promise<void>;
}) {
  const isProfile = row.profileId !== null;
  const stepKind: ActionKind = step === "enable" ? "access" : step === "manage" ? "manage" : isProfile ? "invite" : "manage";   // a caregiver without a profile gets the sign-in link control in Manage
  const nameClass = "font-semibold text-og-link underline underline-offset-[3px]";
  return (
    <>
      <tr className={ui.tr}>
        <th scope="row" className={ui.rowHead}>
          {row.caregiverRecordId
            ? <Link className={nameClass} to={`/care-team/${row.caregiverRecordId}`}>{row.displayName}</Link>
            : <button type="button" className={`${nameClass} text-left`} aria-expanded={!!open} onClick={() => (open ? onClose() : onOpen("manage"))}>{row.displayName}</button>}
          {row.isSelf ? <span className="sr-only"> · you</span> : null}
          {row.staffTypeName ? <span className="block text-[13px] font-medium text-og-sub">{row.staffTypeName}</span> : null}
        </th>
        <td className={ui.td} data-label="Role">{roleName(row.systemRole)}</td>
        <td className={ui.td} data-label="Offices">{offices}</td>
        <td className={ui.td} data-label="Sign-in"><span className={SIGN_IN[row.accessStatus].pill}>{SIGN_IN[row.accessStatus].label}</span></td>
        <td className={ui.td} data-label="Work status">{work}</td>
        <td className={ui.td} data-label="Next step">
          <span><button type="button" className={setupLink} aria-label={`${STEP_LABEL[step]}: ${row.displayName}`} aria-expanded={!!open} onClick={() => (open && open.kind === stepKind ? onClose() : onOpen(stepKind))}>{STEP_LABEL[step]}</button></span>
        </td>
      </tr>
      {/* One person, one panel (mockup S2): everything for this person opens beside the list, not inside it. */}
      <Drawer open={!!open} title={row.displayName} onClose={() => confirmLeave(onClose, PERSON_FORM)}>
        {open ? <div data-testid="person-panel">
        {open.kind === "manage" ? <ManagePanel row={row} caregiver={caregiver} canManage={canManage} canAccounts={canAccounts} canCaregivers={canCaregivers} types={types} onOpen={onOpen} onClose={onClose} onDone={onDone} /> : null}
        {open.kind === "edit" ? <ProfileForm title="Edit staff" row={row} types={types} onDone={onDone} onCancel={onClose} /> : null}
        {open.kind === "invite" ? <InviteForm row={row} onDone={onDone} onCancel={onClose} /> : null}
        {open.kind === "access" ? <AccessForm row={row} onDone={onDone} onCancel={onClose} /> : null}
        {open.kind === "history" ? <History row={row} onClose={onClose} /> : null}
        </div> : null}
      </Drawer>
    </>
  );
}

const PERSON_FORM = "person-form";
const panelBlock = "space-y-1.5";
const panelLabel = "text-[13px] font-semibold text-og-ink";

/**
 * One person, one panel (mockup S2): role, job title, offices, sign-in, and one Cancel / Save changes for the role and the job title.
 * A role change still needs its reason (the server records it); office access and sign-in keep their own rules and save where they are changed.
 */
function ManagePanel({ row, caregiver, canManage, canAccounts, canCaregivers, types, onOpen, onClose, onDone }: {
  row: StaffRow; caregiver: Caregiver | undefined; canManage: boolean; canAccounts: boolean; canCaregivers: boolean; types: StaffType[];
  onOpen: (kind: ActionKind) => void; onClose: () => void; onDone: (text: string) => Promise<void>;
}) {
  const api = useAwsApi();
  const qc = useQueryClient();
  const { activeOrganizationId } = useOrganization();
  const isProfile = row.profileId !== null, isMember = row.staffKey.startsWith("member:");
  const changeableRole = !row.isSelf && row.userId !== null && row.systemRole !== null && (row.systemRole === "caregiver" || (ASSIGNABLE_ROLES as readonly string[]).includes(row.systemRole));
  const hasAccount = row.accessStatus === "active" || row.accessStatus === "invitation_pending" || row.accessStatus === "disabled";
  const notSignedIn = row.accessStatus === "none" || row.accessStatus === "invitation_pending";
  const roleEditable = canManage && changeableRole;
  const titleEditable = canManage && types.length > 0 && (isProfile || isMember);
  const [role, setRole] = useState(row.systemRole ?? "");
  const [reason, setReason] = useState("");
  const [title, setTitle] = useState(row.staffTypeId ?? "");
  const [state, setState] = useState<{ busy: boolean; error: string | null }>({ busy: false, error: null });
  useEffect(() => { setRole(row.systemRole ?? ""); setTitle(row.staffTypeId ?? ""); }, [row.systemRole, row.staffTypeId]);
  const roleChanged = roleEditable && role !== (row.systemRole ?? "");
  const titleChanged = titleEditable && title !== (row.staffTypeId ?? "");
  const dirty = roleChanged || titleChanged;
  useUnsavedChanges(dirty, PERSON_FORM);
  // The current title stays selectable even if it was deactivated since; new choices are the active titles only.
  const titles = row.staffTypeId && !types.some((t) => t.id === row.staffTypeId) ? [{ id: row.staffTypeId, name: row.staffTypeName ?? "Current title" }, ...types] : types;
  async function save() {
    if (roleChanged && reason.trim().length < 3) return setState({ busy: false, error: "Give the reason for the role change (at least 3 characters)." });
    setState({ busy: true, error: null });
    let roleSaved = false;
    try {
      if (roleChanged) {
        await api.post(`/v1/staff-roles/${row.userId}`, { organizationId: activeOrganizationId, role, reason: reason.trim() });
        roleSaved = true;
      }
      if (titleChanged) {
        await (isProfile
          ? api.post(`/v1/staff/${row.profileId}`, { organizationId: activeOrganizationId, displayName: row.displayName, staffTypeId: title, contactEmail: row.contactEmail, phone: row.phone, status: row.status })
          : api.post(`/v1/staff-members/${row.userId}/profile`, { organizationId: activeOrganizationId, staffTypeId: title }));
      }
      await onDone("Changes saved.");
    } catch (cause) {
      if (roleSaved) {   // part of it is saved: say which part, and show the saved role
        setReason("");
        await qc.invalidateQueries({ queryKey: staffKey(activeOrganizationId) });
        setState({ busy: false, error: `The role is saved. The job title is not: ${saveFailed(cause)}` });
      } else setState({ busy: false, error: saveFailed(cause) });
    }
  }
  const btn = (label: string, kind: ActionKind, shown = label) => (
    <button type="button" className={setupButton} aria-label={`${label}: ${row.displayName}`} onClick={() => confirmLeave(() => onOpen(kind), PERSON_FORM)}>{shown}</button>
  );
  const field = "block w-full min-h-[44px] rounded-lg border border-slate-300 bg-og-card px-2.5 text-sm md:min-h-[38px]";
  return (
    <section aria-label={`Manage ${row.displayName}`}>
      <form aria-label={`Details of ${row.displayName}`} className="space-y-4 text-sm" onSubmit={(e) => { e.preventDefault(); void save(); }}>
        <div className={panelBlock}>
          <div className="flex items-center gap-1.5"><label htmlFor="person-role" className={panelLabel}>Role</label><InfoTip label="About Role">Decides what they can see and do.</InfoTip></div>
          {roleEditable ? (
            <select id="person-role" value={role} disabled={state.busy} onChange={(e) => { setRole(e.target.value); setState({ busy: false, error: null }); }} className={field}>
              {row.caregiverRecordId ? <option value="caregiver">Caregiver only</option> : null}{ASSIGNABLE_ROLES.map((r) => <option key={r} value={r}>{ROLE_NAME[r]}</option>)}
            </select>
          ) : <p id="person-role" className="font-medium text-og-ink">{roleName(row.systemRole)}</p>}
          {roleChanged ? (
            <label className="block text-[13px] font-medium text-og-ink">Reason for the role change
              <textarea value={reason} onChange={(e) => setReason(e.target.value)} rows={2} maxLength={500} disabled={state.busy} className={`${inputClass} text-sm`} />
            </label>
          ) : null}
        </div>
        <div className={panelBlock}>
          <div className="flex items-center gap-1.5"><label htmlFor="person-title" className={panelLabel}>Job title</label><InfoTip label="About Job title">Label only. It gives no access.</InfoTip></div>
          {titleEditable ? (
            <select id="person-title" value={title} disabled={state.busy} onChange={(e) => { setTitle(e.target.value); setState({ busy: false, error: null }); }} className={field}>
              {row.staffTypeId ? null : <option value="">Not added yet</option>}
              {titles.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
            </select>
          ) : <p id="person-title" className="font-medium text-og-ink">{row.staffTypeName ?? "Not added yet"}</p>}
          <p className="flex flex-wrap items-center gap-x-2 gap-y-1 text-[13px] text-og-sub">
            <span>Email: {row.contactEmail ?? "Not added yet"}</span>{" · "}
            <span>Phone: {row.phone ?? "Not added yet"}</span>{" · "}
            <span>{row.status === "inactive" ? "Inactive record" : "Active record"}</span>
            {canManage && isProfile ? btn("Edit", "edit", "Edit name and contact") : null}
          </p>
        </div>
        {row.userId ? <PersonOfficeAccess userId={row.userId} personName={row.displayName} /> : null}
        <PersonDelegations systemRole={row.systemRole} />
        <div className={`${panelBlock} border-t border-og-line pt-3`}>
          <p className="flex items-center justify-between gap-2"><span className={panelLabel}>Sign-in</span><span className={SIGN_IN[row.accessStatus].pill}>{SIGN_IN[row.accessStatus].label}</span></p>
          <div className="flex flex-wrap items-center gap-2">
            {canManage && isProfile && row.accessStatus === "none" && row.status === "active" ? btn("Invite", "invite") : null}
            {canManage && isProfile && row.accessStatus === "invitation_pending" ? btn("Resend invite", "invite", "Invite again") : null}
            {canAccounts && row.userId && !row.isSelf && hasAccount
              ? btn(row.accessStatus === "disabled" ? "Enable access" : "Disable access", "access", row.accessStatus === "disabled" ? "Turn on sign-in" : "Turn off sign-in") : null}
          </div>
          {!isProfile && row.caregiverRecordId && notSignedIn
            ? <SendSignInLink caregiverRecordId={row.caregiverRecordId} hasContact={caregiver?.hasContact ?? !!row.contactEmail} canManage={canCaregivers} lastSentAt={caregiver?.invitationLastSentAt ?? null} /> : null}
        </div>
        {isProfile || row.caregiverRecordId ? (
          <div className="flex flex-wrap items-center gap-3 border-t border-og-line pt-3">
            {isProfile ? btn("History", "history") : null}
            {row.caregiverRecordId ? <Link className={setupLink} to={`/care-team/${row.caregiverRecordId}`}>Open caregiver</Link> : null}
          </div>
        ) : null}
        {state.error ? <p role="alert" className="text-sm text-red-700">{state.error}</p> : null}
        <div className="flex flex-wrap items-center justify-end gap-2 border-t border-og-line pt-3">
          <UnsavedNote show={dirty && !state.busy} className="mr-auto" />
          <Button type="button" variant="secondary" disabled={state.busy} onClick={() => confirmLeave(onClose, PERSON_FORM)}>{roleEditable || titleEditable ? "Cancel" : "Close"}</Button>
          {roleEditable || titleEditable ? <Button type="submit" disabled={state.busy || !dirty}>{state.busy ? "Saving..." : "Save changes"}</Button> : null}
        </div>
      </form>
    </section>
  );
}

/** The shared save pattern (B2 to B7): "Unsaved changes" once something differs, one click while saving, and a warning before entries are dropped. */
function FormActions({ pending, label, onCancel, disabled, dirty }: { pending: boolean; label: string; onCancel: () => void; disabled?: boolean; dirty: boolean | "action" }) {
  const action = dirty === "action";   // a one-step action with nothing typed (resend, add profile): always ready, nothing to lose
  dirty = dirty === true;
  useUnsavedChanges(dirty, PERSON_FORM);
  return (
    <div className="flex flex-wrap items-center gap-2">
      <Button type="submit" disabled={pending || disabled || !(dirty || action)}>{pending ? "Saving…" : label}</Button>
      <Button type="button" variant="secondary" disabled={pending} onClick={() => confirmLeave(onCancel, PERSON_FORM)}>Cancel</Button>
      <UnsavedNote show={dirty && !pending} />
    </div>
  );
}

function ProfileForm({ title, row, types, onDone, onCancel }: { title: string; row?: StaffRow; types: StaffType[]; onDone: (t: string) => Promise<void>; onCancel: () => void }) {
  const api = useAwsApi();
  const { activeOrganizationId } = useOrganization();
  const [name, setName] = useState(row?.displayName ?? "");
  const [chosenType, setTypeId] = useState(row?.staffTypeId ?? "");
  const typeId = chosenType || (types[0]?.id ?? "");   // the types may still be loading when the form opens from a link
  const [email, setEmail] = useState(row?.contactEmail ?? "");
  const [phone, setPhone] = useState(row?.phone ?? "");
  const [status, setStatus] = useState<"active" | "inactive">(row?.status ?? "active");
  // The current type stays selectable even if it was deactivated since; new choices are the active types only.
  const choices = row?.staffTypeId && !types.some((t) => t.id === row.staffTypeId) ? [{ id: row.staffTypeId, name: row.staffTypeName ?? "Current type", isActive: false, sortOrder: 0, staffCount: 0 }, ...types] : types;
  const save = useMutation({
    mutationFn: () => {
      const body = { organizationId: activeOrganizationId, displayName: name.trim(), staffTypeId: typeId, contactEmail: email.trim() || null, phone: phone.trim() || null };
      return row?.profileId ? api.post(`/v1/staff/${row.profileId}`, { ...body, status }) : api.post("/v1/staff", body);
    },
    onSuccess: () => onDone(row ? "Changes saved." : "Staff added."),
  });
  const submit = (e: FormEvent) => { e.preventDefault(); save.mutate(); };
  return (
    <form onSubmit={submit} className="space-y-2" aria-label={title}>
      <div className="flex items-center gap-1.5"><h2 className="text-base font-semibold text-slate-950">{title}</h2><InfoTip label={`About ${title}`}>Details for the selected person.</InfoTip></div>
      <div className="grid gap-2 sm:grid-cols-2">
        <label className="block text-sm font-medium text-slate-800">Name<input value={name} onChange={(e) => setName(e.target.value)} maxLength={120} required className={inputClass} autoComplete="off" /></label>
        <label className="block text-sm font-medium text-slate-800">Staff type
          <select value={typeId} onChange={(e) => setTypeId(e.target.value)} required className={inputClass}>{choices.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}</select>
        </label>
        <label className="block text-sm font-medium text-slate-800">Contact email<input type="email" value={email} onChange={(e) => setEmail(e.target.value)} maxLength={254} className={inputClass} autoComplete="off" /></label>
        <label className="block text-sm font-medium text-slate-800">Phone<input type="tel" value={phone} onChange={(e) => setPhone(e.target.value)} maxLength={40} className={inputClass} autoComplete="off" /></label>
        {row ? (
          <label className="block text-sm font-medium text-slate-800">Status
            <select value={status} onChange={(e) => setStatus(e.target.value as "active" | "inactive")} className={inputClass}><option value="active">Active</option><option value="inactive">Inactive</option></select>
          </label>
        ) : null}
        {row?.userId && status === "inactive" && row.status !== "inactive" ? (
          <p className="text-sm text-amber-900 sm:col-span-2">Setting this person inactive also stops their access to this organization. Making them active again does not give the access back; use Accounts &gt; Enable.</p>
        ) : null}
      </div>
      {save.isError ? <p role="alert" className="text-sm text-red-700">{saveFailed(save.error)}</p> : null}
      <FormActions pending={save.isPending} label={row ? "Save changes" : "Add office staff"} onCancel={onCancel} disabled={!name.trim() || !typeId}
        dirty={name !== (row?.displayName ?? "") || chosenType !== (row?.staffTypeId ?? "") || email !== (row?.contactEmail ?? "") || phone !== (row?.phone ?? "") || status !== (row?.status ?? "active")} />
    </form>
  );
}

function InviteForm({ row, onDone, onCancel }: { row: StaffRow; onDone: (t: string) => Promise<void>; onCancel: () => void }) {
  const api = useAwsApi();
  const { activeOrganizationId } = useOrganization();
  const resend = row.accessStatus === "invitation_pending";
  const [email, setEmail] = useState("");
  const [role, setRole] = useState<string>("staff");
  const [lang, setLang] = useState<InviteLanguage>("");
  const send = useMutation({
    mutationFn: () => resend
      ? api.post(`/v1/staff/${row.profileId}/invitation/resend`, { organizationId: activeOrganizationId })
      : api.post(`/v1/staff/${row.profileId}/invitation`, { organizationId: activeOrganizationId, email: email.trim(), role, ...inviteLanguageBody(lang) }),
    onSuccess: () => onDone(resend ? "Invitation sent again." : "Invitation recorded. If this email already has an Ogevia sign-in, the person is asked to accept when they next sign in; until then they have no access."),
  });
  return (
    <form onSubmit={(e) => { e.preventDefault(); send.mutate(); }} className="space-y-2" aria-label={resend ? "Resend invitation" : "Invite to sign in"}>
      <div className="flex items-center gap-1.5"><h2 className="text-base font-semibold text-slate-950">{resend ? `Resend the invitation to ${row.displayName}` : `Invite ${row.displayName}`}</h2><InfoTip label={`About ${resend ? `Resend the invitation to ${row.displayName}` : `Invite ${row.displayName}`}`}>Sends this person an email to sign in.</InfoTip></div>
      {resend ? null : (
        <div className="grid gap-2 sm:grid-cols-2">
          <label className="block text-sm font-medium text-slate-800">Sign-in email<input type="email" value={email} onChange={(e) => setEmail(e.target.value)} maxLength={254} required className={inputClass} autoComplete="off" /></label>
          <label className="block text-sm font-medium text-slate-800">Role
            <select value={role} onChange={(e) => setRole(e.target.value)} className={inputClass}>{ASSIGNABLE_ROLES.map((r) => <option key={r} value={r}>{ROLE_NAME[r]}</option>)}</select>
          </label>
          <InviteLanguageSelect id="staff-invite-language" value={lang} onChange={setLang} />
        </div>
      )}
      {send.isError ? <p role="alert" className="text-sm text-red-700">{message(send.error, "The invitation could not be sent.")}</p> : null}
      <FormActions pending={send.isPending} label={resend ? "Resend invitation" : "Send invitation"} onCancel={onCancel} disabled={!resend && !email.trim()} dirty={resend ? "action" : email !== "" || role !== "staff" || lang !== ""} />
    </form>
  );
}

/**
 * R25: sign-in links are never sent by an import or by adding staff. This is the one explicit bulk action: the administrator picks the people, picks one role, and confirms.
 * It calls the same one-person invitation route for each person in turn, so every server rule still applies per person (a pending invitation is never overwritten, a role
 * limit is checked, the audit trail records each invitation). A failure for one person never stops or hides the others; people already sent are not sent again.
 */
const BULK_INVITE_MAX = 50;
function BulkInvite({ rows, onDone }: { rows: StaffRow[]; onDone: (text: string) => Promise<void> }) {
  const api = useAwsApi();
  const { activeOrganizationId } = useOrganization();
  const waiting = rows.filter((r) => r.profileId !== null && r.accessStatus === "none" && r.status === "active");
  const eligible = waiting.filter((r) => !!r.contactEmail);
  const noEmail = waiting.length - eligible.length;
  const [open, setOpen] = useState(false);
  const [picked, setPicked] = useState<ReadonlySet<string>>(new Set());
  const [role, setRole] = useState<string>("staff");
  const [running, setRunning] = useState(false);
  const [results, setResults] = useState<{ key: string; name: string; error: string | null }[]>([]);
  if (eligible.length === 0 && results.length === 0) return null;
  const chosen = eligible.filter((r) => picked.has(r.staffKey));
  const toggle = (key: string) => setPicked((cur) => { const next = new Set(cur); if (next.has(key)) next.delete(key); else next.add(key); return next; });
  const send = async () => {
    setRunning(true);
    setResults([]);
    const out: { key: string; name: string; error: string | null }[] = [];
    for (const r of chosen.slice(0, BULK_INVITE_MAX)) {
      try {
        await api.post(`/v1/staff/${r.profileId}/invitation`, { organizationId: activeOrganizationId, email: r.contactEmail, role });
        out.push({ key: r.staffKey, name: r.displayName, error: null });
      } catch (cause) {
        out.push({ key: r.staffKey, name: r.displayName, error: message(cause, "Not sent.") });
      }
      setResults([...out]);
    }
    setPicked(new Set());
    setRunning(false);
    const sent = out.filter((x) => !x.error).length;
    await onDone(`Sign-in links: ${sent} sent${out.length - sent ? `, ${out.length - sent} not sent (see the list)` : ""}.`);
  };
  return (
    <section aria-label="Send sign-in links" className="rounded-md border border-slate-200 bg-og-card p-2">
      <button type="button" aria-expanded={open} onClick={() => setOpen((o) => !o)} className="inline-flex min-h-[44px] items-center font-semibold text-og-accent underline md:min-h-[32px]">
        Send sign-in links{eligible.length ? ` (${eligible.length} can be invited)` : ""}
      </button>
      {open ? (
        <div className="mt-1 space-y-2">
          <HelpLine>Adding or importing staff never sends an invitation. Choose the people who should receive a sign-in link now.{noEmail ? ` ${noEmail} ${noEmail === 1 ? "person has" : "people have"} no email on file and cannot be invited from here.` : ""}</HelpLine>
          {eligible.length > 0 ? (
            <fieldset className="space-y-1" disabled={running}>
              <legend className="sr-only">People to invite</legend>
              <button type="button" className="min-h-[44px] text-sm font-medium underline md:min-h-[32px]" onClick={() => setPicked(picked.size === Math.min(eligible.length, BULK_INVITE_MAX) ? new Set() : new Set(eligible.slice(0, BULK_INVITE_MAX).map((r) => r.staffKey)))}>
                {picked.size > 0 ? "Clear selection" : `Select ${Math.min(eligible.length, BULK_INVITE_MAX)}`}
              </button>
              <ul className="divide-y divide-slate-200 rounded-md border border-slate-200">
                {eligible.map((r) => (
                  <li key={r.staffKey}>
                    <label className="flex min-h-[44px] items-center gap-2 px-2 text-sm">
                      <input type="checkbox" className="h-5 w-5" checked={picked.has(r.staffKey)} onChange={() => toggle(r.staffKey)} disabled={!picked.has(r.staffKey) && picked.size >= BULK_INVITE_MAX} />
                      <span className="font-medium">{r.displayName}</span>
                      <span className="truncate text-slate-600">{r.contactEmail}</span>
                    </label>
                  </li>
                ))}
              </ul>
              <label className="block text-sm font-medium text-slate-800">Role for everyone selected
                <select value={role} onChange={(e) => setRole(e.target.value)} className={inputClass}>{ASSIGNABLE_ROLES.map((r) => <option key={r} value={r}>{ROLE_NAME[r]}</option>)}</select>
              </label>
              <Button type="button" loading={running} disabled={chosen.length === 0} onClick={() => void send()}>
                {chosen.length === 0 ? "Send sign-in links" : `Send ${chosen.length} sign-in ${chosen.length === 1 ? "link" : "links"}`}
              </Button>
            </fieldset>
          ) : null}
          {results.length > 0 ? (
            <ul aria-label="Results" role="status" className="space-y-0.5 text-sm">
              {results.map((x) => <li key={x.key} className={x.error ? "text-red-700" : "text-emerald-800"}>{x.name}: {x.error ?? "sent"}</li>)}
            </ul>
          ) : null}
        </div>
      ) : null}
    </section>
  );
}

function AccessForm({ row, onDone, onCancel }: { row: StaffRow; onDone: (t: string) => Promise<void>; onCancel: () => void }) {
  const api = useAwsApi();
  const { activeOrganizationId } = useOrganization();
  const enabling = row.accessStatus === "disabled";
  const [reason, setReason] = useState("");
  const save = useMutation({
    mutationFn: () => api.post(`/v1/accounts/${row.userId}/${enabling ? "enable" : "disable"}`, { organizationId: activeOrganizationId, reason: reason.trim() }),
    onSuccess: () => onDone(enabling ? "Changes saved. Sign-in is on." : "Changes saved. The person can no longer sign in."),
  });
  return (
    <form onSubmit={(e) => { e.preventDefault(); save.mutate(); }} className="space-y-2" aria-label={enabling ? "Enable access" : "Disable access"}>
      <div className="flex items-center gap-1.5"><h2 className="text-base font-semibold text-slate-950">{enabling ? "Enable" : "Disable"} access for {row.displayName}</h2><InfoTip label="About this section">Turns this person&apos;s sign-in access on or off.</InfoTip></div>
      <label className="block text-sm font-medium text-slate-800">Reason
        <textarea value={reason} onChange={(e) => setReason(e.target.value)} rows={2} maxLength={500} className={inputClass} />
      </label>
      {save.isError ? <p role="alert" className="text-sm text-red-700">{saveFailed(save.error)}</p> : null}
      <FormActions pending={save.isPending} label={enabling ? "Enable access" : "Disable access"} onCancel={onCancel} disabled={reason.trim().length < 3} dirty={reason !== ""} />
    </form>
  );
}

function History({ row, onClose }: { row: StaffRow; onClose: () => void }) {
  const api = useAwsApi();
  const { activeOrganizationId } = useOrganization();
  const events = useQuery({
    queryKey: ["aws-staff-audit", activeOrganizationId, row.profileId],
    queryFn: () => api.get<{ events: AuditEvent[] }>("/v1/staff-audit", { organizationId: activeOrganizationId, profileId: row.profileId }),
    enabled: !!activeOrganizationId && !!row.profileId,
  });
  return (
    <section aria-label={`History of ${row.displayName}`} className="space-y-1">
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-1.5"><h2 className="text-base font-semibold text-slate-950">History of {row.displayName}</h2><InfoTip label="About this section">Changes made to this person&apos;s record.</InfoTip></div>
        <Button type="button" variant="secondary" onClick={onClose}>Close</Button>
      </div>
      {events.isLoading ? <p className="text-sm text-slate-500" role="status">Loading…</p> : null}
      {events.isError ? <p role="alert" className="text-sm text-red-700">{message(events.error, "The history could not be loaded.")}</p> : null}
      {events.data && events.data.events.length === 0 ? <p className="text-sm text-slate-600">Nothing recorded yet.</p> : null}
      <ul className="max-h-60 space-y-1 overflow-y-auto text-sm" tabIndex={0} aria-label="Staff history">
        {(events.data?.events ?? []).map((e, i) => (
          <li key={`${e.occurredAt}-${i}`} className="flex flex-wrap gap-x-2 border-b border-slate-100 pb-1">
            <span className="tabular-nums text-slate-600">{reportDate(e.occurredAt)}, {reportTime(e.occurredAt)}</span>
            <span className="font-medium text-slate-900">{ACTION_LABEL[e.action] ?? e.action}</span>
            <span className="text-slate-700">by {e.actorName}</span>
            {e.reason ? <span className="text-slate-600">· {e.reason}</span> : null}
          </li>
        ))}
      </ul>
    </section>
  );
}

// ---------------------------------------------------------------------------------------------------------------------------------------------------------
// Settings > Staff Types
// ---------------------------------------------------------------------------------------------------------------------------------------------------------
export function StaffTypesPage() {
  const api = useAwsApi();
  const qc = useQueryClient();
  const { activeOrganizationId, hasPermission } = useOrganization();
  const canRead = hasPermission("staff.read");
  const canManage = hasPermission("staff.manage");
  const types = useStaffTypes(canRead);
  const [name, setName] = useState("");
  const [editing, setEditing] = useState<{ id: string; name: string } | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const refresh = async (text: string) => { setDone(text); await qc.invalidateQueries({ queryKey: typeKey(activeOrganizationId) }); };
  const add = useMutation({
    mutationFn: () => api.post("/v1/staff-types", { organizationId: activeOrganizationId, name: name.trim() }),
    onSuccess: async () => { setName(""); await refresh("Staff type added."); },
  });
  const rename = useMutation({
    mutationFn: (v: { id: string; name: string }) => api.post(`/v1/staff-types/${v.id}/rename`, { organizationId: activeOrganizationId, name: v.name.trim() }),
    onSuccess: async () => { setEditing(null); await refresh("Staff type renamed."); },
  });
  const toggle = useMutation({
    mutationFn: (v: { id: string; active: boolean }) => api.post(`/v1/staff-types/${v.id}/active`, { organizationId: activeOrganizationId, active: v.active }),
    onSuccess: async (_r, v) => { await refresh(v.active ? "Staff type activated." : "Staff type deactivated."); },
  });
  if (!canRead) return <NotAllowed />;
  const list = types.data?.staffTypes ?? [];
  return (
    <div className="mx-auto max-w-3xl space-y-3">
      <PageHeader title="Staff Types" lead="Labels used for organizing staff. A staff type never gives access; the role does." />
      {done ? <p role="status" className="rounded-md bg-emerald-50 px-3 py-1.5 text-sm text-emerald-900">{done}</p> : null}
      {canManage ? (
        <form onSubmit={(e) => { e.preventDefault(); add.mutate(); }} className="flex flex-wrap items-end gap-2" aria-label="Add staff type">
          <label className="block min-w-[14rem] flex-1 text-sm font-medium text-slate-800">New staff type
            <input value={name} onChange={(e) => setName(e.target.value)} maxLength={60} className={inputClass} autoComplete="off" />
          </label>
          <Button type="submit" disabled={add.isPending || !name.trim()}>{add.isPending ? "Adding…" : "Add"}</Button>
        </form>
      ) : null}
      {add.isError ? <p role="alert" className="text-sm text-red-700">{message(add.error, "The staff type could not be added.")}</p> : null}
      {rename.isError ? <p role="alert" className="text-sm text-red-700">{message(rename.error, "The staff type could not be renamed.")}</p> : null}
      {toggle.isError ? <p role="alert" className="text-sm text-red-700">{message(toggle.error, "The change could not be made.")}</p> : null}
      {types.isLoading ? <p className="text-sm text-slate-500" role="status">Loading…</p> : null}
      {types.isError ? <p role="alert" className="text-sm text-red-700">{message(types.error, "The staff types could not be loaded.")}</p> : null}
      <ul className="divide-y divide-slate-100 rounded-lg border border-slate-200 bg-og-card" aria-label="Staff types">
        {list.map((t) => (
          <li key={t.id} className="flex flex-wrap items-center justify-between gap-2 px-3 py-1">
            {editing?.id === t.id ? (
              <form onSubmit={(e) => { e.preventDefault(); rename.mutate(editing); }} className="flex flex-1 flex-wrap items-center gap-2" aria-label={`Rename ${t.name}`}>
                <input aria-label="Staff type name" value={editing.name} onChange={(e) => setEditing({ id: t.id, name: e.target.value })} maxLength={60} className={inputClass} />
                <Button type="submit" disabled={rename.isPending || !editing.name.trim()}>Save</Button>
                <Button type="button" variant="secondary" onClick={() => setEditing(null)}>Cancel</Button>
              </form>
            ) : (
              <>
                <p className="min-w-0 break-words font-medium text-slate-950">
                  {t.name}
                  <span className="ml-2 text-xs font-normal text-slate-600">{Number(t.staffCount)} {Number(t.staffCount) === 1 ? "person" : "people"}</span>
                  {!t.isActive ? <span className="ml-2 rounded-full bg-slate-200 px-2 py-0.5 text-xs font-medium text-slate-800">Inactive</span> : null}
                </p>
                {canManage ? (
                  <div className="flex gap-1">
                    <Button type="button" variant="secondary" className="min-h-[44px] md:min-h-[36px] px-2 py-1 text-xs" aria-label={`Rename ${t.name}`} onClick={() => { setEditing({ id: t.id, name: t.name }); setDone(null); }}>Rename</Button>
                    <Button type="button" variant="secondary" className="min-h-[44px] md:min-h-[36px] px-2 py-1 text-xs" aria-label={`${t.isActive ? "Deactivate" : "Activate"} ${t.name}`} disabled={toggle.isPending}
                      onClick={() => { setDone(null); toggle.mutate({ id: t.id, active: !t.isActive }); }}>{t.isActive ? "Deactivate" : "Activate"}</Button>
                  </div>
                ) : null}
              </>
            )}
          </li>
        ))}
      </ul>
    </div>
  );
}

// ---------------------------------------------------------------------------------------------------------------------------------------------------------
// Setup > People > Roles and access (mockup S3; read only: the permissions of each role are set in the database and enforced there)
// ---------------------------------------------------------------------------------------------------------------------------------------------------------
/**
 * The summary of each role, in plain words. It states what the server does today, which differs from the mockup in two places: the Administrator holds only a few
 * permissions, and office access is not limited on the server, so no office role is shown as limited to some offices. Only the Owner makes scheduling overrides.
 */
const SIX_ROLES = ["organization_owner", "organization_admin", "manager", "scheduler", "coordinator", "caregiver"];
const ROLE_SUMMARY: Record<string, { does: string; sees: string }> = {
  organization_owner: { does: "Everything, including settings, sign-ins and billing rates", sees: "Every office" },
  organization_admin: { does: "Care requests, coverage, two-caregiver approvals and CPR/TB date extensions", sees: "Every office" },
  manager: { does: "Clients, caregivers, scheduling, visits and billing approval", sees: "Every office" },
  scheduler: { does: "Schedules shifts and sees authorizations", sees: "Every office" },
  coordinator: { does: "Care requests and coverage", sees: "Every office" },
  caregiver: { does: "Own schedule, availability and documents", sees: "Own shifts" },
};
/** The area a permission belongs to (the part of its key before the dot), in plain words. Only used to group the rows. */
const AREA: Record<string, string> = {
  accounts: "Accounts", assignments: "Assignments", authorizations: "Authorizations", availability: "Availability", billing: "Billing", care_requests: "Care requests",
  caregiver_services: "Caregivers", caregivers: "Caregivers", clients: "Clients", continuity: "Continuity", documents: "Documents", experience: "Matching", matching: "Matching",
  organization: "Agency settings", readiness: "Readiness", reports: "Reports", services: "Services", shifts: "Scheduling", staff: "Staff", visits: "Visits",
};
const areaOf = (key: string) => AREA[key.split(".")[0] ?? ""] ?? "Other";

export function RolesPermissionsPage() {
  const api = useAwsApi();
  const qc = useQueryClient();
  const { activeOrganizationId, hasPermission } = useOrganization();
  const canRead = hasPermission("staff.read");
  const [showAll, setShowAll] = useState(false);
  const [done, setDone] = useState<string | null>(null);
  const roles = useQuery({
    queryKey: ["aws-role-permissions", activeOrganizationId],
    queryFn: () => api.get<{ roles: RoleRow[] }>("/v1/role-permissions", { organizationId: activeOrganizationId }),
    enabled: !!activeOrganizationId && canRead,
  });
  if (!canRead) return <NotAllowed />;
  const list = roles.data?.roles ?? [];
  // The six roles; Staff and Read-only appear only while somebody still holds them, so nobody is hidden.
  const summary = list.filter((r) => SIX_ROLES.includes(r.role) || Number(r.memberCount) > 0).sort((x, y) => Number(x.role === "caregiver") - Number(y.role === "caregiver"));
  // Every permission any role has, grouped by area and sorted by its description; a role has it or it does not.
  const known = new Map<string, string>();
  for (const r of list) for (const p of r.permissions) known.set(p.key, p.description);
  const rows = [...known.entries()].map(([key, description]) => ({ key, description, area: areaOf(key) })).sort((x, y) => x.area.localeCompare(y.area) || x.description.localeCompare(y.description));
  const finish = async (text: string) => { setDone(text); await qc.invalidateQueries({ queryKey: staffKey(activeOrganizationId) }); };
  return (
    <div className="space-y-3.5">
      <PeopleHeader tab="roles" onDone={finish} />
      {done ? <p role="status" className="rounded-md bg-emerald-50 px-3 py-1.5 text-sm text-emerald-900">{done}</p> : null}
      {roles.isLoading ? <p className="text-sm text-slate-500" role="status">Loading…</p> : null}
      {roles.isError ? <p role="alert" className="text-sm text-red-700">{message(roles.error, "The roles could not be loaded.")}</p> : null}
      {list.length > 0 ? (
        <>
          <section className={setupCard}>
            <div className={setupCardHead}>
              <div className="flex items-center gap-1.5"><h2 className={setupCardTitle}>{summary.length === SIX_ROLES.length ? "Six roles" : "Roles"}</h2><InfoTip label={`About ${summary.length === SIX_ROLES.length ? "Six roles" : "Roles"}`}>What each access role may do. Nobody can override the background check. Hours an Owner override schedules past an authorization are not billable. A job title never gives access.</InfoTip></div>
              <button type="button" className={setupLink} aria-expanded={showAll} onClick={() => setShowAll((o) => !o)}>{showAll ? "Hide every permission" : "See every permission"}</button>
            </div>
            <table className={ui.table} aria-label="Roles">
              <thead className={ui.thead}>
                <tr>
                  <th scope="col" className={`${ui.th} w-[14%]`}>Role</th>
                  <th scope="col" className={`${ui.th} w-[40%]`}>Can do</th>
                  <th scope="col" className={`${ui.th} w-[22%]`}>Sees</th>
                  <th scope="col" className={`${ui.th} w-[15%]`}>Can override a block</th>
                  <th scope="col" className={`${ui.th} w-[9%]`}>People</th>
                </tr>
              </thead>
              <tbody className={ui.tbody}>
                {summary.map((r) => {
                  const info = r.permissions.length === 0 ? undefined : ROLE_SUMMARY[r.role];
                  return (
                    <tr key={r.role} className={ui.tr}>
                      <th scope="row" className={ui.rowHead}>{roleName(r.role)}</th>
                      <td className={ui.td} data-label="Can do">{info?.does ?? (r.permissions.length === 0 ? "No permissions granted" : "—")}</td>
                      <td className={ui.td} data-label="Sees">{info?.sees ?? "—"}</td>
                      <td className={ui.td} data-label="Can override a block">{r.role === "organization_owner" ? "Yes" : "No"}</td>
                      <td className={`${ui.td} tabular-nums`} data-label="People">{Number(r.memberCount)}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </section>
          {showAll ? (
            <div className={`${setupCard} relative overflow-x-auto`}>
              <p className="px-3 pt-1.5 text-xs text-slate-600"><span aria-hidden="true">✓</span> Granted · <span aria-hidden="true">–</span> Not granted</p>
              <table className="w-full text-left text-sm" aria-label="Permissions by role">
                <thead>
                  <tr className="border-b border-slate-200 text-xs uppercase tracking-wide text-slate-600">
                    <th scope="col" className="sticky left-0 bg-og-card px-3 py-1.5 font-semibold">Permission</th>
                    {list.map((r) => <th key={r.role} scope="col" className="px-2 py-1.5 text-center font-semibold">{roleName(r.role)}</th>)}
                  </tr>
                </thead>
                <tbody>
                  {rows.map((p, i) => (
                    <Fragment key={p.key}>
                      {i === 0 || rows[i - 1]!.area !== p.area ? (
                        <tr className="bg-og-page"><th scope="colgroup" colSpan={list.length + 1} className="sticky left-0 px-3 py-1 text-xs font-bold uppercase tracking-wide text-slate-700">{p.area}</th></tr>
                      ) : null}
                      <tr className="border-b border-slate-100 last:border-0">
                        <th scope="row" className="sticky left-0 min-w-[14rem] bg-og-card px-3 py-1 text-left font-normal text-slate-900">{p.description}</th>
                        {list.map((r) => {
                          const granted = r.permissions.some((x) => x.key === p.key);
                          return (
                            <td key={r.role} className={`px-2 py-1 text-center ${granted ? "font-bold text-emerald-800" : "text-slate-400"}`}>
                              <span aria-hidden="true">{granted ? "✓" : "–"}</span><span className="sr-only">{granted ? "Granted" : "Not granted"}</span>
                            </td>
                          );
                        })}
                      </tr>
                    </Fragment>
                  ))}
                </tbody>
              </table>
    </div>
          ) : null}
        </>
      ) : null}
    </div>
  );
}
