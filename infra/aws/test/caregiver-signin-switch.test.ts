// The caregiver contact/sign-in admin routes (pending migration 0127) are added to an environment's API only when `features.caregiverSignIn` is on. off in TEST code and in production before its release.
// The identity function gains exactly two Cognito actions, on the one pool, and nothing else.
import { Template } from "aws-cdk-lib/assertions";
import { describe, expect, it } from "vitest";
import { ROUTES } from "../../../apps/sv-api/src/routes.js";
import { buildOgeviaApp } from "../lib/app.js";
import { ENVIRONMENTS, type OgeviaEnvironmentConfig } from "../lib/config.js";
import { SERVICE_VERIFICATION_ROUTES } from "../lib/service-verification-api-stack.js";
import { newApp, PRD_BEFORE_RELEASES } from "./helpers.js";

const stack = (cfg: OgeviaEnvironmentConfig) => buildOgeviaApp(newApp(), cfg, "plan").find((p) => p.stack.stackName.endsWith("-ServiceVerificationApi"))!.stack;
const routes = (cfg: OgeviaEnvironmentConfig) =>
  Object.values(Template.fromStack(stack(cfg)).findResources("AWS::ApiGatewayV2::Route")).map((r) => ({ key: (r.Properties as { RouteKey: string }).RouteKey, auth: (r.Properties as { AuthorizationType?: string }).AuthorizationType }));
const JWT_KEYS = [
  "GET /v1/caregivers/{caregiverRecordId}/signin-summary", "POST /v1/caregivers/{caregiverRecordId}/contact/clear", "POST /v1/caregivers/{caregiverRecordId}/invitation/change",
  "POST /v1/caregivers/{caregiverRecordId}/invitation/cancel", "POST /v1/caregivers/{caregiverRecordId}/signin-email/request", "POST /v1/caregivers/{caregiverRecordId}/signin-email/cancel",
  "POST /v1/caregivers/{caregiverRecordId}/app-access/remove",
];
const ME_KEYS = ["GET /v1/me/signin-email/{token}", "POST /v1/me/signin-email/{token}/confirm"];

describe("caregiver sign-in admin route switch", () => {
  it("is nine JWT routes (none public), all present in the API route table", () => {
    expect(SERVICE_VERIFICATION_ROUTES.filter((r) => r.feature === "caregiverSignIn").map((r) => `${r.method} ${r.path}`).sort()).toEqual([...JWT_KEYS, ...ME_KEYS].sort());
    for (const k of [...JWT_KEYS, ...ME_KEYS]) { expect(ROUTES[k], k).toBeTruthy(); expect(ROUTES[k]!.public ?? false).toBe(false); }
  });
  it("is off in TEST code and in production before its release, and with the switch on adds exactly those routes, all behind the JWT authorizer", () => {
    for (const env of [ENVIRONMENTS.prod, PRD_BEFORE_RELEASES]) {
      expect(env.features.caregiverSignIn ?? false).toBe(false);
      const off = routes(env); for (const k of [...JWT_KEYS, ...ME_KEYS]) expect(off.map((r) => r.key)).not.toContain(k);
      const on = routes({ ...env, features: { ...env.features, caregiverSignIn: true } } as OgeviaEnvironmentConfig);
      expect(on.length).toBe(off.length + JWT_KEYS.length + ME_KEYS.length);
      for (const k of JWT_KEYS) expect(on.find((r) => r.key === k)).toMatchObject({ auth: "JWT" });
      for (const k of ME_KEYS) expect(on.find((r) => r.key === k)).toMatchObject({ auth: "JWT" });
    }
  });
  it("the identity function gets AdminDeleteUser and AdminUpdateUserAttributes on the one pool ONLY with the switch on, and no other new action", () => {
    const env = [ENVIRONMENTS.prod, PRD_BEFORE_RELEASES][0]!;
    const identityPolicy = (cfg: OgeviaEnvironmentConfig) =>
      Object.values(Template.fromStack(stack(cfg)).findResources("AWS::IAM::ManagedPolicy")).map((p) => JSON.stringify(p.Properties)).find((p) => p.includes("SwitchSignInsOnOff"))!;
    const off = identityPolicy(env);
    expect(off).not.toContain("AdminDeleteUser"); expect(off).not.toContain("AdminUpdateUserAttributes");
    const on = identityPolicy({ ...env, features: { ...env.features, caregiverSignIn: true } } as OgeviaEnvironmentConfig);
    expect(on).toContain("cognito-idp:AdminDeleteUser"); expect(on).toContain("cognito-idp:AdminUpdateUserAttributes");
    for (const forbidden of ["AdminSetUserPassword", "AdminAddUserToGroup", "AdminResetUserPassword", "AdminInitiateAuth", "cognito-idp:*"]) expect(on).not.toContain(forbidden);
    expect(on).not.toMatch(/"Resource":"\*"/);
  });
});
