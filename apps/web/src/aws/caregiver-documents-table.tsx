// The Documents tab of a caregiver's profile (mockup C6): one table. CPR and TB statuses, dates and verifier come from the SAME readiness items as the
// Readiness tab (P10); files, uploads and versions are the existing document records and forms. Nothing here has its own status rule.
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useState, type ReactNode } from "react";
import { Link } from "react-router-dom";
import { useOrganization } from "@/providers/organization-provider";
import { formatDateTime } from "@/lib/service-verification";
import { useAwsApi } from "./aws-workspace";
import { documentDateLine, documentStatusLabel as fileStatus, type StaffDocument } from "./document-status";
import { OpenFileButton, UploadForm } from "./documents-page";
import { StatusChip, cardClass, linkButton, type Tone } from "./profile-ui";
import { documentStatusLabel } from "./readiness/format";
import { chipFor, dateLine } from "./readiness/readiness-chip";
import { useCaregiverReadiness, type ReadinessItem } from "./readiness/readiness-data";
import { reportDate } from "./report-format";
import { actionBtnPrimary } from "./ui-classes";
import { InfoTip } from "./ui/info-tip";
import { Disclosure } from "./ui/disclosure";

interface Requirement { requirement: "cpr" | "tb"; status: string; validUntil: string | null; documentId?: string | null }
const DOC_LABEL = { cpr: "CPR certificate", tb: "TB clearance" } as const;
const CELL = "px-[18px] py-[11px] align-middle max-md:grid max-md:grid-cols-[126px_minmax(0,1fr)] max-md:items-center max-md:gap-x-2.5 max-md:px-0 max-md:py-1 max-md:before:text-[13px] max-md:before:text-og-sub max-md:before:content-[attr(data-l)]";

interface Row { id: string; testId?: string; name: string; status: ReactNode; date: string; verified: string | null; unverified: string; action: ReactNode; doc?: StaffDocument | undefined }

const chip = (i: ReadinessItem) => { const c = chipFor(i); return <StatusChip tone={c.tone}>{c.mark ? <span aria-hidden="true">{c.mark} </span> : null}{c.label}</StatusChip>; };
const whoWhen = (name: string | null | undefined, when: string | null | undefined) => (name || when ? [name, when ? reportDate(when.slice(0, 10)) : null].filter(Boolean).join(", ") : null);

export function CaregiverDocumentsTable({ caregiverRecordId, onReadiness }: { caregiverRecordId: string; onReadiness: () => void }) {
  const api = useAwsApi();
  const qc = useQueryClient();
  const { activeOrganizationId, hasPermission } = useOrganization();
  const canRead = hasPermission("documents.read");
  const canManage = hasPermission("documents.manage");
  const required = useQuery({
    queryKey: ["document-readiness", activeOrganizationId, caregiverRecordId],
    queryFn: async () => (await api.get<{ readiness: { requirements: Requirement[] } }>("/v1/document-readiness", { organizationId: activeOrganizationId, caregiverRecordId })).readiness.requirements,
    enabled: !!activeOrganizationId,
  });
  const files = useQuery({
    queryKey: ["aws-documents", activeOrganizationId],
    queryFn: async () => (await api.get<{ documents: StaffDocument[] }>("/v1/documents", { organizationId: activeOrganizationId })).documents,
    enabled: !!activeOrganizationId && canRead,
  });
  const ready = useCaregiverReadiness(caregiverRecordId, true);
  const [uploading, setUploading] = useState<string | null>(null);
  const [saved, setSaved] = useState<string | null>(null);
  const mine = (files.data ?? []).filter((d) => d.caregiverRecordId === caregiverRecordId);
  const items = ready.data?.items ?? [];
  const uploaded = (message: string) => {
    setUploading(null); setSaved(message);
    for (const key of ["aws-documents", "aws-document-alerts", "attention-overview", "document-readiness", "caregiver-readiness", "caregiver-compliance", "compliance-holds"]) void qc.invalidateQueries({ queryKey: [key] });
  };
  const open = (d: StaffDocument) => <OpenFileButton versionId={d.latestVersionId!} label="Open" className={linkButton} />;
  // Upload stays where the file is stored: here when the person manages documents and a record was requested, otherwise the Documents page.
  const upload = (d: StaffDocument | undefined) => (d && canManage
    ? <button type="button" className={linkButton} aria-expanded={uploading === d.documentId} onClick={() => { setSaved(null); setUploading(uploading === d.documentId ? null : d.documentId); }}>{uploading === d.documentId ? "Cancel" : "Upload"}</button>
    : canRead ? <Link to="/documents" className={linkButton}>Upload</Link> : null);
  const review = (d: StaffDocument | undefined) => (canManage && d?.latestReviewStatus === "awaiting_review" ? <Link to="/documents" className={linkButton}>Review</Link> : null);

  const order = { tb: 0, cpr: 1 } as const;
  const rows: Row[] = [...(required.data ?? [])].sort((a, b) => order[a.requirement] - order[b.requirement]).map((r) => {
    const item = items.find((i) => i.requirement === r.requirement);
    const d = mine.find((x) => x.documentId === r.documentId);
    const s = documentStatusLabel(r.status, r.requirement);
    const setup = s.label === "Setup incomplete";
    const fallbackTone: Tone = s.ok ? "ok" : setup || s.label === "Needs review" ? "warn" : s.label === "Expired" || s.label === "Unverified" ? "bad" : "neutral";
    // The same words as the Readiness tab, from the same server item, once it has loaded.
    const label = setup ? "Document type not set up" : s.label === "Needs review" ? "Needs verification" : s.label === "Missing" || s.label === "Not provided" ? "Not uploaded" : s.label;
    const received = item && (item.extra as { waiver?: string | null }).waiver === "received";
    const verified = d?.latestReviewStatus === "verified" ? whoWhen(d.reviewedByName, d.reviewedAt) : item?.state === "met" ? whoWhen(item.actorName, null) : null;
    return {
      id: r.requirement, testId: `doc-${r.requirement}`, name: d?.documentTypeName ?? DOC_LABEL[r.requirement], doc: d,
      status: item && !setup ? chip(item) : <StatusChip tone={fallbackTone}>{label}</StatusChip>,
      date: received ? "Set after upload" : item ? dateLine(item) || "No date recorded" : r.validUntil && s.ok ? `Valid through ${reportDate(r.validUntil)}` : "No date recorded",
      verified, unverified: d?.latestVersionId || received ? "Not verified yet" : "Not received",
      action: setup ? (canRead ? <Link to="/documents" className={linkButton}>Open documents</Link> : null)
        : <>{d?.latestVersionId ? open(d) : null}{review(d)}{s.ok ? null : upload(d)}</>,
    };
  });
  for (const requirement of ["background", "training"] as const) {
    const i = items.find((x) => x.requirement === requirement);
    if (!i) continue;
    rows.push({
      id: requirement, name: requirement === "background" ? "Background check" : i.label, status: chip(i),
      date: i.state === "met" ? "No date recorded" : dateLine(i) || "No date recorded",
      verified: i.state === "met" ? whoWhen(i.actorName, i.metOn) : null, unverified: "Not verified yet",
      action: <button type="button" className={linkButton} aria-label={`Open ${requirement} on Readiness`} onClick={onReadiness}>Open</button>,
    });
  }
  const requiredIds = new Set((required.data ?? []).map((r) => r.documentId));
  for (const d of mine.filter((x) => !requiredIds.has(x.documentId))) {
    const s = fileStatus(d);
    rows.push({
      id: d.documentId, name: d.documentTypeName, doc: d,
      status: <StatusChip tone={s.tone === "red" ? "bad" : s.tone === "amber" ? "warn" : d.displayStatus === "verified" ? "ok" : "neutral"}>{s.label}</StatusChip>,
      date: documentDateLine(d) ?? "No date recorded", verified: d.latestReviewStatus === "verified" ? whoWhen(d.reviewedByName, d.reviewedAt) : null,
      unverified: d.latestVersionId ? "Not verified yet" : "Not received",
      action: <>{d.latestVersionId ? open(d) : null}{review(d)}{d.latestVersionId && d.displayStatus !== "expired" && d.displayStatus !== "rejected" ? null : upload(d)}</>,
    });
  }
  const versions = mine.filter((d) => d.latestVersionId);

  return (
    <div className="space-y-3">
      <section aria-label="Documents" className={cardClass}>
        <div className="flex min-h-[58px] flex-wrap items-center gap-x-3 gap-y-2 border-b border-og-line px-[18px] py-2.5 max-md:px-3.5">
          <h2 className="text-[15px] font-bold">Documents</h2>
          <InfoTip label="About Documents">Required documents and their status, the same as on Readiness. Uploading is not verification.</InfoTip>
          {canRead ? <Link to="/documents" className={`${actionBtnPrimary} ml-auto`}>Upload document</Link> : null}
        </div>
        {required.isLoading || ready.isLoading ? <p className="px-[18px] py-2 text-sm text-slate-500">Loading…</p> : null}
        {required.isError ? <p role="alert" className="px-[18px] py-2 text-sm text-red-700">Document status could not be loaded.</p> : null}
        {files.isError ? <p role="alert" className="px-[18px] py-2 text-sm text-red-700">Files could not be loaded.</p> : null}
        {saved ? <p role="status" className="px-[18px] py-2 text-sm font-medium text-emerald-800">{saved}</p> : null}
        <table role="table" aria-label="Documents" className="w-full border-collapse text-left text-sm max-md:block">
          <thead role="rowgroup" className="max-md:sr-only">
            <tr role="row" className="border-b border-og-line">
              {["Document", "Status", "Due or expires", "Verified", "Action"].map((h) => <th key={h} role="columnheader" scope="col" className="px-[18px] py-2 text-xs font-semibold text-og-sub">{h}</th>)}
            </tr>
          </thead>
          {rows.map((r) => (
            <tbody key={r.id} role="rowgroup" data-testid={r.testId} className="border-b border-og-line last:border-0 max-md:block max-md:px-3.5 max-md:py-2.5">
              <tr role="row" className="max-md:block">
                <th role="rowheader" scope="row" className="px-[18px] py-[11px] align-middle font-semibold max-md:block max-md:p-0 max-md:pb-1 max-md:text-[15px]">{r.name}</th>
                <td role="cell" data-l="Status" className={CELL}><div>{r.status}</div></td>
                <td role="cell" data-l="Due or expires" className={`${CELL} text-og-sub`}><div>{r.date}</div></td>
                <td role="cell" data-l="Verified" className={CELL}><div>{r.verified ?? <span className="text-og-sub">{r.unverified}</span>}</div></td>
                <td role="cell" data-l="Action" className={CELL}><div className="flex flex-wrap items-center gap-x-3">{r.action}</div></td>
              </tr>
              {r.doc && uploading === r.doc.documentId ? <tr role="row" className="max-md:block"><td role="cell" colSpan={5} className="px-[18px] pb-3 max-md:block max-md:px-0"><UploadForm doc={r.doc} onDone={uploaded} /></td></tr> : null}
            </tbody>
          ))}
        </table>
      </section>
      {versions.length > 0 ? (
        <Disclosure summary="Show file versions">
          <ul className="divide-y divide-slate-100 pb-2">
            {versions.map((d) => <li key={d.documentId} className="py-1 text-sm">{d.documentTypeName}<span className="text-og-sub"> · version {d.latestVersionNumber}{d.latestUploadedAt ? `, uploaded ${formatDateTime(d.latestUploadedAt)}` : ""}. Earlier versions are kept.</span></li>)}
          </ul>
        </Disclosure>
      ) : null}
    </div>
  );
}
