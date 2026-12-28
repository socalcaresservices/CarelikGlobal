// Travel radius and coverage for one caregiver (mockups C1 and C2). Preferences only: nothing here blocks or assigns a shift.
import { useState } from "react";
import { useOrganization } from "@/providers/organization-provider";
import { useAwsApi } from "./aws-workspace";
import { COVERAGE_LABEL, useRefreshOfficeProfile, type TravelCoverage, type TravelPreference } from "./office-profile-data";
import { rowButton } from "./profile-ui";
import { UnsavedNote } from "./unsaved-changes-ui";
import { saveFailed, useUnsavedChanges } from "./unsaved-changes";

const inputClass = "mt-1 block min-h-[44px] w-full rounded-lg border border-slate-300 px-2.5 text-base md:min-h-[38px] md:text-sm";

export function TravelPreferenceForm({ caregiverRecordId, preference }: { caregiverRecordId: string; preference: TravelPreference }) {
  const api = useAwsApi();
  const refresh = useRefreshOfficeProfile();
  const { activeOrganizationId } = useOrganization();
  const [radius, setRadius] = useState(preference.radiusMiles === null ? "" : String(preference.radiusMiles));
  const [coverage, setCoverage] = useState<TravelCoverage>(preference.coverage ?? "approved_areas");
  const [state, setState] = useState<{ busy: boolean; error: string | null; done: boolean }>({ busy: false, error: null, done: false });
  const next = { radiusMiles: radius.trim() === "" ? null : Number(radius), coverage: coverage === "approved_areas" && preference.coverage === null ? null : coverage };
  const changed = next.radiusMiles !== preference.radiusMiles || next.coverage !== preference.coverage;
  useUnsavedChanges(changed);
  const edit = () => setState((s) => ({ ...s, done: false, error: null }));
  async function save() {
    if (next.radiusMiles !== null && !(Number.isInteger(next.radiusMiles) && next.radiusMiles >= 0 && next.radiusMiles <= 200)) {
      return setState({ busy: false, error: "Enter a travel radius from 0 to 200 miles.", done: false });
    }
    setState({ busy: true, error: null, done: false });
    try {
      await api.post(`/v1/caregivers/${encodeURIComponent(caregiverRecordId)}/travel-preference`, { organizationId: activeOrganizationId, ...next });
      await refresh();
      setState({ busy: false, error: null, done: true });
    } catch (cause) { setState({ busy: false, error: saveFailed(cause), done: false }); }
  }
  return (
    <form aria-label="Travel preference" noValidate className="grid gap-2 sm:grid-cols-2 sm:items-end" onSubmit={(e) => { e.preventDefault(); void save(); }}>
      <label className="text-xs font-medium text-slate-700">Travel radius (miles)
        <input type="number" min={0} max={200} inputMode="numeric" value={radius} placeholder={`${preference.agencyDefaultRadiusMiles}`} onChange={(e) => { setRadius(e.target.value); edit(); }} className={inputClass} />
      </label>
      <label className="text-xs font-medium text-slate-700">Travel coverage
        <select value={coverage} onChange={(e) => { setCoverage(e.target.value as TravelCoverage); edit(); }} className={inputClass}>
          {Object.entries(COVERAGE_LABEL).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
        </select>
      </label>
      <p className="text-xs text-og-sub sm:col-span-2">Blank radius uses the agency starting value, {preference.agencyDefaultRadiusMiles} miles. These are preferences: they do not block or assign shifts.</p>
      <div className="sm:col-span-2"><button type="submit" className={rowButton} disabled={state.busy || !changed}>{state.busy ? "Saving…" : "Save travel"}</button></div>
      <UnsavedNote show={changed && !state.busy && !state.error} className="sm:col-span-2" />
      {state.error ? <p role="alert" className="text-sm text-red-700 sm:col-span-2">{state.error}</p> : null}
      {state.done ? <p role="status" className="text-sm text-emerald-800 sm:col-span-2">Changes saved</p> : null}
    </form>
  );
}
