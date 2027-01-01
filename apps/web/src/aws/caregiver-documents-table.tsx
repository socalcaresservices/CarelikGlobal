// The Documents tab of a caregiver's profile (mockup C6): one table. CPR and TB statuses, dates and verifier come from the SAME readiness items as the
// Readiness tab (P10); files, uploads and versions are the existing document records and forms. Nothing here has its own status rule.
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useRef, useState, type ReactNode } from "react";
import { Link } from "react-router-dom";
import { useOrganization } from "@/providers/organization-provider";
import { formatDateTime } from "@/lib/service-verification";
import { newIdempotencyKey } from "@/lib/sv-backend";
import { useAwsApi } from "./aws-workspace";
import { documentDateLine, documentStatusLabel as fileStatus, type StaffDocument } from "./document-status";
import { OpenFileButton, RowReview, UploadForm } from "./documents-page";
import { StatusChip, cardClass, linkButton, type Tone } from "./profile-ui";
import { documentStatusLabel } from "./readiness/format";
import { chipFor, dateLine } from "./readiness/readiness-chip";
import { useCaregiverReadiness, type ReadinessItem } from "./readiness/readiness-data";
import { useSchedulingHold } from "./readiness/readiness-holds";
import { reportDate } from "./report-format";
import { InfoTip } from "./ui/info-tip";
import { Disclosure } from "./ui/disclosure";

interface Requirement { requirement: "cpr" | "tb"; status: string; validUntil: string | null; documentId?: string | null }
const DOC_LABEL = { cpr: "CPR certificate", tb: "TB clearance" } as const;
const CELL = "px-[18px] py-[11px] align-middle max-md:grid max-md:grid-cols-[126px_minmax(0,1fr)] max-md:items-center max-md:gap-x-2.5 max-md:px-0 max-md:py-1 max-md:before:text-[13px] max-md:before:text-og-sub max-md:before:content-[attr(data-l)]";

interface Row { id: string; testId?: string; name: string; status: ReactNode; date: string; verified: string | null; unverified: string; action: ReactNode; doc?: StaffDocument | undefined; create?: { documentTypeId: string; documentTypeName: string; requiresExpiry: boolean } | undefined }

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
  const { reasons } = useSchedulingHold(caregiverRecordId, true);
  const canVerifyRequired = hasPermission("documents.requirements.manage");
  const setupRows = useQuery({
    queryKey: ["document-requirements", activeOrganizationId],
    queryFn: async () => (await api.get<{ setup: { requirements: { requirement: "cpr" | "tb"; documentTypeId: string | null }[] } }>("/v1/document-requirements", { organizationId: activeOrganizationId })).setup.requirements,
    enabled: !!activeOrganizationId && canManage,
  });
  const types = useQuery({
    queryKey: ["aws-document-types", activeOrganizationId],
    queryFn: async () => (await api.get<{ types: { documentTypeId: string; name: string; requiresExpiry: boolean }[] }>("/v1/document-types", { organizationId: activeOrganizationId })).types,
    enabled: !!activeOrganizationId && canManage,
  });
  // A retry after a lost response reuses the same key, so a second record is never requested.
  const requestKeys = useRef<Record<string, string>>({});
  const requestRecord = async (documentTypeId: string) => {
    const key = (requestKeys.current[documentTypeId] ??= newIdempotencyKey());
    const made = await api.post<{ documentId: string }>("/v1/documents/requests", { organizationId: activeOrganizationId, caregiverRecordId, documentTypeId, dueOn: null }, { idempotencyKey: key });
    return made.documentId;
  };
  const [uploading, setUploading] = useState<string | null>(null);
  const [saved, setSaved] = useState<string | null>(null);
  const mine = (files.data ?? []).filter((d) => d.caregiverRecordId === caregiverRecordId);
  const items = ready.data?.items ?? [];
  const uploaded = (message: string) => {
    setUploading(null); setSaved(message);
    for (const key of ["aws-documents", "aws-document-alerts", "attention-overview", "document-readiness", "caregiver-readiness", "caregiver-compliance", "compliance-holds", "aws-caregivers", "aws-attention"]) void qc.invalidateQueries({ queryKey: [key] });
  };
  const open = (d: StaffDocument) => <OpenFileButton versionId={d.latestVersionId!} label="Open" className={linkButton} />;
  const toggle = (id: string, label: string) => (
    <button type="button" className={linkButton} aria-expanded={uploading === id} onClick={() => { setSaved(null); setUploading(uploading === id ? null : id); }}>{uploading === id ? "Cancel" : label}</button>
  );
  // Upload, replace and review all happen on this tab.
  const upload = (id: string, d: StaffDocument | undefined) => (canManage ? toggle(id, d?.latestVersionId ? "Replace" : "Upload") : null);
  // CPR and TB need the requirements permission; the server decides again. Nobody reviews their own upload without the extra permission.
  const review = (d: StaffDocument | undefined) => {
    if (!d || !canManage || d.latestReviewStatus !== "awaiting_review") return null;
    const required = (setupRows.data ?? []).some((r) => r.documentTypeId === d.documentTypeId);
    const allowed = canVerifyRequired || (!!setupRows.data && !required);
    if (!allowed || (d.latestUploadedByMe && !hasPermission("documents.review_own"))) return <span className="text-og-sub">Waiting for another reviewer</span>;
    return <RowReview doc={d} onSaved={uploaded} />;
  };

  const order = { tb: 0, cpr: 1 } as const;
  const rows: Row[] = [...(required.data ?? [])].sort((a, b) => order[a.requirement] - order[b.requirement]).map((r) => {
    const item = items.find((i) => i.requirement === r.requirement);
    const typeId = (setupRows.data ?? []).find((x) => x.requirement === r.requirement)?.documentTypeId;
    const d = mine.find((x) => x.documentId === r.documentId) ?? (typeId ? mine.find((x) => x.documentTypeId === typeId) : undefined);
    const type = (types.data ?? []).find((t) => t.documentTypeId === typeId);
    const create = !d && type ? { documentTypeId: type.documentTypeId, documentTypeName: type.name, requiresExpiry: type.requiresExpiry } : undefined;
    const s = documentStatusLabel(r.status, r.requirement);
    const setup = s.label === "Setup incomplete";
    const fallbackTone: Tone = s.ok ? "ok" : setup || s.label === "Needs review" ? "warn" : s.label === "Expired" || s.label === "Unverified" ? "bad" : "neutral";
    // The same words as the Readiness tab, from the same server item, once it has loaded.
    const label = setup ? "Document type not set up" : s.label === "Needs review" ? "Needs verification" : s.label === "Missing" || s.label === "Not provided" ? "Not uploaded" : s.label;
    const received = item && (item.extra as { waiver?: string | null }).waiver === "received";
    const verified = d?.latestReviewStatus === "verified" ? whoWhen(d.reviewedByName, d.reviewedAt) : item?.state === "met" ? whoWhen(item.actorName, null) : null;
    return {
      id: r.requirement, testId: `doc-${r.requirement}`, name: d?.documentTypeName ?? type?.name ?? DOC_LABEL[r.requirement], doc: d,
      status: item && !setup ? chip(item) : <StatusChip tone={fallbackTone}>{label}</StatusChip>,
      date: received ? "Set after upload" : item ? dateLine(item) || "No date recorded" : r.validUntil && s.ok ? `Valid through ${reportDate(r.validUntil)}` : "No date recorded",
      verified, unverified: d?.latestVersionId || received ? "Not verified yet" : "Not received",
      action: setup ? (canRead ? <Link to="/documents" className={linkButton}>Open documents</Link> : null)
        : <>{d?.latestVersionId ? open(d) : null}{review(d)}{d || create ? upload(r.requirement, d) : null}</>,
      create,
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
  const requiredIds = new Set(rows.map((r) => r.doc?.documentId));
  for (const d of mine.filter((x) => !requiredIds.has(x.documentId))) {
    const s = fileStatus(d);
    rows.push({
      id: d.documentId, name: d.documentTypeName, doc: d,
      status: <StatusChip tone={s.tone === "red" ? "bad" : s.tone === "amber" ? "warn" : d.displayStatus === "verified" ? "ok" : "neutral"}>{s.label}</StatusChip>,
      date: documentDateLine(d) ?? "No date recorded", verified: d.latestReviewStatus === "verified" ? whoWhen(d.reviewedByName, d.reviewedAt) : null,
      unverified: d.latestVersionId ? "Not verified yet" : "Not received",
      action: <>{d.latestVersionId ? open(d) : null}{review(d)}{upload(d.documentId, d)}</>,
    });
  }
  const versions = mine.filter((d) => d.latestVersionId);

  return (
    <div className="space-y-3">
      <section aria-label="Documents" className={cardClass}>
        <div className="flex min-h-[58px] flex-wrap items-center gap-x-3 gap-y-2 border-b border-og-line px-[18px] py-2.5 max-md:px-3.5">
          <h2 className="text-[15px] font-bold">Documents</h2>
          <InfoTip label="About Documents">Required documents and their status, the same as on Readiness. Uploading is not verification.</InfoTip>
          {canRead ? <Link to="/documents" className={`${linkButton} ml-auto`}>Request another document</Link> : null}
        </div>
        {required.isLoading || ready.isLoading ? <p className="px-[18px] py-2 text-sm text-slate-500">Loading…</p> : null}
        {required.isError ? <p role="alert" className="px-[18px] py-2 text-sm text-red-700">Document status could not be loaded.</p> : null}
        {files.isError ? <p role="alert" className="px-[18px] py-2 text-sm text-red-700">Files could not be loaded.</p> : null}
        {reasons.length > 0 ? <p role="status" data-testid="documents-hold" className="border-b border-og-line bg-amber-50 px-[18px] py-2 text-sm font-medium text-amber-950 max-md:px-3.5">New shifts are blocked: {reasons.join(", ")}.</p> : null}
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
              {uploading === r.id && (r.doc || r.create) ? <tr role="row" className="max-md:block"><td role="cell" colSpan={5} className="px-[18px] pb-3 max-md:block max-md:px-0">
                <UploadForm doc={r.doc ?? { ...r.create!, documentId: null }} onDone={uploaded} {...(r.create ? { ensureDocumentId: () => requestRecord(r.create!.documentTypeId) } : {})} />
              </td></tr> : null}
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
