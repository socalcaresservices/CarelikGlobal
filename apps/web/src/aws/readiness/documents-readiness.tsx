import { useQuery } from "@tanstack/react-query";
import { Link } from "react-router-dom";
import { useOrganization } from "@/providers/organization-provider";
import { formatDateOnly } from "@/lib/service-verification";
import { useAwsApi } from "../aws-workspace";
import { actionError, documentStatusLabel } from "./format";
import { SummarySection } from "../ui/summary-section";
import { useCgT } from "../cg-shell-i18n";

interface Requirement { requirement: "cpr" | "tb"; status: string; validUntil: string | null }

/**
 * Required-document status for one caregiver (CPR and TB). A record counts only when an administrator has verified
 * it and it is still valid under the agency's rule; an upload alone is "Needs review". Separate from approved services.
 */
export function CaregiverDocuments({ caregiverRecordId }: { caregiverRecordId?: string }) {
  const api = useAwsApi();
  const { t, cg } = useCgT();
  const { activeOrganizationId, hasPermission } = useOrganization();
  const q = useQuery({
    queryKey: ["document-readiness", activeOrganizationId, caregiverRecordId ?? "me"],
    queryFn: async () => (await api.get<{ readiness: { requirements: Requirement[] } }>("/v1/document-readiness", { organizationId: activeOrganizationId, caregiverRecordId })).readiness.requirements,
    enabled: !!activeOrganizationId,
  });
  const rows = (q.data ?? []).map((r) => ({ r, s: documentStatusLabel(r.status, r.requirement, t) }));
  const todo = rows.filter((x) => !x.s.ok).length;
  return (
    <SummarySection title={t("cg.docs.title")} help={cg ? t("cg.help.documents") : "Required documents for this caregiver and their status."} helpLabel={`${t("cg.help.about")} ${t("cg.shell.docs.title")}`} defaultOpen={todo > 0}
      status={q.data ? <span className={`rounded-full px-2 py-0.5 text-xs font-semibold ${todo === 0 ? "bg-emerald-100 text-emerald-950" : "bg-amber-100 text-amber-950"}`}>{todo === 0 ? t("cg.docs.allCurrent") : t("cg.docs.toFix", { n: todo })}</span> : undefined}
      summary={q.data ? rows.map((x) => `${x.r.requirement.toUpperCase()}: ${x.s.label}`).join(" · ") : undefined}>
      {q.isLoading ? <p className="text-sm text-slate-500">{t("cg.exp.loading")}</p> : null}
      {q.isError ? <p role="alert" className="text-sm text-red-700">{cg ? t("cg.docs.loadFail") : actionError(q.error, t("cg.docs.loadFail"))}</p> : null}
      <ul className="divide-y divide-slate-100">
        {rows.map(({ r, s }) => (
          <li key={r.requirement} className="flex flex-wrap items-start justify-between gap-2 py-1 text-sm">
            <div>
              <p className="font-medium text-slate-900">{r.requirement.toUpperCase()}</p>
              {s.detail ? <p className="text-slate-700">{s.detail}</p> : null}
              {r.validUntil && s.ok ? <p className="text-slate-700">{t("cg.docs.validThrough", { date: formatDateOnly(r.validUntil) })}</p> : null}
            </div>
            <span className={`rounded-full px-2 py-0.5 text-xs font-semibold ${s.ok ? "bg-emerald-100 text-emerald-950" : s.code === "setup" ? "bg-slate-100 text-slate-900" : "bg-amber-100 text-amber-950"}`}>{s.label}</span>
          </li>
        ))}
      </ul>
      {hasPermission("documents.read") || hasPermission("documents.manage_own") ? (
        <p className="mt-2 text-sm"><Link to="/documents" className="inline-flex min-h-[44px] items-center underline">{t("cg.docs.open")}</Link></p>
      ) : null}
    </SummarySection>
  );
}
