// Schedule color views: the schedule can mark each shift by Service (the default), Caregiver, Client, Office or Shift status.
// The color only helps the eye. The service name, the people's names and the status chip are always written as before, and nothing here
// reads or changes eligibility, authorization, billing or any compliance indicator. The choice is kept per signed-in user in this browser.
import { createContext, useCallback, useContext, useMemo, useState, type ReactNode } from "react";
import { useAuth } from "@carelik/auth";
import { caregiverColor } from "./caregiver-colors";
import { useOffices, usePeopleFacets } from "./offices-data";
import { DISPLAY_LABEL, stateOfShift } from "./schedule-model";
import { useServiceColor } from "./service-color-data";
import type { Shift } from "./schedule-page";

const COLOR_VIEWS = [["service", "Service"], ["caregiver", "Caregiver"], ["client", "Client"], ["office", "Office"], ["status", "Shift status"]] as const;
export type ColorView = (typeof COLOR_VIEWS)[number][0];
const DEFAULT_VIEW: ColorView = "service";
const isView = (v: string | null): v is ColorView => COLOR_VIEWS.some(([k]) => k === v);
const storageKey = (userId: string | undefined) => `ogevia.schedule.colorBy.${userId ?? "anonymous"}`;

/** Eight distinct fills for clients and offices, which have no color of their own. */
const PALETTE = ["#2F6DB5", "#A84A12", "#6B3FA0", "#1E7A46", "#B0245A", "#0B6E78", "#8A6A00", "#475569"] as const;
const NO_COLOR = "#94A3B8";
const STATUS_COLOR: Record<string, string> = {
  covered: "#1E7A46", needs_coverage: "#B91C1C", in_progress: "#2F6DB5", completed: "#475569", cancelled: "#94A3B8", no_show: "#A84A12",
  verification_pending: "#6B3FA0", in_review: "#8A6A00", partial: "#8A6A00", missed: "#A84A12", not_delivered: "#94A3B8", delivered_not_verified: "#8A6A00", awaiting_record: "#8A6A00",
};
/** The same record always gets the same fill, on every device, without storing anything. */
function stableColor(id: string): string {
  let h = 0;
  for (let i = 0; i < id.length; i++) h = (h * 31 + id.charCodeAt(i)) >>> 0;
  return PALETTE[h % PALETTE.length]!;
}

function read(userId: string | undefined): ColorView {
  try { const v = window.localStorage.getItem(storageKey(userId)); return isView(v) ? v : DEFAULT_VIEW; } catch { return DEFAULT_VIEW; }
}

interface Mark { color: string; label: string }
type MarkOf = (s: Shift) => Mark;
const Ctx = createContext<{ view: ColorView; setView: (v: ColorView) => void; markOf: MarkOf } | null>(null);

/** Wraps the schedule: holds this user's choice and works out each shift's color and its written meaning. */
export function ScheduleColorProvider({ children }: { children: ReactNode }) {
  const { user } = useAuth();
  const userId = user?.id;
  const [chosen, setChosen] = useState<{ userId: string | undefined; view: ColorView }>(() => ({ userId, view: read(userId) }));
  const view = chosen.userId === userId ? chosen.view : read(userId);   // another person signing in on this browser gets their own choice
  const setView = useCallback((v: ColorView) => {
    setChosen({ userId, view: v });
    try { window.localStorage.setItem(storageKey(userId), v); } catch { /* private browsing: the choice lasts for this visit only */ }
  }, [userId]);
  const serviceColor = useServiceColor();
  const { offices } = useOffices();
  const facets = usePeopleFacets(true);
  const markOf = useMemo<MarkOf>(() => (s) => {
    if (view === "service") return s.serviceId ? { color: serviceColor(s.serviceId), label: s.serviceName ?? "Service" } : { color: NO_COLOR, label: s.serviceName ?? "Service" };
    if (view === "caregiver") {
      if (!s.caregiverRecordId) return { color: NO_COLOR, label: "No caregiver" };
      const c = caregiverColor(facets.caregiverColor.get(s.caregiverRecordId));
      return c ? { color: c.fill, label: s.caregiverName ?? "Caregiver" } : { color: NO_COLOR, label: "No caregiver color set" };
    }
    if (view === "client") return { color: stableColor(s.clientId), label: s.clientName ?? s.clientCode };
    if (view === "office") {
      const officeId = facets.clientOffices.get(s.clientId)?.[0];
      const office = officeId ? offices.find((o) => o.officeId === officeId) : undefined;
      return officeId ? { color: stableColor(officeId), label: office?.name ?? "Office" } : { color: NO_COLOR, label: "No office" };
    }
    const state = stateOfShift(s);
    return { color: STATUS_COLOR[state] ?? NO_COLOR, label: DISPLAY_LABEL[state] ?? state };
  }, [view, serviceColor, offices, facets.caregiverColor, facets.clientOffices]);
  const value = useMemo(() => ({ view, setView, markOf }), [view, setView, markOf]);
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

const viewLabel = (v: ColorView) => COLOR_VIEWS.find(([k]) => k === v)![1];

/** The "Color by" choice in the schedule's toolbar. */
export function ScheduleColorPicker() {
  const ctx = useContext(Ctx);
  if (!ctx) return null;
  return (
    <div className="flex items-center gap-1.5">
      <label htmlFor="sh-color-by" className="text-xs font-medium text-slate-700">Color by</label>
      <select id="sh-color-by" value={ctx.view} onChange={(e) => { if (isView(e.target.value)) ctx.setView(e.target.value); }} className="block min-h-11 rounded-lg border border-slate-200 px-2 text-base md:min-h-8 md:py-0 md:text-sm">
        {COLOR_VIEWS.map(([k, label]) => <option key={k} value={k}>{label}</option>)}
      </select>
    </div>
  );
}

/** The small square at the start of a shift. Its meaning is also given in words for screen readers and on hover. Renders nothing outside the schedule. */
export function ShiftColorMark({ shift }: { shift: Shift }) {
  const ctx = useContext(Ctx);
  if (!ctx) return null;
  const m = ctx.markOf(shift);
  const text = `${viewLabel(ctx.view)}: ${m.label}`;
  return <span role="img" aria-label={text} title={text} data-testid="shift-color" data-color={m.color} data-view={ctx.view} className="mr-1.5 inline-block h-[11px] w-[11px] flex-none rounded-[3px] align-middle" style={{ backgroundColor: m.color }} />;
}

/** One compact line saying what each color on screen means. Lists only what the shown shifts use. */
export function ScheduleColorLegend({ shifts }: { shifts: readonly Shift[] }) {
  const ctx = useContext(Ctx);
  const entries = useMemo(() => {
    if (!ctx) return [];
    const seen = new Map<string, Mark>();
    for (const s of shifts) { const m = ctx.markOf(s); if (!seen.has(`${m.color}|${m.label}`)) seen.set(`${m.color}|${m.label}`, m); }
    return [...seen.values()].sort((a, b) => a.label.localeCompare(b.label));
  }, [ctx, shifts]);
  if (!ctx || entries.length === 0) return null;
  const shown = entries.slice(0, 12);
  return (
    <ul aria-label={`Colors: ${viewLabel(ctx.view)}`} data-testid="schedule-color-legend" className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-slate-700">
      {shown.map((m) => <li key={`${m.color}|${m.label}`} className="inline-flex items-center"><span aria-hidden="true" className="mr-1 inline-block h-[11px] w-[11px] flex-none rounded-[3px]" style={{ backgroundColor: m.color }} />{m.label}</li>)}
      {entries.length > shown.length ? <li>and {entries.length - shown.length} more</li> : null}
    </ul>
  );
}
