import { randomUUID } from "node:crypto";
import {
  claimsFromHttpApiEvent,
  PrincipalError,
  principalFromClaims,
  withPrincipal,
  type AuthenticatedPrincipal,
} from "@carelik/auth/server";
import type { ApiConfig } from "./config";
import type { ConnectionSource } from "./db";
import { toApiError } from "./errors";
import type { EvidenceStore } from "./evidence";
import { unavailableIdentityAdmin, type IdentityAdmin } from "./identity";
import type { SendEmail as SendEmailFn } from "./notify";
import { errorBody, json, type HttpApiEvent, type HttpResult } from "./http";
import { applyOfficeAccess } from "./office-access";
import { ROUTES } from "./routes";
import { SERVICE_DELIVERY_ROUTES, pilotAllows, requestedOrganization } from "./service-delivery-pilot";

export interface LogRecord {
  readonly level: "info" | "warn" | "error";
  readonly requestId: string;
  readonly apiRequestId: string | null;
  readonly route: string;
  readonly status: number;
  readonly durationMs: number;
  readonly errorCode?: string;
  readonly sqlState?: string;
  /** Object-store failures only: the AWS error name (never its message). */
  readonly storageError?: string;
}

/**
 * Logging policy: one structured line per request with route TEMPLATE,
 * status, latency, request IDs and error codes. Never: bodies, query strings,
 * path values, headers, tokens, claims, signature bytes, names, notes, or
 * database error messages (they can echo input values).
 */
export type Logger = (record: LogRecord) => void;
export const consoleLogger: Logger = (record) => console.log(JSON.stringify(record));

export interface HandlerDeps {
  readonly config: Pick<ApiConfig, "issuer" | "appClientIds" | "dbSetRole"> & Partial<Pick<ApiConfig, "serviceDeliveryAccess">>;
  readonly db: ConnectionSource;
  readonly evidence: EvidenceStore;
  readonly identity?: IdentityAdmin;
  /** Sends one email through the email function (only where an agency environment has one). Absent = signing-link emails are unavailable. */
  readonly email?: { readonly send: SendEmailFn; readonly appOrigin: string };
  readonly log?: Logger;
  readonly now?: () => number;
}

export function createHandler(deps: HandlerDeps) {
  const log = deps.log ?? consoleLogger;
  const now = deps.now ?? Date.now;

  return async function handler(event: HttpApiEvent): Promise<HttpResult> {
    const started = now();
    const requestId = randomUUID();
    const routeKey = typeof event?.routeKey === "string" ? event.routeKey : "unknown";
    const finish = (result: HttpResult, extra: Partial<LogRecord> = {}) => {
      log({
        level: result.statusCode >= 500 ? "error" : result.statusCode >= 400 ? "warn" : "info",
        requestId,
        apiRequestId: event?.requestContext?.requestId ?? null,
        route: ROUTES[routeKey] ? routeKey : "unmatched",
        status: result.statusCode,
        durationMs: now() - started,
        ...extra,
      });
      return result;
    };

    const route = ROUTES[routeKey];
    if (!route) return finish(json(404, errorBody("not_found", "No such endpoint."), requestId));

    // Public care-request/offer links use 256-bit opaque tokens and deliberately
    // do not require a Cognito account. Every other route still requires the
    // API Gateway JWT authorizer plus this defense-in-depth claims check.
    let principal: AuthenticatedPrincipal | null = null;
    if (!route.public) {
      try {
        principal = principalFromClaims(claimsFromHttpApiEvent(event), {
          issuer: deps.config.issuer,
          clientIds: deps.config.appClientIds,
        }, Math.floor(now() / 1000));
      } catch (error) {
        const reason = error instanceof PrincipalError ? error.reason : "missing_claims";
        return finish(json(401, errorBody("unauthenticated", "Sign in again to continue."), requestId), { errorCode: reason });
      }
    }

    // Owner preview of the Parent Portal (0157): `?previewRepresentative=<id>` on a GET family route. It is refused on every other kind of request. The database checks that this STAFF member holds care_requests.manage in the
    // parent's own agency, audits the start of a preview, then runs the rest of the transaction as that parent, READ-ONLY. A preview can therefore never sign, request, cancel or mark anything.
    const previewParam = event.queryStringParameters?.previewRepresentative;
    let preview: { representativeId: string; record: boolean } | null = null;
    if (previewParam !== undefined) {
      if (!principal || route.public || route.mutating || !routeKey.startsWith("GET /v1/family/") || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(previewParam)) {
        return finish(json(403, errorBody("forbidden", "A preview is read-only and only shows the Parent Portal."), requestId), { errorCode: "preview_refused" });
      }
      preview = { representativeId: previewParam, record: routeKey === "GET /v1/family/me" };
    }

    // serviceDelivery routes: in the owner pilot only an active owner of the named agency may use the office routes, and the caregiver-operational routes are closed to everyone.
    const pilotClass = SERVICE_DELIVERY_ROUTES[routeKey];
    const sdAccess = deps.config.serviceDeliveryAccess ?? "owner";
    if (pilotClass && sdAccess !== "all") {
      // management: the office routes follow their own database permission checks (owner, manager, administrator ... as granted); the caregiver routes stay closed. owner: only the agency's Owner.
      let allowed = sdAccess === "management" && pilotClass === "admin" && principal !== undefined && principal !== null;
      if (sdAccess === "owner" && principal && pilotClass === "admin") {
        const memberships = await deps.db.connect().then(async (c) => {
          let broken = false;
          try { return await withPrincipal(c, principal!, async (db) => (await db.query("select organization_id as \"organizationId\", role::text as role from ogevia_api.get_my_context()")).rows as { organizationId?: string; role?: string }[], { requestId, ...(deps.config.dbSetRole ? { setRole: deps.config.dbSetRole } : {}) }); }
          catch (e) { broken = !(e as { code?: unknown })?.code; throw e; }
          finally { c.release(broken ? true : undefined); }
        }).catch(() => []);
        allowed = pilotAllows("admin", memberships, requestedOrganization(event));
      }
      if (!allowed) return finish(json(403, errorBody("forbidden", "This screen is not turned on for your agency yet."), requestId), { errorCode: "service_delivery_pilot" });
    }

    try {
      const body = await route.handle({
        event,
        evidence: deps.evidence,
        identity: deps.identity ?? unavailableIdentityAdmin,
        ...(principal ? { callerSub: principal.sub } : {}),
        ...(deps.email ? { email: deps.email } : {}),
        tx: async (work) => {
          const client = await deps.db.connect();
          let broken = false;
          try {
            if (principal) {
              // office access first (0171): it must be checked as the STAFF member, before a preview switches the transaction to the parent
              const guarded = (async (db: Parameters<typeof work>[0]) => {
                await applyOfficeAccess(db, routeKey, event);
                if (preview) await db.query("select ogevia_api.begin_family_preview($1, $2)", [preview.representativeId, preview.record]);
                return work(db);
              }) as typeof work;
              return await withPrincipal(client, principal, guarded, {
                requestId,
                ...(deps.config.dbSetRole ? { setRole: deps.config.dbSetRole } : {}),
              });
            }
            await client.query("begin");
            try {
              if (deps.config.dbSetRole) await client.query(`set local role ${deps.config.dbSetRole}`);
              const result = await work(client);
              await client.query("commit");
              return result;
            } catch (error) {
              await client.query("rollback");
              throw error;
            }
          } catch (error) {
            // Connection-level failures poison the client; destroy it.
            broken = !(error as { code?: unknown })?.code;
            throw error;
          } finally {
            client.release(broken ? true : undefined);
          }
        },
      });
      return finish(json(route.status ?? 200, body, requestId));
    } catch (error) {
      const apiError = toApiError(error);
      const sqlState = (error as { code?: unknown })?.code;
      return finish(json(apiError.status, errorBody(apiError.code, apiError.message, apiError.reason), requestId), {
        errorCode: apiError.code,
        ...(apiError.storageError ? { storageError: apiError.storageError } : {}),
        ...(typeof sqlState === "string" && /^[0-9A-Z]{5}$/.test(sqlState) ? { sqlState } : {}),
      });
    }
  };
}
