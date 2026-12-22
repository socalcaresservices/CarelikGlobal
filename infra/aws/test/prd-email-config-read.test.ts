// PRD_EMAIL_CONFIG_READ.sh must stay read-only: only describe-/get-/list- AWS calls, no database, no security group, no secret, no write verb.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const root = fileURLToPath(new URL("../../../", import.meta.url));
const src = readFileSync(join(root, "docs/releases/2026-11-20-test-plan/toolchain/PRD_EMAIL_CONFIG_READ.sh"), "utf8");
const code = src.split("\n").filter((l) => !l.trim().startsWith("#") && !/^\s*echo\b/.test(l)).join("\n");

describe("PRD_EMAIL_CONFIG_READ.sh is read-only", () => {
  it("makes only describe/get/list AWS calls", () => {
    const verbs = [...code.matchAll(/\bA\s+([a-z0-9]+)\s+([a-z0-9-]+)/g)].map((m) => `${m[1]} ${m[2]}`);
    expect(verbs.length).toBeGreaterThan(8);
    for (const v of verbs) expect(v, v).toMatch(/ (describe-|get-|list-)/);
  });
  it("never touches the database, a security group, a secret, a tunnel or a write API", () => {
    for (const bad of ["psql", "ssm ", "modify-instance-attribute", "secretsmanager", "PGPASSWORD", "put-", "update-", "delete-", "create-", "lambda invoke", "authorize-security-group"]) expect(code, bad).not.toContain(bad);
  });
  it("is limited to the production account and production stacks", () => {
    expect(src).toContain("300094796789");
    expect(src).toContain("Ogevia-prd-ServiceVerificationApi");
    expect(src).not.toContain("Ogevia-prod-");
  });
  it("sends no email and prints no recipient address", () => {
    for (const bad of ["send-email", "sesv2 send", "SES_ALLOWED_RECIPIENTS)" + " <<<", "invoke"]) expect(code, bad).not.toContain(bad);
    expect(code).toContain("split(\",\")|length");
  });
});
