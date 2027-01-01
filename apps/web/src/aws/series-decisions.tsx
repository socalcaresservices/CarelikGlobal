// Repeating shifts: an explicit decision for each date outside the caregiver's approved availability (0131, behind the seriesDecisions release switch).
// Nothing happens to such a date until someone chooses: leave it unassigned (find coverage later), assign with the one-shift administrator override (needs the override permission and a reason),
// or skip it. Every other check (overlap, authorization, credentials, work-hour limits) stays a hard stop on the server; its exact words come back here.
import { useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { Button } from "@carelik/ui";
import { formatWeekdayDate } from "@/lib/service-verification";
import { newIdempotencyKey } from "@/lib/sv-backend";
import { useOrganization } from "@/providers/organization-provider";
import { useAwsApi } from "./aws-workspace";
import { refreshAfterShiftChange } from "./shift-refresh";

import { useSeriesDecisions, type DecisionDate } from "./series-decisions-data";
import { useCaregiverLabelByCode, useClientLabelByCode } from "./person-labels";
import { InfoTip } from "./ui/info-tip";
type Choice = "unassigned" | "override" | "skip";
const CHOICES: Array<[Choice, string]> = [["unassigned", "Save it unassigned (find coverage later)"], ["override", "Assign with an administrator override"], ["skip", "Skip this date"]];
const message = (cause: unknown, fallback: string) => (cause instanceof Error ? cause.message : fallback);
const day = (d: string) => String(d).slice(0, 10);

/** The dates that still need a decision, grouped by series. Shown only where there are some. */
export function SeriesDecisions({ canManage }: { canManage: boolean }) {
  const api = useAwsApi();
  const qc = useQueryClient();
  const { activeOrganizationId, hasPermission } = useOrganization();
  const q = useSeriesDecisions(canManage);
  const canOverride = hasPermission("availability.override");
  const clientLabel = useClientLabelByCode();
  const caregiverLabel = useCaregiverLabelByCode();
  const [picks, setPicks] = useState<Record<string, Choice | undefined>>({});
  const [reasons, setReasons] = useState<Record<string, string>>({});
  const [state, setState] = useState<{ busy: boolean; error: string | null; ok: string | null }>({ busy: false, error: null, ok: null });
  const open = (q.data ?? []).filter((d) => !d.decision);
  if (!canManage || !q.data || open.length === 0) return state.ok ? <p role="status" className="text-sm text-emerald-800">{state.ok}</p> : null;
  const bySeries = new Map<string, DecisionDate[]>();
  for (const d of open) bySeries.set(d.seriesId, [...(bySeries.get(d.seriesId) ?? []), d]);
  const keyOf = (d: DecisionDate) => `${d.seriesId}|${day(d.localDate)}`;
  async function apply(seriesId: string, dates: DecisionDate[]) {
    setState({ busy: true, error: null, ok: null });
    try {
      await api.post(`/v1/shift-series/${encodeURIComponent(seriesId)}/decisions`, {
        organizationId: activeOrganizationId,
        decisions: dates.map((d) => ({ localDate: day(d.localDate), decision: picks[keyOf(d)], ...(picks[keyOf(d)] === "override" ? { reason: (reasons[keyOf(d)] ?? "").trim() } : {}) })),
      }, { idempotencyKey: newIdempotencyKey() });
      setPicks({}); setReasons({});
      await refreshAfterShiftChange(qc); await qc.invalidateQueries({ queryKey: ["series-decisions"] });
      setState({ busy: false, error: null, ok: "Decisions saved." });
    } catch (cause) { setState({ busy: false, error: message(cause, "The decisions were not saved. Nothing was changed."), ok: null }); }
  }
  return (
    <section aria-label="Dates that need a decision" data-testid="series-decisions" className="space-y-3 rounded-xl border border-amber-300 bg-amber-50 p-3 text-sm text-amber-950">
      <div className="flex items-center gap-1.5"><h2 className="text-base font-semibold">{open.length} repeating {open.length === 1 ? "date needs" : "dates need"} a decision</h2><InfoTip label="About this section">The caregiver is outside approved availability on {open.length === 1 ? "this date" : "these dates"}. Nothing is assigned until you choose. Overlaps, client authorization, required credentials and work-hour limits are never overridden.</InfoTip></div>
      {[...bySeries].map(([seriesId, dates]) => {
        const complete = dates.every((d) => { const p = picks[keyOf(d)]; return !!p && (p !== "override" || (reasons[keyOf(d)] ?? "").trim().length >= 3); });
        return (
          <div key={seriesId} className="space-y-2" data-testid="series-decision-group">
            {dates.map((d) => (
              <fieldset key={keyOf(d)} className="rounded-lg border border-amber-200 bg-white p-2">
                <legend className="px-1 font-semibold text-slate-950">{formatWeekdayDate(day(d.localDate))} · {clientLabel(d.clientCode)}{d.caregiverCode ? ` · ${caregiverLabel(d.caregiverCode)}` : ""}</legend>
                {CHOICES.map(([value, label]) => {
                  const disabled = value === "override" && !canOverride;
                  return (
                    <label key={value} className={`flex min-h-[44px] items-center gap-2 ${disabled ? "text-slate-500" : ""}`}>
                      <input type="radio" name={keyOf(d)} className="h-5 w-5" disabled={disabled} checked={picks[keyOf(d)] === value} onChange={() => setPicks((p) => ({ ...p, [keyOf(d)]: value }))} />
                      <span>{label}{disabled ? " — only an administrator can approve this" : ""}</span>
                    </label>
                  );
                })}
                {picks[keyOf(d)] === "override" ? (
                  <div>
                    <div className="flex items-center gap-1.5"><label htmlFor={`override-reason-${keyOf(d)}`} className="block text-xs font-medium text-slate-800">Reason for the override (required)</label><InfoTip label="About the override">One-time approval for this caregiver, this client and this one date. It is recorded with your name and the time.</InfoTip></div>
                    <textarea id={`override-reason-${keyOf(d)}`} rows={2} maxLength={500} className="mt-1 block w-full rounded-md border border-slate-300 px-2 py-1 text-sm" value={reasons[keyOf(d)] ?? ""} onChange={(e) => setReasons((r) => ({ ...r, [keyOf(d)]: e.target.value }))} />
                  </div>
                ) : null}
              </fieldset>
            ))}
            {state.error ? <p role="alert" className="text-sm text-red-800">{state.error}</p> : null}
            <Button type="button" disabled={state.busy || !complete} onClick={() => void apply(seriesId, dates)}>{state.busy ? "Saving…" : "Save decisions"}</Button>
          </div>
        );
      })}
    </section>
  );
}
