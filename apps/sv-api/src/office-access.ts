// Server-side office access (0171). The database filters or checks the functions it wraps; this module decides what the API does with everything else:
// a route that has no office rule is REFUSED to staff who are limited to certain offices, so a route nobody has classified fails closed.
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
]);

const ENTITY: ReadonlyArray<readonly [string, "client" | "caregiver" | "shift"]> = [["clientId", "client"], ["caregiverRecordId", "caregiver"], ["shiftId", "shift"]];
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export type OfficeRule =
  | { readonly rule: "neutral" | "filtered" | "closed" }
  | { readonly rule: "record"; readonly kind: "client" | "caregiver" | "shift"; readonly param: string };

/** How a route is protected. Family and public routes have their own rules; they are "closed" only for office-limited STAFF. */
export function officeRule(routeKey: string): OfficeRule {
  if (OFFICE_NEUTRAL_ROUTES.has(routeKey)) return { rule: "neutral" };
  if (OFFICE_FILTERED_ROUTES.has(routeKey)) return { rule: "filtered" };
  if (!routeKey.includes("/v1/family") && !routeKey.includes("/v1/public/")) {
    for (const [param, kind] of ENTITY) if (routeKey.includes(`{${param}}`)) return { rule: "record", kind, param };
  }
  return { rule: "closed" };
}

/** Runs at the start of every signed-in transaction, before the route's own work. A database without 0171 is left exactly as it was. */
export async function applyOfficeAccess(db: Queryable, routeKey: string, event: HttpApiEvent): Promise<void> {
  const applied = ((await db.query("select to_regprocedure('ogevia_api.office_route_gate(boolean)') is not null as ok")).rows[0] as { ok?: boolean } | undefined)?.ok === true;
  if (!applied) return;
  const rule = officeRule(routeKey);
  const write = !routeKey.startsWith("GET ");
  if (rule.rule === "closed") await db.query("select ogevia_api.office_route_gate($1)", [write]);
  else if (rule.rule === "record") {
    const id = event.pathParameters?.[rule.param];
    if (id && UUID.test(id)) await db.query("select ogevia_api.office_record_gate($1, $2, $3)", [rule.kind, id, write]);
    else await db.query("select ogevia_api.office_route_gate($1)", [write]);
  }
  const office = event.queryStringParameters?.office;
  if (office !== undefined && rule.rule === "filtered") {
    if (!UUID.test(office)) throw new ApiError(400, "bad_request", "office is invalid.");
    await db.query("select ogevia_api.office_select($1)", [office]);
  }
}
