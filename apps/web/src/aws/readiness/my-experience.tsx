import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useRef, useState } from "react";
import { Button, Card } from "@carelik/ui";
import { newIdempotencyKey } from "@/lib/sv-backend";
import { useOrganization } from "@/providers/organization-provider";
import { useAwsApi } from "../aws-workspace";
import { actionError } from "./format";
import { useGuardedMutate } from "./use-guarded";
import { InfoTip } from "../ui/info-tip";
import { useCgT } from "../cg-shell-i18n";

type Tag = { tagId: string; label: string };
type Mine = { tags: { tagId: string; label: string; status: "reported" | "confirmed" | "not_confirmed" }[] };

/**
 * The signed-in caregiver reports their own experience. A report is not a confirmation and earns nothing until an administrator confirms it.
 * Saving REPLACES the reported list, so the form can only be submitted once BOTH the agency's tags and the caregiver's existing experience have
 * loaded successfully; otherwise an empty submission could erase experience that was reported earlier. Edits are kept in their own state,
 * so a failed load, a retry, a refetch or a failed save never discards what the caregiver changed.
 */
export function MyExperience() {
  const { t, cg } = useCgT();
  const err = (cause: unknown, key: "cg.exp.loadFail" | "cg.exp.saveFail") => (cg ? t(key) : actionError(cause, t(key)));
  const api = useAwsApi();
  const qc = useQueryClient();
  const { activeOrganizationId, hasPermission } = useOrganization();
  const allowed = hasPermission("experience.report_own");
  const tags = useQuery({ queryKey: ["experience-tags", activeOrganizationId], queryFn: async () => (await api.get<{ tags: Tag[] }>("/v1/experience-tags", { organizationId: activeOrganizationId })).tags, enabled: !!activeOrganizationId && allowed });
  const mine = useQuery({ queryKey: ["my-experience", activeOrganizationId], queryFn: async () => (await api.get<{ experience: Mine }>("/v1/experience/me", { organizationId: activeOrganizationId })).experience, enabled: !!activeOrganizationId && allowed });
  const [edited, setEdited] = useState<Set<string> | null>(null);
  const [done, setDone] = useState(false);
  const key = useRef(newIdempotencyKey());
  const ready = tags.isSuccess && mine.isSuccess;
  const baseline = new Set((mine.data?.tags ?? []).filter((x) => x.status !== "not_confirmed").map((x) => x.tagId));
  const checked = edited ?? baseline;
  const save = useMutation({
    mutationFn: () => api.post("/v1/experience/me", { organizationId: activeOrganizationId, tagIds: [...checked] }, { idempotencyKey: key.current }),
    onSuccess: async () => {
      setDone(true);
      key.current = newIdempotencyKey();
      await qc.invalidateQueries({ queryKey: ["my-experience"] });
      setEdited(null);
    },
  });
  const send = useGuardedMutate(save);
  if (!allowed) return null;
  const status = new Map((mine.data?.tags ?? []).map((x) => [x.tagId, x.status]));
  const failed = tags.isError || mine.isError;
  const retry = () => { if (tags.isError) void tags.refetch(); if (mine.isError) void mine.refetch(); };
  return (
    <Card role="region" className="space-y-1.5" aria-label={t("cg.exp.title")}>
      <div className="flex items-center gap-1.5">
        <h2 className="text-sm font-semibold text-slate-950">{t("cg.exp.title")}</h2>
        <InfoTip>{t("cg.exp.tip")}</InfoTip>
      </div>
      {!ready && !failed ? <p role="status" className="text-sm text-slate-500">{t("cg.exp.loading")}</p> : null}
      {failed ? (
        <div className="space-y-2">
          <p role="alert" className="text-sm text-red-700">{err(tags.error ?? mine.error, "cg.exp.loadFail")} {t("cg.exp.loadFailNote")}</p>
          <Button type="button" variant="secondary" onClick={retry}>{t("cg.exp.retry")}</Button>
        </div>
      ) : null}
      {tags.data && tags.data.length === 0 ? <p className="text-sm text-slate-600">{t("cg.exp.none")}</p> : null}
      {tags.data && tags.data.length > 0 ? (
        <form className="space-y-2" aria-label={t("cg.exp.form")} onSubmit={(e) => { e.preventDefault(); if (ready && !save.isPending) send(); }}>
          <ul className="space-y-1">
            {tags.data.map((tg) => (
              <li key={tg.tagId}>
                <label className="flex min-h-[44px] items-center gap-2 text-sm text-slate-900">
                  <input type="checkbox" className="h-5 w-5" disabled={!ready || status.get(tg.tagId) === "confirmed"} checked={checked.has(tg.tagId)}
                    onChange={(e) => { setDone(false); key.current = newIdempotencyKey(); const n = new Set(checked); if (e.target.checked) n.add(tg.tagId); else n.delete(tg.tagId); setEdited(n); }} />
                  <span>{tg.label}{status.get(tg.tagId) === "confirmed" ? <span className="text-emerald-900">{t("cg.exp.confirmed")}</span> : status.get(tg.tagId) === "reported" ? <span className="text-slate-600">{t("cg.exp.waiting")}</span> : null}</span>
                </label>
              </li>
            ))}
          </ul>
          {save.isError ? <p role="alert" className="text-sm text-red-700">{err(save.error, "cg.exp.saveFail")} {t("cg.exp.keptNote")}</p> : null}
          {done ? <p role="status" className="text-sm text-emerald-900">{t("cg.exp.saved")}</p> : null}
          <Button type="submit" disabled={!ready || save.isPending}>{save.isPending ? t("cg.exp.saving") : t("cg.exp.save")}</Button>
        </form>
      ) : null}
    </Card>
  );
}
