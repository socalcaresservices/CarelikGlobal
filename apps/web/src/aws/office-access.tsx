// Office access (migration 0171): the header Office box, the Owner's on/off switch, and per-person View/Edit access in People > Manage.
// The server enforces every rule; these screens only show what it returns. Where the route or the migration is missing, nothing is shown.
import { useContext, useEffect, useState, useSyncExternalStore } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useOrganization } from "@/providers/organization-provider";
import { selectedOffice, selectOffice, subscribeOffice } from "@/lib/office-selection";
import { AwsApiContext } from "./aws-workspace";
import { setupButton, setupCard, setupLink } from "./setup-ui";

type Level = "none" | "view" | "edit";
export interface OfficeAccess {
  enforced: boolean; canManage: boolean; canSwitch: boolean; limited: boolean;
  offices: Array<{ officeId: string; name: string; canEdit: boolean }>;
  grantable: Array<{ officeId: string; name: string; canEdit: boolean }>;
  people: Array<{ userId: string; name: string; role: string; isSelf: boolean; grants: Array<{ officeId: string; level: "view" | "edit" }> }>;
}
interface HistoryRow { occurredAt: string; actorName: string | null; subjectName: string | null; officeName: string | null; oldLevel: Level; newLevel: Level }
const LEVEL: Record<Level, string> = { none: "No access", view: "View only", edit: "View and change" };

export function useOfficeAccess() {
  const api = useContext(AwsApiContext);
  const { activeOrganizationId } = useOrganization();
  const q = useQuery({
    queryKey: ["office-access", activeOrganizationId],
    queryFn: async () => (await api!.get<{ access?: OfficeAccess | null }>("/v1/office-access", { organizationId: activeOrganizationId })).access ?? null,
    enabled: !!api && !!activeOrganizationId,
    retry: false,
    staleTime: 30_000,
  });
  return q.data ?? null;
}

/** Shown only when the person has more than one office to choose from. "All offices" is every office THEY may view. */
export function OfficeSelector() {
  const { activeOrganizationId } = useOrganization();
  const qc = useQueryClient();
  const access = useOfficeAccess();
  const value = useSyncExternalStore(subscribeOffice, () => selectedOffice(activeOrganizationId));
  const offices = access?.offices ?? [];
  const stale = !!access && !!value && (offices.length < 2 || !offices.some((o) => o.officeId === value));
  useEffect(() => {
    if (stale && activeOrganizationId) { selectOffice(activeOrganizationId, ""); void qc.invalidateQueries(); }
  }, [stale, activeOrganizationId, qc]);
  if (offices.length < 2 || !activeOrganizationId) return null;
  return (
    <label className="flex items-center gap-1 text-sm text-og-sub">
      Office
      <select
        className="min-h-[44px] max-w-[11rem] rounded-lg border border-og-line bg-og-card px-2 text-sm text-og-ink md:min-h-[40px]"
        value={stale ? "" : value}
        onChange={(e) => { selectOffice(activeOrganizationId, e.target.value); void qc.invalidateQueries(); }}
      >
        <option value="">All offices</option>
        {offices.map((o) => <option key={o.officeId} value={o.officeId}>{o.name}</option>)}
      </select>
    </label>
  );
}

function useSave() {
  const api = useContext(AwsApiContext);
  const qc = useQueryClient();
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const save = async (path: string, body: Record<string, unknown>) => {
    setBusy(true); setError(null);
    try {
      await api!.post(path, body);
      await qc.invalidateQueries({ queryKey: ["office-access"] });
      await qc.invalidateQueries({ queryKey: ["office-access-history"] });
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Not saved. Check your connection.");
    } finally { setBusy(false); }
  };
  return { save, busy, error };
}

/** The Owner turns the limits on or off; before turning them on, the people who would see nothing are named. */
export function OfficeAccessSwitch() {
  const { activeOrganizationId } = useOrganization();
  const access = useOfficeAccess();
  const { save, busy, error } = useSave();
  const [confirming, setConfirming] = useState(false);
  if (!access?.canManage || access.grantable.length + access.offices.length === 0) return null;
  const without = access.canSwitch ? access.people.filter((p) => p.grants.length === 0).map((p) => p.name) : [];
  const set = (enforced: boolean) => { setConfirming(false); void save("/v1/office-access/enforcement", { organizationId: activeOrganizationId, enforced }); };
  return (
    <section aria-label="Office access limits" className={`${setupCard} space-y-2 p-3.5 text-sm`}>
      <p className="font-medium text-og-ink">Office access limits: {access.enforced ? "On" : "Off"}</p>
      <p className="text-og-sub">{access.enforced
        ? "Staff see only the offices added to them. Visits, billing, reports and some other pages are closed to anyone who does not have every office."
        : "Staff see every office. Add offices to each person under Manage before turning limits on."}</p>
      {access.canSwitch && !access.enforced && !confirming ? <button type="button" className={setupButton} disabled={busy} onClick={() => setConfirming(true)}>Turn limits on</button> : null}
      {confirming ? (
        <div className="space-y-2 rounded-md bg-amber-50 p-2 text-amber-900">
          <p>{without.length > 0 ? `These people have no office and will see no clients, caregivers or shifts: ${without.join(", ")}.` : "Every staff member has at least one office."}</p>
          <p>Anyone without every office will also lose visits, billing, reports and some other pages for now.</p>
          <div className="flex flex-wrap gap-2">
            <button type="button" className={setupButton} disabled={busy} onClick={() => set(true)}>Yes, turn on</button>
            <button type="button" className={setupLink} onClick={() => setConfirming(false)}>Cancel</button>
          </div>
        </div>
      ) : null}
      {access.canSwitch && access.enforced ? <button type="button" className={setupButton} disabled={busy} onClick={() => set(false)}>Turn limits off</button> : null}
      {error ? <p role="alert" className="text-red-800">{error}</p> : null}
    </section>
  );
}

const line = (h: HistoryRow) => `${new Date(h.occurredAt).toLocaleString()}: ${h.actorName ?? "Someone"} changed ${h.officeName ?? "an office"} from ${LEVEL[h.oldLevel]} to ${LEVEL[h.newLevel]}`;

/** One person's offices. An Administrator sees only offices they hold, and can give no more than they have. */
export function PersonOfficeAccess({ userId, personName }: { userId: string; personName: string }) {
  const api = useContext(AwsApiContext);
  const { activeOrganizationId } = useOrganization();
  const access = useOfficeAccess();
  const { save, busy, error } = useSave();
  const [all, setAll] = useState(false);
  const person = access?.people.find((p) => p.userId === userId);
  const history = useQuery({
    queryKey: ["office-access-history", activeOrganizationId, userId],
    queryFn: async () => (await api!.get<{ events: HistoryRow[] }>("/v1/office-access/history", { organizationId: activeOrganizationId, userId })).events,
    enabled: !!api && !!access?.canManage && !!person,
    retry: false,
  });
  if (!access?.canManage || !person) return null;
  const events = history.data ?? [];
  return (
    <section aria-label={`Office access for ${personName}`} className="space-y-1.5 text-[13px]">
      <p className="font-medium text-og-ink">Office access</p>
      {person.isSelf ? <p className="text-og-sub">You cannot change your own office access.</p> : null}
      {access.grantable.length === 0 ? <p className="text-og-sub">You have no office to give.</p> : null}
      {access.grantable.map((o) => {
        const level: Level = person.grants.find((g) => g.officeId === o.officeId)?.level ?? "none";
        const locked = person.isSelf || (level === "edit" && !o.canEdit);
        return (
          <label key={o.officeId} className="flex flex-wrap items-center gap-2">
            <span className="min-w-[8rem] break-words">{o.name}</span>
            <select aria-label={`${o.name} access for ${personName}`} className="min-h-[44px] rounded-md border border-slate-300 bg-og-card px-2 text-sm md:min-h-[32px]" value={level} disabled={busy || locked}
              onChange={(e) => void save("/v1/office-access/grants", { organizationId: activeOrganizationId, userId, officeId: o.officeId, level: e.target.value })}>
              <option value="none">{LEVEL.none}</option>
              <option value="view">{LEVEL.view}</option>
              {o.canEdit || level === "edit" ? <option value="edit">{LEVEL.edit}</option> : null}
            </select>
          </label>
        );
      })}
      {error ? <p role="alert" className="text-red-800">{error}</p> : null}
      {events[0] ? (
        <div className="text-og-sub">
          {all ? <ul>{events.map((h, i) => <li key={i}>{line(h)}</li>)}</ul> : <p>Latest change: {line(events[0])}</p>}
          {events.length > 1 ? <button type="button" className={setupLink} aria-expanded={all} onClick={() => setAll((x) => !x)}>{all ? "Show latest only" : "See all"}</button> : null}
        </div>
      ) : null}
    </section>
  );
}
