import { useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Button, Card } from "@carelik/ui";
import { Link } from "react-router-dom";
import { useOrganization } from "@/providers/organization-provider";
import { useAwsApi } from "./aws-workspace";
import { ACCOUNT_STATUS_BADGE, ACCOUNT_STATUS_HELP, ACCOUNT_STATUS_LABEL, isAccountStatus, roleLabel } from "./account-status";
import { WORK_STATUS_BADGE, WORK_STATUS_LABEL, type WorkStatus } from "./care-team-admin";
import { SendSignInLink } from "./readiness/send-signin-link";
import { InfoTip } from "./ui/info-tip";


interface Account {
  userId: string | null;
  displayName: string | null;
  role: string;
  accountStatus: string;
  caregiverRecordId: string | null;
  caregiverCode: string | null;
  isSelf: boolean;
  /** 0086: the calculated caregiver status, identical to the Caregivers list and the caregiver page (null for staff who are not caregivers). */
  workStatus?: WorkStatus | null;
  readinessMet?: number | null;
  readinessTotal?: number | null;
  hasContact?: boolean | null;
}

const message = (cause: unknown, fallback: string) => (cause instanceof Error ? cause.message : fallback);
const ALL = "all";
const sel = "min-h-[44px] rounded-md border border-slate-300 bg-og-card px-2 text-sm md:min-h-[36px]";
const STATUS_ORDER: Record<string, number> = { setup_required: 0, invitation_pending: 1, disabled: 2, active: 3 };
type Sort = "name_asc" | "name_desc" | "status_attention" | "status_active";
const nameOf = (a: Account) => a.displayName ?? "Name not set";
const WORK_FILTER_LABEL: Record<string, string> = { ...WORK_STATUS_LABEL, none: "Not a caregiver" };

function Stat({ label, value, testId }: { label: string; value: number | string; testId: string }) {
  return (
    <div className="rounded-lg border border-slate-200 bg-og-card px-3 py-2" data-testid={testId}>
      <p className="text-xs font-medium text-slate-600">{label}</p>
      <p className="text-xl font-semibold text-slate-950">{value}</p>
    </div>
  );
}

/** Sign-in accounts: plain-language status and Admin disable/enable. Passwords are never shown, set or stored here. */
export function AccountsPage() {
  const api = useAwsApi();
  const qc = useQueryClient();
  const { activeOrganizationId, hasPermission } = useOrganization();
  const [acting, setActing] = useState<{ userId: string; kind: "disable" | "enable" } | null>(null);
  const [statusFilter, setStatusFilter] = useState(ALL);
  const [roleFilter, setRoleFilter] = useState(ALL);
  const [workFilter, setWorkFilter] = useState(ALL);
  const [sort, setSort] = useState<Sort>("name_asc");
  const [search, setSearch] = useState("");
  const [reason, setReason] = useState("");
  const [done, setDone] = useState<string | null>(null);
  const allowed = hasPermission("accounts.manage");
  const accounts = useQuery({
    queryKey: ["aws-accounts", activeOrganizationId],
    queryFn: () => api.get<{ accounts: Account[] }>("/v1/accounts", { organizationId: activeOrganizationId }),
    enabled: !!activeOrganizationId && allowed,
  });
  // Email addresses are searchable (never displayed here) for people who can read staff records; the accounts list itself carries no email.
  const staff = useQuery({
    queryKey: ["aws-staff", activeOrganizationId],
    queryFn: () => api.get<{ staff: { userId: string | null; caregiverRecordId: string | null; contactEmail: string | null }[] }>("/v1/staff", { organizationId: activeOrganizationId }),
    enabled: !!activeOrganizationId && allowed && hasPermission("staff.read"),
    retry: false,
  });
  const emailFor = useMemo(() => {
    const byRecord = new Map<string, string>(), byUser = new Map<string, string>();
    for (const s of staff.data?.staff ?? []) {
      if (!s.contactEmail) continue;
      if (s.caregiverRecordId) byRecord.set(s.caregiverRecordId, s.contactEmail.toLowerCase());
      if (s.userId) byUser.set(s.userId, s.contactEmail.toLowerCase());
    }
    return (a: Account) => (a.caregiverRecordId ? byRecord.get(a.caregiverRecordId) : undefined) ?? (a.userId ? byUser.get(a.userId) : undefined) ?? "";
  }, [staff.data]);
  const change = useMutation({
    mutationFn: (v: { userId: string; kind: "disable" | "enable" }) =>
      api.post(`/v1/accounts/${v.userId}/${v.kind}`, { organizationId: activeOrganizationId, reason: reason.trim() }),
    onSuccess: async (_r, v) => {
      setDone(v.kind === "disable" ? "Account disabled. The person can no longer sign in." : "Account enabled. The person can sign in again.");
      setActing(null);
      setReason("");
      await qc.invalidateQueries({ queryKey: ["aws-accounts"] });
    },
  });

  const all = useMemo(() => accounts.data?.accounts ?? [], [accounts.data]);
  const count = (st: string) => all.filter((a) => a.accountStatus === st).length;
  const roles = useMemo(() => [...new Set(all.map((a) => a.role))].sort((x, y) => roleLabel(x).localeCompare(roleLabel(y))), [all]);
  const needle = search.trim().toLowerCase();
  const visibleAccounts = useMemo(() => {
    const rows = all.filter((a) =>
      (statusFilter === ALL || (statusFilter === "not_active" ? a.accountStatus !== "active" : a.accountStatus === statusFilter))
      && (roleFilter === ALL || a.role === roleFilter)
      && (workFilter === ALL || (workFilter === "none" ? !a.workStatus : a.workStatus === workFilter))
      && (!needle || nameOf(a).toLowerCase().includes(needle) || emailFor(a).includes(needle)));
    const byName = (x: Account, y: Account) => nameOf(x).localeCompare(nameOf(y), undefined, { sensitivity: "base" });
    return rows.sort((x, y) => {
      if (sort === "name_asc") return byName(x, y);
      if (sort === "name_desc") return byName(y, x);
      const d = (STATUS_ORDER[x.accountStatus] ?? 9) - (STATUS_ORDER[y.accountStatus] ?? 9);
      return (sort === "status_attention" ? d : -d) || byName(x, y);
    });
  }, [all, statusFilter, roleFilter, workFilter, needle, sort, emailFor]);
  const filtered = statusFilter !== ALL || roleFilter !== ALL || workFilter !== ALL || needle !== "";
  const clear = () => { setSearch(""); setStatusFilter(ALL); setRoleFilter(ALL); setWorkFilter(ALL); };
  if (!allowed) return <Card><p className="text-sm text-slate-700">Only an administrator can manage sign-in accounts.</p></Card>;
  const act = (userId: string, kind: "disable" | "enable") => { setActing({ userId, kind }); setDone(null); change.reset(); };
  return (
    <div className="w-full space-y-3" data-testid="accounts-page">
      <div>
        <div className="flex items-center gap-1.5"><h1 className="text-xl font-semibold text-slate-950">Accounts</h1><InfoTip label="About Accounts">See who can sign in. Disabling stops sign-in; records, shifts and visit history are kept. People, their types and roles are managed under Staff and Care Team. You can enable a person again. Passwords are never shown here.</InfoTip></div>
      </div>
      {accounts.data ? (
        <div className="grid grid-cols-2 gap-2 md:grid-cols-5" data-testid="account-stats">
          <Stat label="Total accounts" value={all.length} testId="stat-total" />
          <Stat label="Active accounts" value={count("active")} testId="stat-active" />
          <Stat label="Pending invitations" value={count("invitation_pending")} testId="stat-pending" />
          <Stat label="Setup required" value={count("setup_required")} testId="stat-setup" />
          <Stat label="Disabled accounts" value={count("disabled")} testId="stat-disabled" />
        </div>
      ) : null}
      {done ? <p role="status" className="rounded-md bg-emerald-50 px-3 py-1.5 text-sm text-emerald-900">{done}</p> : null}
      {accounts.isLoading ? <p className="text-sm text-slate-500" role="status">Loading…</p> : null}
      {accounts.isError ? <p role="alert" className="text-sm text-red-700">{message(accounts.error, "The accounts could not be loaded.")}</p> : null}
      <div className="space-y-2 rounded-lg border border-slate-200 bg-og-card p-3">
        <label className="block text-sm font-medium text-slate-800">
          <span className="sr-only">Search accounts</span>
          <input type="search" value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search accounts by name or email" data-testid="accounts-search"
            className="block min-h-[44px] w-full rounded-md border border-slate-300 px-3 text-base md:min-h-[40px] md:text-sm" />
        </label>
        <div className="flex flex-wrap items-end gap-3">
          <label className="text-sm">Role<select className={`${sel} ml-2`} value={roleFilter} onChange={(e) => setRoleFilter(e.target.value)} data-testid="accounts-role">
            <option value={ALL}>All roles</option>{roles.map((r) => <option key={r} value={r}>{roleLabel(r)}</option>)}</select></label>
          <label className="text-sm">Sign-in status<select className={`${sel} ml-2`} value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)}>
            <option value={ALL}>All statuses</option>
            <option value="active">Active</option>
            <option value="not_active">Not active</option>
            {Object.entries(ACCOUNT_STATUS_LABEL).filter(([key]) => key !== "active").map(([key, label]) => <option key={key} value={key}>{label}</option>)}
          </select></label>
          <label className="text-sm">Work readiness<select className={`${sel} ml-2`} value={workFilter} onChange={(e) => setWorkFilter(e.target.value)} data-testid="accounts-work">
            <option value={ALL}>All</option>{Object.entries(WORK_FILTER_LABEL).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></label>
          <label className="text-sm">Sort<select className={`${sel} ml-2`} value={sort} onChange={(e) => setSort(e.target.value as Sort)} data-testid="accounts-sort">
            <option value="name_asc">Name A–Z</option><option value="name_desc">Name Z–A</option>
            <option value="status_attention">Status: needs attention first</option><option value="status_active">Status: active first</option></select></label>
          {filtered ? <button type="button" className="min-h-[44px] text-sm font-semibold underline md:min-h-[36px]" onClick={clear}>Clear search and filters</button> : null}
        </div>
        {staff.isError ? <p className="text-xs text-slate-600">Email search is unavailable right now. Names still search.</p> : null}
      </div>
      {accounts.data && visibleAccounts.length === 0 ? <p className="text-sm text-og-sub" data-testid="accounts-none">
        {!filtered ? "No sign-in accounts yet." : <>No accounts match{needle ? ` “${search.trim()}”` : " these filters"}. <button type="button" className="underline" onClick={clear}>Clear search and filters</button></>}
      </p> : null}
      {visibleAccounts.length > 0 ? (
        <div className="overflow-hidden rounded-lg border border-slate-200">
          <div className="hidden grid-cols-[minmax(0,2fr)_minmax(0,1fr)_minmax(0,1.4fr)_minmax(0,1.4fr)_minmax(0,1.6fr)] gap-3 bg-slate-50 px-3 py-2 text-xs font-semibold uppercase tracking-wide text-slate-600 md:grid" aria-hidden="true">
            <span>Name</span><span>Role</span><span>Sign-in Status</span><span>Work Readiness</span><span>Actions</span>
          </div>
          <ul className="divide-y" aria-label="Sign-in accounts">
            {visibleAccounts.map((a) => {
              const status = isAccountStatus(a.accountStatus) ? a.accountStatus : null;
              const key = a.userId ?? a.caregiverRecordId ?? a.displayName ?? "";
              const open = acting && a.userId && acting.userId === a.userId ? acting : null;
              const profile = a.caregiverRecordId ? `/care-team/${a.caregiverRecordId}` : a.userId && hasPermission("staff.read") ? `/staff?person=${encodeURIComponent(a.userId)}` : null;
              const canDisable = !!a.userId && !a.isSelf && (status === "active" || status === "invitation_pending");
              const canEnable = !!a.userId && status === "disabled";
              return (
                <li key={key} className="bg-og-card px-3 py-2.5 md:grid md:grid-cols-[minmax(0,2fr)_minmax(0,1fr)_minmax(0,1.4fr)_minmax(0,1.4fr)_minmax(0,1.6fr)] md:items-start md:gap-3" data-testid="account-row">
                  <p className="min-w-0 break-words font-semibold text-slate-950">
                    {profile ? <Link className="underline" to={profile}>{nameOf(a)}</Link> : nameOf(a)}{a.isSelf ? " — you" : ""}
                  </p>
                  <p className="text-sm text-slate-700"><span className="text-xs text-slate-500 md:hidden">Role: </span>{roleLabel(a.role)}</p>
                  <div className="mt-1 md:mt-0">
                    <span className={`inline-block rounded-full px-2 py-0.5 text-xs font-medium ${status ? ACCOUNT_STATUS_BADGE[status] : "bg-slate-100 text-slate-800"}`}>Sign-in: {status ? ACCOUNT_STATUS_LABEL[status] : a.accountStatus}</span>
                    {status && ACCOUNT_STATUS_HELP[status] ? <InfoTip label={`About ${ACCOUNT_STATUS_LABEL[status]}`} className="ml-1">{ACCOUNT_STATUS_HELP[status]}</InfoTip> : null}
                  </div>
                  <div className="mt-1 text-xs text-slate-700 md:mt-0">
                    {a.workStatus ? (
                      <><span className="mr-1 md:hidden">Work readiness:</span><span className={WORK_STATUS_BADGE[a.workStatus]}>{WORK_STATUS_LABEL[a.workStatus]}</span>
                        {a.workStatus === "not_ready" && a.readinessTotal ? <span> · {a.readinessMet ?? 0} of {a.readinessTotal} done</span> : null}</>
                    ) : <span className="text-slate-500">Not a caregiver</span>}
                  </div>
                  <div className="mt-1 md:mt-0">
                    {a.caregiverRecordId && (status === "invitation_pending" || status === "setup_required") ? (
                      <SendSignInLink caregiverRecordId={a.caregiverRecordId} hasContact={!!a.hasContact} canManage={hasPermission("caregivers.manage")} lastSentAt={null} />
                    ) : null}
                    {(profile || canDisable || canEnable) && !open ? (
                      <details className="relative mt-1 inline-block" data-testid="account-actions">
                        <summary className="inline-flex min-h-[44px] cursor-pointer list-none items-center rounded-md border border-slate-300 px-3 text-sm font-medium text-slate-900 md:min-h-[32px]">Actions ▾</summary>
                        <div className="absolute left-0 z-20 mt-1 min-w-[12rem] rounded-md border border-slate-200 bg-og-card p-1 shadow-lg">
                          {profile ? <Link className="flex min-h-[44px] items-center rounded px-2 text-sm hover:bg-slate-50 md:min-h-[32px]" to={profile}>View account</Link> : null}
                          {a.caregiverRecordId ? <Link className="flex min-h-[44px] items-center rounded px-2 text-sm hover:bg-slate-50 md:min-h-[32px]" to={`/care-team/${a.caregiverRecordId}`}>{status === "setup_required" ? "Open in Care Team" : "Open caregiver profile"}</Link> : null}
                          {canDisable ? <button type="button" className="flex min-h-[44px] w-full items-center rounded px-2 text-left text-sm hover:bg-slate-50 md:min-h-[32px]" onClick={() => act(a.userId!, "disable")}>Disable account…</button> : null}
                          {canEnable ? <button type="button" className="flex min-h-[44px] w-full items-center rounded px-2 text-left text-sm hover:bg-slate-50 md:min-h-[32px]" onClick={() => act(a.userId!, "enable")}>Enable account…</button> : null}
                        </div>
                      </details>
                    ) : null}
                  </div>
                  {open ? (
                    <div role="group" aria-label={open.kind === "disable" ? "Disable account" : "Enable account"} className="mt-2 space-y-1.5 md:col-span-5">
                      <label className="block text-sm font-medium text-slate-800">Reason
                        <textarea value={reason} onChange={(e) => setReason(e.target.value)} rows={2} maxLength={500} className="mt-0.5 block w-full rounded-md border border-slate-300 px-2 py-1.5 text-sm" />
                      </label>
                      {change.isError ? <p role="alert" className="text-sm text-red-700">{message(change.error, "The change could not be made.")}</p> : null}
                      <div className="flex flex-wrap gap-2">
                        <Button type="button" disabled={change.isPending || reason.trim().length < 3} onClick={() => change.mutate({ userId: open.userId, kind: open.kind })}>
                          {change.isPending ? "Saving…" : open.kind === "disable" ? "Disable account" : "Enable account"}
                        </Button>
                        <Button type="button" variant="secondary" onClick={() => { setActing(null); setReason(""); change.reset(); }}>Cancel</Button>
                      </div>
                    </div>
                  ) : null}
                </li>
              );
            })}
          </ul>
        </div>
      ) : null}
    </div>
  );
}
