// Visits & EVV: ONE workspace over the screens the agency already had (Visits to review, Visit records and the Visit verification reports). The four tabs only link to
// those screens; the review engine, the permissions and the server rules are untouched. Every old address still opens (bookmarks keep working).
import { Link } from "react-router-dom";
import { useOrganization } from "@/providers/organization-provider";
import { useHomeLabelsAvailable } from "./home-labels-data";

import { type VisitsEvvTab } from "./visits-evv-model";
import { HelpLine } from "./ui/help-line";
const REPORTS = "/service-verification/reports";

export function VisitsEvvTabs({ active, verificationOn, needsActionCount }: { active: VisitsEvvTab | null; verificationOn: boolean; needsActionCount?: number | null }) {
  const tabs: Array<{ key: VisitsEvvTab; label: string; to: string; show: boolean }> = [
    { key: "needs-action", label: needsActionCount ? `Needs action (${needsActionCount})` : "Needs action", to: `${REPORTS}?view=exceptions`, show: true },
    { key: "records", label: "Visit records", to: `${REPORTS}?view=visits`, show: true },
    { key: "signatures", label: "Signatures", to: "/verification?report=unsigned_checkouts", show: verificationOn },
    { key: "corrections", label: "Corrections & audit", to: "/verification?report=corrections_audit", show: verificationOn },
  ];
  return (
    <nav aria-label="Visits and EVV" className="space-y-2 print:hidden" data-testid="visits-evv-tabs">
      <div className="flex flex-wrap gap-2">
        {tabs.filter((t) => t.show).map((t) => (
          <Link key={t.key} to={t.to} aria-current={t.key === active ? "page" : undefined}
            className={`inline-flex min-h-11 items-center rounded-full border px-3 text-sm font-semibold ${t.key === active ? "border-slate-900 bg-slate-900 text-white" : "border-slate-300 bg-white text-slate-900"}`}>{t.label}</Link>
        ))}
      </div>
      {active === "records" && verificationOn ? (
        <p className="text-xs text-slate-600">
          <Link to={`${REPORTS}?view=visits`} className="underline">Visit list</Link> · <Link to="/verification?report=time_signature_register" className="underline">Time and signature register</Link> · <Link to="/verification?report=billing_review" className="underline">Payroll and billing review report</Link>
        </p>
      ) : null}
      {active === "needs-action" ? <HelpLine>Starting a review only marks that someone is looking. A visit is corrected when times are recorded, no service is documented, or the exception is resolved.</HelpLine> : null}
    </nav>
  );
}

/** The bar for pages that do not know whether the verification reports are on (the Visits screens): the Signatures and Corrections tabs appear only where they work. */
export function VisitsEvvBar({ active }: { active: VisitsEvvTab }) {
  const { hasPermission } = useOrganization();
  const { available } = useHomeLabelsAvailable(hasPermission("visits.read"));
  return <VisitsEvvTabs active={active} verificationOn={available} />;
}
