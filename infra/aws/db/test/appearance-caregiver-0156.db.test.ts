// 0156 Appearance and chart settings are not for caregivers (owner correction 2026-12-23). SYNTHETIC data only.
//   * The DATABASE refuses a caregiver's personal appearance change (403), so hiding the menu is not the only protection.
//   * Staff and management keep their personal choices; the agency default stays administrator-only; another agency's people are refused.
//   * A choice a caregiver saved BEFORE the change is kept and still read; nothing is deleted.
import { readdirSync, readFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { asActor, createTestDb, expectPgError, seedWorld, type Actor, type TestDb, type World } from "./harness.js";

const PENDING = new URL("../pending/migrations/", import.meta.url);
const ROLLBACK = new URL("../pending/rollback/0156_appearance_not_for_caregivers.down.sql", import.meta.url);
let db: TestDb; let w: World;
/** The owner tool's object check (VERIFY_PENDING.sql) for 0156, with its psql variables filled in and its psql-only lines removed. */
const toolCheck = async (expectation: "present" | "absent") => {
  const sql = readFileSync(new URL("../../../../docs/releases/2026-11-20-test-plan/toolchain/VERIFY_PENDING.sql", import.meta.url), "utf8")
    .split("\n").filter((l) => !l.startsWith("\\")).join("\n").replace(/:'mig'/g, "'0156'").replace(/:'expect'/g, `'${expectation}'`).replace(/;\s*$/, "");
  const rows = (await db.admin.query(sql)).rows.map((r) => Object.values(r) as [string, boolean]);
  expect(rows).toHaveLength(2); // the object check, then the ledger row (this test database has no ledger, so that one is not asserted)
  return rows[0]![1];
};
const q = async (a: Actor, sql: string, params: unknown[] = []) => asActor(db, a.sub, async (c) => (await c.query(sql, params)).rows as any[]);
const runSql = async (sql: string) => { const c = await db.admin.connect(); try { await c.query("begin"); await c.query("set local role ogevia_owner"); await c.query(sql); await c.query("reset role"); await c.query("commit"); } catch (e) { await c.query("rollback"); throw e; } finally { c.release(); } };
const setMine = (a: Actor, org: string, bg: string | null = "dark", chart: string | null = "line") => q(a, "select ogevia_api.set_my_appearance($1,$2,null,null,null,$3,null) as a", [org, bg, chart]);
const readMine = async (a: Actor) => (await q(a, "select ogevia_api.get_appearance($1) as a", [w.orgA]))[0].a;

beforeAll(async () => {
  db = await createTestDb({ includeLiveTest: true });
  w = await seedWorld(db, 2400);
  // A choice saved by a caregiver BEFORE this change (the 0056 function accepted it): written straight to the table, as the old function would have.
  await db.admin.query("insert into ogevia.user_appearance (organization_id, user_id, background, chart_type) values ($1,$2,'gray','donut')", [w.orgA, w.caregiverA1.userId]);
  for (const f of readdirSync(PENDING).filter((x) => x.endsWith(".sql")).sort()) await runSql(readFileSync(new URL(f, PENDING), "utf8"));
});
afterAll(async () => db?.drop());

describe("0156: a caregiver cannot change appearance or chart settings", () => {
  it("the owner tool's object check reports 0156 present once applied, and not absent", async () => {
    expect(await toolCheck("present")).toBe(true);
    expect(await toolCheck("absent")).toBe(false);
  });

  it("is refused with 403 (OGA03) for every caregiver, whatever the values", async () => {
    await expectPgError(setMine(w.caregiverA1, w.orgA), "OGA03");
    await expectPgError(setMine(w.caregiverA2, w.orgA, null, null), "OGA03");
    await expectPgError(q(w.caregiverA3, "select ogevia_api.set_my_appearance($1,'dark','teal','compact','large','bar','minimal')", [w.orgA]), "OGA03");
  });

  it("an earlier saved choice is kept and still read; nothing was deleted", async () => {
    const a = await readMine(w.caregiverA1);
    expect(a.mine).toMatchObject({ background: "gray", chartType: "donut" });
    expect((await db.admin.query("select count(*)::int n from ogevia.user_appearance where organization_id = $1 and user_id = $2", [w.orgA, w.caregiverA1.userId])).rows[0].n).toBe(1);
    expect((await db.admin.query("select background from ogevia.user_appearance where user_id = $1", [w.caregiverA1.userId])).rows[0].background).toBe("gray"); // the refused call changed nothing
  });

  it("a caregiver still reads the agency's effective appearance (the page renders; only the choosing is refused)", async () => {
    const a = await readMine(w.caregiverA2);
    expect(a.effective).toBeTruthy();
    expect(a.canSetOrganizationDefaults).toBe(false);
  });
});

describe("0156: staff and management keep their appearance and chart settings", () => {
  it("manager and scheduler save and read their own choices", async () => {
    expect((await setMine(w.managerA, w.orgA, "dark", "line"))[0].a.mine).toMatchObject({ background: "dark", chartType: "line" });
    expect((await setMine(w.schedulerA, w.orgA, "white", "bar"))[0].a.mine).toMatchObject({ background: "white", chartType: "bar" });
    expect((await readMine(w.managerA)).mine).toMatchObject({ background: "dark", chartType: "line" });
  });

  it("the agency default is still administrator-only: the owner sets it, a manager and a caregiver are refused", async () => {
    const set = (await q(w.ownerA, "select ogevia_api.set_organization_appearance($1,'white','blue','compact','standard','donut','minimal') as a", [w.orgA]))[0].a;
    expect(set.canSetOrganizationDefaults).toBe(true);
    await expectPgError(q(w.managerA, "select ogevia_api.set_organization_appearance($1,'white','blue','compact','large','donut',null)", [w.orgA]), "OGA03");
    await expectPgError(q(w.caregiverA1, "select ogevia_api.set_organization_appearance($1,'white','blue','compact','large','donut',null)", [w.orgA]), "OGA03");
  });

  it("invalid values and another agency's people are still refused", async () => {
    await expectPgError(q(w.managerA, "select ogevia_api.set_my_appearance($1,'neon',null,null,null,null,null)", [w.orgA]), "OGV22");
    await expectPgError(setMine(w.managerB, w.orgA), "OGN04");
    await expectPgError(setMine(w.outsider, w.orgA), "OGN04");
    await expectPgError(q(w.managerB, "select ogevia_api.get_appearance($1)", [w.orgA]), "OGN04");
  });
});

describe("0156 rollback", () => {
  it("restores the 0056 behaviour (any member may save a personal choice) and changes no stored choice", async () => {
    const before = (await db.admin.query("select count(*)::int n from ogevia.user_appearance")).rows[0].n;
    await runSql(readFileSync(ROLLBACK, "utf8"));
    expect((await setMine(w.caregiverA2, w.orgA, "dark", "bar"))[0].a.mine).toMatchObject({ background: "dark" });
    expect((await db.admin.query("select count(*)::int n from ogevia.user_appearance")).rows[0].n).toBe(before + 1); // only the one row the test just added
    expect(await toolCheck("absent")).toBe(true); // after the rollback the same check reports the objects absent, so a later probe passes again
  });
});
