// Assignment change requests (0183): a caregiver asks the office for a change; the office decides. A request changes nothing by itself.
import { useQuery } from "@tanstack/react-query";
import type { AwsApiClient } from "@/lib/aws-api";

export const REQUEST_KINDS = ["remove_client", "reassignment", "additional_client", "temporary_change", "compatibility_concern", "safety_concern", "other"] as const;
export type RequestKind = (typeof REQUEST_KINDS)[number];
export type RequestStatus = "pending" | "under_review" | "approved" | "declined" | "completed";
export interface ChangeRequest {
  requestId: string; kind: RequestKind; status: RequestStatus; urgent: boolean;
  clientId: string | null; clientCode: string | null; clientName: string | null; duplicateName?: boolean;
  requestedEffectiveDate: string | null; reason: string; createdAt: string;
  clarificationQuestion: string | null; clarificationReply: string | null; decisionNote: string | null; decidedEffectiveDate: string | null; decidedAt: string | null;
  /** Office only. */
  caregiverRecordId?: string; caregiverCode?: string; caregiverName?: string; caregiverDuplicateName?: boolean; confidentialComments?: string | null;
  replacementCaregiverRecordId?: string | null; replacementCaregiverName?: string | null; futureShifts?: number;
}
export interface ChangeRequestList { available: boolean; office: boolean; requests: ChangeRequest[] }
export const CHANGE_REQUESTS_KEY = "assignment-change-requests";
/** Office wording. The caregiver's wording is in the i18n catalogue (English and Spanish). */
export const KIND_LABEL: Record<RequestKind, string> = {
  remove_client: "Remove assigned client", reassignment: "Reassignment", additional_client: "Additional client", temporary_change: "Temporary assignment change",
  compatibility_concern: "Compatibility concern", safety_concern: "Safety concern", other: "Other",
};
export const STATUS_LABEL: Record<RequestStatus, string> = { pending: "Pending", under_review: "Under review", approved: "Approved", declined: "Declined", completed: "Completed" };
/** Kinds that need no client: the office chooses one, or the request is not about a client. */
export const needsClient = (k: RequestKind | "") => k !== "" && k !== "additional_client" && k !== "other";

export function useChangeRequests(api: AwsApiClient | null, organizationId: string | null | undefined, enabled = true) {
  return useQuery({
    queryKey: [CHANGE_REQUESTS_KEY, organizationId],
    enabled: !!api && !!organizationId && enabled,
    retry: false,
    queryFn: () => api!.get<ChangeRequestList>("/v1/assignment-change-requests", { organizationId: organizationId! }),
  });
}
