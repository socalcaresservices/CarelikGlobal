// The family / authorised-representative routes (pending migration 0140) are added to an environment's API only when `features.familyAccess` is on. off in TEST code and in production before its release; all are JWT-only (none is public).
import { Template } from "aws-cdk-lib/assertions";
import { describe, expect, it } from "vitest";
import { ROUTES } from "../../../apps/sv-api/src/routes.js";
import { buildOgeviaApp } from "../lib/app.js";
import { ENVIRONMENTS, type OgeviaEnvironmentConfig } from "../lib/config.js";
import { SERVICE_VERIFICATION_ROUTES } from "../lib/service-verification-api-stack.js";
import { newApp, PRD_BEFORE_RELEASES } from "./helpers.js";

const routes = (cfg: OgeviaEnvironmentConfig) => {
  const api = buildOgeviaApp(newApp(), cfg, "plan").find((p) => p.stack.stackName.endsWith("-ServiceVerificationApi"))!;
  return Object.values(Template.fromStack(api.stack).findResources("AWS::ApiGatewayV2::Route")).map((r) => ({ key: (r.Properties as { RouteKey: string }).RouteKey, auth: (r.Properties as { AuthorizationType?: string }).AuthorizationType }));
};
const KEYS = [
  "GET /v1/family/me", "POST /v1/family/sticker", "GET /v1/family/clients/{clientId}/home", "GET /v1/family/clients/{clientId}/schedule", "GET /v1/family/clients/{clientId}/requests",
  "POST /v1/family/clients/{clientId}/requests/check", "POST /v1/family/clients/{clientId}/requests", "POST /v1/family/clients/{clientId}/requests/{requestId}/cancel",
  "GET /v1/family/clients/{clientId}/visits", "GET /v1/family/clients/{clientId}/notifications", "POST /v1/family/clients/{clientId}/notifications/read",
  "GET /v1/clients/{clientId}/family-access", "POST /v1/clients/{clientId}/family-access", "POST /v1/family-access/{representativeId}/resend",
  "POST /v1/family-access/entitlements/{entitlementId}/hours", "POST /v1/family-access/entitlements/{entitlementId}/revoke",
];
describe("family access route switch", () => {
  it("are JWT-only routes, present in the API route table", () => {
    expect(SERVICE_VERIFICATION_ROUTES.filter((r) => r.feature === "familyAccess").map((r) => `${r.method} ${r.path}`).sort()).toEqual([...KEYS].sort());
    for (const k of KEYS) { expect(ROUTES[k], k).toBeTruthy(); expect(ROUTES[k]!.public ?? false).toBe(false); }
  });
  it("is off in TEST code and in production before its release, and with the switch on adds exactly those routes behind the JWT authorizer", () => {
    for (const env of [ENVIRONMENTS.prod, PRD_BEFORE_RELEASES]) {
      expect(env.features.familyAccess ?? false).toBe(false);
      const off = routes(env); for (const k of KEYS) expect(off.map((r) => r.key)).not.toContain(k);
      const on = routes({ ...env, features: { ...env.features, familyAccess: true } } as OgeviaEnvironmentConfig);
      expect(on.length).toBe(off.length + KEYS.length);
      for (const k of KEYS) expect(on.find((r) => r.key === k)).toMatchObject({ auth: "JWT" });
    }
  });
});

// 0141 (switch familySigning): relationship and signing authority. A separate switch so the already-deployed familyAccess stage is untouched.
const SIGNING_KEYS = ["POST /v1/family-access/entitlements/{entitlementId}/details", "GET /v1/family/clients/{clientId}/visits/{visitId}/signing", "POST /v1/family/clients/{clientId}/visits/{visitId}/sign",
  "GET /v1/family/clients/{clientId}/signature-summary", "GET /v1/family-signing/settings", "POST /v1/family-signing/settings", "GET /v1/family-signing/unsigned"];
describe("family signing route switch", () => {
  it("is a JWT-only route in the API route table", () => {
    expect(SERVICE_VERIFICATION_ROUTES.filter((r) => r.feature === "familySigning").map((r) => `${r.method} ${r.path}`).sort()).toEqual([...SIGNING_KEYS].sort());
    for (const k of SIGNING_KEYS) { expect(ROUTES[k], k).toBeTruthy(); expect(ROUTES[k]!.public ?? false).toBe(false); }
  });
  it("is off in TEST code and in production before its release, and with the switch on adds exactly those routes behind the JWT authorizer", () => {
    for (const env of [ENVIRONMENTS.prod, PRD_BEFORE_RELEASES]) {
      expect(env.features.familySigning ?? false).toBe(false);
      const off = routes(env); for (const k of SIGNING_KEYS) expect(off.map((r) => r.key)).not.toContain(k);
      const on = routes({ ...env, features: { ...env.features, familySigning: true } } as OgeviaEnvironmentConfig);
      expect(on.length).toBe(off.length + SIGNING_KEYS.length);
      for (const k of SIGNING_KEYS) expect(on.find((r) => r.key === k)).toMatchObject({ auth: "JWT" });
    }
  });
});

// 0144 (switch language, R66): the person's own language preference. Separate switch so it can be released on its own, then used by every portal.
const LANGUAGE_KEYS = ["GET /v1/me/language", "POST /v1/me/language"];
describe("language route switch", () => {
  it("is a JWT-only route, OFF everywhere, and with the switch on adds exactly the two routes", () => {
    expect(SERVICE_VERIFICATION_ROUTES.filter((r) => r.feature === "language").map((r) => `${r.method} ${r.path}`).sort()).toEqual([...LANGUAGE_KEYS].sort());
    for (const k of LANGUAGE_KEYS) { expect(ROUTES[k], k).toBeTruthy(); expect(ROUTES[k]!.public ?? false).toBe(false); }
    for (const env of [ENVIRONMENTS.prod, PRD_BEFORE_RELEASES]) {
      expect(env.features.language ?? false).toBe(false);
      const off = routes(env); for (const k of LANGUAGE_KEYS) expect(off.map((r) => r.key)).not.toContain(k);
      const on = routes({ ...env, features: { ...env.features, language: true } } as OgeviaEnvironmentConfig);
      expect(on.length).toBe(off.length + LANGUAGE_KEYS.length);
      for (const k of LANGUAGE_KEYS) expect(on.find((r) => r.key === k)).toMatchObject({ auth: "JWT" });
    }
  });
});

// 0157 (switch parentPortalOffice): the Owner/Management Parent Portal section. Its own switch so the reviewed familyAccess / familySigning release is not widened.
const OFFICE_KEYS = ["GET /v1/family-office/parents", "GET /v1/family-office/responses", "GET /v1/family-office/activity"];
describe("parent portal office route switch", () => {
  it("is a JWT-only route in the API route table", () => {
    expect(SERVICE_VERIFICATION_ROUTES.filter((r) => r.feature === "parentPortalOffice").map((r) => `${r.method} ${r.path}`).sort()).toEqual([...OFFICE_KEYS].sort());
    for (const k of OFFICE_KEYS) { expect(ROUTES[k], k).toBeTruthy(); expect(ROUTES[k]!.public ?? false).toBe(false); }
  });
  it("is off in TEST code and in production before its release, and with the switch on adds exactly those routes behind the JWT authorizer", () => {
    for (const env of [ENVIRONMENTS.prod, PRD_BEFORE_RELEASES]) {
      expect(env.features.parentPortalOffice ?? false).toBe(false);
      const off = routes(env); for (const k of OFFICE_KEYS) expect(off.map((r) => r.key)).not.toContain(k);
      const on = routes({ ...env, features: { ...env.features, parentPortalOffice: true } } as OgeviaEnvironmentConfig);
      expect(on.length).toBe(off.length + OFFICE_KEYS.length);
      for (const k of OFFICE_KEYS) expect(on.find((r) => r.key === k)).toMatchObject({ auth: "JWT" });
    }
  });
});
