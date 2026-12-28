import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useRef } from "react";
import { newIdempotencyKey } from "@/lib/sv-backend";
import { useOrganization } from "@/providers/organization-provider";
import { useAwsApi } from "./aws-workspace";

/** What the server returns for operational overrides and care continuity (migrations 0162-0164). A part the person has no permission for is null or empty: the screen then does not show it. */
export type OverrideFamily = "schedule" | "hours" | "authorization_shortfall" | "client_requirement" | "concurrent_care" | "worker_documentation";
export type SubjectType = "shift" | "client_service" | "caregiver" | "visit" | "care_request" | "series";

export const FAMILY_LABEL: Record<OverrideFamily, string> = {
  schedule: "Scheduling conflicts", hours: "Work-hour limits", authorization_shortfall: "Authorization shortfall", client_requirement: "Client requirements",
  concurrent_care: "Concurrent care", worker_documentation: "Worker documentation",
};
export const FLAG_LABEL: Record<string, string> = {
  availability: "Caregiver was outside their availability", service_approval: "Service needs an approval", client_requirement: "A client requirement is open",
  caregiver_overlap: "Caregiver has another visit at this time", hours: "Caregiver is over the work-hour limit", previous_visit_unsigned: "Previous visit is not signed yet",
  cpr: "CPR needs attention", tb: "TB needs attention",
};
export const REASON_LABEL: Record<string, string> = {
  authorization_missing: "No authorization is on file for this service", workflow_unavailable: "The normal visit screen was not available", punch_failed: "The start or end did not go through", other: "Another reason",
};
export const REVIEW_LABEL: Record<string, string> = {
  recorded_non_billable: "Recorded as care delivered (not billable)", needs_authorization: "Needs an authorization before anything else", not_care_delivered: "Not care delivered",
};

export interface OoFlag { id: string; visit_id: string; caregiver_record_id: string | null; kind: string; detail: string | null; created_at: string; client_id: string; service_id: string }
export interface OoReport { id: string; caregiver_record_id: string | null; client_id: string; service_id: string; reason_code: string; reason: string | null; notes: string | null; started_at: string; ended_at: string | null; time_source: string; status: string; created_at: string }
export interface OoDecision { id: string; family: OverrideFamily; issue_key: string; subject_type: SubjectType; subject_id: string; reason: string; decided_at: string; effective_until: string | null }
export interface OoUnreserved { shift_id: string; client_id: string; service_id: string; starts_at: string; ends_at: string; caregiver_record_id: string | null }
export interface OoPolicy { applies: boolean; max_daily_minutes: number | null; max_weekly_minutes: number | null; version: number | null; basis: string | null }
export interface OoRule { id: string; requirement: "background" | "cpr" | "tb" | "qualification"; qualification_label: string | null; jurisdiction: string | null; service_id: string | null; enforcement: "required_by_law" | "agency_policy" | "not_required"; regulatory_basis: string }
export interface OoGap { caregiver_record_id: string; requirement: string; gap: "clearance_missing" | "clearance_obtained_documentation_missing"; statement: string }
export interface OoDelegation { family: OverrideFamily; role: string; granted_at: string; reason: string | null }
export interface OperationalOverrides {
  families: OverrideFamily[];
  scheduling: { unreserved_shifts: OoUnreserved[]; decisions: OoDecision[] } | null;
  continuity: { flags: OoFlag[]; reports: OoReport[] } | null;
  workHourPolicy: OoPolicy | null;
  delegations: OoDelegation[];
  requirementRules: OoRule[];
  requirementGaps: OoGap[];
}
export interface CareReport { id: string; client_id: string; service_id: string; reason_code: string; started_at: string; ended_at: string | null; time_source: string; status: string; review_decision: string | null; review_note: string | null }

export function useOperationalOverrides(enabled: boolean) {
  const api = useAwsApi();
  const { activeOrganizationId } = useOrganization();
  return useQuery({
    queryKey: ["operational-overrides", activeOrganizationId],
    queryFn: async () => await api.get<OperationalOverrides>("/v1/operational-overrides", { organizationId: activeOrganizationId }),
    enabled: enabled && !!activeOrganizationId, retry: false,
  });
}

/** One command per call. A retry of the SAME submission reuses its key (no double save); a new submission gets a new one. */
export function useOverrideCommand() {
  const api = useAwsApi();
  const queryClient = useQueryClient();
  const { activeOrganizationId } = useOrganization();
  const key = useRef(newIdempotencyKey());
  return async (body: Record<string, unknown>) => {
    const res = await api.post<Record<string, unknown>>("/v1/operational-overrides/commands", { organizationId: activeOrganizationId, idempotencyKey: key.current, ...body }, { idempotencyKey: key.current });
    key.current = newIdempotencyKey();
    await queryClient.invalidateQueries({ queryKey: ["operational-overrides"] });
    return res;
  };
}

export function useMyCareReports(enabled: boolean) {
  const api = useAwsApi();
  const { activeOrganizationId } = useOrganization();
  return useQuery({
    queryKey: ["care-reports", activeOrganizationId],
    queryFn: async () => (await api.get<{ reports: CareReport[] }>("/v1/care-reports", { organizationId: activeOrganizationId })).reports,
    enabled: enabled && !!activeOrganizationId, retry: false,
  });
}

export function useCareReportCommand() {
  const api = useAwsApi();
  const queryClient = useQueryClient();
  const { activeOrganizationId } = useOrganization();
  const key = useRef(newIdempotencyKey());
  return async (body: Record<string, unknown>) => {
    const res = await api.post<Record<string, unknown>>("/v1/care-reports/commands", { organizationId: activeOrganizationId, idempotencyKey: key.current, ...body }, { idempotencyKey: key.current });
    key.current = newIdempotencyKey();
    await queryClient.invalidateQueries({ queryKey: ["care-reports"] });
    return res;
  };
}
