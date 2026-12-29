import { useQueryClient } from "@tanstack/react-query";
import { useRef, useState } from "react";
import { Link } from "react-router-dom";
import { Button, Card } from "@carelik/ui";
import { newIdempotencyKey } from "@/lib/sv-backend";
import { useOrganization } from "@/providers/organization-provider";
import { useAwsApi } from "./aws-workspace";
import { buildContinuityHtml, continuityFileName, continuityState, outageNumber, useContinuityStatus, type ContinuityPack } from "./continuity-pack";
import { formatDateTime } from "@/lib/service-verification";
import { Hint } from "./hint";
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
      <Link to="/continuity" className="inline-flex min-h-[44px] items-center text-sm font-semibold text-og-link underline md:min-h-[32px]">Continuity pack</Link>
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
    return <Card className="p-3"><p className="text-sm">Only an Administrator or a manager can download the continuity pack.</p></Card>;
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

  return (
    <div className="space-y-4">
      <div className="flex items-center gap-1.5"><h1 className="text-xl font-semibold">Continuity pack</h1><InfoTip label="About Continuity pack">A downloadable file for working without Ogevia during an outage.</InfoTip></div>
      <Card className={`p-3 ${s.stale ? "border-2 border-orange-500 bg-og-alert" : ""}`}>
        <p className={`text-base ${s.stale ? "font-bold text-amber-900" : ""}`}>{status.isError ? "Status could not be loaded." : `${s.text}.`}</p>
        <Hint label="What is in the file" details="Hours are this month's authorized and remaining hours; clients are the active ones; outage records are the numbered visit records. It shows the exact time its data was taken.">One file with the next 14 days of shifts, hours, clients, the Care Team and outage records. It opens in any browser without Ogevia.</Hint>
        <Button className="mt-3 min-h-11 w-full sm:w-auto" disabled={busy} onClick={() => void download()}>
          {busy ? "Preparing…" : "Download continuity pack"}
        </Button>
        {done ? <p role="status" className="mt-2 text-sm text-emerald-800">{done}</p> : null}
        {error ? <p role="alert" className="mt-2 text-sm text-red-700">{error}</p> : null}
      </Card>
      <Card className="p-3 text-sm text-slate-700">
        <div className="flex items-center gap-1.5"><p className="font-semibold text-slate-900">Your agency must</p><InfoTip label="Rules for the continuity pack">Keep the file on approved encrypted storage, for authorized staff only. Download at least daily; delete the old one. In an outage, use the next unused outage number. Afterwards enter each record once; duplicates are refused.</InfoTip></div>
      </Card>
    </div>
  );
}
