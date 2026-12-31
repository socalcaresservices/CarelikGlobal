import { AFTER_END_MESSAGE, WINDOW_CLOSED_MESSAGE, endTimingMessage, startTimingMessage } from "@/lib/visit-timing";
import { EndByReminder, VisitHoursPanel } from "@/aws/visit-hours";
import { useVisitHours } from "@/aws/visit-hours-data";
import { useI18n } from "@/i18n/core";
import type { MessageKey } from "@/i18n/en";
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  Clock3,
  Hand,
  LockKeyhole,
  PenLine,
  ShieldCheck,
} from "lucide-react";
import { useAuth } from "@carelik/auth";
import { Button, Card, StatusBadge, cn } from "@carelik/ui";
import { caregiverDifferenceNote } from "@/lib/hours-accounting";
import { caregiverClientLabel, caregiverClientShort, sharedNames } from "@/lib/caregiver-client-label";
import { CaregiverAccessHelp } from "@/components/caregiver-access-help";
import { localizedFailure } from "@/lib/localized-failure";
import { RecentVisits } from "@/components/recent-visits";
import { useOrganization } from "@/providers/organization-provider";
import { SignaturePad } from "@/components/signature-pad";
import {
  newIdempotencyKey,
  type ActiveVisit,
  type AssignedClient,
  type AuthorizedService,
  type ScheduledShift,
  type VisitResult,
} from "@/lib/sv-backend";
import { useServiceVerificationBackend } from "@/lib/sv-backend-supabase";
import {
  ATTESTATION_TEXT,
  isUnscheduledReasonValid,
  NO_SIGNER_REASONS_WAVE1,
} from "@/lib/visit-outcome";
import {
  formatClockTime,
  formatDuration,
  formatElapsed,
  formatScheduledWindow,
  formatVisitDate,
  formatScheduledTime,
  type VisitSignerRole,
  formatBalance,
  caregiverLeftMinutes,
  CAREGIVER_BALANCE_NOTE,
  FLEXIBLE_VISIT_LABEL,
  UNLINKED_VISIT_LABEL,
  CONFIRMATION_METHOD_LABEL,
} from "@/lib/service-verification";

type T = (key: MessageKey, vars?: Record<string, string | number>) => string;




interface EndedVisit {
  timeIn: string;
  timeOut: string;
  workedMinutes: number;
  clientCode: string;
  clientName?: string | null | undefined;
  serviceCode: string;
  serviceName: string;
  visitNumber: string | null;
  scheduledStartsAt: string | null;
  scheduledEndsAt: string | null;
  timeOutEnteredByManager: boolean;
}


type Phase = "loading" | "select" | "active" | "confirm" | "success";
type ConfirmationMode = "signature" | "exception";
type SignatureKind = "signature" | "assisted_mark" | "verbal";

const NO_SIGNER_REASONS = [
  "Technical problem prevented signing",
  "Signature was accidentally missed before departure",
] as const;

function normalizeError(cause: unknown, fallback: string) {
  const message =
    cause &&
    typeof cause === "object" &&
    "message" in cause &&
    typeof cause.message === "string"
      ? cause.message
      : fallback;
  return message
    .replace(/^NO_SCHEDULED_VISIT:\s*/i, "")
    .replace(/^MULTIPLE_SCHEDULED_VISITS:\s*/i, "")
    .replace(/^NOT_FOUND:\s*/i, "")
    .replace(/^RATE_LIMITED:\s*/i, "");
}

// The stored value stays the English text (it is sent to the server as the reason); only what the caregiver reads is translated.
const REASON_KEY: Record<string, MessageKey> = {
  "Client declined to sign": "cg.visit.unver.declined",
  "Technical problem prevented signing": "cg.visit.unver.technical",
  "Signature was accidentally missed before departure": "cg.visit.unver.missed",
};
const METHOD_KEY: Record<string, MessageKey> = {
  draw: "cg.visit.method.draw", assisted_mark: "cg.visit.method.assisted", typed: "cg.visit.method.typed", verbal: "cg.visit.method.verbalLabel", unable_to_confirm: "cg.visit.method.unable",
};
const methodText = (t: T, method: string | null | undefined) => (method && METHOD_KEY[method] ? t(METHOD_KEY[method]!) : method ? CONFIRMATION_METHOD_LABEL[method] ?? method : "—");
/** The app's own scheduling labels and timing warnings, in the selected language. Anything else (a server message) is shown as received. */
const windowText = (t: T, text: string) => text === UNLINKED_VISIT_LABEL ? t("cg.visit.list.unscheduled") : text === FLEXIBLE_VISIT_LABEL ? t("cg.visit.flexible") : text;
const timingText = (t: T, text: string | null) => {
  if (!text) return text;
  if (text === WINDOW_CLOSED_MESSAGE) return t("cg.visit.windowClosed");
  if (text === AFTER_END_MESSAGE) return t("cg.visit.afterEnd");
  const early = /^You're early\. Your shift starts at (.+)\.$/.exec(text);
  return early ? t("cg.visit.early", { time: early[1]! }) : text;
};
const balanceText = (t: T, minutes: number | null | undefined) => (minutes !== null && minutes !== undefined && minutes < 0 ? t("cg.visit.overBy", { time: formatDuration(-minutes) }) : formatBalance(minutes));
function reasonText(t: T, code: string, o: { methodLabel: string; ruleMinutes: number | null }): string {
  switch (code) {
    case "unscheduled": return t("cg.visit.why.unscheduled");
    case "schedule_variance": return o.ruleMinutes ? t("cg.visit.why.varianceN", { n: o.ruleMinutes }) : t("cg.visit.why.variance");
    case "no_client_signature": return t("cg.visit.why.noSignature", { method: o.methodLabel.toLowerCase() });
    case "over_authorization": return t("cg.visit.why.over");
    default: return t("cg.visit.why.default");
  }
}

// The caregiver's entry list. "Scheduled today" comes from the server: the
// next_scheduled_* window is only set for the caller's own, not-called-out
// shift on the organization's current local date (both backends).
function ClientChoiceList({
  heading,
  emptyText,
  clients,
  selectedClientId,
  onChoose,
  t,
}: {
  t: T;
  heading: string;
  emptyText?: string;
  clients: AssignedClient[];
  selectedClientId: string;
  onChoose: (clientId: string) => void;
}) {
  const headingId = `client-list-${heading.toLowerCase().replace(/\W+/g, "-")}`;
  return (
    <div>
      <h2
        id={headingId}
        className="text-xs font-semibold uppercase tracking-wide text-slate-500"
      >
        {heading}
      </h2>
      {clients.length === 0 && emptyText ? (
        <p className="mt-2 rounded-2xl bg-slate-50 p-3 text-sm text-slate-600">
          {emptyText}
        </p>
      ) : (
        <ul className="mt-2 space-y-2" aria-labelledby={headingId}>
          {clients.map((client, _i, all) => {
            const shared = sharedNames(all.map((c) => c.display_label));
            const selected = client.client_id === selectedClientId;
            return (
              <li key={client.client_id}>
                <button
                  type="button"
                  aria-pressed={selected}
                  onClick={() => onChoose(client.client_id)}
                  className={cn(
                    "flex min-h-14 w-full items-center justify-between gap-3 rounded-2xl border px-4 py-2 text-left",
                    selected
                      ? "border-indigo-600 bg-indigo-50 ring-2 ring-indigo-200"
                      : "border-slate-200 bg-og-card hover:border-slate-300",
                  )}
                >
                  <span className="min-w-0">
                    <span className="block font-semibold text-slate-950">
                      {caregiverClientLabel(client.display_label, client.client_code, t("cg.visit.client"), shared)}
                    </span>
                    <span className="block text-sm text-slate-600">
                      {client.next_scheduled_starts_at
                        ? windowText(t, formatScheduledWindow(
                            client.next_scheduled_starts_at,
                            client.next_scheduled_ends_at,
                          ))
                        : t("cg.visit.notScheduledToday")}
                      {client.active_service_count === 1 ? null : ` · ${t("cg.visit.services.count", { n: client.active_service_count })}`}
                    </span>
                    {startTimingMessage(client.next_scheduled_starts_at, client.next_scheduled_ends_at, Date.now())
                      ? <span className="mt-1 block text-sm text-amber-800" aria-live="polite" data-testid="timing-warning">{timingText(t, startTimingMessage(client.next_scheduled_starts_at, client.next_scheduled_ends_at, Date.now()))}</span> : null}
                  </span>
                  {selected ? (
                    <Check
                      className="h-5 w-5 shrink-0 text-indigo-600"
                      aria-hidden="true"
                    />
                  ) : null}
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}

const STATUS_KEY: Record<"Ready" | "Visit in progress" | "Client confirmation" | "Saved", MessageKey> = {
  Ready: "cg.visit.status.ready", "Visit in progress": "cg.visit.status.inProgress", "Client confirmation": "cg.visit.status.confirmation", Saved: "cg.visit.status.saved",
};

function BrandHeader({
  agencyName,
  logoUrl,
  status,
}: {
  agencyName: string;
  logoUrl: string | null | undefined;
  status: "Ready" | "Visit in progress" | "Client confirmation" | "Saved";
}) {
  const { t } = useI18n();
  const initials = agencyName
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((word) => word[0]?.toUpperCase())
    .join("");

  return (
    <header className="flex items-center justify-between gap-3">
      <div className="flex min-w-0 items-center gap-3">
        {logoUrl ? (
          <img
            src={logoUrl}
            alt=""
            className="h-11 w-11 rounded-xl object-contain"
          />
        ) : (
          <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-[var(--color-accent,#4f46e5)] text-sm font-bold text-white shadow-sm">
            {initials || "SC"}
          </div>
        )}
        <div className="min-w-0">
          <p className="truncate font-bold text-slate-950">{agencyName}</p>
          <p className="truncate text-xs text-slate-500">
            {t("cg.visit.dual.header")}
          </p>
        </div>
      </div>
      <StatusBadge
        label={t(STATUS_KEY[status])}
        tone={
          status === "Visit in progress" || status === "Saved"
            ? "success"
            : status === "Client confirmation"
              ? "warning"
              : "info"
        }
      />
    </header>
  );
}

function Progress({ phase }: { phase: Phase }) {
  const { t } = useI18n();
  const current =
    phase === "select" || phase === "loading" ? 0 : phase === "active" ? 1 : 2;
  const complete = phase === "success";
  return (
    <div
      className="grid grid-cols-3 gap-2 border-b border-slate-200 pb-4"
      aria-label={t("cg.visit.progress.label")}
    >
      {([t("cg.visit.progress.start"), t("cg.visit.progress.visit"), t("cg.visit.progress.confirm")]).map((label, index) => {
        const done = complete || index < current;
        const selected = !complete && index === current;
        const selectedStyles = [
          "bg-indigo-600 text-white ring-indigo-100",
          "bg-emerald-600 text-white ring-emerald-100",
          "bg-violet-600 text-white ring-violet-100",
        ];
        return (
          <div key={label} className="text-center">
            <div
              className={cn(
                "mx-auto flex h-8 w-8 items-center justify-center rounded-full text-xs font-bold",
                done
                  ? "bg-emerald-600 text-white ring-4 ring-emerald-100"
                  : selected
                    ? `${selectedStyles[index]} ring-4`
                    : "bg-sky-50 text-sky-600 ring-2 ring-sky-100",
              )}
            >
              {done ? <Check className="h-4 w-4" /> : index + 1}
            </div>
            <p
              className={cn(
                "mt-1 text-xs",
                selected
                  ? "font-bold text-slate-900"
                  : done
                    ? "font-semibold text-emerald-700"
                    : "text-sky-700",
              )}
            >
              {label}
            </p>
          </div>
        );
      })}
    </div>
  );
}

export function ServiceVerificationPage() {
  const { t, language } = useI18n();
  const { user } = useAuth();
  const { activeOrganizationId, activeOrganization } = useOrganization();
  const queryClient = useQueryClient();
  const backend = useServiceVerificationBackend();

  const [phase, setPhase] = useState<Phase>("loading");
  const [selectedClientId, setSelectedClientId] = useState("");
  const [selectedServiceId, setSelectedServiceId] = useState("");
  const [selectedShiftId, setSelectedShiftId] = useState<string | null>(null);
  const [visitId, setVisitId] = useState<string | null>(null);
  const [endedVisit, setEndedVisit] = useState<EndedVisit | null>(null);
  const [confirmationMode, setConfirmationMode] =
    useState<ConfirmationMode>("signature");
  const [signerRole, setSignerRole] = useState<VisitSignerRole>("client");
  const [signatureKind, setSignatureKind] =
    useState<SignatureKind>("signature");
  const [signature, setSignature] = useState<string | null>(null);
  const [noSignerReason, setNoSignerReason] = useState("");
  const [noSignerNote, setNoSignerNote] = useState("");
  // Wave 1 (AWS only): reason for a visit with no scheduled shift, verbal confirmer's name, attestation tick.
  const [unscheduledReason, setUnscheduledReason] = useState("");
  const [serverWantsReason, setServerWantsReason] = useState(false);
  // R8: the list of clients not scheduled today stays closed behind one labelled link; unscheduled visits are provisional.
  const [showUnscheduled, setShowUnscheduled] = useState(false);
  const [verbalName, setVerbalName] = useState("");
  const [attested, setAttested] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [nowTick, setNowTick] = useState(() => Date.now());
  const [result, setResult] = useState<VisitResult | null>(null);
  // One key per intended action: retries of the same submission (double tap,
  // ambiguous network failure) reuse it so the server applies it once; any
  // change to what is being submitted gets a new key.
  const startKey = useRef(newIdempotencyKey());
  // The error banner sits at the top of the page but the Start button is far below it on a phone: bring a new error into view so a refused start is never silent.
  const errorRef = useRef<HTMLDivElement | null>(null);
  useEffect(() => { if (error) errorRef.current?.scrollIntoView?.({ block: "center", behavior: "smooth" }); }, [error]);
  const confirmKey = useRef(newIdempotencyKey());
  const scheduledServiceAppliedFor = useRef<string | null>(null);

  const activeVisitQuery = useQuery({
    queryKey: ["active-service-visit-v3", activeOrganizationId],
    queryFn: (): Promise<ActiveVisit | null> =>
      backend.getActiveVisit(activeOrganizationId!),
    enabled: !!user && !!activeOrganizationId,
  });

  const clientsQuery = useQuery({
    queryKey: ["assigned-visit-clients", activeOrganizationId],
    queryFn: (): Promise<AssignedClient[]> =>
      backend.listAssignedClients(activeOrganizationId!),
    enabled: !!user && !!activeOrganizationId && phase === "select",
  });

  const scheduledToday = useMemo(
    () =>
      (clientsQuery.data ?? []).filter((client) => !!client.next_scheduled_starts_at)
        .sort((a, b) => Date.parse(a.next_scheduled_starts_at!) - Date.parse(b.next_scheduled_starts_at!)),
    [clientsQuery.data],
  );
  const notScheduledToday = useMemo(
    () =>
      (clientsQuery.data ?? []).filter(
        (client) => !client.next_scheduled_starts_at,
      ),
    [clientsQuery.data],
  );

  // Only clients with an active service can be started at all; a client with none is never offered.
  const unscheduledChoices = useMemo(
    () => notScheduledToday.filter((client) => client.active_service_count > 0),
    [notScheduledToday],
  );

  const selectedClient = useMemo(
    () =>
      (clientsQuery.data ?? []).find(
        (client) => client.client_id === selectedClientId,
      ) ?? null,
    [clientsQuery.data, selectedClientId],
  );

  const servicesQuery = useQuery({
    queryKey: [
      "authorized-visit-services",
      activeOrganizationId,
      selectedClientId,
    ],
    queryFn: (): Promise<AuthorizedService[]> =>
      backend.listAuthorizedServices(activeOrganizationId!, selectedClientId),
    enabled: !!activeOrganizationId && !!selectedClientId && phase === "select",
  });

  const scheduledService = useMemo(
    () =>
      (servicesQuery.data ?? []).find(
        (service) =>
          !!selectedClient?.next_scheduled_service_id &&
          service.service_id === selectedClient.next_scheduled_service_id,
      ) ?? null,
    [selectedClient, servicesQuery.data],
  );

  const shiftsQuery = useQuery({
    queryKey: [
      "scheduled-shifts-for-visit",
      activeOrganizationId,
      selectedClientId,
    ],
    queryFn: (): Promise<ScheduledShift[]> =>
      backend.listScheduledShifts!(activeOrganizationId!, selectedClientId),
    // Only back ends that can list shifts offer the picker; others link the shift on the server.
    enabled:
      !!backend.listScheduledShifts &&
      !!activeOrganizationId &&
      !!selectedClientId &&
      phase === "select",
  });

  const selectedService = useMemo(
    () =>
      (servicesQuery.data ?? []).find(
        (service) => service.service_id === selectedServiceId,
      ) ?? null,
    [selectedServiceId, servicesQuery.data],
  );

  const active = activeVisitQuery.data;
  // One server figure for every step: before (chosen client and service), during (this visit), after (the ended visit).
  const visitHours = useVisitHours(backend, activeOrganizationId,
    phase === "select" && selectedClientId && selectedServiceId ? { clientId: selectedClientId, serviceId: selectedServiceId }
    : phase === "active" && active ? { visitId: active.visit_id }
    : (phase === "confirm" || phase === "success") && visitId ? { visitId } : null,
    phase === "active" ? 60_000 : undefined, phase);
  const elapsedSeconds = active
    ? Math.max(0, (nowTick - new Date(active.time_in).getTime()) / 1000)
    : 0;
  const projectedMinutes =
    (active?.confirmed_minutes_this_month ?? 0) + elapsedSeconds / 60;
  const authorizationMinutes = Math.round(
    Number(active?.max_monthly_hours ?? 0) * 60,
  );
  // 0079: the server computes the balance (the same records as the office figure); the local arithmetic is only the fallback for an older server.
  const remainingMinutes =
    active?.left_to_record_minutes ??
    caregiverLeftMinutes(authorizationMinutes, active?.confirmed_minutes_this_month ?? 0);
  const willExceed = !!active && projectedMinutes > authorizationMinutes;

  useEffect(() => {
    startKey.current = newIdempotencyKey();
  }, [selectedClientId, selectedServiceId]);

  useEffect(() => {
    confirmKey.current = newIdempotencyKey();
  }, [
    visitId,
    confirmationMode,
    signerRole,
    signatureKind,
    signature,
    noSignerReason,
    noSignerNote,
  ]);

  useEffect(() => {
    const interval = window.setInterval(() => setNowTick(Date.now()), 1000);
    return () => window.clearInterval(interval);
  }, []);

  useEffect(() => {
    if (
      activeVisitQuery.isLoading ||
      activeVisitQuery.isError ||
      phase === "success"
    )
      return;
    const visit = activeVisitQuery.data;
    if (!visit) {
      if (phase === "loading") setPhase("select");
      return;
    }

    setVisitId(visit.visit_id);
    if (
      visit.visit_status === "awaiting_signature" &&
      visit.time_out &&
      visit.worked_minutes
    ) {
      setEndedVisit({
        timeIn: visit.time_in,
        timeOut: visit.time_out,
        workedMinutes: visit.worked_minutes,
        clientCode: visit.client_code,
        clientName: visit.client_name,
        serviceCode: visit.service_code,
        serviceName: visit.service_name,
        visitNumber: visit.visit_number,
        scheduledStartsAt: visit.scheduled_starts_at,
        scheduledEndsAt: visit.scheduled_ends_at,
        timeOutEnteredByManager: !!visit.time_out_entered_by_manager,
      });
      setPhase("confirm");
    } else if (phase === "loading" || phase === "select") {
      setPhase("active");
    }
  }, [
    activeVisitQuery.data,
    activeVisitQuery.isError,
    activeVisitQuery.isLoading,
    phase,
  ]);

  useEffect(() => {
    const services = servicesQuery.data ?? [];
    if (services.length === 1) setSelectedServiceId(services[0]!.service_id);
    // Several services: start on the one the caregiver is scheduled for
    // today (once per client, so a deliberate change is not overridden).
    const scheduled = selectedClient?.next_scheduled_service_id;
    if (
      services.length > 1 &&
      selectedClient &&
      scheduledServiceAppliedFor.current !== selectedClient.client_id &&
      scheduled &&
      services.some((service) => service.service_id === scheduled)
    ) {
      scheduledServiceAppliedFor.current = selectedClient.client_id;
      setSelectedServiceId(scheduled);
      return;
    }
    if (
      services.length !== 1 &&
      !services.some((service) => service.service_id === selectedServiceId)
    ) {
      setSelectedServiceId("");
    }
  }, [selectedClient, selectedServiceId, servicesQuery.data]);

  useEffect(() => {
    const shifts = shiftsQuery.data ?? [];
    if (shifts.length === 1) setSelectedShiftId(shifts[0]!.shift_id);
    if (
      shifts.length !== 1 &&
      !shifts.some((shift) => shift.shift_id === selectedShiftId)
    ) {
      setSelectedShiftId(null);
    }
  }, [selectedShiftId, shiftsQuery.data]);

  // With exactly one visit scheduled today there is nothing to choose: it is selected, so the Start button is ready.
  useEffect(() => {
    if (phase !== "select" || selectedClientId || scheduledToday.length !== 1) return;
    setSelectedClientId(scheduledToday[0]!.client_id);
  }, [phase, selectedClientId, scheduledToday]);

  function invalidateVisitData() {
    void queryClient.invalidateQueries({
      queryKey: ["active-service-visit-v3", activeOrganizationId],
    });
    void queryClient.invalidateQueries({
      queryKey: ["assigned-visit-clients", activeOrganizationId],
    });
    void queryClient.invalidateQueries({
      queryKey: ["authorized-visit-services", activeOrganizationId],
    });
    void queryClient.invalidateQueries({
      queryKey: ["service-visit-report", activeOrganizationId],
    });
  }

  const wave1 = !!backend.wave1;
  // A visit with no scheduled shift is provisional and needs a reason. The server decides whether a shift matches;
  // the field shows when nothing is scheduled for this client, or when the server asked for a reason.
  const scheduleFree = !!visitHours?.scheduleFree || !!clientsQuery.data?.some((c) => c.schedule_free);
  const needsUnscheduledReason =
    wave1 && !scheduleFree && !selectedShiftId && (!selectedClient?.next_scheduled_starts_at || serverWantsReason);

  function chooseClient(clientId: string) {
    // Tapping the card that is already selected (for example the one chosen for you when only one visit is scheduled) must not reset the service, shift or reason.
    if (clientId === selectedClientId) return;
    setServerWantsReason(false);
    setUnscheduledReason("");
    scheduledServiceAppliedFor.current = null;
    setSelectedClientId(clientId);
    setSelectedServiceId("");
    setError(null);
  }

  async function startVisit() {
    if (!activeOrganizationId || !selectedClient || !selectedService || saving)
      return;
    if (needsUnscheduledReason && !isUnscheduledReasonValid(unscheduledReason)) return;
    setSaving(true);
    setError(null);
    try {
      const data = await backend.startVisit({
        organizationId: activeOrganizationId,
        clientId: selectedClient.client_id,
        serviceId: selectedService.service_id,
        scheduledShiftId: selectedShiftId ?? (selectedClient.next_scheduled_service_id === selectedService.service_id ? selectedClient.next_scheduled_shift_id ?? null : null),
        unscheduledReason: needsUnscheduledReason ? unscheduledReason.trim() : null,
        idempotencyKey: startKey.current,
      });
      if (data) setVisitId(data);
      invalidateVisitData();
      const refreshed = await activeVisitQuery.refetch();
      if (!refreshed.data)
        throw new Error(
          t("cg.visit.fail.timer"),
        );
      setPhase("active");
    } catch (cause) {
      const failure = normalizeError(cause, t("cg.visit.fail.start"));
      // The server found no matching shift and wants a reason: show the field instead of a dead end.
      if (wave1 && /reason is required to start a visit/i.test(failure)) setServerWantsReason(true);
      setError(language === "es" ? localizedFailure(cause, t("cg.visit.fail.start"), t, language) : failure);
    } finally {
      setSaving(false);
    }
  }

  async function endVisit() {
    if (!visitId || !active || saving) return;
    setSaving(true);
    setError(null);
    try {
      const ended = await backend.endVisit(visitId, activeOrganizationId ?? undefined);
      setEndedVisit({
        timeIn: ended.time_in,
        timeOut: ended.time_out,
        workedMinutes: ended.worked_minutes,
        clientCode: active.client_code,
        clientName: active.client_name,
        serviceCode: active.service_code,
        serviceName: active.service_name,
        visitNumber: active.visit_number,
        scheduledStartsAt: active.scheduled_starts_at,
        scheduledEndsAt: active.scheduled_ends_at,
        timeOutEnteredByManager: false,
      });
      setConfirmationMode("signature");
      setSignatureKind("signature");
      invalidateVisitData();
      setPhase("confirm");
    } catch (cause) {
      setError(language === "es" ? localizedFailure(cause, t("cg.visit.fail.end"), t, language) : normalizeError(cause, t("cg.visit.fail.end")));
    } finally {
      setSaving(false);
    }
  }

  function exceptionExplanation() {
    return [noSignerReason.trim(), noSignerNote.trim()]
      .filter(Boolean)
      .join(": ");
  }

  async function submitConfirmation() {
    if (!visitId || !activeOrganizationId || saving) return;
    if (confirmationMode === "signature" && signatureKind !== "verbal" && !signature) return;
    if (confirmationMode === "signature" && signatureKind === "verbal" && !verbalName.trim()) return;
    if (confirmationMode === "exception" && !noSignerReason) return;
    if (wave1 && !attested) return;

    setSaving(true);
    setError(null);
    try {
      const confirmed: VisitResult = await backend.confirmVisit({
        organizationId: activeOrganizationId,
        visitId,
        signerRole,
        method:
          confirmationMode === "signature"
            ? signatureKind === "assisted_mark"
              ? "assisted_mark"
              : signatureKind === "verbal"
                ? "verbal"
                : "draw"
            : "unable_to_confirm",
        signatureDataUrl:
          confirmationMode === "signature" && signatureKind !== "verbal" ? signature : null,
        typedSignerName:
          confirmationMode === "signature" && signatureKind === "verbal" ? verbalName.trim() : null,
        ...(wave1 ? { attested } : {}),
        reason:
          confirmationMode === "exception"
            ? exceptionExplanation()
            : confirmationMode === "signature" && signatureKind === "verbal"
              ? "Confirmed verbally; no signature or mark was collected"
              : null,
        idempotencyKey: confirmKey.current,
      });
      setResult(confirmed);
      setPhase("success");
      invalidateVisitData();
    } catch (cause) {
      setError(language === "es" ? localizedFailure(cause, t("cg.visit.fail.submit"), t, language) : normalizeError(cause, t("cg.visit.fail.submit")));
    } finally {
      setSaving(false);
    }
  }

  function reset() {
    setPhase("select");
    setSelectedClientId("");
    setSelectedServiceId("");
    setSelectedShiftId(null);
    setVisitId(null);
    setEndedVisit(null);
    setConfirmationMode("signature");
    setSignerRole("client");
    setSignatureKind("signature");
    setSignature(null);
    setNoSignerReason("");
    setNoSignerNote("");
    setUnscheduledReason("");
    setServerWantsReason(false);
    setVerbalName("");
    setAttested(false);
    setResult(null);
    setError(null);
    void activeVisitQuery.refetch();
  }

  if (!user) {
    return (
      <p className="text-sm text-slate-500">
        {t("cg.visit.signIn")}
      </p>
    );
  }

  if (activeVisitQuery.isError) {
    return (
      <Card className="mx-auto max-w-md rounded-3xl p-3">
        <BrandHeader
          agencyName={activeOrganization?.displayName ?? "SoCal Care Services"}
          logoUrl={activeOrganization?.logoUrl}
          status="Ready"
        />
        <div
          role="alert"
          className="mt-3 rounded-2xl border border-red-200 bg-red-50 p-3 text-sm text-red-800"
        >
          <p className="font-semibold">
            {t("cg.visit.err.openCheck.title")}
          </p>
          <p className="mt-1">
            {t("cg.visit.err.openCheck.body")}
          </p>
        </div>
      </Card>
    );
  }

  const headerStatus =
    phase === "active"
      ? "Visit in progress"
      : phase === "confirm"
        ? "Client confirmation"
        : phase === "success"
          ? "Saved"
          : "Ready";

  return (
    <div className="mx-auto max-w-md pb-20">

      <Card className="overflow-hidden rounded-3xl border-slate-200 p-3 shadow-sm sm:p-3">
        <div className="space-y-4">
          <BrandHeader
            agencyName={
              activeOrganization?.displayName ?? "SoCal Care Services"
            }
            logoUrl={activeOrganization?.logoUrl}
            status={headerStatus}
          />
          <Progress phase={phase} />

          {error ? (
            <div
              ref={errorRef}
              role="alert"
              className="rounded-2xl border border-red-200 bg-red-50 p-3 text-sm font-medium text-red-800"
            >
              {error}
            </div>
          ) : null}

          {phase === "loading" ? (
            <p className="py-8 text-center text-sm text-slate-500">
              {t("cg.visit.loading.visit")}
            </p>
          ) : null}

          {phase === "select" ? (
            <section
              className="space-y-4"
              aria-labelledby="select-visit-heading"
            >
              <div>
                <h1
                  id="select-visit-heading"
                  className="text-xl font-semibold text-slate-950"
                >
                  {t("cg.visit.select.title")}
                </h1>
                <p className="mt-1 text-sm text-slate-500">
                  {t("cg.visit.select.sub", { date: formatVisitDate(new Date(nowTick).toISOString()) })}
                </p>
              </div>

              {clientsQuery.isLoading ? (
                <p className="text-sm text-slate-500">{t("cg.visit.loading.visits")}</p>
              ) : null}
              {clientsQuery.isError ? (
                <p
                  role="alert"
                  className="rounded-2xl border border-red-200 bg-red-50 p-3 text-sm text-red-800"
                >
                  {t("cg.visit.err.visits")}
                </p>
              ) : null}
              {clientsQuery.isSuccess && clientsQuery.data.length === 0 ? (
                <div className="rounded-2xl border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900">
                  <p className="font-semibold">
                    {t("cg.visit.noClients.title")}
                  </p>
                  <p className="mt-1">
                    {t("cg.visit.noClients.body")}
                  </p>
                </div>
              ) : null}

              {clientsQuery.isSuccess && clientsQuery.data.length > 0 ? (
                <div className="space-y-4">
                  <ClientChoiceList
                    t={t}
                    heading={t("cg.visit.list.scheduled")}
                    emptyText={t("cg.visit.list.none")}
                    clients={scheduledToday}
                    selectedClientId={selectedClientId}
                    onChoose={chooseClient}
                  />
                  {unscheduledChoices.length > 0 ? (
                    <div>
                      <button
                        type="button"
                        aria-expanded={showUnscheduled}
                        onClick={() => setShowUnscheduled((open) => !open)}
                        className="inline-flex min-h-11 items-center text-sm font-medium text-indigo-700 underline underline-offset-2"
                      >
                        {t("cg.visit.list.unscheduledLink")}
                      </button>
                      {showUnscheduled ? (
                        <div className="mt-2 space-y-2" data-testid="unscheduled-path">
                          {scheduleFree ? null : (
                            <p className="rounded-2xl bg-amber-50 p-3 text-xs text-amber-900">
                              <span className="font-semibold">{t("cg.visit.list.provisional.label")}</span> {t("cg.visit.list.provisional.body")}
                            </p>
                          )}
                          <ClientChoiceList
                            t={t}
                            heading={t("cg.visit.list.unscheduled")}
                            clients={unscheduledChoices}
                            selectedClientId={selectedClientId}
                            onChoose={chooseClient}
                          />
                        </div>
                      ) : null}
                    </div>
                  ) : null}
                </div>
              ) : null}

              {selectedClient ? (
                <div
                  className="rounded-3xl border border-indigo-100 bg-gradient-to-br from-indigo-50 via-white to-sky-50 p-3 text-sm text-indigo-950 shadow-sm"
                  aria-label={t("cg.visit.details.label")}
                  role="group"
                >
                  <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-2">
                    <dt className="text-slate-500">{t("cg.visit.client")}</dt>
                    <dd className="font-semibold">
                      {caregiverClientShort(selectedClient.display_label ?? selectedClient.client_name, selectedClient.client_code)}
                    </dd>
                    <dt className="text-slate-500">{t("cg.visit.service")}</dt>
                    <dd className="min-w-0 break-words font-semibold">
                      {servicesQuery.isLoading
                        ? t("cg.visit.loadingShort")
                        : selectedService
                          ? `${selectedService.service_code} · ${selectedService.service_name}`
                          : (servicesQuery.data?.length ?? 0) > 1
                            ? t("cg.visit.chooseBelow")
                            : "—"}
                    </dd>
                    <dt className="text-slate-500">{t("cg.visit.date")}</dt>
                    <dd className="font-semibold">
                      {formatVisitDate(
                        selectedClient.next_scheduled_starts_at ??
                          new Date(nowTick).toISOString(),
                      )}
                    </dd>
                    <dt className="text-slate-500">{t("cg.visit.scheduled")}</dt>
                    <dd className="font-semibold">
                      {windowText(t, formatScheduledWindow(
                        selectedClient.next_scheduled_starts_at,
                        selectedClient.next_scheduled_ends_at,
                      ))}
                    </dd>
                  </dl>
                  {!selectedClient.next_scheduled_starts_at && !scheduleFree ? (
                    <p className="mt-3 rounded-xl bg-amber-50 p-3 text-xs text-amber-900">
                      {t("cg.visit.notOnSchedule")}
                    </p>
                  ) : null}

                  {(servicesQuery.data?.length ?? 0) > 1 ? (
                    <label className="mt-3 block text-sm font-semibold text-slate-700">
                      {t("cg.visit.svc.forVisit")}
                      <span className="mt-1 block text-xs font-normal text-slate-500">
                        {scheduledService
                          ? t("cg.visit.svc.scheduledToday", { service: `${scheduledService.service_code} · ${scheduledService.service_name}` })
                          : t("cg.visit.svc.many", { n: servicesQuery.data!.length })}
                      </span>
                      <select
                        aria-label={t("cg.visit.svc.forVisit")}
                        value={selectedServiceId}
                        onChange={(event) =>
                          setSelectedServiceId(event.target.value)
                        }
                        className="mt-2 min-h-14 w-full rounded-xl border border-slate-300 bg-og-card px-3 text-base text-slate-950"
                      >
                        <option value="">{t("cg.visit.svc.choose")}</option>
                        {(servicesQuery.data ?? []).map((service) => (
                          <option
                            key={service.service_id}
                            value={service.service_id}
                          >
                            {service.service_code} · {service.service_name}
                          </option>
                        ))}
                      </select>
                    </label>
                  ) : null}

                  {scheduledService &&
                  selectedService &&
                  selectedService.service_id !== scheduledService.service_id ? (
                    <p
                      role="status"
                      className="mt-3 rounded-xl bg-amber-50 p-3 text-xs text-amber-900"
                    >
                      {t("cg.visit.svc.notScheduled")}
                    </p>
                  ) : null}

                  {visitHours ? (
                    <div className="mt-3 space-y-3">
                      <VisitHoursPanel hours={visitHours} />
                      {!visitHours.canStart ? <p role="status" className="rounded-2xl bg-[#FFF0D2] p-4 text-center text-lg font-bold text-[#7A3B05]">{t("cg.visit.hours.callOffice")}</p> : null}
                    </div>
                  ) : selectedService ? (
                    <details className="mt-3" data-testid="caregiver-hours-details">
                    <summary className="inline-flex min-h-11 cursor-pointer items-center text-sm font-medium text-indigo-700 underline underline-offset-2">{t("cg.visit.hours.summary")}</summary>
                    <div className="mt-2 grid grid-cols-3 gap-2 text-center">
                      <div className="rounded-2xl border border-indigo-100 bg-indigo-100/70 p-2 text-indigo-950">
                        <p className="text-base font-bold">
                          {formatDuration(
                            Number(selectedService.max_monthly_hours) * 60,
                          )}
                        </p>
                        <p className="text-xs text-indigo-800">
                          {t("cg.visit.hours.authorized")}
                        </p>
                      </div>
                      <div className="rounded-2xl border border-sky-100 bg-sky-100/80 p-2 text-sky-950">
                        <p className="text-base font-bold">
                          {formatDuration(
                            Number(selectedService.hours_used_this_month) * 60,
                          )}
                        </p>
                        <p className="text-xs text-indigo-800">{t("cg.visit.hours.confirmed")}</p>
                      </div>
                      <div className="rounded-2xl border border-emerald-100 bg-emerald-100/80 p-2 text-emerald-950">
                        <p className="text-base font-bold">
                          {balanceText(t,
                            selectedService.left_to_record_minutes ??
                              caregiverLeftMinutes(
                                Number(selectedService.max_monthly_hours) * 60,
                                Number(selectedService.hours_used_this_month) * 60,
                              ),
                          )}
                        </p>
                        <p className="text-xs text-indigo-800">{t("cg.visit.hours.left")}</p>
                      </div>
                    </div>
                    <p className="mt-2 text-center text-xs text-slate-600" data-testid="caregiver-balance-note">
                      {selectedService.hours_left_minutes !== undefined && selectedService.hours_left_minutes !== null
                        ? caregiverDifferenceNote({
                            leftToRecordMinutes: selectedService.left_to_record_minutes ?? 0,
                            hoursLeftMinutes: selectedService.hours_left_minutes,
                            officePendingMinutes: selectedService.office_pending_minutes ?? 0,
                            officeReservedMinutes: selectedService.office_reserved_minutes ?? 0,
                          }, t)
                        : CAREGIVER_BALANCE_NOTE === "Counts confirmed time only. The office Hours left also deducts time that is Pending and Reserved for scheduled visits, so it can be lower." ? t("cg.visit.balance.note") : CAREGIVER_BALANCE_NOTE}
                    </p>
                    </details>
                  ) : null}
                </div>
              ) : null}

              {servicesQuery.isError ? (
                <p
                  role="alert"
                  className="rounded-2xl border border-red-200 bg-red-50 p-3 text-sm text-red-800"
                >
                  {t("cg.visit.err.services")}
                </p>
              ) : null}
              {selectedClient &&
              servicesQuery.isSuccess &&
              servicesQuery.data.length === 0 ? (
                <div className="rounded-2xl border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900">
                  <p className="font-semibold">
                    {t("cg.visit.noAuth.title", { who: caregiverClientShort(selectedClient.display_label ?? selectedClient.client_name, selectedClient.client_code) })}
                  </p>
                  <p className="mt-1">
                    {t("cg.visit.noAuth.body")}
                  </p>
                </div>
              ) : null}

              {shiftsQuery.isLoading ? (
                <p className="text-sm text-slate-500">
                  {t("cg.visit.loading.shifts")}
                </p>
              ) : null}
              {shiftsQuery.isError ? (
                <p className="rounded-2xl border border-red-200 bg-red-50 p-3 text-sm text-red-800">
                  {t("cg.visit.err.shifts")}
                </p>
              ) : null}

              {(shiftsQuery.data?.length ?? 0) > 0 ? (
                <div className="space-y-3">
                  <label className="block text-sm font-semibold text-slate-700">
                    {t("cg.visit.shift.label")}
                    {(shiftsQuery.data?.length ?? 0) > 1 ? (
                      <span className="mt-1 block text-xs font-normal text-slate-500">
                        {t("cg.visit.shift.multi")}
                      </span>
                    ) : null}
                  </label>
                  <div className="space-y-2">
                    {(shiftsQuery.data ?? []).map((shift) => (
                      <button
                        key={shift.shift_id}
                        type="button"
                        onClick={() => {
                          setSelectedShiftId(shift.shift_id);
                          setSelectedServiceId(shift.service_id);
                        }}
                        className={cn(
                          "w-full rounded-2xl border-2 p-3 text-left transition-colors",
                          selectedShiftId === shift.shift_id
                            ? "border-indigo-600 bg-indigo-50"
                            : "border-slate-200 bg-og-card hover:border-slate-300",
                        )}
                      >
                        <p className="font-semibold text-slate-950">
                          {formatScheduledTime(shift.starts_at, shift.ends_at)}
                        </p>
                        <p className="mt-1 text-xs text-slate-600">
                          {shift.service_code} · {shift.service_name}
                        </p>
                      </button>
                    ))}
                  </div>
                </div>
              ) : null}

              <div className="rounded-2xl bg-slate-50 p-3 text-center">
                <p className="text-xs font-semibold uppercase tracking-wide text-slate-500">
                  {t("cg.visit.time.pacific")}
                </p>
                <p className="mt-1 text-3xl font-semibold tabular-nums text-slate-950">
                  {formatClockTime(new Date(nowTick).toISOString())}
                </p>
                <p className="mt-1 text-xs text-slate-500">
                  {t("cg.visit.time.inNote")}
                </p>
              </div>

              {needsUnscheduledReason && selectedClient && selectedService ? (
                <div className="space-y-2 rounded-2xl border border-amber-200 bg-amber-50 p-3">
                  <label
                    htmlFor="unscheduled-reason"
                    className="block text-sm font-semibold text-amber-950"
                  >
                    {t("cg.visit.unsched.q")}
                  </label>
                  <textarea
                    id="unscheduled-reason"
                    value={unscheduledReason}
                    maxLength={500}
                    onChange={(event) => setUnscheduledReason(event.target.value)}
                    aria-describedby="unscheduled-reason-help"
                    className="min-h-20 w-full rounded-xl border border-amber-300 bg-og-card p-3 text-base text-slate-950"
                  />
                  <p id="unscheduled-reason-help" className="text-xs text-amber-900">
                    {t("cg.visit.unsched.help")}
                  </p>
                </div>
              ) : null}

              <Button
                type="button"
                className="min-h-14 w-full bg-emerald-600 text-base font-bold text-white shadow-lg shadow-emerald-100 hover:bg-emerald-700"
                disabled={
                  !selectedClient ||
                  !selectedService ||
                  saving ||
                  (needsUnscheduledReason && !isUnscheduledReasonValid(unscheduledReason)) ||
                  visitHours?.canStart === false
                }
                loading={saving}
                onClick={startVisit}
              >
                {t("cg.visit.dual.start")}
              </Button>
            </section>
          ) : null}

          {phase === "active" && active ? (
            <section
              className="space-y-4"
              aria-labelledby="active-visit-heading"
            >
              <div className="flex items-center justify-between gap-3">
                <div>
                  <h1
                    id="active-visit-heading"
                    className="text-xl font-semibold text-slate-950"
                  >
                    {t("cg.visit.active.title")}
                  </h1>
                  <p className="mt-1 text-sm text-slate-500">
                    {t("cg.visit.active.locked")}
                  </p>
                </div>
                <span className="flex items-center gap-2 rounded-full bg-emerald-100 px-3 py-2 text-sm font-extrabold uppercase tracking-wide text-emerald-800 ring-2 ring-emerald-200">
                  <span className="h-3 w-3 animate-pulse rounded-full bg-emerald-600 ring-4 ring-emerald-200" />{" "}
                  {t("cg.visit.live")}
                </span>
              </div>

              <div className="space-y-3 rounded-2xl border border-slate-200 bg-slate-50 p-3">
                <div>
                  <p className="text-xs font-semibold uppercase tracking-wide text-slate-500">
                    {t("cg.visit.client")}
                  </p>
                  <p className="mt-1 text-lg font-bold text-slate-950">
                    {caregiverClientShort(active.client_name, active.client_code)}
                  </p>
                </div>
                <div>
                  <p className="text-xs font-semibold uppercase tracking-wide text-slate-500">
                    {t("cg.visit.service")}
                  </p>
                  <p className="mt-1 text-lg font-bold text-slate-950">
                    {active.service_code} · {active.service_name}
                  </p>
                </div>
              </div>

              <div className="mx-auto flex h-56 w-56 flex-col items-center justify-center rounded-full border-8 border-sky-100 bg-gradient-to-br from-white to-sky-50 text-center shadow-xl shadow-sky-100/70 ring-4 ring-sky-50">
                <p className="text-xs font-semibold uppercase tracking-wide text-slate-500">
                  {t("cg.visit.timeIn")}
                </p>
                <p className="mt-1 text-3xl font-semibold tabular-nums text-slate-950">
                  {formatClockTime(active.time_in)}
                </p>
                <p className="mt-2 rounded-full bg-sky-100 px-3 py-1 font-mono text-sm font-bold tabular-nums text-sky-800">
                  {t("cg.visit.elapsed", { time: formatElapsed(elapsedSeconds) })}
                </p>
              </div>

              <p className="text-center text-sm text-slate-600">
                {active.scheduled_starts_at ? t("cg.visit.scheduledShiftPrefix") : ""}
                <span className="font-semibold text-slate-900">
                  {windowText(t, formatScheduledWindow(
                    active.scheduled_starts_at,
                    active.scheduled_ends_at,
                  ))}
                </span>
              </p>

              {visitHours ? (
                <div className="space-y-3">
                  <EndByReminder hours={visitHours} />
                  <VisitHoursPanel hours={visitHours} />
                </div>
              ) : willExceed ? (
                <div className="flex gap-3 rounded-2xl border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900">
                  <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0" />
                  <p>
                    {t("cg.visit.exceed")}
                  </p>
                </div>
              ) : (
                <div className="rounded-3xl border border-emerald-200 bg-emerald-50 p-3 text-center shadow-sm">
                  <p className="text-3xl font-extrabold tabular-nums text-emerald-800">
                    {balanceText(t, remainingMinutes)}
                  </p>
                  <p className="mt-1 text-sm font-semibold text-emerald-900">
                    {t("cg.visit.leftMonth")}
                  </p>
                  <details className="mt-1 text-xs text-emerald-900">
                    <summary className="inline-flex min-h-[44px] md:min-h-[32px] cursor-pointer items-center underline">{t("cg.visit.details")}</summary>
                    <p>{CAREGIVER_BALANCE_NOTE === "Counts confirmed time only. The office Hours left also deducts time that is Pending and Reserved for scheduled visits, so it can be lower." ? t("cg.visit.balance.note") : CAREGIVER_BALANCE_NOTE}</p>
                  </details>
                </div>
              )}

              {endTimingMessage(active.scheduled_ends_at, nowTick) ? <p className="rounded-xl bg-amber-50 p-3 text-center text-sm text-amber-900" aria-live="polite" data-testid="timing-warning">{timingText(t, endTimingMessage(active.scheduled_ends_at, nowTick))}</p> : null}
              <Button
                type="button"
                className="min-h-14 w-full bg-rose-600 text-base font-bold text-white shadow-lg shadow-rose-100 hover:bg-rose-700"
                loading={saving}
                onClick={endVisit}
              >
                {t("cg.visit.dual.end")}
              </Button>
              <p className="text-center text-xs text-slate-500">
                {t("cg.visit.timeOutNote")}
              </p>
            </section>
          ) : null}

          {phase === "confirm" && endedVisit ? (
            <section
              className="space-y-4"
              aria-labelledby="confirm-visit-heading"
            >
              <div>
                <h1
                  id="confirm-visit-heading"
                  className="text-xl font-semibold text-slate-950"
                >
                  {t("cg.visit.confirm.title")}
                </h1>
                <p className="mt-1 text-sm text-slate-500">
                  {t("cg.visit.confirm.sub")}
                </p>
              </div>

              {endedVisit.timeOutEnteredByManager ? (
                <div className="flex gap-3 rounded-2xl border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900">
                  <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0" />
                  <p>
                    {t("cg.visit.confirm.managerOut")}
                  </p>
                </div>
              ) : null}

              <dl
                aria-label={t("cg.visit.confirm.aria")}
                className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-2 rounded-2xl border border-slate-200 bg-og-card p-3 text-sm"
              >
                <dt className="text-slate-500">{t("cg.visit.client")}</dt>
                <dd className="font-semibold text-slate-950">{caregiverClientShort(endedVisit.clientName, endedVisit.clientCode)}</dd>
                <dt className="text-slate-500">{t("cg.visit.service")}</dt>
                <dd className="font-semibold text-slate-950">
                  {endedVisit.serviceCode} · {endedVisit.serviceName}
                </dd>
                <dt className="text-slate-500">{t("cg.visit.date")}</dt>
                <dd className="font-semibold text-slate-950">{formatVisitDate(endedVisit.timeIn)}</dd>
                {endedVisit.scheduledStartsAt && endedVisit.scheduledEndsAt ? (
                  <>
                    <dt className="text-slate-500">{t("cg.visit.confirm.scheduledShift")}</dt>
                    <dd className="font-semibold text-slate-950">
                      {windowText(t, formatScheduledWindow(
                        endedVisit.scheduledStartsAt,
                        endedVisit.scheduledEndsAt,
                      ))}
                    </dd>
                  </>
                ) : null}
                <dt className="text-slate-500">{t("cg.visit.confirm.actualIn")}</dt>
                <dd className="font-semibold text-slate-950">{formatClockTime(endedVisit.timeIn)}</dd>
                <dt className="text-slate-500">{t("cg.visit.confirm.actualOut")}</dt>
                <dd className="font-semibold text-slate-950">{formatClockTime(endedVisit.timeOut)}</dd>
                <dt className="border-t border-slate-200 pt-2 text-slate-500">{t("cg.visit.confirm.total")}</dt>
                <dd className="border-t border-slate-200 pt-2 font-bold text-slate-950">
                  {formatDuration(endedVisit.workedMinutes)}
                </dd>
              </dl>

              {visitHours ? <VisitHoursPanel hours={visitHours} /> : null}

              {confirmationMode === "signature" ? (
                <div className="space-y-4">
                  <label className="block text-sm font-semibold text-slate-700">
                    {t("cg.visit.person.label")}
                    <select
                      aria-label={t("cg.visit.person.label")}
                      value={signerRole}
                      onChange={(event) =>
                        setSignerRole(event.target.value as VisitSignerRole)
                      }
                      className="mt-2 min-h-12 w-full rounded-xl border border-slate-300 bg-og-card px-3 text-base"
                    >
                      <option value="client">{t("cg.visit.role.client")}</option>
                      <option value="parent">{t("cg.visit.role.parent")}</option>
                      <option value="guardian">{t("cg.visit.role.guardian")}</option>
                      <option value="authorized_representative">
                        {t("cg.visit.role.rep")}
                      </option>
                    </select>
                  </label>
                  <div>
                    <p className="text-sm font-semibold text-slate-700">
                      {t("cg.visit.method.choose")}
                    </p>
                  </div>
                  <div role="radiogroup" aria-label={t("cg.visit.method.group")} className="grid grid-cols-2 gap-3">
                    {([
                      ["signature", t("cg.visit.method.sign"), <PenLine key="p" className="mb-2 h-8 w-8" />, "min-h-24"],
                      ["assisted_mark", t("cg.visit.method.mark"), <Hand key="h" className="mb-2 h-8 w-8" />, "min-h-24"],
                      ...(wave1 ? [["verbal", t("cg.visit.method.verbal"), null, "col-span-2 min-h-16"]] : []),
                    ] as Array<[SignatureKind, string, ReactNode, string]>).map(([kind, label, icon, size]) => (
                      <label
                        key={kind}
                        className={cn(
                          "flex cursor-pointer flex-col items-center justify-center rounded-2xl border-2 p-3 text-sm font-semibold focus-within:ring-2 focus-within:ring-indigo-500",
                          size,
                          signatureKind === kind
                            ? "border-indigo-600 bg-indigo-50 text-indigo-950"
                            : "border-slate-200 bg-og-card text-slate-700",
                        )}
                      >
                        <input
                          type="radio"
                          name="confirmation-method"
                          value={kind}
                          checked={signatureKind === kind}
                          onChange={() => {
                            setSignatureKind(kind);
                            setSignature(null);
                          }}
                          className="sr-only"
                        />
                        {icon}
                        {label}
                      </label>
                    ))}
                  </div>
                  {signatureKind === "verbal" ? (
                    <div className="space-y-3 rounded-2xl border border-amber-200 bg-amber-50 p-3">
                      <p className="text-sm text-amber-950">
                        {t("cg.visit.verbal.note")}
                      </p>
                      <label className="block text-sm font-semibold text-amber-950">
                        {t("cg.visit.verbal.name")}
                        <input
                          aria-label={t("cg.visit.verbal.nameAria")}
                          value={verbalName}
                          maxLength={200}
                          onChange={(event) => setVerbalName(event.target.value)}
                          className="mt-2 min-h-12 w-full rounded-xl border border-amber-300 bg-og-card px-3 text-base text-slate-950"
                        />
                      </label>
                    </div>
                  ) : null}
                  {signatureKind !== "verbal" ? (
                  <div className="rounded-2xl bg-slate-50 p-3 text-center">
                    <Hand
                      className="mx-auto h-9 w-9 text-indigo-600"
                      aria-hidden="true"
                    />
                    <p className="mt-2 font-semibold text-slate-900">
                      {signatureKind === "assisted_mark"
                        ? t("cg.visit.pad.mark")
                        : t("cg.visit.pad.sign")}
                    </p>
                  </div>
                  ) : null}
                  {signatureKind !== "verbal" ? (
                    <>
                      <div className="rounded-2xl border border-slate-200 bg-og-card p-3 text-sm text-slate-700">
                        By signing or making a mark, I confirm that the service and
                        times shown above are correct.
                      </div>
                      <SignaturePad key={signatureKind} onChange={setSignature} />
                    </>
                  ) : null}
                  {wave1 ? (
                    <label className="flex min-h-12 items-start gap-3 rounded-2xl border border-slate-200 bg-og-card p-3 text-sm text-slate-800">
                      <input
                        type="checkbox"
                        checked={attested}
                        onChange={(event) => setAttested(event.target.checked)}
                        className="mt-0.5 h-6 w-6 shrink-0"
                      />
                      <span>{ATTESTATION_TEXT}</span>
                    </label>
                  ) : null}
                  <Button
                    type="button"
                    className="min-h-14 w-full text-base"
                    disabled={
                      saving ||
                      (wave1 && !attested) ||
                      (signatureKind === "verbal" ? !verbalName.trim() : !signature)
                    }
                    loading={saving}
                    onClick={submitConfirmation}
                  >
                    {t("cg.visit.dual.confirm")}
                  </Button>
                  <button
                    type="button"
                    onClick={() => {
                      setConfirmationMode("exception");
                      setSignature(null);
                      setError(null);
                    }}
                    className="min-h-12 w-full rounded-xl border border-slate-300 bg-og-card px-4 text-sm font-semibold text-slate-700"
                  >
                    {t("cg.visit.unable")}
                  </button>
                </div>
              ) : (
                <div className="space-y-4 rounded-2xl border border-amber-200 bg-amber-50 p-3">
                  <div className="flex gap-3 text-amber-950">
                    <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0" />
                    <div>
                      <p className="font-semibold">{t("cg.visit.unver.title")}</p>
                      <p className="mt-1 text-sm">
                        {t("cg.visit.unver.body")}
                      </p>
                    </div>
                  </div>
                  <label className="block text-sm font-semibold text-amber-950">
                    {t("cg.visit.unver.why")}
                    <select
                      aria-label={t("cg.visit.unver.why")}
                      value={noSignerReason}
                      onChange={(event) =>
                        setNoSignerReason(event.target.value)
                      }
                      className="mt-2 min-h-12 w-full rounded-xl border border-amber-300 bg-og-card px-3 text-base text-slate-950"
                    >
                      <option value="">{t("cg.visit.unver.choose")}</option>
                      {(wave1 ? NO_SIGNER_REASONS_WAVE1 : NO_SIGNER_REASONS).map((reason) => (
                        <option key={reason} value={reason}>{REASON_KEY[reason] ? t(REASON_KEY[reason]!) : reason}</option>
                      ))}
                    </select>
                  </label>
                  <label className="block text-sm font-semibold text-amber-950">
                    {t("cg.visit.unver.brief")}
                    <textarea
                      aria-label={t("cg.visit.unver.briefAria")}
                      value={noSignerNote}
                      maxLength={500}
                      onChange={(event) => setNoSignerNote(event.target.value)}
                      className="mt-2 min-h-20 w-full rounded-xl border border-amber-300 bg-og-card p-3 text-base text-slate-950"
                    />
                  </label>
                  {wave1 ? (
                    <label className="flex min-h-12 items-start gap-3 rounded-xl border border-amber-300 bg-og-card p-3 text-sm text-slate-800">
                      <input
                        type="checkbox"
                        checked={attested}
                        onChange={(event) => setAttested(event.target.checked)}
                        className="mt-0.5 h-6 w-6 shrink-0"
                      />
                      <span>{ATTESTATION_TEXT}</span>
                    </label>
                  ) : null}
                  <Button
                    type="button"
                    className="min-h-14 w-full text-base"
                    disabled={!noSignerReason || !noSignerNote.trim() || saving || (wave1 && !attested)}
                    loading={saving}
                    onClick={submitConfirmation}
                  >
                    {t("cg.visit.unver.submit")}
                  </Button>
                  <button
                    type="button"
                    onClick={() => {
                      setConfirmationMode("signature");
                      setNoSignerReason("");
                      setNoSignerNote("");
                    }}
                    className="min-h-11 w-full text-sm font-semibold text-amber-950 underline underline-offset-2"
                  >
                    {t("cg.visit.unver.back")}
                  </button>
                </div>
              )}
            </section>
          ) : null}

          {phase === "success" && result && endedVisit ? (
            <section
              className="space-y-4 text-center"
              aria-labelledby="visit-saved-heading"
            >
              <CheckCircle2 className="mx-auto h-12 w-12 text-emerald-600" />
              <div>
                <h1
                  id="visit-saved-heading"
                  className="text-xl font-semibold text-slate-950"
                >
                  {confirmationMode === "exception" ||
                  (wave1 && result.status === "administrator_review")
                    ? t("cg.visit.done.review")
                    : signatureKind === "verbal" ? t("cg.visit.done.visit") : t("cg.visit.done.signature")}
                </h1>
                <p className="mt-2 text-sm text-slate-500">
                  {visitHours
                    ? (confirmationMode === "exception" || (wave1 && result.status === "administrator_review") ? t("cg.visit.hours.officeReview") : null)
                    : confirmationMode === "exception"
                    ? t("cg.visit.done.subNone")
                    : wave1 && result.status === "administrator_review"
                      ? t("cg.visit.done.subReview")
                      : result.billable_minutes < result.worked_minutes
                      ? t("cg.visit.done.subDiff")
                      : t("cg.visit.done.subOk")}
                </p>
              </div>
              <div className="rounded-2xl bg-slate-50 p-3 text-left text-sm">
                <p className="font-semibold text-slate-950">
                  {caregiverClientLabel(endedVisit.clientName, endedVisit.clientCode, t("cg.visit.client"))} · {endedVisit.serviceName}
                </p>
                <p className="mt-1 text-slate-600">
                  {formatClockTime(endedVisit.timeIn)}–
                  {formatClockTime(endedVisit.timeOut)} ·{" "}
                  {formatDuration(endedVisit.workedMinutes)}
                </p>
                {endedVisit.visitNumber ? (
                  <p className="mt-1 text-xs text-slate-400">
                    {endedVisit.visitNumber}
                  </p>
                ) : null}
              </div>
              {visitHours ? <VisitHoursPanel hours={visitHours} /> : null}
              <StatusBadge
                label={
                  result.status === "administrator_review"
                    ? t("cg.visit.badge.review")
                    : t("cg.visit.badge.confirmed")
                }
                tone={
                  result.status === "administrator_review"
                    ? "warning"
                    : "success"
                }
              />
              {/* With the server hours shown, the caregiver sees only those and whether the office will review: no billing figures, rules or reasons. */}
              {visitHours ? null : result.outcome ? (
                (() => {
                  const methodLabel = methodText(t, result.outcome.confirmation_method);
                  const clean = result.status === "signed";
                  return (
                    <>
                      <dl
                        aria-label={t("cg.visit.result.aria")}
                        className="grid grid-cols-2 gap-2 rounded-2xl border border-slate-200 p-3 text-left text-sm"
                      >
                        <dt className="text-slate-500">{t("cg.visit.result.worked")}</dt>
                        <dd className="font-semibold text-slate-950">{formatDuration(result.worked_minutes)}</dd>
                        <dt className="text-slate-500">{t("cg.visit.result.confirmed")}</dt>
                        <dd className="font-semibold text-slate-950">{formatDuration(result.outcome.verified_minutes)}</dd>
                        <dt className="text-slate-500">{t("cg.visit.result.billable")}</dt>
                        <dd className="font-semibold text-slate-950">{formatDuration(result.outcome.billable_minutes)}</dd>
                        <dt className="text-slate-500">{t("cg.visit.result.authLeft")}</dt>
                        <dd className="font-semibold text-slate-950">{balanceText(t, result.remaining_minutes)}</dd>
                        <dt className="text-slate-500">{t("cg.visit.result.confirmedBy")}</dt>
                        <dd className="font-semibold text-slate-950">{methodLabel}</dd>
                        <dt className="text-slate-500">{t("cg.visit.result.billing")}</dt>
                        <dd className="font-semibold text-slate-950">{clean ? t("cg.visit.result.billingReady") : t("cg.visit.result.needsReview")}</dd>
                        <dd className="col-span-2 text-xs text-slate-500">
                          {clean
                            ? t("cg.visit.result.readyNote")
                            : t("cg.visit.result.reviewNote")}
                        </dd>
                      </dl>
                      {result.outcome.review_reasons.length > 0 ? (
                        <ul
                          aria-label={t("cg.visit.result.whyAria")}
                          className="space-y-2 rounded-2xl border border-amber-200 bg-amber-50 p-3 text-left text-sm text-amber-950"
                        >
                          {result.outcome.review_reasons.map((code) => {
                            const text = reasonText(t, code, { methodLabel, ruleMinutes: result.outcome!.rule_minutes });
                            return <li key={code}>{text}</li>;
                          })}
                        </ul>
                      ) : null}
                    </>
                  );
                })()
              ) : (
              <dl
                aria-label={t("cg.visit.result.aria")}
                className="grid grid-cols-2 gap-2 rounded-2xl border border-slate-200 p-3 text-left text-sm"
              >
                <dt className="text-slate-500">{t("cg.visit.result.worked")}</dt>
                <dd className="font-semibold text-slate-950">
                  {formatDuration(result.worked_minutes)}
                </dd>
                <dt className="text-slate-500">{t("cg.visit.result.billable")}</dt>
                <dd className="font-semibold text-slate-950">
                  {formatDuration(result.billable_minutes)}
                </dd>
                <dt className="text-slate-500">{t("cg.visit.result.billing")}</dt>
                <dd className="font-semibold text-slate-950">
                  {result.status === "signed"
                    ? t("cg.visit.result.billingReady")
                    : t("cg.visit.result.needsReview")}
                </dd>
                <dd className="col-span-2 text-xs text-slate-500">
                  {result.status === "signed"
                    ? t("cg.visit.result.readyNote")
                    : t("cg.visit.result.reviewNote")}
                </dd>
              </dl>
              )}
              <div className="flex items-start gap-3 rounded-2xl border border-slate-200 p-3 text-left text-xs text-slate-600">
                <LockKeyhole className="mt-0.5 h-4 w-4 shrink-0" />
                <p>
                  {t("cg.visit.result.lock")}
                </p>
              </div>
              <Button type="button" className="min-h-12 w-full" onClick={reset}>
                {t("cg.visit.result.next")}
              </Button>
            </section>
          ) : null}

          <footer className="flex flex-wrap items-center justify-center gap-x-4 gap-y-2 border-t border-slate-100 pt-4 text-center text-xs text-slate-400">
            <span className="flex items-center gap-1.5">
              <Clock3 className="h-3.5 w-3.5" /> {t("cg.visit.foot.timestamps")}
            </span>
            <span className="flex items-center gap-1.5">
              <ShieldCheck className="h-3.5 w-3.5" /> {t("cg.visit.foot.audit")}
            </span>
          </footer>
        </div>
      </Card>
      {backend.kind === "aws" && phase === "select" && user && activeOrganizationId ? (
        <RecentVisits backend={backend} organizationId={activeOrganizationId} userId={user.id} clientNames={new Map((clientsQuery.data ?? []).map((c) => [c.client_id, c.client_name]))} />
      ) : null}
      {backend.kind === "aws" && phase === "select" ? <CaregiverAccessHelp /> : null}
    </div>
  );
}
