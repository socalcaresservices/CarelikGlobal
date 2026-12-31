// 0180: an extended CPR/TB date allows work until that date, "Stop extension" blocks again, and the background check is untouched. SYNTHETIC data only.
import { readdirSync, readFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { asActor, createTestDb, freshClient, seedWorld, type Actor, type TestDb, type World } from "./harness.js";

const PENDING = new URL("../pending/migrations/", import.meta.url);
const read = (dir: string) => readFileSync(new URL(`../pending/${dir}/0180_cpr_tb_extension_allows_work${dir === "rollback" ? ".down" : ""}.sql`, import.meta.url), "utf8");
let db: TestDb; let w: World; let record: string;
const runOwner = async (sql: string) => { const c = await db.admin.connect(); try { await c.query("begin"); await c.query("set local role ogevia_owner"); await c.query(sql); await c.query("commit"); } catch (e) { await c.query("rollback"); throw e; } finally { c.release(); } };
const q = async (sql: string, p: unknown[] = []) => (await db.admin.query(sql, p)).rows as any[];
const call = <T = any>(a: Actor, sql: string, params: unknown[] = []) => asActor(db, a.sub, async (c) => (await c.query(sql, params)).rows as any[] as T[]);
const day = async (offset: number) => (await q("select (ogevia.organization_local_date($1, now()) + $2::int)::text d", [w.orgA, offset]))[0].d as string;
const blocks = async () => (await q("select ogevia.caregiver_shift_blocks($1,$2) b", [w.orgA, record]))[0].b as string[];
const shiftCheck = async (inDays: number) => (await q("select check_name, status, message from ogevia.readiness_checks($1,$2,null, now() + make_interval(days => $3), now() + make_interval(days => $3, hours => 1), 'shift') where check_name = 'cpr'", [w.orgA, record, inDays]))[0];
const extend = (a: Actor, until: string) => call(a, "select ogevia_api.extend_cpr_tb_due_date($1,$2,'cpr',$3::date,'Synthetic extension')", [w.orgA, record, until]);
const stop = (a: Actor, org = w.orgA) => call(a, "select ogevia_api.stop_cpr_tb_extension($1,$2,'cpr','Synthetic stop')", [org, record]);

beforeAll(async () => {
  db = await createTestDb({ includeLiveTest: true });
  w = await seedWorld(db, 1810);
  for (const f of readdirSync(PENDING).filter((x) => x.endsWith(".sql")).sort()) await runOwner(readFileSync(new URL(f, PENDING), "utf8"));
  record = (await q("select id from ogevia.caregiver_records where organization_id = $1 and linked_user_id = $2", [w.orgA, w.caregiverA1.userId]))[0].id;
  for (const [req, name] of [["cpr", "CPR card"], ["tb", "TB result"]] as const) {
    const type = (await call(w.managerA, "select ogevia_api.create_document_type($1,$2,true,null) as id", [w.orgA, name]))[0].id;
    await call(w.ownerA, "select ogevia_api.set_document_work_requirement($1,$2,$3,'Agency policy')", [w.orgA, req, type]);
    await call(w.ownerA, "select ogevia_api.set_requirement_policy($1,$2,'document_expiry',null,'Per agency policy')", [w.orgA, req]);
  }
  await call(w.ownerA, "select ogevia_api.verify_background_check($1,$2,'approved','Synthetic clearance on file',null)", [w.orgA, record]);
  await db.admin.query("update ogevia.caregiver_records set hire_date = current_date - 60 where id = $1", [record]);
}, 300_000);
afterAll(async () => db?.drop());

describe("an extension allows work until its date", () => {
  it("blocks, then allows up to the new date only, then blocks again when stopped", async () => {
    expect(await blocks()).toContain("cpr");
    await extend(w.ownerA, await day(10));
    expect(await blocks()).not.toContain("cpr");
    expect(await shiftCheck(5)).toMatchObject({ status: "pending" });
    expect((await shiftCheck(5)).message).toMatch(/^CPR: date extended to \d\d\/\d\d\/\d{4}$/);
    expect(await shiftCheck(20)).toMatchObject({ status: "blocked" });
    expect(await blocks()).toContain("tb");   // each requirement has its own date
    await stop(w.ownerA);
    expect(await blocks()).toContain("cpr");
    expect(await shiftCheck(5)).toMatchObject({ status: "blocked" });
    await expect(stop(w.ownerA)).rejects.toMatchObject({ code: "OGC09" });
    await extend(w.ownerA, await day(10));   // it can be extended again
    expect(await blocks()).not.toContain("cpr");
    expect((await q("select count(*)::int n from ogevia.audit_events where action = 'caregiver.cpr_tb_extension_stopped' and organization_id = $1", [w.orgA]))[0].n).toBe(1);
  });
  it("lets management assign a client once both dates are extended, and not before", async () => {
    const f = await freshClient(db, w, w.caregiverA2, 600);
    const assign = () => call(w.ownerA, "select * from ogevia_api.create_assignment($1,$2,$3,$4,$5::date,null,null)", [w.orgA, record, f.client, f.service, today]);
    const today = await day(0);
    await stop(w.ownerA);
    await expect(assign()).rejects.toMatchObject({ code: "OGR30" });
    await extend(w.ownerA, await day(20));
    await call(w.ownerA, "select ogevia_api.extend_cpr_tb_due_date($1,$2,'tb',$3::date,'Synthetic extension')", [w.orgA, record, await day(10)]);
    await call(w.ownerA, "select ogevia_api.approve_caregiver_service($1,$2,$3,$4::date,null,'Synthetic approval')", [w.orgA, record, f.service, today]).catch(() => undefined);
    await expect(assign()).resolves.toHaveLength(1);
  });
  it("leaves the background check blocking", async () => {
    await call(w.ownerA, "select ogevia_api.verify_background_check($1,$2,'not_approved','Synthetic result',null)", [w.orgA, record]);
    expect(await blocks()).toContain("background");
  });
  it("refuses a caregiver and another agency's owner", async () => {
    await expect(stop(w.caregiverA1)).rejects.toMatchObject({ code: "OGA03" });
    await expect(stop(w.managerB)).rejects.toMatchObject({ code: "OGN04" });
  });
  it("rolls back to the old rule and applies again", async () => {
    await runOwner(read("rollback"));
    expect(await blocks()).toContain("cpr");
    await runOwner(read("migrations"));
    expect(await blocks()).not.toContain("cpr");
  });
});
