// One search box for the Dashboard: clients and caregivers by name or code. Results link to the client's calendar or the caregiver's record; nothing is changed from here.
import { useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { useOrganization } from "@/providers/organization-provider";
import { caregiverName, useCaregivers } from "./care-team-admin";
import { useClients } from "./client-admin";
import { nameWithCode } from "./name-label";

const MAX = 8;
export function DashboardSearch() {
  const { hasPermission } = useOrganization();
  const [text, setText] = useState("");
  const clients = useClients();
  const caregivers = useCaregivers();
  const needle = text.trim().toLowerCase();
  const found = useMemo(() => {
    if (needle.length < 2) return { clients: [], caregivers: [] };
    return {
      clients: (clients.data ?? []).filter((c) => `${c.legalFirstName ?? ""} ${c.legalLastName ?? ""} ${c.clientCode}`.toLowerCase().includes(needle)).slice(0, MAX),
      caregivers: (caregivers.data ?? []).filter((c) => `${caregiverName(c)} ${c.caregiverCode}`.toLowerCase().includes(needle)).slice(0, MAX),
    };
  }, [needle, clients.data, caregivers.data]);
  if (!hasPermission("visits.read")) return null;
  const none = needle.length >= 2 && found.clients.length === 0 && found.caregivers.length === 0;
  return (
    <div className="space-y-1" data-testid="dash-search">
      <label className="text-xs font-semibold text-og-sub">Search clients and caregivers
        <input type="search" value={text} onChange={(e) => setText(e.target.value)} placeholder="Name or code" className="block min-h-11 w-full max-w-sm rounded-md border border-og-line bg-og-card px-2 text-base text-og-ink md:min-h-8 md:text-sm" />
      </label>
      {clients.isError || caregivers.isError ? <p className="text-xs text-red-700" data-testid="dash-search-failed">Part of the search could not load. Missing results are not "no match".</p> : null}
      {none ? <p className="text-sm text-og-sub" data-testid="dash-search-none">No client or caregiver matches.</p> : null}
      {found.clients.length + found.caregivers.length > 0 ? (
        <ul className="space-y-0.5 text-sm" data-testid="dash-search-results">
          {found.clients.map((c) => <li key={c.clientId}>Client <strong>{nameWithCode(`${c.legalFirstName ?? ""} ${c.legalLastName ?? ""}`.trim() || "Name not set", c.clientCode, c.duplicateName)}</strong> · <Link className="font-semibold text-og-link underline" to={`/schedule?client=${encodeURIComponent(c.clientId)}`}>Calendar</Link> · <Link className="font-semibold text-og-link underline" to={`/clients/${c.clientId}`}>Record</Link></li>)}
          {found.caregivers.map((c) => <li key={c.caregiverRecordId}>Caregiver <strong>{nameWithCode(caregiverName(c), c.caregiverCode, c.duplicateName)}</strong> · <Link className="font-semibold text-og-link underline" to={`/care-team/${c.caregiverRecordId}`}>Record</Link></li>)}
        </ul>
      ) : null}
    </div>
  );
}
