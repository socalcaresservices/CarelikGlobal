// The seventeen routes added by migrations 0145-0164 (utilisation, service delivery, concurrent care, same-day time change, my pickup decisions, unscheduled punch) are added to an
// environment's API only when `features.serviceDelivery` is on. It is OFF everywhere and independent of `homeLabels`, which is ON in TEST and must not switch them on.
import { Template } from "aws-cdk-lib/assertions";
import { describe, expect, it } from "vitest";
import { ROUTES } from "../../../apps/sv-api/src/routes.js";
import { buildOgeviaApp } from "../lib/app.js";
import { ENVIRONMENTS, type OgeviaEnvironmentConfig } from "../lib/config.js";
import { SERVICE_VERIFICATION_ROUTES } from "../lib/service-verification-api-stack.js";
import { newApp, PRD_BEFORE_RELEASES } from "./helpers.js";

const routes = (cfg: OgeviaEnvironmentConfig) => {
  const api = buildOgeviaApp(newApp(), cfg, "plan").find((p) => p.stack.stackName.endsWith("-ServiceVerificationApi"))!;
  return Object.values(Template.fromStack(api.stack).findResources("AWS::ApiGatewayV2::Route")).map((r) => ({ key: (r.Properties as { RouteKey: string }).RouteKey, auth: (r.Properties as { AuthorizationType?: string }).AuthorizationType ?? "NONE" }));
};
const NEW = [
  "POST /v1/visit-punch/unscheduled", "GET /v1/utilisation", "GET /v1/service-delivery", "GET /v1/service-concurrent-care", "POST /v1/services/{serviceId}/concurrent-care", "GET /v1/concurrent-care", "GET /v1/concurrent-care/hours", "POST /v1/concurrent-care/commands",
  "GET /v1/my-pickup-decisions", "POST /v1/visits/{visitId}/time-change", "GET /v1/visits/{visitId}/time-changes", "POST /v1/utilisation/settings", "POST /v1/utilisation/plans",
  "GET /v1/operational-overrides", "POST /v1/operational-overrides/commands", "GET /v1/care-reports", "POST /v1/care-reports/commands",
].sort();
const marked = SERVICE_VERIFICATION_ROUTES.filter((r) => r.feature === "serviceDelivery").map((r) => `${r.method} ${r.path}`).sort();
// a TEST-like API: every earlier switch that is ON in TEST today, no serviceDelivery
const testLike = (extra: Partial<OgeviaEnvironmentConfig["features"]>): OgeviaEnvironmentConfig => ({ ...ENVIRONMENTS.prod, features: { ...ENVIRONMENTS.prod.features, homeLabels: true, authorizationWorklist: true, signatureEmail: true, serviceAddresses: true, caregiverSignIn: true, coverageReadiness: true, seriesDecisions: true, familyAccess: true, familySigning: true, language: true, ...extra } } as OgeviaEnvironmentConfig);

describe("serviceDelivery (0145-0154) route switch", () => {
  it("marks exactly the seventeen new routes, each a handler in the API route table, none public", () => {
    expect(marked).toEqual(NEW);
    for (const k of marked) { expect(ROUTES[k], k).toBeTruthy(); expect(ROUTES[k]!.public ?? false, k).toBe(false); }
  });
  it("none of them is also marked homeLabels (one switch per route)", () => {
    expect(SERVICE_VERIFICATION_ROUTES.filter((r) => r.feature === "homeLabels").map((r) => `${r.method} ${r.path}`).filter((k) => NEW.includes(k))).toEqual([]);
  });
  it("is off in TEST code and in production before its release", () => {
    for (const env of [ENVIRONMENTS.prod, PRD_BEFORE_RELEASES]) {
      expect(env.features.serviceDelivery ?? false).toBe(false);
      const keys = routes(env).map((r) => r.key);
      for (const k of NEW) expect(keys, k).not.toContain(k);
    }
  });
  it("homeLabels ON (as in TEST) does not add any of them", () => {
    const keys = routes(testLike({})).map((r) => r.key);
    for (const k of NEW) expect(keys, k).not.toContain(k);
    expect(keys).toContain("POST /v1/visit-punch");        // the earlier homeLabels routes are still there
    expect(keys).toContain("GET /v1/verification-settings");
  });
  it("with the switch ON exactly the seventeen routes are added, all require a JWT, nothing else differs", () => {
    const off = routes(testLike({}));
    const on = routes(testLike({ serviceDelivery: true }));
    expect(on.length).toBe(off.length + NEW.length);
    for (const k of NEW) expect(on.find((r) => r.key === k), k).toMatchObject({ auth: "JWT" });
    expect(on.filter((r) => !NEW.includes(r.key)).map((r) => r.key).sort()).toEqual(off.map((r) => r.key).sort());
  });
  it("the switch works without homeLabels too (nothing couples them in the route table)", () => {
    const on = routes({ ...ENVIRONMENTS.prod, features: { ...ENVIRONMENTS.prod.features, serviceDelivery: true } } as OgeviaEnvironmentConfig).map((r) => r.key);
    for (const k of NEW) expect(on, k).toContain(k);
  });
  it("the Handler learns who may use them: ON sets SERVICE_DELIVERY_ACCESS=owner by default, 'all' only when chosen; OFF sets nothing", () => {
    const envOf = (cfg: OgeviaEnvironmentConfig) => {
      const api = buildOgeviaApp(newApp(), cfg, "plan").find((p) => p.stack.stackName.endsWith("-ServiceVerificationApi"))!;
      const fns = Object.values(Template.fromStack(api.stack).findResources("AWS::Lambda::Function")).map((f) => (f.Properties as { Environment?: { Variables?: Record<string, unknown> } }).Environment?.Variables ?? {});
      return fns.map((v) => v.SERVICE_DELIVERY_ACCESS).filter((v) => v !== undefined);
    };
    expect(envOf(testLike({}))).toEqual([]);
    expect(envOf(testLike({ serviceDelivery: true }))).toEqual(["owner"]);
    expect(envOf(testLike({ serviceDelivery: true, serviceDeliveryAccess: "all" }))).toEqual(["all"]);
  });
});
