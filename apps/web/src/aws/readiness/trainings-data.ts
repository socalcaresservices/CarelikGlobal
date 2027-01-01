import { useQuery } from "@tanstack/react-query";
import { useOrganization } from "@/providers/organization-provider";
import { useAwsApi } from "../aws-workspace";

/** The training every agency starts with. It is the one the work-approval check reads, so it stays required and in use. */
export const BASE_TRAINING = "training";

export type OnboardingItem = {
  key: string; label: string; category: string; required: boolean; state: "outstanding" | "done" | "waived" | "expired";
  detail: string | null; completedOn: string | null; expiresOn: string | null; note: string | null; expiringSoon: boolean;
};
export type Requirement = { requirementKey: string; label: string; category: string; hireType: string | null; required: boolean; validityMonths: number | null; isActive: boolean };

/** A caregiver's onboarding items. Only the training ones are shown here; documents and clearances keep their own rows. */
export function useCaregiverTrainings(caregiverRecordId: string, enabled: boolean) {
  const api = useAwsApi();
  const { activeOrganizationId } = useOrganization();
  return useQuery({
    queryKey: ["caregiver-onboarding", activeOrganizationId, caregiverRecordId],
    queryFn: async () => ((await api.get<{ onboarding: { items: OnboardingItem[] } }>(`/v1/caregivers/${encodeURIComponent(caregiverRecordId)}/onboarding`, { organizationId: activeOrganizationId })).onboarding.items ?? []).filter((i) => i.category === "training"),
    enabled: !!activeOrganizationId && enabled, retry: false, staleTime: 15_000,
  });
}

/** A key the server accepts (lower-case letters, digits, underscores; 2 to 41 characters), made from the name and unique in the list. */
export function trainingKey(label: string, taken: string[]) {
  const slug = label.toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_+|_+$/g, "").slice(0, 28);
  const base = `training_${slug || "item"}`;
  let key = base;
  for (let n = 2; taken.includes(key); n += 1) key = `${base}_${n}`;
  return key;
}
