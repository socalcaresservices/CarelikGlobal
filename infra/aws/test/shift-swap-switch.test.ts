// The shift swap route (migration 0186) is added to an environment's API only when its `features.shiftSwap` switch is on. OFF in code for every environment.
import { Template } from "aws-cdk-lib/assertions";
import { describe, expect, it } from "vitest";
import { buildOgeviaApp } from "../lib/app.js";
import { ENVIRONMENTS, type OgeviaEnvironmentConfig } from "../lib/config.js";
import { SERVICE_VERIFICATION_ROUTES } from "../lib/service-verification-api-stack.js";
import { newApp } from "./helpers.js";

const keys = (cfg: OgeviaEnvironmentConfig) => {
  const api = buildOgeviaApp(newApp(), cfg, "plan").find((p) => p.stack.stackName.endsWith("-ServiceVerificationApi"))!;
  return Object.values(Template.fromStack(api.stack).findResources("AWS::ApiGatewayV2::Route")).map((r) => ({ key: (r.Properties as { RouteKey: string }).RouteKey, auth: (r.Properties as { AuthorizationType: string }).AuthorizationType }));
};
const ROUTES = SERVICE_VERIFICATION_ROUTES.filter((r) => r.feature === "shiftSwap").map((r) => `${r.method} ${r.path}`).sort();

describe("shiftSwap route switch", () => {
  it("marks exactly the one route, and is OFF in TEST and production code", () => {
    expect(ROUTES).toEqual(["POST /v1/shift-swaps"]);
    for (const env of [ENVIRONMENTS.prod, ENVIRONMENTS.prd]) {
      expect(env.features.shiftSwap ?? false).toBe(false);
      expect(keys(env).filter((r) => ROUTES.includes(r.key))).toEqual([]);
    }
  });
  it("switched ON, adds exactly that one signed-in route", () => {
    const on = { ...ENVIRONMENTS.prod, features: { ...ENVIRONMENTS.prod.features, shiftSwap: true } } as OgeviaEnvironmentConfig;
    const have = keys(on), before = new Set(keys(ENVIRONMENTS.prod).map((r) => r.key));
    expect(have.filter((r) => !before.has(r.key)).map((r) => r.key).sort()).toEqual(ROUTES);
    for (const k of ROUTES) expect(have.find((r) => r.key === k), k).toMatchObject({ auth: "JWT" });
  });
});
