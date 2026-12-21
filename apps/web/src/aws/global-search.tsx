// Global search (approved requirement): ONE search box in the header of every office page. It searches the people the signed-in person is allowed to see,
// from the same directories the Clients, Care Team and Staff pages already load (so organisation scoping and permissions are the server's, not a second copy).
// Names rank above codes. Results are grouped (Clients, Caregivers, Staff) and open the record; a client also offers its schedule. Nothing is changed from here.
import { useEffect, useMemo, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { Search } from "lucide-react";
import { useOrganization } from "@/providers/organization-provider";
import { caregiverName, useCaregivers } from "./care-team-admin";
import { clientName, useClients } from "./client-admin";
import { nameWithCode } from "./name-label";
import { useAwsApi } from "./aws-workspace";
import type { StaffRow } from "./staff-pages";

const MAX = 6;
/** 0 = name starts with the text, 1 = a name word starts with it, 2 = name contains it, 3 = only the code matches, null = no match. Names always beat codes. */
export function rankMatch(name: string | null | undefined, code: string | null | undefined, needle: string): number | null {
  const n = (name ?? "").toLowerCase(), c = (code ?? "").toLowerCase();
  if (n.startsWith(needle)) return 0;
  if (n.split(/\s+/).some((w) => w.startsWith(needle))) return 1;
  if (n.includes(needle)) return 2;
  if (c.includes(needle)) return 3;
  return null;
}
function top<T>(rows: T[], rank: (r: T) => number | null, label: (r: T) => string): T[] {
  return rows.map((r) => ({ r, k: rank(r) })).filter((x): x is { r: T; k: number } => x.k !== null)
    .sort((a, b) => a.k - b.k || label(a.r).localeCompare(label(b.r), undefined, { sensitivity: "base" })).slice(0, MAX).map((x) => x.r);
}

function Results({ needle, onPick }: { needle: string; onPick: () => void }) {
  const api = useAwsApi();
  const { activeOrganizationId, hasPermission } = useOrganization();
  const clients = useClients();
  const caregivers = useCaregivers();
  const canStaff = hasPermission("staff.read");
  const staff = useQuery({
    queryKey: ["aws-staff", activeOrganizationId],
    queryFn: () => api.get<{ staff: StaffRow[] }>("/v1/staff", { organizationId: activeOrganizationId }),
    enabled: !!activeOrganizationId && canStaff,
  });
  const canClients = hasPermission("clients.names.read");
  const canSchedule = hasPermission("shifts.manage") || hasPermission("visits.read");
  const found = useMemo(() => ({
    clients: canClients ? top(clients.data ?? [], (c) => rankMatch(clientName(c), c.clientCode, needle), (c) => clientName(c) ?? c.clientCode) : [],
    caregivers: top(caregivers.data ?? [], (c) => rankMatch(caregiverName(c), c.caregiverCode, needle), (c) => caregiverName(c)),
    // Caregivers also appear in Staff; show a staff row only for people who are not already listed as a caregiver record.
    staff: top((staff.data?.staff ?? []).filter((s) => !s.caregiverRecordId), (s) => rankMatch(s.displayName, null, needle) ?? (s.contactEmail?.toLowerCase().includes(needle) ? 3 : null), (s) => s.displayName),
  }), [needle, canClients, clients.data, caregivers.data, staff.data]);
  const loading = clients.isLoading || caregivers.isLoading || staff.isLoading;
  const failed = clients.isError || caregivers.isError || staff.isError;
  const total = found.clients.length + found.caregivers.length + found.staff.length;
  const link = "block min-h-[44px] rounded px-2 py-2 text-sm text-og-ink hover:bg-og-surface focus-visible:outline focus-visible:outline-2 md:min-h-[32px] md:py-1";
  return (
    <div className="space-y-2" data-testid="gs-results">
      {loading ? <p role="status" className="px-2 text-sm text-og-sub">Searching…</p> : null}
      {failed ? <p role="alert" className="px-2 text-sm text-red-700" data-testid="gs-error">Part of the search could not load. Missing results are not "no match".</p> : null}
      {!loading && total === 0 && !failed ? <p className="px-2 text-sm text-og-sub" data-testid="gs-none">Nothing matches “{needle}”.</p> : null}
      {found.clients.length ? (
        <section aria-label="Clients"><h3 className="px-2 text-xs font-semibold uppercase tracking-wide text-og-sub">Clients</h3>
          <ul>{found.clients.map((c) => (
            <li key={c.clientId} className="flex flex-wrap items-center justify-between gap-x-3">
              <Link className={link} to={`/clients/${c.clientId}`} onClick={onPick} data-testid="gs-client">{nameWithCode(clientName(c), c.clientCode, c.duplicateName)}</Link>
              {canSchedule ? <Link className="px-2 text-xs font-semibold underline" to={`/schedule?client=${encodeURIComponent(c.clientId)}`} onClick={onPick}>Schedule</Link> : null}
            </li>))}
          </ul></section>
      ) : null}
      {found.caregivers.length ? (
        <section aria-label="Caregivers"><h3 className="px-2 text-xs font-semibold uppercase tracking-wide text-og-sub">Caregivers</h3>
          <ul>{found.caregivers.map((c) => <li key={c.caregiverRecordId}><Link className={link} to={`/care-team/${c.caregiverRecordId}`} onClick={onPick} data-testid="gs-caregiver">{nameWithCode(caregiverName(c), c.caregiverCode, c.duplicateName)}</Link></li>)}</ul></section>
      ) : null}
      {found.staff.length ? (
        <section aria-label="Staff"><h3 className="px-2 text-xs font-semibold uppercase tracking-wide text-og-sub">Staff</h3>
          <ul>{found.staff.map((s) => <li key={s.staffKey}><Link className={link} to={s.userId ? `/staff?person=${encodeURIComponent(s.userId)}` : "/staff"} onClick={onPick} data-testid="gs-staff">{s.displayName}{s.staffTypeName ? <span className="text-og-sub"> · {s.staffTypeName}</span> : null}</Link></li>)}</ul></section>
      ) : null}
    </div>
  );
}

export function AwsGlobalSearch() {
  const { hasPermission } = useOrganization();
  const [text, setText] = useState("");
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  const needle = text.trim().toLowerCase();
  useEffect(() => {
    const away = (e: MouseEvent) => { if (box.current && !box.current.contains(e.target as Node)) setOpen(false); };
    document.addEventListener("mousedown", away);
    return () => document.removeEventListener("mousedown", away);
  }, []);
  if (!hasPermission("visits.read") && !hasPermission("staff.read")) return null;
  const close = () => { setOpen(false); setText(""); };
  return (
    <div ref={box} className="relative min-w-0 flex-1 md:max-w-md" data-testid="global-search" role="search" onKeyDown={(e) => { if (e.key === "Escape") setOpen(false); }}>
      <label className="sr-only" htmlFor="global-search-input">Search clients, caregivers and staff</label>
      <Search className="pointer-events-none absolute left-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-og-sub" aria-hidden="true" />
      <input id="global-search-input" type="search" value={text} autoComplete="off" placeholder="Search clients, caregivers, staff"
        onChange={(e) => { setText(e.target.value); setOpen(true); }} onFocus={() => setOpen(true)}
        className="min-h-[44px] w-full rounded-lg border border-og-line bg-og-card pl-8 pr-2 text-base text-og-ink md:min-h-[40px] md:text-sm" />
      {open && needle.length >= 2 ? (
        <div className="absolute left-0 right-0 top-full z-40 mt-1 max-h-[70vh] overflow-y-auto rounded-lg border border-og-line bg-og-card p-2 shadow-lg"><Results needle={needle} onPick={close} /></div>
      ) : open && needle.length > 0 ? <p className="absolute left-0 top-full z-40 mt-1 rounded border border-og-line bg-og-card px-2 py-1 text-xs text-og-sub">Type at least 2 letters.</p> : null}
    </div>
  );
}
