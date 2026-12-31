// Backend seam for the Service Verification screens. The screens call these
// methods; the CURRENT production build uses the Supabase implementation, and
// the AWS build (VITE_AUTH_PROVIDER=cognito) provides the AWS API one.
// Business rules (identity, tenant, assignment, authorization, timestamps,
// locking) are enforced by the backend in both cases, never here.
import type { HoursFields } from "@/lib/hours-accounting";
import { createContext } from "react";
import type {
  ServiceVisitStatus,
  VisitAuthorizationStatus,
  VisitSignerRole,
} from "@/lib/service-verification";

export interface AssignedClient {
  client_name?: string | null;
  client_id: string;
  client_code: string;
  next_scheduled_starts_at: string | null;
  next_scheduled_ends_at: string | null;
  active_service_count: number;
  /** Service of that same shift (AWS 0017). Absent on backends without it. */
  next_scheduled_service_id?: string | null;
  /** 0179: this caregiver needs no shift and no reason. */
  schedule_free?: boolean;
  /** The shift itself (AWS 0149). Lets Start Service use the verified punch path. Absent before 0149 and on other backends. */
  next_scheduled_shift_id?: string | null;
  /** First name + last initial for a client this caregiver is assigned to or scheduled with (AWS 0091; computed on the server). Absent before 0091. */
  display_label?: string | null;
}

export interface AuthorizedService {
  service_id: string;
  service_code: string;
  service_name: string;
  service_color: string | null;
  authorization_id: string;
  max_monthly_hours: number;
  hours_used_this_month: number;
  hours_scheduled_this_month: number;
  /** 0079: authorized minus the time already counted toward the cap (server-computed); signed. */
  left_to_record_minutes?: number | null;
  /** 0079: the office Hours left for the same authorization (signed). */
  hours_left_minutes?: number | null;
  /** 0079: what the office also deducts: Pending and Reserved time. */
  office_pending_minutes?: number | null;
  office_reserved_minutes?: number | null;
}

export interface ActiveVisit {
  client_name?: string | null;
  visit_id: string;
  visit_number: string | null;
  client_code: string;
  service_code: string;
  service_name: string;
  scheduled_starts_at: string | null;
  scheduled_ends_at: string | null;
  time_in: string;
  time_out: string | null;
  worked_minutes: number | null;
  visit_status: "draft" | "awaiting_signature";
  max_monthly_hours: number;
  confirmed_minutes_this_month: number;
  /** 0079: authorized minus the confirmed time counted toward the cap, computed on the server; signed. */
  left_to_record_minutes?: number | null;
  // Time Out entered by a manager closing a missed clock-out (0015).
  time_out_entered_by_manager?: boolean | null;
}

export interface EndedVisitTimes {
  time_in: string;
  time_out: string;
  worked_minutes: number;
}

/** Wave 1 (AWS 0050): what the server decided about a confirmed visit, for the final screen. */
export interface VisitOutcome {
  verified_minutes: number;
  billable_minutes: number;
  confirmation_method: string | null;
  confirmation_reason: string | null;
  /** Plain codes, e.g. "unscheduled", "schedule_variance", "no_client_signature", "over_authorization". */
  review_reasons: string[];
  unscheduled_reason: string | null;
  attestation_version: string | null;
  rule_minutes: number | null;
  rule_outcome: string | null;
}

export interface VisitResult {
  /** Present only on the AWS back end (Wave 1). */
  outcome?: VisitOutcome;
  status: ServiceVisitStatus;
  authorization_status: VisitAuthorizationStatus;
  worked_minutes: number;
  billable_minutes: number;
  month_to_date_minutes: number;
  remaining_minutes: number;
}

export type ConfirmationMethod = "draw" | "assisted_mark" | "verbal" | "unable_to_confirm";

export interface ConfirmVisitInput {
  organizationId: string;
  visitId: string;
  signerRole: VisitSignerRole;
  method: ConfirmationMethod;
  /** PNG data URL for draw/assisted_mark; null otherwise. */
  signatureDataUrl: string | null;
  reason: string | null;
  /** Wave 1: the name of the person who confirmed verbally (required by the server for method "verbal"). */
  typedSignerName?: string | null;
  /** Wave 1: the caregiver ticked the attestation. The server names the version; the browser never does. */
  attested?: boolean;
  /** Same key for retries of the same submission (server deduplicates). */
  idempotencyKey: string;
}

export interface VisitReportRow {
  id: string;
  visit_number: string | null;
  client_id: string;
  client_code: string;
  client_legal_name: string | null;
  /** Server flag: another client in this agency has the same name (the code is then shown beside it). */
  client_name_duplicate?: boolean;
  caregiver_user_id: string;
  caregiver_name: string;
  service_id: string;
  service_name: string;
  service_date: string;
  time_in: string;
  time_out: string | null;
  worked_minutes: number | null;
  verified_minutes: number | null;
  billable_minutes: number | null;
  status: ServiceVisitStatus;
  authorization_status: VisitAuthorizationStatus | null;
  signed_at: string | null;
  original_visit_id: string | null;
  is_corrected: boolean;
  month_to_date_before_minutes: number | null;
  month_to_date_after_minutes: number | null;
  remaining_minutes: number | null;
  // The linked shift's window (0013); null when the visit has no scheduled shift.
  scheduled_starts_at?: string | null;
  scheduled_ends_at?: string | null;
  time_out_entered_by_manager?: boolean | null;
  /** 0030 (AWS): the caregiver's scheduling arrangement; "flexible" visits need no shift. */
  caregiver_scheduling_mode?: string | null;
}

export interface VisitCorrectionRow {
  id: string;
  corrected_by_name: string;
  reason: string;
  before_snapshot: { timeIn: string | null; timeOut: string | null; workedMinutes: number; billableMinutes: number };
  after_snapshot: { timeIn: string; timeOut: string; workedMinutes: number; billableMinutes: number };
  created_at: string;
}

export interface OrgLetterhead {
  legal_name: string;
  display_name: string;
  logo_url: string | null;
  address_street: string | null;
  address_city: string | null;
  address_state: string | null;
  address_zip: string | null;
  contact_phone: string | null;
  contact_email: string | null;
}

export interface ClientLocation {
  id: string;
  address_city: string | null;
  address_state: string | null;
}

export interface VisitReportFilters {
  clientId: string | null;
  caregiverUserId: string | null;
  serviceId: string | null;
  dateFrom: string | null;
  dateTo: string | null;
  status: string | null;
}

export interface CorrectVisitInput {
  visitId: string;
  timeIn: string;
  timeOut: string;
  reason: string;
  idempotencyKey: string;
}

export interface CloseMissedVisitInput {
  visitId: string;
  timeOut: string;
  reason: string;
  idempotencyKey: string;
}

export interface NoServiceDeliveredInput {
  visitId: string;
  reason: string;
  idempotencyKey: string;
}

export interface MonthlyServiceSummaryRow extends HoursFields {
  clientId: string;
  clientCode: string;
  serviceId: string;
  serviceCode: string;
  serviceName: string;
  authorizationLineageId: string;
  authorizationPeriodStart: string;
  authorizationPeriodEnd: string;
  authorizedMinutes: number;
  workedMinutes: number;
  verifiedMinutes: number;
  billableMinutes: number;
  // Authorized - committed (billable + adjustments + scheduled), as the assignment cap counts it (0016, 0057). Negative = over the limit.
  remainingMinutes: number;
  reviewMinutes: number;
  visitCount: number;
  // Time held by assigned Care Request shifts not yet signed (0016).
  reservedMinutes?: number;
  // 0057: committed = billable + approved rounding adjustments + reserved; remaining = authorized - committed and is NEGATIVE when over the limit.
  adjustmentMinutes?: number;
  committedMinutes?: number;
  overLimitMinutes?: number;
  utilizationPercent?: number | null;
  authorizationTier?: "healthy" | "near_limit" | "critical" | null;
  daysUntilExpiry?: number;
  expiringSoon?: boolean;
  /** AWS: legal name from the restricted directory (null without clients.names.read). */
  clientName?: string | null;
  clientNameDuplicate?: boolean;
}

/** AWS (0030): human-approved minutes per authorization lineage for a month. Minutes only. */
export interface MonthlyApprovalSummaryRow {
  authorizationLineageId: string;
  approvedMinutes: number;
  approvedVisitCount: number;
  roundingAdjustmentMinutes: number;
}

export interface CorrectionHistoryReportRow {
  correctionId: string;
  visitNumber: string | null;
  clientId: string;
  clientCode: string;
  serviceId: string;
  serviceCode: string;
  serviceName: string;
  serviceDate: string;
  caregiverUserId: string | null;
  caregiverName: string;
  correctedByUserId: string;
  correctedByName: string;
  correctedVisitStatus: ServiceVisitStatus;
  /** AWS: legal name from the restricted directory (null without clients.names.read). */
  clientName?: string | null;
  clientNameDuplicate?: boolean;
  reason: string;
  beforeSnapshot: { timeIn: string; timeOut: string; workedMinutes: number; billableMinutes: number };
  afterSnapshot: { timeIn: string; timeOut: string; workedMinutes: number; billableMinutes: number };
  createdAt: string;
}

export interface BillingReviewRow {
  visitId: string;
  visitNumber: string | null;
  serviceCode: string;
  serviceDate: string;
  workedMinutes: number | null;
  verifiedMinutes: number | null;
  billableMinutes: number | null;
  visitStatus: ServiceVisitStatus;
  authorizationStatus: VisitAuthorizationStatus | null;
  authorizationVersion: number | null;
  confirmationMethod: string | null;
  hasSignatureEvidence: boolean;
  isCorrection: boolean;
  reviewState: string;
  /** AWS (0030); absent on older back ends. clientName is null without clients.names.read. */
  clientCode?: string | null;
  clientName?: string | null;
  clientNameDuplicate?: boolean;
  caregiverName?: string | null;
  serviceName?: string | null;
  timeIn?: string | null;
  timeOut?: string | null;
  caregiverSchedulingMode?: "fixed" | "flexible" | null;
  scheduledShiftId?: string | null;
  /** AWS (0031): why the visit is in review, and the active review decision. */
  reviewReasons?: string[];
  reviewDecision?: "accept_capped_billable" | "close_not_billable" | "accept_late_confirmation" | null;
  /** AWS (0036): the most minutes a person may approve (billable, or minutes accepted from a late confirmation). */
  eligibleMinutes?: number | null;
  /** AWS (0062): the server's billing state, and the last voided approval. Absent on older back ends. */
  billingState?: BillingState | null;
  activeApprovalId?: string | null;
  lastVoidAt?: string | null;
  lastVoidReason?: string | null;
  lastVoidedByName?: string | null;
  /** AWS (0168): scheduled time, flags, the saved proposal and any manual adjustment. Absent on older back ends. */
  scheduledStartsAt?: string | null;
  scheduledEndsAt?: string | null;
  scheduledMinutes?: number | null;
  shortVisit?: boolean;
  exceedsScheduled?: boolean;
  proposalMinutes?: number | null;
  proposalTimeIn?: string | null;
  proposalTimeOut?: string | null;
  proposalBasis?: "manual" | "scheduled_duration" | null;
  proposalReason?: string | null;
  adjustmentMinutes?: number | null;
  adjustmentReason?: string | null;
  approvalInvalid?: boolean;
}

/** 0062. Approval is not submission or payment. There is deliberately no "billed" state. */
export type BillingState =
  | "needs_correction" | "waiting_for_signature" | "late_response_to_review" | "ready_for_review" | "approved_for_billing" | "voided" | "reviewed_not_billable" | "concurrent_billing_review";

/** A human billing approval. rateCents/amountCents are null unless the caller holds billing.read (owner). */
export interface BillingApprovalRow {
  billingApprovalId: string;
  visitId: string;
  visitNumber: string | null;
  serviceDate: string;
  approvedMinutes: number;
  billableMinutesAtApproval: number;
  approvedAt: string;
  approvedByName: string;
  notes: string | null;
  voidedAt: string | null;
  voidedByName: string | null;
  voidReason: string | null;
  rateCents: number | null;
  amountCents: number | null;
}

/** A scheduled shift the caregiver can start (redesign: explicit shift choice). */
export interface ScheduledShift {
  shift_id: string;
  service_id: string;
  service_code: string;
  service_name: string;
  service_color: string | null;
  authorization_id: string;
  max_monthly_hours: number;
  hours_used_this_month: number;
  hours_scheduled_this_month: number;
  starts_at: string;
  ends_at: string;
}

export interface MissingScheduledVisit {
  shiftId: string; clientId: string; clientCode: string; serviceName: string | null;
  caregiverName: string; startsAt: string; endsAt: string; canRecord: boolean;
  /** Added by the server where this role may see names (the code stays on the row). */
  clientName?: string | null; duplicateName?: boolean;
}

/** The caregiver's hours for one client, service and month, from the server's one calculation (0178). */
export interface VisitHours {
  phase: "before" | "after"; month: string; serviceName: string | null; serviceCode: string | null;
  authorizedMinutes: number; usedMinutes: number; availableMinutes: number; canStart: boolean; endBy: string | null; remind: boolean;
  /** An EOR Flexible caregiver: no shift and no reason needed (0179). */
  scheduleFree?: boolean;
}
export type VisitHoursFor = { clientId: string; serviceId: string } | { visitId: string };

export interface ServiceVerificationBackend {
  /** Absent on the old backend; null when the server has no calculation yet. */
  getVisitHours?(organizationId: string, of: VisitHoursFor): Promise<VisitHours | null>;
  listMissingScheduledVisits?(organizationId: string, filters: VisitReportFilters): Promise<MissingScheduledVisit[]>;
  listMissingVisitReasonLabels?(organizationId: string): Promise<{ label: string; visits: number }[]>;
  recordMissingScheduledVisit?(input: { organizationId: string; shiftId: string; timeIn: string; timeOut: string; reason: string; reasonLabel?: string; idempotencyKey: string }): Promise<string>;
  /** True only on the AWS build with Wave 1 (unscheduled reason, verbal option, attestation, outcome screen). */
  wave1?: boolean;
  readonly kind: "supabase" | "aws";
  getActiveVisit(organizationId: string): Promise<ActiveVisit | null>;
  listAssignedClients(organizationId: string): Promise<AssignedClient[]>;
  listAuthorizedServices(organizationId: string, clientId: string): Promise<AuthorizedService[]>;
  /** scheduledShiftId is optional; when absent the server links the matching shift itself. */
  startVisit(input: { organizationId: string; clientId: string; serviceId: string; scheduledShiftId?: string | null; /** Wave 1: why a visit with no scheduled shift is being started. */ unscheduledReason?: string | null; idempotencyKey: string }): Promise<string>;
  /** Optional: only back ends that expose the shift picker implement this (Supabase today). */
  listScheduledShifts?(organizationId: string, clientId: string): Promise<ScheduledShift[]>;
  /** organizationId lets the AWS back end use the verified punch path when its release switch is on. */
  endVisit(visitId: string, organizationId?: string): Promise<EndedVisitTimes>;
  confirmVisit(input: ConfirmVisitInput): Promise<VisitResult>;
  listVisits(organizationId: string, filters: VisitReportFilters): Promise<VisitReportRow[]>;
  getLetterhead(organizationId: string): Promise<OrgLetterhead>;
  listClientLocations(organizationId: string): Promise<ClientLocation[]>;
  listCorrections(visitId: string): Promise<VisitCorrectionRow[]>;
  correctVisit(input: CorrectVisitInput): Promise<void>;
  /** Manager close-out of a missed clock-out: enters the actual Time Out. */
  closeMissedVisit(input: CloseMissedVisitInput): Promise<void>;
  /** AWS only (0085): the visit never happened. Voids it with a reason: zero worked, zero billable. Not for actual work with a missing clock-out (use closeMissedVisit). */
  markNoServiceDelivered?(input: NoServiceDeliveredInput): Promise<void>;
  /** AWS only: the locked signature as a PNG data URL (permission-checked, audited). */
  getSignatureDataUrl?(visitId: string): Promise<string>;
  /** AWS reporting: one row per client + service + authorization lineage for a month. */
  listMonthlyServiceSummary?(organizationId: string, clientId: string | null, monthStart: string): Promise<MonthlyServiceSummaryRow[]>;
  /** AWS reporting (0030): approved minutes per authorization lineage for a month. */
  listMonthlyApprovalSummary?(organizationId: string, clientId: string | null, monthStart: string): Promise<MonthlyApprovalSummaryRow[]>;
  /** AWS reporting: organization correction audit report. */
  listCorrectionHistoryReport?(
    organizationId: string,
    dateFrom: string | null,
    dateTo: string | null,
    clientId: string | null,
    serviceId: string | null,
    caregiverUserId: string | null,
    correctedByUserId: string | null,
    status: string | null,
  ): Promise<CorrectionHistoryReportRow[]>;
  /** AWS only: billing-review data (read-only; no approval or submission). */
  listBillingReview?(organizationId: string, dateFrom: string, dateTo: string): Promise<BillingReviewRow[]>;
  /** AWS only: human billing approvals (approval is not submission). */
  listBillingApprovals?(organizationId: string, dateFrom: string, dateTo: string): Promise<BillingApprovalRow[]>;
  approveVisitForBilling?(input: { visitId: string; approvedMinutes: number; notes: string | null; idempotencyKey: string }): Promise<string>;
  voidBillingApproval?(input: { billingApprovalId: string; reason: string; idempotencyKey: string }): Promise<void>;
  /** AWS (0168): save a billing proposal (saveOnly) or approve the reviewed billing time. Returns the proposal or approval id. */
  reviewVisitBilling?(input: { visitId: string; basis: "manual" | "scheduled_duration"; proposedMinutes: number | null; proposedStart: string | null; proposedEnd: string | null; reason: string | null; saveOnly: boolean; idempotencyKey: string }): Promise<string>;
}

export const ServiceVerificationBackendContext = createContext<ServiceVerificationBackend | null>(null);

export function newIdempotencyKey(): string {
  return crypto.randomUUID();
}
