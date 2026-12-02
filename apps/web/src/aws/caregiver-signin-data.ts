import { useQuery } from "@tanstack/react-query";
import { ApiRequestError } from "@/lib/aws-api";
import { useOrganization } from "@/providers/organization-provider";
import { useAwsApi } from "./aws-workspace";

/** 0134: whether mail to an address bounced permanently or was reported as spam. Never the address itself. Absent when the server does not report it. */
export interface EmailAddressStatus { suppressed: boolean; reason: "hard_bounce" | "complaint" | null }
export interface EmailStatus { contactEmail: EmailAddressStatus; signinEmail: EmailAddressStatus }
export interface SigninSummary {
  emailStatus?: EmailStatus | null;
  contactEmail: string | null;
  signinEmail: string | null;
  signinState: "none" | "pending" | "active" | "removed";
  firstSignedInAt: string | null;
  alertDestination: "contact" | "signin" | "none";
  pendingChangeEmail: string | null;
  pendingChangeExpiresAt: string | null;
}
export type SummaryState = { status: "loading" } | { status: "unavailable" } | { status: "error"; message: string } | { status: "ready"; summary: SigninSummary };

const KEYS = ["aws-signin-summary", "aws-staff", "aws-caregivers", "caregiver-readiness", "aws-accounts"];
export const SIGNIN_KEYS = KEYS;
export const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const message = (cause: unknown, fallback: string) => (cause instanceof Error ? cause.message : fallback);

export function useSigninSummary(caregiverRecordId: string, enabled: boolean): SummaryState {
  const api = useAwsApi();
  const { activeOrganizationId } = useOrganization();
  const q = useQuery({
    queryKey: ["aws-signin-summary", activeOrganizationId, caregiverRecordId],
    queryFn: () => api.get<{ summary: SigninSummary; emailStatus?: EmailStatus | null }>(`/v1/caregivers/${encodeURIComponent(caregiverRecordId)}/signin-summary`, { organizationId: activeOrganizationId }),
    enabled: enabled && !!activeOrganizationId,
    retry: false,
  });
  if (!enabled) return { status: "unavailable" };
  if (q.isError) return q.error instanceof ApiRequestError && q.error.code === "not_available" ? { status: "unavailable" } : { status: "error", message: message(q.error, "The saved contact could not be loaded.") };
  if (!q.data) return { status: "loading" };
  return { status: "ready", summary: { ...q.data.summary, emailStatus: q.data.emailStatus ?? null } };
}

/** Where shift alerts will go, in plain words. Mirrors the server rule: contact email first, then the sign-in email. */
export function alertWords(s: Pick<SigninSummary, "contactEmail" | "signinEmail" | "alertDestination">): string {
  if (s.alertDestination === "contact") return `Shift alerts and cancellations are emailed to ${s.contactEmail}.`;
  if (s.alertDestination === "signin") return `No contact email is saved, so shift alerts and cancellations are emailed to the sign-in address (${s.signinEmail}).`;
  return "No contact email and no sign-in address are saved, so Ogevia cannot email shift alerts. They still appear in the app once the caregiver signs in.";
}

