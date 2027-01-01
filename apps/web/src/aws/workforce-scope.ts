// ONE scope for the Workforce tab: the People cards, the unfilled shifts and the caregiver table all read it (address: ?county= and ?cgoffice=).
// County: clients by service county; caregivers by ANY county they serve. Caregiver office: ANY office the caregiver is associated with (existing office assignments).
// A caregiver with two offices appears under each, so office totals can overlap and must NOT be added; "All offices" counts each caregiver once.
// An office association does not prove the caregiver is assigned to any client or shift. A caregiver's weekly workload is agency-wide, never per office.
import { useHeaderOfficeOnly } from "./office-access-data";
import { useSearchParams } from "react-router-dom";
import { countyMatches, officeMatches, useOffices, usePeopleFacets } from "./offices-data";

export function useWorkforceScope() {
  const [params, setParams] = useSearchParams();
  const county = params.get("county") ?? "";
  const headerOnly = useHeaderOfficeOnly();
  const office = headerOnly ? "" : params.get("cgoffice") ?? "";
  const facets = usePeopleFacets(true);
  const { offices, available: officesOn } = useOffices(true);
  const set = (key: "county" | "cgoffice", v: string) => { const n = new URLSearchParams(params); if (v) n.set(key, v); else n.delete(key); setParams(n, { replace: true }); };
  // A chosen filter whose data is not available must BLOCK the figures, never fall back to unfiltered ones.
  const countyBlocked = !!county && !facets.ready;
  const officeBlocked = !!office && !(facets.ready && officesOn);
  const blocked = countyBlocked || officeBlocked;
  const reason = blocked ? `The ${[countyBlocked && "county", officeBlocked && "office"].filter(Boolean).join(" and ")} filter could not be calculated because that data is not available right now. Nothing is shown unfiltered.` : null;
  const caregiverIn = (id: string) => countyMatches(county, facets.caregiverCounties.get(id)) && officeMatches(office, facets.caregiverOffices.get(id));
  const clientIn = (id: string) => countyMatches(county, facets.clientCounty.get(id));
  const officeName = offices.find((o) => o.officeId === office)?.name;
  const scopeLine = [county ? (county === "none" ? "No county set" : `${county} County`) : "All counties", office ? (office === "none" ? "Caregivers with no office" : `Caregiver office: ${officeName ?? "selected"}`) : "All offices (each caregiver counted once)"].join(" · ");
  return { headerOnly, county, office, setCounty: (v: string) => set("county", v), setOffice: (v: string) => set("cgoffice", v), facets, offices, officesOn, blocked, countyBlocked, officeBlocked, reason, caregiverIn, clientIn, scopeLine };
}
