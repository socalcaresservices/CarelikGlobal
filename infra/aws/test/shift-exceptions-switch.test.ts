// The one-shift exception routes (migration 0173) are added to an environment's API only when its `features.shiftExceptions` switch is on. OFF in code for every environment.
import { Template } from "aws-cdk-lib/assertions";
import { describe, expect, it } from "vitest";
import { buildOgeviaApp } from "../lib/app.js";
import { ENVIRONMENTS, type OgeviaEnvironmentConfig } from "../lib/config.js";
import { SERVICE_VERIFICATION_ROUTES } from "../lib/service-verification-api-stack.js";
import { newApp, PRD_BEFORE_RELEASES } from "./helpers.js";

const keys = (cfg: OgeviaEnvironmentConfig) => {
  const api = buildOgeviaApp(newApp(), cfg, "plan").find((p) => p.stack.stackName.endsWith("-ServiceVerificationApi"))!;
  return Object.values(Template.fromStack(api.stack).findResources("AWS::ApiGatewayV2::Route")).map((r) => ({ key: (r.Properties as { RouteKey: string }).RouteKey, auth: (r.Properties as { AuthorizationType: string }).AuthorizationType }));
};
const ROUTES = SERVICE_VERIFICATION_ROUTES.filter((r) => r.feature === "shiftExceptions").map((r) => `${r.method} ${r.path}`).sort();

describe("shiftExceptions route switch", () => {
  it("marks exactly the six routes, and is off in TEST code and in production before its release code", () => {
    expect(ROUTES).toEqual(["GET /v1/caregivers/{caregiverRecordId}/shift-exceptions", "GET /v1/shift-override", "POST /v1/caregivers/{caregiverRecordId}/shift-exceptions", "POST /v1/shift-exceptions/{exceptionId}/revoke", "POST /v1/shift-override", "POST /v1/shift-override/preview"]);
    for (const env of [ENVIRONMENTS.prod, PRD_BEFORE_RELEASES]) {
      expect(env.features.shiftExceptions ?? false).toBe(false);
      expect(keys(env).filter((r) => ROUTES.includes(r.key))).toEqual([]);
    }
  });
  it("switched ON, adds exactly those six signed-in routes", () => {
    const on = { ...ENVIRONMENTS.prod, features: { ...ENVIRONMENTS.prod.features, shiftExceptions: true } } as OgeviaEnvironmentConfig;
    const have = keys(on), before = new Set(keys(ENVIRONMENTS.prod).map((r) => r.key));
    expect(have.filter((r) => !before.has(r.key)).map((r) => r.key).sort()).toEqual(ROUTES);
    for (const k of ROUTES) expect(have.find((r) => r.key === k), k).toMatchObject({ auth: "JWT" });
  });
});
