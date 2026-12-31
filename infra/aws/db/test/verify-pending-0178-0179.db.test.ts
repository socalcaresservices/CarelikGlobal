// 0178 and 0179: the TEST apply tooling's own object checks (VERIFY_PENDING.sql) and both rollbacks, run against a real database BEFORE the owner runs them in CloudShell. SYNTHETIC data only.
import { readdirSync, readFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createTestDb, type TestDb } from "./harness.js";

const PENDING = new URL("../pending/migrations/", import.meta.url);
const read = (dir: string, name: string) => readFileSync(new URL(`../pending/${dir}/${name}`, import.meta.url), "utf8");
const HOURS = "0178_caregiver_visit_hours", EOR = "0179_eor_schedule_free";
let db: TestDb;
const runOwner = async (sql: string) => { const c = await db.admin.connect(); try { await c.query("begin"); await c.query("set local role ogevia_owner"); await c.query(sql); await c.query("reset role"); await c.query("commit"); } catch (e) { await c.query("rollback"); throw e; } finally { c.release(); } };
const toolCheck = async (mig: string, label: string, expectation: "present" | "absent") => {
  const sql = readFileSync(new URL("../../../../docs/releases/2026-11-20-test-plan/toolchain/VERIFY_PENDING.sql", import.meta.url), "utf8")
    .split("\n").filter((l) => !l.startsWith("\\")).join("\n").replace(/:'mig'/g, `'${mig}'`).replace(/:'expect'/g, `'${expectation}'`).replace(/;\s*$/, "");
  const rows = (await db.admin.query({ text: sql, rowMode: "array" })).rows as Array<[string, boolean, string]>;
  const mine = rows.filter(([name]) => name.startsWith(label));
  expect(mine).toHaveLength(1);
  return mine[0]![1];
};
const hours = (e: "present" | "absent") => toolCheck("0178", "caregiver visit hours", e);
const eor = (e: "present" | "absent") => toolCheck("0179", "schedule-free EOR visits", e);
beforeAll(async () => {
  db = await createTestDb({ includeLiveTest: true });
  for (const f of readdirSync(PENDING).filter((x) => x.endsWith(".sql") && x < "0178").sort()) await runOwner(readFileSync(new URL(f, PENDING), "utf8"));
}, 300_000);
afterAll(async () => db?.drop());

describe("0178 and 0179 owner tooling object checks and rollbacks", () => {
  it("absent before, present after, rolled back newest first, and the cycle repeats", async () => {
    expect([await hours("absent"), await hours("present"), await eor("absent"), await eor("present")]).toEqual([true, false, true, false]);
    for (let round = 0; round < 2; round++) {
      await runOwner(read("migrations", `${HOURS}.sql`));
      expect([await hours("present"), await hours("absent"), await eor("absent")]).toEqual([true, false, true]);
      await runOwner(read("migrations", `${EOR}.sql`));
      expect([await hours("present"), await eor("present"), await eor("absent")]).toEqual([true, true, false]);
      await runOwner(read("rollback", `${EOR}.down.sql`));
      expect([await eor("absent"), await eor("present"), await hours("present")]).toEqual([true, false, true]);
      await runOwner(read("rollback", `${HOURS}.down.sql`));
      expect([await hours("absent"), await hours("present")]).toEqual([true, false]);
    }
  });
});
