import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useRef } from "react";
import { newIdempotencyKey } from "@/lib/sv-backend";
import { useOrganization } from "@/providers/organization-provider";
import { useAwsApi } from "./aws-workspace";

/** What the server returns for the Concurrent Care screen (0161). A part the person has no permission for is null: the screen simply does not show it. */
export interface CcApproval {
  id: string; client_id: string; client_code: string; service_id: string; service_name: string; kind: "standing" | "single" | "urgent";
  status: "active" | "deactivated" | "pending_retro" | "retro_approved" | "retro_rejected"; reason_label: string; reason_detail: string | null;
  effective_from: string; review_by: string; max_overlap_minutes: number; billing_class: "pending_review" | "nonbillable" | "payer_authorized";
  payer_evidence_type: string | null; payer_reference: string | null; payer_verified_at: string | null; urgent_what: string | null; urgent_why_no_advance: string | null;
  requested_at: string; review_due_at: string | null; decided_at: string | null; decision_note: string | null; overdue: boolean; expired: boolean;
}
export interface CcReason { id: string; label: string; requires_detail: boolean; is_standard: boolean; active: boolean; supersedes_id: string | null }
export interface CcAttention { item: "urgent_waiting" | "approval_expired" | "approval_ending" | "approval_needed"; approval_id: string | null; shift_id: string | null; client_id: string; service_id: string; due_at: string | null; overdue: boolean; detail: string }
export interface CcOverview {
  permissions: { approve: boolean; reasons: boolean; configure: boolean; billing: boolean; record_urgent: boolean };
  review_hours: number | null;
  reasons: CcReason[] | null;
  services: Array<{ id: string; name: string; allows_concurrent_care: boolean; legacy_until: string | null }> | null;
  approvals: CcApproval[] | null;
  clients: Array<{ id: string; code: string }> | null;
  attention?: CcAttention[];
}

export const BILLING_LABEL: Record<CcApproval["billing_class"], string> = {
  pending_review: "Pending Billing Review",
  nonbillable: "Additional caregiver time is nonbillable",
  payer_authorized: "Payer-authorized concurrent billing",
};
export const STATUS_LABEL: Record<CcApproval["status"], string> = {
  active: "Active", deactivated: "Deactivated", pending_retro: "Urgent: waiting for review", retro_approved: "Urgent: approved", retro_rejected: "Urgent: not approved",
};
export const ATTENTION_LABEL: Record<CcAttention["item"], string> = {
  urgent_waiting: "Urgent overlap waiting for a decision", approval_expired: "Standing approval has ended", approval_ending: "Standing approval ends soon", approval_needed: "Overlapping care needs an approval",
};

export function useConcurrentCare(enabled: boolean) {
  const api = useAwsApi();
  const { activeOrganizationId } = useOrganization();
  return useQuery({
    queryKey: ["concurrent-care", activeOrganizationId],
    queryFn: async () => (await api.get<{ overview: CcOverview }>("/v1/concurrent-care", { organizationId: activeOrganizationId })).overview,
    enabled: enabled && !!activeOrganizationId, retry: false,
  });
}

/** One command per call; a retry of the SAME submission reuses its key (no double save), a new submission gets a new one. */
export function useCcCommand() {
  const api = useAwsApi();
  const queryClient = useQueryClient();
  const { activeOrganizationId } = useOrganization();
  const key = useRef(newIdempotencyKey());
  return async (body: Record<string, unknown>) => {
    const res = await api.post<Record<string, unknown>>("/v1/concurrent-care/commands", { organizationId: activeOrganizationId, ...body }, { idempotencyKey: key.current });
    key.current = newIdempotencyKey();
    await queryClient.invalidateQueries({ queryKey: ["concurrent-care"] });
    await queryClient.invalidateQueries({ queryKey: ["concurrent-care-hours"] });
    return res;
  };
}

export function useConcurrentCareHours(month: string, enabled: boolean) {
  const api = useAwsApi();
  const { activeOrganizationId } = useOrganization();
  return useQuery({
    queryKey: ["concurrent-care-hours", activeOrganizationId, month],
    queryFn: async () => (await api.get<{ rows: Array<{ billing_class: CcApproval["billing_class"]; additional_shifts: number; scheduled_minutes: number; live_reserved_minutes: number; released_reservation_minutes: number; worked_minutes: number; held_from_authorization_minutes: number }> }>("/v1/concurrent-care/hours", { organizationId: activeOrganizationId, monthStart: month })).rows,
    enabled: enabled && !!activeOrganizationId, retry: false,
  });
}
