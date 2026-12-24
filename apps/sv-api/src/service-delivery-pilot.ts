/**
 * serviceDelivery access mode. The routes exist only where the CDK switch `serviceDelivery` is ON; this decides WHO may use them.
 *   owner (the default, fail-closed): only an active organization_owner of the agency named in the request may use the administrative routes; the caregiver-operational routes answer
 *          403 to everyone, so no caregiver punch behaviour changes. A refused caller sees the same answer whether the agency is unknown, they are not a member, or their role is lower.
 *   management: the office routes follow their own database permission checks (Owner, Manager, Administrator, Scheduler as each permission is granted); the caregiver-operational routes stay closed.
 *   all:     every route follows its own database permission checks, exactly as built (the full release).
 * The role comes from the database (get_my_context(), bound to the verified Cognito subject); nothing the browser sends decides it.
 */
export type ServiceDeliveryAccess = "owner" | "management" | "all";
export type PilotClass = "admin" | "caregiver";

/** The seventeen serviceDelivery routes (0162-0164 add four: operational overrides and care reports). admin = office/management; caregiver = used from the caregiver's own phone. */
export const SERVICE_DELIVERY_ROUTES: Readonly<Record<string, PilotClass>> = {
  "GET /v1/utilisation": "admin",
  "GET /v1/service-delivery": "admin",
  "GET /v1/service-concurrent-care": "admin",
  "GET /v1/concurrent-care": "admin",
  "POST /v1/concurrent-care/commands": "admin",
  "GET /v1/concurrent-care/hours": "admin",
  "POST /v1/services/{serviceId}/concurrent-care": "admin",
  "POST /v1/utilisation/settings": "admin",
  "POST /v1/utilisation/plans": "admin",
  "GET /v1/visits/{visitId}/time-changes": "admin",
  "POST /v1/visits/{visitId}/time-change": "admin",
  "POST /v1/visit-punch/unscheduled": "caregiver",
  "GET /v1/my-pickup-decisions": "caregiver",
  "GET /v1/operational-overrides": "admin",
  "POST /v1/operational-overrides/commands": "admin",
  "GET /v1/care-reports": "caregiver",
  "POST /v1/care-reports/commands": "caregiver",
};

export function parseServiceDeliveryAccess(value: string | undefined): ServiceDeliveryAccess {
  const v = value?.trim();
  if (v === undefined || v === "" || v === "owner") return "owner";
  if (v === "all") return "all";
  if (v === "management") return "management";
  throw new Error("SERVICE_DELIVERY_ACCESS must be owner, management or all");
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
/** The agency a request names: ?organizationId= on a read, organizationId in the JSON body on a write. Anything else is no agency (refused). */
export function requestedOrganization(event: { queryStringParameters?: Record<string, string | undefined> | null; body?: string | null; isBase64Encoded?: boolean }): string | null {
  const fromQuery = event.queryStringParameters?.organizationId;
  if (typeof fromQuery === "string") return UUID.test(fromQuery) ? fromQuery.toLowerCase() : null;
  if (!event.body) return null;
  try {
    const raw = event.isBase64Encoded ? Buffer.from(event.body, "base64").toString("utf8") : event.body;
    const o = (JSON.parse(raw) as { organizationId?: unknown }).organizationId;
    return typeof o === "string" && UUID.test(o) ? o.toLowerCase() : null;
  } catch { return null; }
}

/** true = the caller may proceed. */
export function pilotAllows(cls: PilotClass, memberships: readonly { organizationId?: string; role?: string }[], organizationId: string | null): boolean {
  if (cls === "caregiver") return false;
  if (!organizationId) return false;
  return memberships.some((m) => m.organizationId?.toLowerCase() === organizationId && m.role === "organization_owner");
}
