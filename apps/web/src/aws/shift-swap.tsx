// 0186: swap caregivers between scheduled shifts in one action: a trade between two shifts, a triangle, or a move onto an open shift.
// The server releases and places everyone together, so a planned swap is not stopped as "already has a shift at that time". All of it saves, or none.
import { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Button } from "@carelik/ui";
import { useOrganization } from "@/providers/organization-provider";
import { useAwsApi } from "./aws-workspace";
import { useAgencyClock, agencyDateOffset } from "./agency-clock";
import { useCaregivers } from "./care-team-admin";
import { CaregiverPicker } from "./caregiver-picker";
import { nameWithCode } from "./name-label";
import { schedulingRefusal } from "./scheduling-refusal";
import { InfoTip } from "./ui/info-tip";
import type { Shift } from "./schedule-page";

const MAX = 8;
const inputClass = "mt-1 block w-full rounded-lg border border-slate-200 px-3 py-2 text-base";
type Row = { shiftId: string; caregiverRecordId: string };
const canSwap = (s: Shift) => (s.coverageState === "covered" || s.coverageState === "needs_coverage") && !s.fromCareRequest && !s.hasVisit && new Date(s.endsAt).getTime() > Date.now();

export function ShiftSwapForm({ first, onClose, onDone }: { first: Shift; onClose: () => void; onDone: (text: string) => void }) {
  const api = useAwsApi();
  const { activeOrganizationId } = useOrganization();
  const { when, time } = useAgencyClock();
  const caregivers = useCaregivers();
  const to = agencyDateOffset(first.localDate, 13);
  const shifts = useQuery({
    queryKey: ["aws-shifts", activeOrganizationId, first.localDate, to, "swap"],
    queryFn: async () => (await api.get<{ shifts: Shift[] }>("/v1/shifts", { organizationId: activeOrganizationId, from: first.localDate, to })).shifts,
    enabled: !!activeOrganizationId,
  });
  const [rows, setRows] = useState<Row[]>([{ shiftId: first.shiftId, caregiverRecordId: "" }, { shiftId: "", caregiverRecordId: "" }]);
  const [reason, setReason] = useState("");
  const [state, setState] = useState<{ busy: boolean; error: string | null }>({ busy: false, error: null });
  const byId = useMemo(() => new Map([[first.shiftId, first], ...(shifts.data ?? []).filter(canSwap).map((s) => [s.shiftId, s] as const)]), [first, shifts.data]);
  const eligible = (caregivers.data ?? []).filter((c) => c.status === "ready" || c.status === "active");
  const label = (s: Shift) => `${nameWithCode(s.clientName, s.clientCode, s.duplicateName)} · ${when(s.startsAt)}–${time(s.endsAt)} · ${s.caregiverRecordId && s.coverageState === "covered" ? nameWithCode(s.caregiverName, s.caregiverCode, s.caregiverDuplicateName) : "Open"}`;
  const set = (i: number, patch: Partial<Row>) => setRows((r) => {
    const next = r.map((row, n) => (n === i ? { ...row, ...patch } : row));
    // Two shifts chosen and no caregiver picked yet: offer the plain trade, each shift taking the other's caregiver.
    if (patch.shiftId && next.length === 2 && next.every((x) => x.shiftId) && next.every((x) => !x.caregiverRecordId)) {
      const [a, b] = [byId.get(next[0]!.shiftId), byId.get(next[1]!.shiftId)];
      return [{ ...next[0]!, caregiverRecordId: b?.caregiverRecordId ?? "" }, { ...next[1]!, caregiverRecordId: a?.caregiverRecordId ?? "" }];
    }
    return next;
  });
  async function submit() {
    if (rows.some((r) => !r.shiftId || !r.caregiverRecordId)) return setState({ busy: false, error: "Choose a shift and a caregiver on every line." });
    if (reason.trim().length < 3) return setState({ busy: false, error: "Reason missing. Give a reason." });
    setState({ busy: true, error: null });
    try {
      await api.post("/v1/shift-swaps", { organizationId: activeOrganizationId, moves: rows, reason: reason.trim() });
      onDone(`Caregivers swapped on ${rows.length} shifts.`);
    } catch (cause) {
      const why = schedulingRefusal(cause, "Check the details and try again.");
      setState({ busy: false, error: `Not saved. Nothing was changed. One of the caregivers cannot take their new shift: ${why}` });
    }
  }
  return (
    <>
      <p className="flex items-center gap-1.5 text-sm font-semibold text-slate-900">Who works each shift<InfoTip label="About swapping caregivers">Everyone moves together, so a trade is not stopped as already booked. If one line cannot be saved, nothing changes. These dates only, not a repeating schedule.</InfoTip></p>
      <form className="space-y-3 text-sm" onSubmit={(e) => { e.preventDefault(); void submit(); }} data-testid="shift-swap">
        {rows.map((r, i) => {
          const taken = new Set(rows.filter((_, n) => n !== i).map((x) => x.shiftId));
          const current = byId.get(r.shiftId)?.caregiverRecordId ?? null;
          return (
            <fieldset key={i} className="space-y-2 rounded-lg bg-slate-50 p-2">
              <legend className="sr-only">Shift {i + 1}</legend>
              <label className="block text-xs font-medium text-slate-600" htmlFor={`swap-shift-${i}`}>Shift {i + 1}
                <select id={`swap-shift-${i}`} className={inputClass} value={r.shiftId} disabled={i === 0} onChange={(e) => set(i, { shiftId: e.target.value })}>
                  <option value="">{shifts.isLoading ? "Loading…" : "Choose a shift"}</option>
                  {[...byId.values()].filter((s) => !taken.has(s.shiftId)).map((s) => <option key={s.shiftId} value={s.shiftId}>{label(s)}</option>)}
                </select>
              </label>
              <CaregiverPicker id={`swap-cg-${i}`} label="Caregiver to work it" labelClassName="block text-xs font-medium text-slate-600" className={inputClass} value={r.caregiverRecordId} placeholder="Choose a caregiver"
                onChange={(v) => set(i, { caregiverRecordId: v })} caregivers={eligible.filter((c) => c.caregiverRecordId !== current)} />
              {rows.length > 2 && i > 0 ? <button type="button" className="text-sm underline" onClick={() => setRows((x) => x.filter((_, n) => n !== i))}>Remove this shift</button> : null}
            </fieldset>
          );
        })}
        {rows.length < MAX ? <button type="button" className="min-h-11 text-sm font-medium text-og-link underline" onClick={() => setRows((x) => [...x, { shiftId: "", caregiverRecordId: "" }])}>Add another shift</button> : null}
        <label className="block text-xs font-medium text-slate-600" htmlFor="swap-reason">Reason
          <input id="swap-reason" className={inputClass} value={reason} maxLength={500} onChange={(e) => setReason(e.target.value)} />
        </label>
        {shifts.isError ? <p role="alert" className="text-red-700">{(shifts.error as Error).message}</p> : null}
        {state.error ? <p role="alert" className="text-red-700">{state.error}</p> : null}
        <div className="flex flex-wrap gap-2">
          <Button type="submit" className="min-h-11" disabled={state.busy}>{state.busy ? "Saving…" : "Swap caregivers"}</Button>
          <Button type="button" variant="secondary" className="min-h-11" onClick={onClose}>Cancel</Button>
        </div>
      </form>
    </>
  );
}
