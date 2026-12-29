// Follow-up deadlines and in-app notification settings for Action Needed (moved here from the Action Needed page: configuration belongs in Settings).
import { useOrganization } from "@/providers/organization-provider";
import { DeadlineSettings, NotificationSettingsCard } from "./action-needed-page";
import { InfoTip } from "./ui/info-tip";

export function ActionNeededSettingsPage() {
  const { hasPermission } = useOrganization();
  if (!hasPermission("organization.update") && !hasPermission("shifts.manage")) return <p className="text-sm text-slate-600">You do not have access to this page.</p>;
  return (
    <div className="max-w-3xl space-y-3">
      <div className="flex items-center gap-1.5"><h1 className="text-xl font-bold tracking-tight text-og-ink">Action Needed settings</h1><InfoTip label="About Action Needed settings">Follow-up deadlines and notification choices used by Action Needed.</InfoTip></div>
      <DeadlineSettings />
      <NotificationSettingsCard />
    </div>
  );
}
