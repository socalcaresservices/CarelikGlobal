// The owner's read-only trace query for the TEST billing questions must run on the current schema, change nothing, and read no names. SYNTHETIC data only.
import { readFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createTestDb, seedWorld, type TestDb } from "./harness";

let db: TestDb;
beforeAll(async () => { db = await createTestDb({}); await seedWorld(db, 2400); }, 240_000);
afterAll(async () => { await db?.drop(); });

describe("TEST_READONLY_BILLING_TRACE.sql", () => {
  it("is read-only, name-free, and every statement runs against the real schema", async () => {
    const file = new URL("../../../../docs/releases/2026-12-21-service-delivery-utilisation/TEST_READONLY_BILLING_TRACE.sql", import.meta.url);
    const sql = readFileSync(file, "utf8");
    expect(sql).toMatch(/begin read only;/);
    expect(sql.replace(/--.*$/gm, "")).not.toMatch(/\b(insert|update|delete|alter|drop|truncate|create|grant)\b/i);
    expect(sql).not.toMatch(/display_name|first_name|last_name|client_code|email/i);
    const statements = sql.split("\n").filter((l) => !l.startsWith("\\echo") && !l.trim().startsWith("--")).join("\n").split(";").map((s) => s.trim()).filter(Boolean);
    const c = await db.admin.connect();
    try {
      for (const s of statements) {
        const text = s.replace(/:'from'/g, "'2026-12-01'").replace(/:'to'/g, "'2026-12-31'");
        await c.query(text);          // begin read only / three selects / rollback: any wrong column name fails here
      }
    } finally { c.release(); }
    expect(statements.length).toBe(6);
  });
});
