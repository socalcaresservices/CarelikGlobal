// Coverage Readiness (0128, behind the coverageReadiness release switch). Where the switch is off the route does not exist, so `available` is true only when a real answer came back.
import { useQuery } from "@tanstack/react-query";
import { useContext } from "react";
import { useOrganization } from "@/providers/organization-provider";
import { AwsApiContext } from "./aws-workspace";
import type { ExportColumn } from "./report-export";

export interface CoverageIssue {
  issueId: string; shiftId: string | null; startsAt: string | null; endsAt: string | null; clientId: string | null; clientCode: string | null; clientName?: string | null; duplicateName?: boolean; code: string; severity: "blocking" | "warning";
  detail: Record<string, unknown>; title: string; fix: string; target: "settings" | "client" | "shift" | "caregivers"; firstSeenAt: string; lastSeenAt: string;
}
export interface CoverageSettings { digestEnabled: boolean; digestHour: number; alertsEnabled: boolean; emailEnabled: boolean; windowHours: number }
export interface CoverageSnapshot { issues: CoverageIssue[]; settings: CoverageSettings; summary: { blocking: number; warning: number; shifts: number } }
export interface CoverageReport { reportId: string; reportDate: string; createdAt: string; blockingCount: number; warningCount: number; shiftsAffected: number; rows: Array<{ shiftId: string | null; startsAt: string | null; clientCode: string | null; code: string; severity: string; title: string; fix: string }> }

export function useCoverageReadiness(enabled = true) {
  const api = useContext(AwsApiContext);
  const { activeOrganizationId } = useOrganization();
  const q = useQuery({
    queryKey: ["coverage-readiness", activeOrganizationId],
    queryFn: async () => {
      const r = await api!.get<CoverageSnapshot>("/v1/coverage-readiness", { organizationId: activeOrganizationId });
      if (!r || !Array.isArray(r.issues) || !r.summary || !r.settings) throw new Error("Coverage readiness is not available.");   // anything but a real answer means "not turned on"
      return r;
    },
    enabled: enabled && !!api && !!activeOrganizationId, retry: false, staleTime: 60_000,
  });
  return { available: q.isSuccess, data: q.data ?? null, isLoading: q.isLoading, isError: q.isError, error: q.error, refetch: q.refetch };
}

/** The numbers in the detail, in words. Counts only. */
export function detailWords(i: Pick<CoverageIssue, "code" | "detail">): string {
  const d = i.detail as Record<string, number | string[] | undefined>;
  if (i.code === "address_incomplete") return `Missing: ${(d.missing as string[] | undefined)?.join(" and ") ?? "city or ZIP"}.`;
  if (i.code === "office_required") return `The agency has ${d.activeOffices ?? 0} active office${d.activeOffices === 1 ? "" : "s"} and none is set for this shift.`;
  if (i.code === "no_eligible_caregivers") return `Assigned: ${d.assigned ?? 0}. With an app sign-in: ${d.withAppSignIn ?? 0}. Active or Ready: ${d.workReady ?? 0}. In the office: ${d.inOfficeAudience ?? 0}. Free of conflicts and limits: ${d.passedShiftChecks ?? 0}.`;
  if (i.code === "recipients_opted_out") return `${d.eligible ?? 0} eligible caregiver${d.eligible === 1 ? " has" : "s have"} turned this alert off.`;
  if (i.code === "recipients_without_email") return `${d.withoutEmail ?? 0} of ${d.eligible ?? 0} eligible caregivers have no email on file.`;
  if (i.code === "alerts_off" || i.code === "email_off") return `${d.openShifts ?? 0} open shift${d.openShifts === 1 ? "" : "s"} in the alert window.`;
  return "";
}

export const COVERAGE_COLUMNS: readonly ExportColumn[] = [
  ["Severity", "severity", (v) => (v === "blocking" ? "Alert will not be sent" : "Note")], ["Shift starts", "startsAt", (v) => String(v ?? "").replace("T", " ")], ["Client", "clientCode"],
  ["Problem", "title"], ["What to fix", "fix"],
];
