import { useState } from "react";
import { useOrganization } from "@/providers/organization-provider";
import { actionError, rangeLabel, type HoursRange } from "./format";
import { formatDateOnly } from "@/lib/service-verification";
import { clockRange } from "../schedule-words";
import { cardClass, linkButton } from "../profile-ui";
import { useCgT } from "../cg-shell-i18n";
import { AvailabilityRequestForm } from "./availability-section";
import { useAvailability } from "./queries";
import { AvailabilityReview } from "./availability-review";
import { CaregiverDocuments } from "./documents-readiness";
import { CaregiverServices } from "./service-approvals";
import { MyExperience } from "./my-experience";
import { InfoTip } from "../ui/info-tip";

const DAY_FROM = 6, DAY_TO = 22;   // the bars span 6 AM to 10 PM; the hours are always written beside them
const hourOf = (t: string) => Number(t.slice(0, 2)) + Number(t.slice(3, 5)) / 60;
const share = (h: number) => (Math.min(Math.max(h, DAY_FROM), DAY_TO) - DAY_FROM) / (DAY_TO - DAY_FROM);

/** The approved week, Monday first, as a bar and the written hours for each day (mockup C5). */
function WeekBars({ weekly }: { weekly: HoursRange[] }) {
  const { t } = useCgT();
  return (
    <dl className="space-y-[13px]">
      {[1, 2, 3, 4, 5, 6, 0].map((day) => {
        const ranges = weekly.filter((w) => w.weekday === day).sort((a, b) => a.start_local.localeCompare(b.start_local));
        return (
          <div key={day} className="grid grid-cols-[2.25rem_minmax(0,1fr)_minmax(5.5rem,auto)] items-center gap-x-3 text-[13px]">
            <dt className="font-semibold">{t(`cg.shell.avail.day.${day}` as "cg.shell.avail.day.0").slice(0, 3)}</dt>
            <dd aria-hidden="true" className="relative h-2.5 overflow-hidden rounded-full bg-slate-200/70">
              {ranges.map((r) => {
                const from = share(hourOf(r.start_local)), end = r.end_local < r.start_local ? DAY_TO : hourOf(r.end_local);
                return <span key={r.start_local} className="absolute inset-y-0 rounded-full bg-og-accent/70" style={{ left: `${from * 100}%`, width: `${Math.max(0, share(end) - from) * 100}%` }} />;
              })}
            </dd>
            <dd className="text-og-sub">{ranges.length ? ranges.map((r) => <span key={r.start_local} className="block">{clockRange(r.start_local, r.end_local)}</span>) : t("cg.shell.avail.notAvailable")}</dd>
          </div>
        );
      })}
    </dl>
  );
}

/**
 * Weekly availability on a caregiver's record (mockup C5): approved hours, then any request waiting. Approved hours stay apart from
 * pending changes; an administrator can review a request or edit directly (a reason is required and the edit is audited).
 */
export function CaregiverReadiness({ caregiverRecordId }: { caregiverRecordId: string }) {
  const { hasPermission } = useOrganization();
  const q = useAvailability(caregiverRecordId);
  const { t } = useCgT();
  const [editing, setEditing] = useState(false);
  if (!hasPermission("availability.read")) return null;
  const state = q.data;
  return (
    <section aria-label="Weekly availability" className={cardClass}>
      <div className="flex min-h-[58px] items-center gap-1.5 border-b border-og-line px-[18px] py-2.5 max-md:px-3.5">
        <h2 className="text-[15px] font-bold">Weekly availability</h2>
        <InfoTip label="About Weekly availability">{`Approved hours${state ? `, in the agency's time (${state.timezone})` : ""}, and any requested change waiting for a decision.`}</InfoTip>
        {hasPermission("availability.review") ? <button type="button" className={`${linkButton} ml-auto`} aria-expanded={editing} aria-label={editing ? "Close availability" : "Edit availability"} onClick={() => setEditing((e) => !e)}>{editing ? "Close" : "Edit"}</button> : null}
      </div>
      <div className="space-y-3 px-[18px] py-4 max-md:px-3.5">
        {q.isLoading ? <p className="text-sm text-slate-500">Loading…</p> : null}
        {q.isError ? <p role="alert" className="text-sm text-red-700">{actionError(q.error, "Availability could not be loaded.")}</p> : null}
        {state ? (
          <>
            <section aria-label="Approved hours" className="space-y-2">
              <h3 className="sr-only">Approved</h3>
              {state.provided ? <WeekBars weekly={state.weekly} /> : <p className="text-sm font-medium text-amber-900">{t("cg.shell.avail.notProvided")}</p>}
              {state.upcomingWeekly.map((u) => (
                <p key={u.requestId} className="text-[13px] text-og-sub">
                  {u.effectiveUntil ? t("cg.shell.avail.approvedChangeTo", { from: formatDateOnly(u.effectiveFrom), to: formatDateOnly(u.effectiveUntil) }) : t("cg.shell.avail.approvedChange", { from: formatDateOnly(u.effectiveFrom) })}
                </p>
              ))}
              {state.exceptions.length ? (
                <ul className="text-[13px] text-og-sub" aria-label={t("cg.shell.avail.specificDates")}>
                  {state.exceptions.map((e) => <li key={e.date}>{formatDateOnly(e.date)}: {e.hours.unavailable ? t("cg.shell.avail.notAvailable") : e.hours.windows.map(rangeLabel).join(", ")}</li>)}
                </ul>
              ) : null}
            </section>
            <section aria-label="Pending changes" className="border-t border-og-line pt-3">
              <h3 className="sr-only">Pending</h3>
              {state.pending.length === 0 ? <p className="text-[13px] text-og-sub">No availability requests waiting</p> : <AvailabilityReview caregiverRecordId={caregiverRecordId} />}
            </section>
            {editing ? <div className="border-t border-og-line pt-3"><div className="flex items-center gap-1.5"><p className="text-sm font-semibold">Edit availability</p><InfoTip label="About editing availability">An administrator edit takes effect immediately and is recorded with your reason.</InfoTip></div><AvailabilityRequestForm state={state} mode="administrator" /></div> : null}
          </>
        ) : null}
      </div>
    </section>
  );
}

/** A caregiver's own profile sections (read-only): Approved services and Documents. Availability has its own page. */
export function MyReadiness() {
  const { hasPermission } = useOrganization();
  return (
    <>
      {hasPermission("caregiver_services.read_own") ? <CaregiverServices own /> : null}
      {hasPermission("documents.manage_own") ? <CaregiverDocuments /> : null}
      <MyExperience />
    </>
  );
}
