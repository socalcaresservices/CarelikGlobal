// The repeating-shift decision routes (pending migration 0131) are added to an environment's API only when `features.seriesDecisions` is on. off in TEST code and in production before its release; both are JWT-only.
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
const KEYS = ["GET /v1/shift-series/decisions", "POST /v1/shift-series/{seriesId}/decisions"];
describe("series decisions route switch", () => {
  it("is two JWT-only routes, present in the API route table", () => {
    expect(SERVICE_VERIFICATION_ROUTES.filter((r) => r.feature === "seriesDecisions").map((r) => `${r.method} ${r.path}`).sort()).toEqual([...KEYS].sort());
    for (const k of KEYS) { expect(ROUTES[k], k).toBeTruthy(); expect(ROUTES[k]!.public ?? false).toBe(false); }
  });
  it("is off in TEST code and in production before its release, and with the switch on adds exactly those routes behind the JWT authorizer", () => {
    for (const env of [ENVIRONMENTS.prod, PRD_BEFORE_RELEASES]) {
      expect(env.features.seriesDecisions ?? false).toBe(false);
      const off = routes(env); for (const k of KEYS) expect(off.map((r) => r.key)).not.toContain(k);
      const on = routes({ ...env, features: { ...env.features, seriesDecisions: true } } as OgeviaEnvironmentConfig);
      expect(on.length).toBe(off.length + KEYS.length);
      for (const k of KEYS) expect(on.find((r) => r.key === k)).toMatchObject({ auth: "JWT" });
    }
  });
});
