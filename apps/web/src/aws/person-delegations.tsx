// F4: the person panel shows the document permissions the Owner has delegated to this person's role.
// Read only. The permission is set for the whole role under Action needed, never per person, and it never includes scheduling overrides.
import { Link } from "react-router-dom";
import { useOrganization } from "@/providers/organization-provider";
import { useOperationalOverrides } from "./operational-overrides-data";

const ITEMS = [
  { family: "background_check", label: "Approve background checks", roles: ["organization_admin", "manager"] },
  { family: "cpr_tb_extension", label: "Extend CPR/TB dates", roles: ["manager"] },
] as const;

export function PersonDelegations({ systemRole }: { systemRole: string | null }) {
  const { hasPermission } = useOrganization();
  const applies = systemRole === "organization_admin" || systemRole === "manager";
  const q = useOperationalOverrides(applies && hasPermission("overrides.manage"));
  if (!applies || !q.data) return null;
  const has = (family: string) => q.data.delegations.some((d) => (d.family as string) === family && d.role === systemRole);
  const rows = ITEMS.filter((i) => (i.roles as readonly string[]).includes(systemRole));
  return (
    <div className="space-y-1.5 border-t border-og-line pt-3" data-testid="person-delegations">
      <p className="text-[13px] font-semibold text-og-ink">Document permissions</p>
      <ul className="space-y-0.5 text-sm text-og-ink">
        {rows.map((i) => <li key={i.family} className="flex items-center justify-between gap-2"><span>{i.label}</span><span className="font-medium">{has(i.family) ? "Allowed" : "Not allowed"}</span></li>)}
      </ul>
      <p className="text-[13px] text-og-sub">Set for the whole role, by the Owner. <Link className="font-semibold text-og-link underline" to="/action-needed">Change it</Link></p>
    </div>
  );
}
