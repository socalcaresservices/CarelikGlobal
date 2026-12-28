// 0172 (behind the officeProfile release switch): travel preference, main office, services per office, service color positions and CPR/TB receipt details.
// Where the switch is off the routes do not exist: every hook then reports no data and the screens keep what they showed before.
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useContext } from "react";
import { useOrganization } from "@/providers/organization-provider";
import { AwsApiContext } from "./aws-workspace";

export interface OfficeProfile {
  defaultTravelRadiusMiles: number;
  mainOfficeId: string | null;
  services: Array<{ serviceId: string; colorIndex: number; officeIds: string[] }>;
}
export type TravelCoverage = "approved_areas" | "preferred_counties";
export const COVERAGE_LABEL: Record<TravelCoverage, string> = { approved_areas: "Within approved areas", preferred_counties: "Preferred counties only" };
export interface TravelPreference { radiusMiles: number | null; coverage: TravelCoverage | null; agencyDefaultRadiusMiles: number }
export interface Receipt { requirement: "cpr" | "tb"; received_at: string; received_by_name: string }

function useRead<T>(key: string, path: string, pick: (r: Record<string, unknown>) => T, enabled: boolean): T | null {
  const api = useContext(AwsApiContext);
  const { activeOrganizationId } = useOrganization();
  const q = useQuery({
    queryKey: [key, activeOrganizationId, path],
    queryFn: async () => pick(await api!.get<Record<string, unknown>>(path, { organizationId: activeOrganizationId })) ?? null,
    enabled: enabled && !!api && !!activeOrganizationId,
    retry: false,
    staleTime: 30_000,
  });
  return q.data ?? null;
}

export function useOfficeProfile(enabled = true): OfficeProfile | null {
  const p = useRead("office-profile", "/v1/office-profile", (r) => r.profile as OfficeProfile, enabled);
  return p && Array.isArray(p.services) ? p : null;
}
export function useTravelPreference(caregiverRecordId: string, enabled = true): TravelPreference | null {
  const p = useRead("travel-preference", `/v1/caregivers/${caregiverRecordId}/travel-preference`, (r) => r.preference as TravelPreference, enabled);
  return p && typeof p.agencyDefaultRadiusMiles === "number" ? p : null;
}
export function useReceipts(caregiverRecordId: string, enabled: boolean): readonly Receipt[] {
  const r = useRead("cpr-tb-receipts", `/v1/caregivers/${caregiverRecordId}/cpr-tb/receipts`, (x) => x.receipts as Receipt[], enabled);
  return Array.isArray(r) ? r : [];
}
export function useRefreshOfficeProfile() {
  const qc = useQueryClient();
  return async () => { for (const k of ["office-profile", "travel-preference"]) await qc.invalidateQueries({ queryKey: [k] }); };
}
