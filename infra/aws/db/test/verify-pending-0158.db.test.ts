// 0158: the TEST apply tooling's own object check (VERIFY_PENDING.sql) and the rollback, exercised against a real database BEFORE the owner runs them in CloudShell. SYNTHETIC data only.
//   absent before -> apply 0158 -> present after -> rollback -> absent again -> apply again (repeatable).
import { readdirSync, readFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createTestDb, type TestDb } from "./harness.js";

const PENDING = new URL("../pending/migrations/", import.meta.url);
const UP = readFileSync(new URL("0158_care_offer_notification.sql", PENDING), "utf8");
const DOWN = readFileSync(new URL("../pending/rollback/0158_care_offer_notification.down.sql", import.meta.url), "utf8");
let db: TestDb;
const runOwner = async (sql: string) => { const c = await db.admin.connect(); try { await c.query("begin"); await c.query("set local role ogevia_owner"); await c.query(sql); await c.query("reset role"); await c.query("commit"); } catch (e) { await c.query("rollback"); throw e; } finally { c.release(); } };
const toolCheck = async (expectation: "present" | "absent") => {
  const sql = readFileSync(new URL("../../../../docs/releases/2026-11-20-test-plan/toolchain/VERIFY_PENDING.sql", import.meta.url), "utf8")
    .split("\n").filter((l) => !l.startsWith("\\")).join("\n").replace(/:'mig'/g, "'0158'").replace(/:'expect'/g, `'${expectation}'`).replace(/;\s*$/, "");
  const rows = (await db.admin.query({ text: sql, rowMode: "array" })).rows as Array<[string, boolean, string]>;   // array rows: two columns share a name
  const mine = rows.filter(([name]) => name.startsWith("care offer notifies the caregiver"));
  expect(mine).toHaveLength(1);
  return mine[0]![1];
};
beforeAll(async () => {
  db = await createTestDb({ includeLiveTest: true });
  for (const f of readdirSync(PENDING).filter((x) => x.endsWith(".sql") && !x.startsWith("0158")).sort()) await runOwner(readFileSync(new URL(f, PENDING), "utf8"));
}, 300_000);
afterAll(async () => db?.drop());

describe("0158 owner tooling object check and rollback", () => {
  it("absent before, present after, absent after rollback, and the cycle repeats", async () => {
    expect(await toolCheck("absent")).toBe(true); expect(await toolCheck("present")).toBe(false);
    await runOwner(UP);
    expect(await toolCheck("present")).toBe(true); expect(await toolCheck("absent")).toBe(false);
    await runOwner(DOWN);
    expect(await toolCheck("absent")).toBe(true); expect(await toolCheck("present")).toBe(false);
    await runOwner(UP);
    expect(await toolCheck("present")).toBe(true);
  });
});
