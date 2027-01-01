// Server-side office access (0171). For an office-limited person every signed-in request starts here:
//   READS run with the database's row scope on, so rows of other offices do not exist for any query they make. The header Office box narrows the same way.
//   WRITES run unscoped (overlap and limit checks must see everything), so every record a write names is checked first; a write nobody has mapped is REFUSED (fail closed).
import type { Queryable } from "@carelik/auth/server";
import { ApiError } from "./errors";
import type { HttpApiEvent } from "./http";

/** Lists the database itself narrows to the caller's offices (and to the header selection), and creates the database places in the caller's office. */
export const OFFICE_FILTERED_ROUTES: ReadonlySet<string> = new Set([
  "GET /v1/clients", "GET /v1/clients/directory", "POST /v1/clients",
  "GET /v1/caregivers", "POST /v1/caregivers", "GET /v1/caregiver-employment", "GET /v1/caregiver-services", "GET /v1/onboarding/overview",
  "GET /v1/shifts", "POST /v1/shifts",
  "GET /v1/people-facets", "GET /v1/offices", "GET /v1/client-offices", "GET /v1/office-branding", "GET /v1/staff",
]);

/** Lists the header Office box does not narrow. */
const OFFICE_UNNARROWED: ReadonlySet<string> = new Set(["GET /v1/people-facets", "GET /v1/offices", "GET /v1/office-branding"]);

/** Routes that carry no record of a client, caregiver or shift: the caller's own account and agency-wide settings and catalogues. */
export const OFFICE_NEUTRAL_ROUTES: ReadonlySet<string> = new Set([
  "GET /v1/me", "POST /v1/me/display-name", "POST /v1/me/staff-invitations/{organizationId}/accept", "GET /v1/me/language", "POST /v1/me/language",
  "GET /v1/me/signin-email/{token}", "POST /v1/me/signin-email/{token}/confirm",
  "GET /v1/branding", "GET /v1/branding/logo", "GET /v1/appearance", "POST /v1/appearance/me",
  "GET /v1/services", "GET /v1/service-concurrent-care", "GET /v1/client-types", "GET /v1/client-document-types", "GET /v1/document-types", "GET /v1/experience-tags",
  "GET /v1/staff-types", "GET /v1/role-permissions", "GET /v1/location-data", "GET /v1/visit-rules", "GET /v1/verification-settings", "GET /v1/compliance/settings",
  "GET /v1/document-requirements", "GET /v1/onboarding/requirements", "GET /v1/work-hour-policy",
  "GET /v1/notification-preferences", "POST /v1/notification-preferences", "GET /v1/my-sms", "POST /v1/my-sms",
  "GET /v1/office-access", "POST /v1/office-access/grants", "POST /v1/office-access/enforcement", "GET /v1/office-access/history",
  // 0172 agency-wide settings (starting radius, main office, where a service is offered): their permissions (organization.update, services.manage) belong to the Owner only,
  // who is never office-limited. The database permission check answers everyone else. GET /v1/office-profile stays a scoped read; the two caregiver routes are record routes.
  "POST /v1/office-profile", "POST /v1/services/{serviceId}/offices",
  // 0176: Owner only (overrides.manage), and the Owner is never office-limited. The database answers everyone else "no".
  "GET /v1/shift-override", "POST /v1/shift-override/preview", "POST /v1/shift-override",
]);

/** Reads that stay closed to limited staff: they list people from account and staff tables that carry no office. */
export const OFFICE_CLOSED_READS: ReadonlySet<string> = new Set([
  "GET /v1/accounts", "GET /v1/staff/duplicates", "GET /v1/staff/merge-preview", "GET /v1/staff-merges", "GET /v1/imports",
  "GET /v1/care-alert-staff",      // staff names; choosing who receives care alerts is already closed to limited staff
]);
/** POSTs that only read (or build a download from reads): run scoped like a GET. */
export const OFFICE_READ_POSTS: ReadonlySet<string> = new Set(["POST /v1/matching/candidates", "POST /v1/readiness/evaluate", "POST /v1/exports", "POST /v1/continuity/pack"]);
/** Writes on the caller's own notices. */
const OWN_WRITES: ReadonlySet<string> = new Set(["POST /v1/notifications/read", "POST /v1/notification-center/mark", "POST /v1/care-notifications/read"]);
/** Writes that name their records only in the body: allowed only when the body names at least one, and every one passes. */
export const OFFICE_BODY_ROUTES: ReadonlySet<string> = new Set([
  "POST /v1/care-portals", "POST /v1/care-portals/revoke", "POST /v1/availability/overrides", "POST /v1/shift-series",
  "POST /v1/shift-actions/bulk-cancel", "POST /v1/shift-actions/archive", "POST /v1/shift-actions/restore", "POST /v1/visit-exceptions/bulk-resolve",
]);

interface Target { readonly from: "path" | "body"; readonly field: string; readonly kind: string; readonly write?: boolean; /** body field holding a list of objects that carry `field` */ readonly list?: string; readonly optional?: boolean }
const path = (field: string, kind: string): Target => ({ from: "path", field, kind });
const body = (field: string, kind: string, extra: Partial<Target> = {}): Target => ({ from: "body", field, kind, ...extra });
/** Kinds office_record_gate (0171) knows; every other kind goes to office_target_gate (0175). */
const RECORD_GATE_KINDS: ReadonlySet<string> = new Set(["client", "caregiver", "visit"]);
/** Actions 0175 opens to office-limited staff: every record named must be in an office they can change (a caregiver being assigned needs view only, as for shifts).
 *  The action's own permission check is unchanged. A database without 0175 keeps them closed. */
export const OFFICE_ACTION_ROUTES: Readonly<Record<string, readonly Target[]>> = {
  "POST /v1/assignments": [body("clientId", "client"), body("caregiverRecordId", "caregiver", { write: false })],
  "POST /v1/assignments/{assignmentId}/end": [path("assignmentId", "assignment")],
  "POST /v1/assignments/{assignmentId}/family-relationship": [path("assignmentId", "assignment")],
  "POST /v1/documents/requests": [body("caregiverRecordId", "caregiver")],
  "POST /v1/documents/{documentId}/cancel": [path("documentId", "staff_document")],
  "POST /v1/documents/{documentId}/versions": [path("documentId", "staff_document")],
  "POST /v1/document-versions/{versionId}/review": [path("versionId", "staff_document_version")],
  "POST /v1/client-document-versions/{versionId}/review": [path("versionId", "client_document_version")],
  "POST /v1/client-service-holds/{holdId}/release": [path("holdId", "service_hold")],
  "POST /v1/billing-rounding/adjustments": [body("visitId", "visit", { optional: true }), body("authorizationLineageId", "authorization_lineage", { optional: true })],
  "POST /v1/billing-rounding/adjustments/{adjustmentId}/void": [path("adjustmentId", "billing_adjustment")],
  "POST /v1/billing-approvals/{approvalId}/void": [path("approvalId", "billing_approval")],
  "POST /v1/visit-review-decisions/{decisionId}/revoke": [path("decisionId", "review_decision")],
  "POST /v1/visit-confirmation-requests/{requestId}/revoke": [path("requestId", "confirmation_request")],
  "POST /v1/visit-confirmation-requests/{requestId}/paper": [path("requestId", "confirmation_request")],
  "POST /v1/late-confirmations/{lateConfirmationId}/review": [path("lateConfirmationId", "late_confirmation")],
  "POST /v1/caregiver-services": [body("caregiverRecordId", "caregiver")],
  "POST /v1/caregiver-services/{approvalId}/revoke": [path("approvalId", "service_approval")],
  "POST /v1/caregiver-services/bulk-approve": [body("caregiverRecordId", "caregiver", { list: "pairs" })],
};
/** Caregiver self-service. For a caregiver who also holds an office role (0101), their OWN work is not office-limited; anyone else, and anyone else's record, gets the normal rule. */
export const CAREGIVER_OWN_ROUTES: Readonly<Record<string, "self" | "shiftId" | "visitId">> = {
  "POST /v1/visits": "self", "POST /v1/visit-punch": "self", "POST /v1/visit-punch/unscheduled": "self", "POST /v1/label-punch/preview": "self", "POST /v1/label-punch": "self",
  "POST /v1/availability/requests": "self", "POST /v1/availability/requests/{requestId}/withdraw": "self",
  "POST /v1/my-shifts/{shiftId}/callout": "shiftId", "POST /v1/shifts/{shiftId}/pickup": "self", "POST /v1/shifts/{shiftId}/pickup/withdraw": "self",
  "POST /v1/visits/{visitId}/end": "visitId", "POST /v1/visits/{visitId}/confirm": "visitId", "POST /v1/visits/{visitId}/punch-corrections": "visitId",
  "POST /v1/visits/{visitId}/signature-session": "visitId", "POST /v1/visits/{visitId}/sign": "visitId", "POST /v1/visits/{visitId}/sign-later": "visitId",
};
export type RecordKind = "client" | "caregiver" | "shift" | "visit" | "authorization" | "care_request" | "series" | "pickup" | "exception" | "punch_correction" | "availability_request" | "representative";
const ENTITY: ReadonlyArray<readonly [string, RecordKind]> = [["clientId", "client"], ["caregiverRecordId", "caregiver"], ["shiftId", "shift"]];
/** Path ids of WRITE routes. Reads by these ids need no gate: the row scope already hides the record. */
const WRITE_IDS: ReadonlyArray<readonly [string, string, RecordKind]> = [
  ["/v1/visits/", "visitId", "visit"], ["/v1/authorizations/", "authorizationId", "authorization"], ["/v1/care-requests/", "requestId", "care_request"],
  ["/v1/shift-series/", "seriesId", "series"], ["/v1/shift-pickups/", "requestId", "pickup"], ["/v1/visit-exceptions/", "exceptionId", "exception"],
  ["/v1/punch-corrections/", "requestId", "punch_correction"], ["/v1/availability/requests/", "requestId", "availability_request"],
];
/** Ids a body or query may carry. A caregiver chosen FOR something needs view only. */
const NAMED: ReadonlyArray<readonly [string, RecordKind, boolean]> = [
  ["clientId", "client", true], ["shiftId", "shift", true], ["shiftIds", "shift", true], ["exceptionIds", "exception", true],
  ["caregiverRecordId", "caregiver", false], ["caregiverRecordIds", "caregiver", false],
];
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export type OfficeRule =
  | { readonly rule: "neutral" | "filtered" | "scoped" | "body" | "closed" | "action" }
  | { readonly rule: "record"; readonly kind: RecordKind; readonly param: string };

/** How a route is protected. */
export function officeRule(routeKey: string): OfficeRule {
  if (OFFICE_NEUTRAL_ROUTES.has(routeKey) || OWN_WRITES.has(routeKey)) return { rule: "neutral" };
  if (OFFICE_FILTERED_ROUTES.has(routeKey)) return { rule: "filtered" };
  if (routeKey.includes("/v1/public/")) return { rule: "closed" };
  if (routeKey.includes("/v1/family/")) return { rule: "closed" };
  if (OFFICE_ACTION_ROUTES[routeKey]) return { rule: "action" };
  const write = !routeKey.startsWith("GET ");
  for (const [param, kind] of ENTITY) if (routeKey.includes(`{${param}}`)) return { rule: "record", kind, param };
  if (OFFICE_READ_POSTS.has(routeKey)) return { rule: "scoped" };
  if (!write) return { rule: OFFICE_CLOSED_READS.has(routeKey) ? "closed" : "scoped" };
  for (const [prefix, param, kind] of WRITE_IDS) if (routeKey.startsWith(`POST ${prefix}{${param}}`)) return { rule: "record", kind, param };
  return { rule: OFFICE_BODY_ROUTES.has(routeKey) ? "body" : "closed" };
}

function bodyOf(event: HttpApiEvent): Record<string, unknown> {
  try {
    const raw = event.isBase64Encoded ? Buffer.from(event.body ?? "", "base64").toString("utf8") : event.body ?? "";
    const value = JSON.parse(raw) as unknown;
    return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {};
  } catch { return {}; }
}

async function gateNamed(db: Queryable, from: Record<string, unknown>, write: boolean): Promise<number> {
  let seen = 0;
  for (const [key, kind, edits] of NAMED) {
    const value = from[key];
    for (const id of Array.isArray(value) ? value.slice(0, 500) : [value]) {
      if (typeof id !== "string" || !UUID.test(id)) continue;
      seen += 1;
      await db.query("select ogevia_api.office_record_gate($1, $2, $3)", [kind, id, write && edits]);
    }
  }
  return seen;
}

/** Every record an action names, checked one by one; an action that names none it can check falls back to the closed rule. */
async function gateAction(db: Queryable, targets: readonly Target[], event: HttpApiEvent): Promise<void> {
  const sent = bodyOf(event);
  let seen = 0;
  let missing = false;
  for (const target of targets) {
    const list = target.list ? sent[target.list] : undefined;
    const values: unknown[] = target.from === "path" ? [event.pathParameters?.[target.field]]
      : !target.list ? [sent[target.field]]
        : Array.isArray(list) && list.length > 0 && list.length <= 200 ? list.map((x) => (x as Record<string, unknown> | null)?.[target.field]) : [undefined];
    for (const id of values) {
      if (typeof id !== "string" || !UUID.test(id)) { missing ||= !target.optional; continue; }
      seen += 1;
      if (RECORD_GATE_KINDS.has(target.kind)) await db.query("select ogevia_api.office_record_gate($1, $2, $3)", [target.kind, id, target.write !== false]);
      else await db.query("select ogevia_api.office_target_gate($1, $2)", [target.kind, id]);
    }
  }
  if (seen === 0 || missing) await db.query("select ogevia_api.office_route_gate($1)", [true]);
}

/** Runs at the start of every signed-in transaction, before the route's own work. A database without 0171 is left exactly as it was. */
export async function applyOfficeAccess(db: Queryable, routeKey: string, event: HttpApiEvent): Promise<void> {
  const applied = ((await db.query("select to_regprocedure('ogevia_api.office_route_gate(boolean)') is not null as ok")).rows[0] as { ok?: boolean } | undefined)?.ok === true;
  if (!applied) return;

  // A staff member previewing the Parent Portal: the client (or the parent's clients) must be theirs to view. No row scope: the transaction becomes the parent's.
  const preview = event.queryStringParameters?.previewRepresentative;
  if (preview !== undefined) {
    const client = event.pathParameters?.clientId;
    if (client && UUID.test(client)) await db.query("select ogevia_api.office_record_gate($1, $2, $3)", ["client", client, false]);
    else await db.query("select ogevia_api.office_record_gate($1, $2, $3)", ["representative", preview, false]);
    return;
  }

  const rule = officeRule(routeKey);
  if (rule.rule === "neutral") return;
  const own = CAREGIVER_OWN_ROUTES[routeKey];
  if (own) {
    const id = own === "self" ? null : event.pathParameters?.[own];
    if (id === null || (id && UUID.test(id))) {
      const kind = own === "self" ? "self" : own === "shiftId" ? "shift" : "visit";
      if (((await db.query("select ogevia_api.office_own_work($1, $2) as ok", [kind, id])).rows[0] as { ok?: boolean } | undefined)?.ok === true) return;
    }
  }
  if (rule.rule === "action") {
    const gaps = ((await db.query("select to_regprocedure('ogevia_api.office_target_gate(text,uuid)') is not null as ok")).rows[0] as { ok?: boolean } | undefined)?.ok === true;
    if (!gaps) await db.query("select ogevia_api.office_route_gate($1)", [true]);
    else await gateAction(db, OFFICE_ACTION_ROUTES[routeKey]!, event);
    return;
  }
  const read = routeKey.startsWith("GET ") || OFFICE_READ_POSTS.has(routeKey);
  if (rule.rule === "closed") await db.query("select ogevia_api.office_route_gate($1)", [!read]);
  else if (rule.rule === "record") {
    const id = event.pathParameters?.[rule.param];
    if (id && UUID.test(id)) await db.query("select ogevia_api.office_record_gate($1, $2, $3)", [rule.kind, id, !read]);
    else await db.query("select ogevia_api.office_route_gate($1)", [!read]);
  }
  // records named outside the path, so a forged id in a body or query is refused the same way
  if (!routeKey.includes("/v1/family/") && !routeKey.includes("/v1/public/") && rule.rule !== "closed") {
    const seen = await gateNamed(db, read ? { ...event.queryStringParameters, ...bodyOf(event) } : bodyOf(event), !read);
    if (rule.rule === "body" && seen === 0) await db.query("select ogevia_api.office_route_gate($1)", [true]);
  }

  // Row scope for reads. The header Office box narrows lists, never a record opened directly, and never the whole office set a person screen writes back.
  if (!read || routeKey.includes("/v1/family/") || routeKey.includes("/v1/public/")) return;
  let office: string | null = null;
  const chosen = event.queryStringParameters?.officeScope;   // not "office": several reports already use that name for their own filter
  if (chosen !== undefined && (rule.rule === "scoped" || (rule.rule === "filtered" && !OFFICE_UNNARROWED.has(routeKey)))) {
    if (!UUID.test(chosen)) throw new ApiError(400, "bad_request", "officeScope is invalid.");
    office = chosen;
  }
  await db.query("select ogevia_api.office_begin_read($1)", [office]);
}

/** The office named for a new record: checked like the header box, so it must be one the person may see. A database without 0171 has no rule to feed. */
export async function selectOfficeForCreate(db: Queryable, officeId: string): Promise<void> {
  const has = ((await db.query("select to_regprocedure('ogevia_api.office_select(uuid)') is not null as ok")).rows[0] as { ok?: boolean } | undefined)?.ok === true;
  if (has) await db.query("select ogevia_api.office_select($1)", [officeId]);
}
