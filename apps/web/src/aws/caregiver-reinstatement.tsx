// 0181 reinstatement (Owner, 2026-12-31). A caregiver who resigned or was terminated comes back with a signed form on file:
// within 30 days of the last official day, the return-to-work form; after 30 days, a new application, everything on file checked off again and a new hire date.
// The form is an ordinary staff document, so the upload is the shared one from Documents. Every rule is enforced again by the server.
import { useState } from "react";
import { Button } from "@carelik/ui";
import { newIdempotencyKey } from "@/lib/sv-backend";
import { formatDateOnly } from "@/lib/service-verification";
import { useOrganization } from "@/providers/organization-provider";
import { useAwsApi } from "./aws-workspace";
import type { StaffDocument } from "./document-status";
import { UploadForm } from "./documents-page";
import { HelpLine } from "./ui/help-line";
import { saveFailed } from "./unsaved-changes";

import type { Reinstatement } from "./caregiver-reinstatement-data";

/** What is needed, and the upload of the signed form. Sits ABOVE the Reactivate form (the upload is a form of its own). */
export function ReinstatementForm({ caregiverRecordId, r, onUploaded }: { caregiverRecordId: string; r: Reinstatement; onUploaded: () => Promise<void> }) {
  const api = useAwsApi();
  const { activeOrganizationId } = useOrganization();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState<string | null>(null);
  const form = r.formName ?? (r.kind === "return_to_work" ? "Return to work form" : "Employment application");
  const days = `${r.daysSince} day${r.daysSince === 1 ? "" : "s"}`;

  async function start() {
    setError(null); setSaved(null);
    if (r.documentId) return setOpen(true);
    if (!r.documentTypeId) return setError(`The document type "${form}" is missing. Add it in Documents, then come back.`);
    setBusy(true);
    try {
      await api.post("/v1/documents/requests", { organizationId: activeOrganizationId, caregiverRecordId, documentTypeId: r.documentTypeId, dueOn: null }, { idempotencyKey: newIdempotencyKey() });
      await onUploaded();   // the detail now carries the document to upload to
      setOpen(true);
    } catch (cause) { setError(saveFailed(cause)); } finally { setBusy(false); }
  }
  // The shared upload form reads only the id, the type name and whether an expiry is required.
  const doc = { documentId: r.documentId ?? "", caregiverRecordId, documentTypeId: r.documentTypeId ?? "", documentTypeName: form, requiresExpiry: false } as StaffDocument;

  return (
    <div className="space-y-2 rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm text-amber-950" data-testid="reinstatement">
      <p className="font-semibold">
        {r.kind === "return_to_work"
          ? `Last official day ${formatDateOnly(r.lastOfficialDay)} (${days} ago). Within ${r.withinDays} days: the signed return-to-work form is needed before reactivating.`
          : `Last official day ${formatDateOnly(r.lastOfficialDay)} (${days} ago). More than ${r.withinDays} days: the caregiver reapplies.`}
      </p>
      {r.kind === "return_to_work"
        ? <HelpLine>After {formatDateOnly(r.returnBy)} a new application is needed instead. The hire date stays.</HelpLine>
        : <HelpLine>Needed: the new signed application, every document on file checked off again, and a new hire date. Documents already on file stay in use.</HelpLine>}
      <p data-testid="reinstatement-form-state">
        <strong>{form}:</strong>{" "}
        {r.formState === "uploaded" ? <><span aria-hidden="true">✓ </span>uploaded{r.formUploadedAt ? ` ${formatDateOnly(r.formUploadedAt.slice(0, 10))}` : ""}</>
          : r.formState === "rejected" ? "the last copy was rejected. Upload a new signed copy." : "not uploaded yet."}
      </p>
      {saved ? <p role="status" className="font-semibold text-emerald-800">{saved}</p> : null}
      {error ? <p role="alert" className="text-red-700">{error}</p> : null}
      {open && r.documentId
        ? <UploadForm doc={doc} onDone={(message) => { setOpen(false); setSaved(message); void onUploaded(); }} />
        : <Button type="button" variant="secondary" disabled={busy} onClick={() => void start()}>{busy ? "Saving..." : r.formState === "uploaded" ? "Replace the signed form" : "Upload the signed form"}</Button>}
    </div>
  );
}

/** Reapplication only: the new hire date and the check-off, inside the Reactivate form. */
export function ReapplicationFields({ r, newHireDate, onHireDate, rechecked, onRechecked, inputClass }: {
  r: Reinstatement; newHireDate: string; onHireDate: (v: string) => void; rechecked: string[]; onRechecked: (v: string[]) => void; inputClass: string;
}) {
  if (r.kind !== "reapplication") return null;
  const toggle = (key: string) => onRechecked(rechecked.includes(key) ? rechecked.filter((k) => k !== key) : [...rechecked, key]);
  return (
    <>
      {r.recheck.length ? (
        <fieldset className="space-y-1" data-testid="reinstatement-recheck">
          <legend className="text-sm font-medium">Check off again (each is still on file and still correct)</legend>
          {r.recheck.map((x) => (
            <label key={x.key} className="flex min-h-11 items-center gap-2 text-sm md:min-h-0">
              <input type="checkbox" className="h-4 w-4" checked={rechecked.includes(x.key)} onChange={() => toggle(x.key)} />{x.label}
            </label>
          ))}
        </fieldset>
      ) : null}
      <label className="block text-sm font-medium">New hire date
        <input type="date" value={newHireDate} min={r.lastOfficialDay} onChange={(e) => onHireDate(e.target.value)} className={inputClass} />
      </label>
      <HelpLine>{r.hireDate ? `Earlier hire date ${formatDateOnly(r.hireDate)} stays in the history. ` : ""}The new date starts the CPR and TB period again.</HelpLine>
    </>
  );
}
