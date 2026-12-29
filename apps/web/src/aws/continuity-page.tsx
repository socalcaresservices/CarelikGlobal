import { useQueryClient } from "@tanstack/react-query";
import { useRef, useState, type ReactNode } from "react";
import { Link } from "react-router-dom";
import { Button, Card } from "@carelik/ui";
import { newIdempotencyKey } from "@/lib/sv-backend";
import { useOrganization } from "@/providers/organization-provider";
import { useAwsApi } from "./aws-workspace";
import { buildContinuityHtml, continuityFileName, continuityState, outageNumber, useContinuityStatus, type ContinuityPack } from "./continuity-pack";
import { formatDateTime } from "@/lib/service-verification";
import { InfoTip } from "./ui/info-tip";


/**
 * Continuity pack (0027): the agency's own recent copy of what it needs to keep
 * working while Ogevia is unavailable. The server decides the agency and the
 * permission (continuity.export); this screen builds a single offline HTML file
 * from the server's answer. The file name carries no client or caregiver names.
 */
export function ContinuityStatusCard() {
  const { hasPermission } = useOrganization();
  const status = useContinuityStatus();
  if (!hasPermission("continuity.export") || status.isLoading) return null;
  const s = continuityState(status.data);
  // Home's "Outage readiness" notice: one line (heading, status, link). Amber, with a symbol and words (not colour alone), when the pack is stale.
  return (
    <section aria-labelledby="outage-readiness-heading" className={`flex flex-wrap items-center justify-between gap-x-4 gap-y-0 rounded-og border px-3 py-1 ${s.stale ? "border-2 border-orange-500 bg-og-alert" : "border-og-line bg-og-card"}`}>
      <div className="min-w-0 py-1 text-sm">
        <div className="flex items-center gap-1.5"><h3 id="outage-readiness-heading" className="inline font-semibold text-og-ink">Outage readiness</h3><InfoTip label="About Outage readiness">Outage numbers issued and entered, and what is still missing.</InfoTip></div>
        <span className={s.stale ? "font-semibold text-amber-900" : "text-og-sub"}> · {s.stale ? <span aria-hidden="true">▲ </span> : null}{s.text}.</span>
      </div>
      <Link to="/outage-backup" className="inline-flex min-h-[44px] items-center text-sm font-semibold text-og-link underline md:min-h-[32px]">Outage backup</Link>
    </section>
  );
}

export function ContinuityPage() {
  const api = useAwsApi();
  const qc = useQueryClient();
  const { activeOrganizationId, hasPermission } = useOrganization();
  const status = useContinuityStatus();
  const key = useRef(newIdempotencyKey());
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);

  if (!hasPermission("continuity.export")) {
    return <Card className="p-3"><p className="text-sm">Only an Administrator or a manager can download the outage backup.</p></Card>;
  }
  const s = continuityState(status.data);

  async function download() {
    setBusy(true); setError(null); setDone(null);
    try {
      const r = await api.post<{ pack: ContinuityPack }>("/v1/continuity/pack", { organizationId: activeOrganizationId }, { idempotencyKey: key.current });
      const blob = new Blob([buildContinuityHtml(r.pack)], { type: "text/html" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url; a.download = continuityFileName(r.pack); a.click();
      setTimeout(() => URL.revokeObjectURL(url), 10_000);
      key.current = newIdempotencyKey();
      setDone(`Downloaded: data as of ${formatDateTime(r.pack.data_as_of)}; outage numbers ${outageNumber(r.pack.outage_numbers.first)} to ${outageNumber(r.pack.outage_numbers.last)}.`);
      await qc.invalidateQueries({ queryKey: ["aws-continuity-status"] });
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "The download did not complete. Try again; the same outage numbers are kept.");
    } finally {
      setBusy(false);
    }
  }

  const pill = status.isError ? "Unknown" : !status.data?.lastDownloadedAt ? "No backup yet" : s.stale ? "Backup is old" : "Up to date";
  const line = status.isError ? "Status could not be loaded."
    : status.isLoading ? "Checking the last download."
    : !status.data?.lastDownloadedAt ? "No one has downloaded a backup." : `${s.text}.`;
  const warn = status.isError || s.stale;

  return (
    <div className="space-y-3.5">
      <div className="flex items-center gap-1.5"><h1 className="text-[22px] font-bold leading-tight">Outage backup</h1><InfoTip label="About Outage backup">What staff use to keep working if Ogevia is down.</InfoTip></div>
      <Card className="flex flex-wrap items-center gap-x-3 gap-y-2 px-[18px] py-4">
        {status.isLoading ? null : (
          <span className={`whitespace-nowrap rounded-full px-2.5 py-0.5 text-xs font-semibold ${warn ? "bg-amber-100 text-amber-900" : "bg-emerald-100 text-emerald-900"}`}>
            {warn ? <span aria-hidden="true">! </span> : null}{pill}
          </span>
        )}
        <p className="min-w-0 flex-[1_1_260px] text-sm">{line}</p>
        <InfoTip label="What is in the file">The next 14 days of shifts, this month’s authorized and remaining hours, active clients, the Care Team and outage records. It opens in any browser without Ogevia.</InfoTip>
        <Button className="min-h-11 w-full sm:min-h-[38px] sm:w-auto" disabled={busy} onClick={() => void download()}>
          {busy ? "Preparing…" : "Download backup"}
        </Button>
        {done ? <p role="status" className="w-full text-sm text-emerald-800">{done}</p> : null}
        {error ? <p role="alert" className="w-full text-sm text-red-700">{error}</p> : null}
      </Card>
      <Card className="grid grid-cols-1 lg:grid-cols-3">
        <Step when="Every day" title="Download a new backup" detail="Delete the old one. Keep it only on encrypted storage your agency approves, for authorized staff." />
        <Step when="Ogevia is down" title="Write each visit on an outage record" detail="Use the next unused number." />
        <Step when="Ogevia is back" title="Enter each record once" detail="Ogevia refuses a number that was already used.">
          {hasPermission("visits.manage") ? <Link to="/outage-visits" className="inline-flex min-h-11 items-center text-sm font-semibold text-og-link underline underline-offset-4 md:min-h-8">Enter outage visits</Link> : null}
        </Step>
      </Card>
    </div>
  );
}

function Step({ when, title, detail, children }: { when: string; title: string; detail: string; children?: ReactNode }) {
  return (
    <div className="min-w-0 border-t border-og-line p-3.5 first:border-t-0 lg:border-l lg:border-t-0 lg:px-[18px] lg:py-4 lg:first:border-l-0">
      <h2 className="mb-1.5 text-[13px] font-bold text-og-link">{when}</h2>
      <div className="flex items-center gap-1.5 text-sm font-semibold"><span>{title}</span><InfoTip label={title}>{detail}</InfoTip></div>
      {children}
    </div>
  );
}
