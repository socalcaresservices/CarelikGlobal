// 0157: the TEST apply tooling's own object check (VERIFY_PENDING.sql) and the rollback, exercised against a real database BEFORE the owner runs them in CloudShell. SYNTHETIC data only.
//   absent before -> apply 0157 -> present after -> rollback -> absent again -> apply again (the cycle is repeatable), and the rollback puts family_me back.
import { readdirSync, readFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createTestDb, type TestDb } from "./harness.js";

const PENDING = new URL("../pending/migrations/", import.meta.url);
const UP = readFileSync(new URL("0157_parent_portal_office.sql", PENDING), "utf8");
const DOWN = readFileSync(new URL("../pending/rollback/0157_parent_portal_office.down.sql", import.meta.url), "utf8");
let db: TestDb;
const runOwner = async (sql: string) => { const c = await db.admin.connect(); try { await c.query("begin"); await c.query("set local role ogevia_owner"); await c.query(sql); await c.query("reset role"); await c.query("commit"); } catch (e) { await c.query("rollback"); throw e; } finally { c.release(); } };
/** VERIFY_PENDING.sql for 0157 with its psql variables filled in and its psql-only lines removed (the same technique as the 0156 test). */
const toolCheck = async (expectation: "present" | "absent") => {
  const sql = readFileSync(new URL("../../../../docs/releases/2026-11-20-test-plan/toolchain/VERIFY_PENDING.sql", import.meta.url), "utf8")
    .split("\n").filter((l) => !l.startsWith("\\")).join("\n").replace(/:'mig'/g, "'0157'").replace(/:'expect'/g, `'${expectation}'`).replace(/;\s*$/, "");
  const rows = (await db.admin.query({ text: sql, rowMode: "array" })).rows as Array<[string, boolean, string]>;      // array rows: two columns share a name, so object rows would collapse
  const mine = rows.filter(([name]) => name.startsWith("parent portal office section"));
  expect(mine).toHaveLength(1);
  return mine[0]![1];
};
const hasFn = async (sig: string) => (await db.admin.query("select to_regprocedure($1) is not null as ok", [sig])).rows[0].ok as boolean;
const hasCol = async () => (await db.admin.query("select count(*)::int n from information_schema.columns where table_schema='ogevia' and table_name='family_representatives' and column_name='last_seen_at'")).rows[0].n === 1;

beforeAll(async () => {
  db = await createTestDb({ includeLiveTest: true });
  for (const f of readdirSync(PENDING).filter((x) => x.endsWith(".sql") && !x.startsWith("0157")).sort()) await runOwner(readFileSync(new URL(f, PENDING), "utf8"));
}, 300_000);
afterAll(async () => db?.drop());

describe("0157 owner tooling object check and rollback", () => {
  it("absent before, present after, absent after rollback, and the cycle repeats", async () => {
    expect(await toolCheck("absent")).toBe(true); expect(await toolCheck("present")).toBe(false);
    expect(await hasCol()).toBe(false);
    await runOwner(UP);
    expect(await toolCheck("present")).toBe(true); expect(await toolCheck("absent")).toBe(false);
    expect(await hasCol()).toBe(true);
    for (const s of ["ogevia_api.list_family_parents(uuid)", "ogevia_api.list_family_responses(uuid,integer)", "ogevia_api.list_family_activity(uuid,integer)", "ogevia_api.begin_family_preview(uuid,boolean)"]) expect(await hasFn(s), s).toBe(true);
    await runOwner(DOWN);
    expect(await toolCheck("absent")).toBe(true); expect(await toolCheck("present")).toBe(false);
    expect(await hasCol()).toBe(false);
    expect(await hasFn("ogevia_api.begin_family_preview(uuid,boolean)")).toBe(false);
    expect(await hasFn("ogevia_api.family_me()")).toBe(true);                                     // the 0141 function is back
    expect((await db.admin.query("select pg_get_functiondef('ogevia_api.family_me()'::regprocedure) like '%last_seen_at%' as x")).rows[0].x).toBe(false);
    await runOwner(UP);
    expect(await toolCheck("present")).toBe(true);
  });
  it("the tool's own pre-check ('absent' must be true) refuses a second apply: after applying, absent is false", async () => {
    expect(await toolCheck("absent")).toBe(false);
  });
});
