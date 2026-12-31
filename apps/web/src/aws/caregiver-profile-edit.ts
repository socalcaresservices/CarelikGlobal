// Edit profile (mockups C2, C7, C8): one set of unsaved entries for the Overview fields and one Save changes, which calls only the existing endpoints whose
// fields changed. Sign-in, employment status and primary office are not here: each keeps its own step. Every rule is enforced again by the server.
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useRef, useState } from "react";
import { newIdempotencyKey } from "@/lib/sv-backend";
import { useOrganization } from "@/providers/organization-provider";
import { useAwsApi } from "./aws-workspace";
import { EMAIL, SIGNIN_KEYS } from "./caregiver-signin-data";
import type { TravelCoverage, TravelPreference } from "./office-profile-data";
import { saveFailed, UNABLE_TO_SAVE, useUnsavedChanges } from "./unsaved-changes";

/** The saved values. null lists and travel mean "not available to this user or release": nothing is offered or sent for them. */
export interface SavedProfile {
  first: string; last: string; preferred: string; email: string; hireDate: string; hireType: string; mode: string;
  officeIds: string[] | null; zip: string; city: string; counties: string[] | null; travel: TravelPreference | null;
  /** When the record was last changed, as the server sent it: a save is refused if someone else has changed it since. */
  updatedAt?: string | null | undefined;
}
type Text = string | undefined;
interface Draft {
  first?: Text; last?: Text; preferred?: Text; email?: Text; hireDate?: Text; reason?: Text; hireType?: Text; mode?: Text;
  zip?: Text; city?: Text; radius?: Text; coverage?: Text;
  officesAdded?: string[] | undefined; officesRemoved?: string[] | undefined; countiesAdded?: string[] | undefined; countiesRemoved?: string[] | undefined;
}
interface Change { label: string; path: string; body: Record<string, unknown>; keyed?: boolean; invalid?: string | null; done: (keyof Draft)[] }

/** Caches that show any of these values. */
const KEYS = [...SIGNIN_KEYS, "aws-document-people", "people-facets", "assignment-history", "offices", "client-offices", "matching-location", "location-data", "care-matches", "travel-preference", "office-profile"];
const list = (names: string[]) => (names.length < 2 ? names.join("") : `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`);
const merge = (saved: string[], added: string[] = [], removed: string[] = []) => [...saved.filter((x) => !removed.includes(x)), ...added.filter((x) => !saved.includes(x))];
const same = (a: string[], b: string[]) => a.length === b.length && a.every((x) => b.includes(x));

export function useProfileEdit(caregiverRecordId: string, saved: SavedProfile, editing: boolean) {
  const api = useAwsApi();
  const qc = useQueryClient();
  const { activeOrganizationId } = useOrganization();
  const [d, setD] = useState<Draft>({});
  // The version the unsaved entries were typed against: a background reload must not move it forward under them.
  const [seen, setSeen] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState(false);
  const keys = useRef(new Map<string, { sig: string; key: string }>());

  const first = d.first ?? saved.first, last = d.last ?? saved.last, preferred = d.preferred ?? saved.preferred;
  const email = d.email ?? saved.email;
  const hireDate = d.hireDate ?? saved.hireDate, reason = d.reason ?? "";
  const hireType = d.hireType ?? saved.hireType, mode = d.mode ?? saved.mode;
  const zip = d.zip ?? saved.zip;
  const suggestion = useQuery({
    queryKey: ["matching-city-suggestion", activeOrganizationId, zip],
    enabled: editing && !!activeOrganizationId && /^\d{5}$/.test(zip) && zip !== saved.zip && d.city === undefined,
    queryFn: () => api.get<{ city: string | null; candidates?: string[] }>("/v1/location-data", { organizationId: activeOrganizationId, suggestZip: zip }),
    retry: false,
  });
  const city = d.city ?? (zip === saved.zip ? saved.city : suggestion.data?.city ?? "");
  const primary = saved.officeIds?.[0] ?? null;
  const secondary = merge(saved.officeIds?.slice(1) ?? [], d.officesAdded, d.officesRemoved).filter((id) => id !== primary);
  const counties = merge(saved.counties ?? [], d.countiesAdded, d.countiesRemoved);
  const radius = d.radius ?? (saved.travel?.radiusMiles == null ? "" : String(saved.travel.radiusMiles));
  const coverage = (d.coverage ?? saved.travel?.coverage ?? "approved_areas") as TravelCoverage;

  const base = `/v1/caregivers/${encodeURIComponent(caregiverRecordId)}`;
  const org = { organizationId: activeOrganizationId };
  const changes: Change[] = [];
  if (first.trim() !== saved.first || last.trim() !== saved.last || preferred.trim() !== saved.preferred) changes.push({
    label: "Name", path: `${base}/details`, keyed: true, done: ["first", "last", "preferred"],
    body: { ...org, firstName: first.trim(), lastName: last.trim(), preferredName: preferred.trim() || null, ...(seen ?? saved.updatedAt ? { expectedUpdatedAt: seen ?? saved.updatedAt } : {}) },
    invalid: !first.trim() || !last.trim() ? "Enter the caregiver's first and last name." : null,
  });
  if (email.trim().toLowerCase() !== saved.email.toLowerCase()) changes.push({
    label: "Contact email", path: `${base}/contact`, keyed: true, done: ["email"], body: { ...org, email: email.trim(), expectedEmail: saved.email || null },
    invalid: !email.trim() ? "To remove the contact email, use Clear contact email." : !EMAIL.test(email.trim()) ? "Enter a valid email address." : null,
  });
  if (hireType !== saved.hireType || mode !== saved.mode) changes.push({
    label: "Hire type and scheduling", path: `${base}/employment`, keyed: true, done: ["hireType", "mode"], body: { ...org, hireType: hireType || null, schedulingMode: mode, expectedHireType: saved.hireType || null, expectedSchedulingMode: saved.mode },
  });
  if (hireDate !== saved.hireDate) changes.push({
    label: "Hire date", path: `${base}/hire-date`, keyed: true, done: ["hireDate", "reason"], body: { ...org, hireDate, reason: reason.trim(), expectedHireDate: saved.hireDate || null },
    invalid: !hireDate ? "Choose the hire date." : reason.trim().length < 3 ? "Give a reason for the hire date." : null,
  });
  if (saved.officeIds && primary && !same(secondary, saved.officeIds.slice(1))) changes.push({
    label: "Additional offices", path: `${base}/offices`, done: ["officesAdded", "officesRemoved"], body: { ...org, primaryOfficeId: primary, secondaryOfficeIds: secondary, expectedOfficeIds: saved.officeIds },
  });
  if (zip !== saved.zip || city.trim() !== saved.city) changes.push({
    label: "Home location", path: `${base}/zip`, done: ["zip", "city"], body: { ...org, zip, city: city.trim() || null, expectedZip: saved.zip || null, expectedCity: saved.city || null },
    invalid: !/^\d{5}$/.test(zip) ? "Enter a 5-digit ZIP code." : null,
  });
  if (saved.counties && !same(counties, saved.counties)) changes.push({
    label: "Preferred counties", path: `${base}/service-counties`, done: ["countiesAdded", "countiesRemoved"], body: { ...org, counties, expectedCounties: saved.counties },
  });
  if (saved.travel) {
    const radiusMiles = radius.trim() === "" ? null : Number(radius);
    const nextCoverage = coverage === "approved_areas" && saved.travel.coverage === null ? null : coverage;
    if (radiusMiles !== saved.travel.radiusMiles || nextCoverage !== saved.travel.coverage) changes.push({
      label: "Travel preference", path: `${base}/travel-preference`, done: ["radius", "coverage"], body: { ...org, radiusMiles, coverage: nextCoverage, expectedRadiusMiles: saved.travel.radiusMiles, expectedCoverage: saved.travel.coverage },
      invalid: radiusMiles !== null && !(Number.isInteger(radiusMiles) && radiusMiles >= 0 && radiusMiles <= 200) ? "Enter a travel radius from 0 to 200 miles." : null,
    });
  }
  const dirty = editing && changes.length > 0;
  useUnsavedChanges(dirty);

  const set = (patch: Draft) => { setSeen((v) => v ?? saved.updatedAt ?? null); setD((o) => ({ ...o, ...patch })); setError(null); setDone(false); };
  const reset = () => { setD({}); setSeen(null); setError(null); setDone(false); };

  /** Resolves true only when every changed part was saved. */
  async function save(): Promise<boolean> {
    if (busy || !dirty || suggestion.isFetching) return false;
    const invalid = changes.flatMap((c) => (c.invalid ? [c.invalid] : []));
    if (invalid.length) { setError(`Nothing was saved. ${invalid.join(" ")}`); return false; }
    setBusy(true); setError(null); setDone(false);
    const ok: Change[] = [], failed: { change: Change; cause: unknown }[] = [];
    for (const change of changes) {
      // The same key for the same entry, so a retry after a lost answer is not applied twice.
      const sig = JSON.stringify(change.body);
      let held = keys.current.get(change.path);
      if (!held || held.sig !== sig) keys.current.set(change.path, (held = { sig, key: newIdempotencyKey() }));
      try {
        if (change.keyed) await api.post(change.path, change.body, { idempotencyKey: held.key });
        else await api.post(change.path, change.body);
        keys.current.delete(change.path);
        ok.push(change);
      } catch (cause) { failed.push({ change, cause }); }
    }
    if (ok.length) await Promise.all(KEYS.map((k) => qc.invalidateQueries({ queryKey: [k] })));
    // Saved entries are dropped only after the server's record has been read again; what did not save stays.
    setD((o) => { const next = { ...o }; for (const c of ok) for (const k of c.done) delete next[k]; return next; });
    setBusy(false);
    if (!failed.length) { setSeen(null); setDone(true); return true; }
    const reasons = failed.map(({ change, cause }) => `${change.label}: ${saveFailed(cause).replace(UNABLE_TO_SAVE, "").trim() || "no reason was given."}`).join(" ");
    setError(ok.length
      ? `${list(ok.map((c) => c.label))} saved. ${list(failed.map((f) => f.change.label))} not saved. Your unsaved entries are still here. ${reasons}`
      : `${UNABLE_TO_SAVE} ${reasons}`);
    return false;
  }

  return {
    first, last, preferred, email, hireDate, reason, hireType, mode, zip, city, secondary, counties, radius, coverage, draft: d,
    cities: suggestion.data?.candidates ?? [], cityLookup: suggestion.isFetching ? "Looking up the city…" : suggestion.isError ? "City lookup is unavailable. Enter the city manually." : null,
    lookingUp: suggestion.isFetching, dirty, busy, error, done, set, reset, save,
  };
}
