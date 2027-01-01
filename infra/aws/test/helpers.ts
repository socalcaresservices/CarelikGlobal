import { readFileSync } from "node:fs";
import { App } from "aws-cdk-lib";
import { ENVIRONMENTS, type OgeviaEnvironmentConfig } from "../lib/config.js";

// Same feature flags the CLI applies, so tests assert the template `cdk synth` emits.
const cdkJsonContext = (
  JSON.parse(readFileSync(new URL("../cdk.json", import.meta.url), "utf8")) as {
    context: Record<string, unknown>;
  }
).context;

export function newApp(options: { pathMetadata?: boolean } = {}): App {
  return new App({ context: cdkJsonContext, ...options });
}

export type CfnResource = {
  Type: string;
  Properties?: Record<string, unknown>;
  DeletionPolicy?: string;
  UpdateReplacePolicy?: string;
};

// Production's committed switches BEFORE the releases that lib/config.ts records (audit 2027-01, R1). Two kinds of test need that earlier state: switch tests (off: no routes; on: exactly
// those routes) and the tests of the one-time release scripts, which were written to turn a switch on and refuse a tree where it is already on. What production serves TODAY is checked by
// test/production-live-routes.test.ts.
export const PRD_FEATURES_BEFORE_RELEASES = { staffManagement: true, signInOverride: true, bulkImport: false, staffDuplicates: false, requestCleanup: true, offices: true, officeAssignments: true, assignmentHistory: true } as const;
const { liveProductionBaseline: _released, notificationEmail: _email, ...prdRest } = ENVIRONMENTS.prd;
export const PRD_BEFORE_RELEASES: OgeviaEnvironmentConfig = { ...prdRest, features: PRD_FEATURES_BEFORE_RELEASES };

/** Put a COPY of lib/config.ts back to that earlier production state. */
export function prdConfigBeforeReleases(source: string): string {
  const line = `  features: { ${Object.entries(PRD_FEATURES_BEFORE_RELEASES).map(([k, v]) => `${k}: ${v}`).join(", ")} },`;
  const released = /(envName: "prd",\n)  features: [^\n]*\n  liveProductionBaseline: [^\n]*\n  \/\/ Production email[^\n]*\n  notificationEmail: [^\n]*\n/;
  if (!released.test(source)) throw new Error("production features block not found in config.ts");
  return source.replace(released, `$1${line}\n`);
}
