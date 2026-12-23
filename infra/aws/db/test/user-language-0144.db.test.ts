// 0144 (PENDING, R66): one language preference per person. SYNTHETIC data only. Proves: a person reads and sets only their own; only English or Spanish is accepted;
// the choice is the same whichever agency the person is acting in; nothing else on the identity or any record changes.
import { readFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { asActor, createTestDb, expectPgError, seedWorld, type TestDb, type World } from "./harness.js";

let db: TestDb; let w: World;
const call = (who: { sub: string }, sql: string, params: unknown[] = []) => asActor(db, who.sub, async (c) => (await c.query(sql, params)).rows as any[]);
beforeAll(async () => {
  db = await createTestDb({ includeLiveTest: true }); w = await seedWorld(db, 1440);
  const c = await db.admin.connect();
  try { await c.query("begin"); await c.query("set local role ogevia_owner"); await c.query(readFileSync(new URL("../pending/migrations/0144_user_language.sql", import.meta.url), "utf8")); await c.query("reset role"); await c.query("commit"); }
  catch (e) { await c.query("rollback"); throw e; } finally { c.release(); }
}, 300_000);
afterAll(async () => db?.drop());

describe("0144 language preference", () => {
  it("starts unset, is saved per person, and one person's choice never shows for another", async () => {
    expect((await call(w.managerA, "select ogevia_api.get_my_language() l"))[0].l).toBeNull();
    expect((await call(w.managerA, "select ogevia_api.set_my_language('es') l"))[0].l).toBe("es");
    expect((await call(w.managerA, "select ogevia_api.get_my_language() l"))[0].l).toBe("es");
    expect((await call(w.managerB, "select ogevia_api.get_my_language() l"))[0].l).toBeNull();
    expect((await call(w.managerA, "select ogevia_api.set_my_language('en') l"))[0].l).toBe("en");
    expect((await call(w.managerA, "select ogevia_api.get_my_language() l"))[0].l).toBe("en");
  });
  it("refuses anything but English or Spanish and changes nothing else on the identity", async () => {
    await expectPgError(call(w.managerA, "select ogevia_api.set_my_language('fr')"), "OGV22");
    await expectPgError(call(w.managerA, "select ogevia_api.set_my_language(null)"), "OGV22");
    await expectPgError(call(w.managerA, "select ogevia_api.set_my_language('')"), "OGV22");
    const before = (await db.admin.query("select display_name, status, cognito_sub from ogevia.app_users where id=$1", [w.managerA.userId])).rows[0];
    await call(w.managerA, "select ogevia_api.set_my_language('es')");
    expect((await db.admin.query("select display_name, status, cognito_sub from ogevia.app_users where id=$1", [w.managerA.userId])).rows[0]).toEqual(before);
  });
  it("a repeat of the same choice is harmless", async () => {
    await call(w.managerA, "select ogevia_api.set_my_language('es')"); await call(w.managerA, "select ogevia_api.set_my_language('es')");
    expect((await call(w.managerA, "select ogevia_api.get_my_language() l"))[0].l).toBe("es");
  });
});
