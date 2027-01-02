// Production must be buildable from the repository (audit 2027-01, finding R1). test/fixtures/prd-live-routes.txt is the list of the 435 routes production serves, derived from the release
// records (docs/releases/2027-01-production). It is compared with the live account by the read-only check in docs/releases/2027-01-production/LIVE_ROUTES_CHECK.md.
// A release that adds or withdraws a route changes the fixture in the same commit, so the change is reviewed as a diff.
import { readFileSync } from "node:fs";
import { Template } from "aws-cdk-lib/assertions";
import { describe, expect, it } from "vitest";
import { buildOgeviaApp } from "../lib/app.js";
import { ENVIRONMENTS, resolveEnvironment, type OgeviaEnvironmentConfig } from "../lib/config.js";
import { newApp } from "./helpers.js";

const live = readFileSync(new URL("./fixtures/prd-live-routes.txt", import.meta.url), "utf8").split("\n").filter(Boolean);
const api = (config: OgeviaEnvironmentConfig) => Template.fromStack(buildOgeviaApp(newApp(), config, "plan").find((p) => p.stack.stackName.endsWith("ServiceVerificationApi"))!.stack).toJSON() as {
  Resources: Record<string, { Type: string; Properties: any }>; Parameters: Record<string, { Default?: unknown; NoEcho?: boolean }>;
};
const prd = api(ENVIRONMENTS.prd);
const routeKeys = Object.values(prd.Resources).filter((r) => r.Type === "AWS::ApiGatewayV2::Route").map((r) => String(r.Properties.RouteKey)).sort();

describe("production built from the repository", () => {
  it("serves exactly the recorded live routes", () => {
    expect(live).toHaveLength(435);
    expect(routeKeys.filter((k) => !live.includes(k))).toEqual([]);
    expect(live.filter((k) => !routeKeys.includes(k))).toEqual([]);
  });
  it("names the repair routes as the live stack does, so a deploy updates them in place instead of creating duplicates", () => {
    // Read from the live Ogevia-prd-ServiceVerificationApi template on 2027-01-02. A different logical id makes CloudFormation create a second route with the same key.
    const liveIds = {
      BusinessDocumentsGet0102: "GET /v1/business-documents", BusinessDocumentsPost0102: "POST /v1/business-documents",
      MissingVisitsGet0102: "GET /v1/reports/missing-visits", MissingVisitPost0102: "POST /v1/shifts/{shiftId}/missing-visit",
      QrCheckinPost0102: "POST /v1/checkin", ClientQrCardPost0102: "POST /v1/clients/{clientId}/qr-card",
    };
    for (const [id, key] of Object.entries(liveIds)) expect(prd.Resources[id]?.Properties.RouteKey, id).toBe(key);
  });
  it("leaves out the held and never-released routes", () => {
    for (const k of ["POST /v1/shift-swaps", "GET /v1/office-branding", "POST /v1/offices/{officeId}/branding"]) expect(routeKeys).not.toContain(k);
  });
  it("keeps the client-QR key: the Handler references the live parameter, which has no default that could blank it", () => {
    const handler = Object.values(prd.Resources).find((r) => r.Type === "AWS::Lambda::Function" && r.Properties.Environment?.Variables?.DB_NAME)!;
    expect(handler.Properties.Environment.Variables.OGEVIA_QR_ENCRYPTION_KEY).toEqual({ Ref: "QrEncryptionKey0102" });
    expect(handler.Properties.Environment.Variables.SERVICE_DELIVERY_ACCESS).toBe("all");
    expect(prd.Parameters.QrEncryptionKey0102).toMatchObject({ NoEcho: true });
    expect(prd.Parameters.QrEncryptionKey0102).not.toHaveProperty("Default");
  });
  it("keeps production email: the sending function, open recipients, and both SES alarms with an alarm email", () => {
    const email = Object.values(prd.Resources).find((r) => r.Type === "AWS::Lambda::Function" && r.Properties.FunctionName === "Ogevia-prd-NotificationEmail")!;
    expect(email, "the email function").toBeDefined();
    expect(email.Properties.Environment.Variables).not.toHaveProperty("SES_ALLOWED_RECIPIENTS");
    const alarms = Object.values(prd.Resources).filter((r) => r.Type === "AWS::CloudWatch::Alarm" && String(r.Properties.AlarmName).startsWith("Ogevia-prd-Ses-"));
    expect(alarms).toHaveLength(2);
    for (const a of alarms) expect(a.Properties.AlarmActions).toHaveLength(1);
  });
  it("the production-only block cannot reach TEST", () => {
    expect(ENVIRONMENTS.prod.liveProductionBaseline).toBeUndefined();
    expect(() => api({ ...ENVIRONMENTS.prod, liveProductionBaseline: ENVIRONMENTS.prd.liveProductionBaseline })).toThrow(/production-only/);
  });
  it("env=test names the pilot/test slice", () => {
    expect(resolveEnvironment("test")).toBe(ENVIRONMENTS.prod);
  });
});
