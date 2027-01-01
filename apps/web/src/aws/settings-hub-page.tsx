// One page that lists every settings page the person may open, grouped by what it configures (cleanup directive: configuration lives in Settings).
// It adds no setting of its own and no permission: each link is shown under the permission its page already requires, and every page checks it again.
import { Link } from "react-router-dom";
import { useOrganization } from "@/providers/organization-provider";
import { SERVICES_PATH } from "./nav-model";
import { useOffices } from "./offices-data";
import { InfoTip } from "./ui/info-tip";

interface Entry { to: string; label: string; about: string; show: boolean }

export function SettingsHubPage() {
  const { activeOrganizationId, hasPermission } = useOrganization();
  const canOrg = hasPermission("organization.update");
  const { available: officesOn } = useOffices(!!activeOrganizationId && canOrg);
  const groups: { title: string; entries: Entry[] }[] = [
    { title: "Agency", entries: [
      { to: "/settings/branding", label: "Branding", about: "Agency name, logo and the details on reports and emails.", show: canOrg },
      { to: SERVICES_PATH, label: "Services", about: "The services your agency provides.", show: hasPermission("authorizations.read") },
      { to: "/settings/offices", label: "Offices", about: "Offices and which staff and clients belong to each.", show: canOrg && officesOn },
      { to: "/outage-backup", label: "Outage backup", about: "Download the file with this month's authorized hours, active clients and outage records.", show: hasPermission("continuity.export") },
      { to: "/settings/appearance", label: "Appearance", about: "Display options for this device.", show: true },
    ] },
    { title: "People and access", entries: [
      { to: "/settings/staff-types", label: "Staff types", about: "The types of staff and caregivers the agency uses.", show: hasPermission("staff.read") },
      { to: "/settings/roles", label: "Roles and permissions", about: "What each role may see and do.", show: hasPermission("staff.read") },
      { to: "/accounts", label: "Sign-in accounts", about: "Turn a person's sign-in on or off.", show: hasPermission("accounts.manage") },
    ] },
    { title: "Scheduling and visits", entries: [
      { to: "/settings/visit-rules", label: "Visit rules", about: "How far worked time may differ from the scheduled shift before a visit goes to review.", show: canOrg },
      { to: "/settings/action-needed", label: "Action Needed", about: "Follow-up deadlines and in-app notifications for Action Needed.", show: canOrg || hasPermission("shifts.manage") },
      { to: "/settings/coverage-report", label: "Daily coverage report", about: "Who receives the daily coverage report and when.", show: hasPermission("shifts.manage") },
      { to: "/settings/family-signing", label: "Family signature reminders", about: "How often families are reminded to sign, and by which channel.", show: hasPermission("visits.manage") },
    ] },
    { title: "Billing", entries: [
      { to: "/settings/billing-rounding", label: "Billing rounding policies", about: "Optional policies that round billable time. Manual adjustments are made in Billing review.", show: hasPermission("billing.rounding.manage") || hasPermission("billing.visits.read") },
    ] },
  ];
  const visible = groups.map((g) => ({ ...g, entries: g.entries.filter((e) => e.show) })).filter((g) => g.entries.length > 0);
  return (
    <div className="max-w-3xl space-y-4" data-testid="settings-hub">
      <div className="flex items-center gap-1.5"><h1 className="text-xl font-bold tracking-tight text-og-ink">All settings</h1></div>
      {visible.length === 0 ? <p className="text-sm text-slate-600">You do not have access to any settings.</p> : visible.map((g) => (
        <section key={g.title} aria-label={g.title} className="space-y-1">
          <div className="flex items-center gap-1.5"><h2 className="text-sm font-semibold text-slate-700">{g.title}</h2><InfoTip label={`About ${g.title}`}>Settings in this group.</InfoTip></div>
          <ul className="divide-y divide-slate-100 rounded-lg border border-slate-200 bg-white">
            {g.entries.map((e) => (
              <li key={e.to} className="flex items-center gap-1.5 pr-3 hover:bg-slate-50"><Link to={e.to} className="block min-w-0 flex-1 px-3 py-2 text-sm font-medium text-og-ink">{e.label}</Link><InfoTip label={`About ${e.label}`}>{e.about}</InfoTip></li>
            ))}
          </ul>
        </section>
      ))}
    </div>
  );
}
