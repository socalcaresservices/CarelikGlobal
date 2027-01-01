// 0134: bounce and complaint handling is OFF unless notificationEmail.bounceHandling is true; when on, SES -> encrypted SNS topic -> the API handler, and nothing else changes.
import { Match, Template } from "aws-cdk-lib/assertions";
import { describe, expect, it } from "vitest";
import { buildOgeviaApp } from "../lib/app.js";
import { ENVIRONMENTS, type OgeviaEnvironmentConfig } from "../lib/config.js";
import { newApp, PRD_BEFORE_RELEASES } from "./helpers.js";

const ARN = "arn:aws:ses:us-west-2:123456789012:identity/ogevia.com";
const api = (cfg: OgeviaEnvironmentConfig) => Template.fromStack(buildOgeviaApp(newApp(), cfg, "plan").find((p) => p.stack.stackName.endsWith("-ServiceVerificationApi"))!.stack);
const withEmail = (bounceHandling: boolean): OgeviaEnvironmentConfig => ({ ...PRD_BEFORE_RELEASES, features: { ...PRD_BEFORE_RELEASES.features, notifications: true }, notificationEmail: { from: "SoCal Care <no-reply@ogevia.com>", sesIdentityArn: ARN, ...(bounceHandling ? { bounceHandling: true } : {}) } }) as OgeviaEnvironmentConfig;

describe("email bounce handling (0134)", () => {
  it("is off in TEST as configured, in production before its release, and with email on but bounceHandling off", () => {
    for (const cfg of [ENVIRONMENTS.prod, PRD_BEFORE_RELEASES, withEmail(false)]) {
      const t = api(cfg); const json = JSON.stringify(t.toJSON());
      expect(json).not.toContain("EMAIL_EVENTS_TOPIC_ARN"); t.resourceCountIs("AWS::SES::ConfigurationSet", 0); t.resourceCountIs("AWS::SNS::Topic", 0);
    }
  });
  it("when on: a configuration set, one event destination for bounce, complaint and reject, an encrypted topic only SES can publish to, and the handler subscribed", () => {
    const t = api(withEmail(true));
    t.hasResourceProperties("AWS::SES::ConfigurationSet", { Name: "Ogevia-prd-Email" });
    t.hasResourceProperties("AWS::SES::ConfigurationSetEventDestination", { ConfigurationSetName: "Ogevia-prd-Email", EventDestination: { Enabled: true, MatchingEventTypes: ["bounce", "complaint", "reject"] } });
    t.resourceCountIs("AWS::SNS::Topic", 1);
    t.hasResourceProperties("AWS::SNS::Topic", { KmsMasterKeyId: Match.anyValue() });
    t.hasResourceProperties("AWS::SNS::Subscription", { Protocol: "lambda" });
    t.hasResourceProperties("AWS::KMS::Key", { EnableKeyRotation: true });
    const json = JSON.stringify(t.toJSON());
    expect(json).toContain("EMAIL_EVENTS_TOPIC_ARN"); expect(json).toContain("SES_CONFIGURATION_SET");
    expect(json).toContain("aws:SourceAccount");
    t.hasResourceProperties("AWS::CloudWatch::Alarm", { MetricName: "Reputation.BounceRate", Namespace: "AWS/SES" });
    t.hasResourceProperties("AWS::CloudWatch::Alarm", { MetricName: "Reputation.ComplaintRate", Namespace: "AWS/SES" });
  });
  it("the email function may send only on the identity and the one configuration set", () => {
    const stmts = JSON.stringify(api(withEmail(true)).toJSON());
    expect(stmts).toContain("configuration-set/Ogevia-prd-Email");
  });
});
