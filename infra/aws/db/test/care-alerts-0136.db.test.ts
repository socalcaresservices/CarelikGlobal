// 0136 (PENDING): new-request and cancellation alerts go to every active member whose role may manage care requests, not only the ticked recipients.
// Control first (0135 only): one saved recipient narrows the alerts. Then 0136: the same situation alerts every manager and scheduler. Then its rollback. SYNTHETIC data only.
import { spawnSync } from "node:child_process";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import type pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { ADMIN_URL, asActor, createTestDb, freshClient, seedWorld, type TestDb, type World } from "./harness.js";

let db: TestDb; let w: World;
const sha = (v: string) => createHash("sha256").update(v, "hex").digest("hex");
const admin = async (sql: string, p: unknown[] = []) => (await db.admin.query(sql, p)).rows as any[];
async function asPublic<T>(fn: (c: pg.PoolClient) => Promise<T>) { const c = await db.admin.connect(); try { await c.query("begin"); await c.query("set local role ogevia_app"); const r = await fn(c); await c.query("commit"); return r; } catch (e) { await c.query("rollback"); throw e; } finally { c.release(); } }
const VERIFY = new URL("../../../../docs/releases/2026-11-20-test-plan/toolchain/VERIFY_PENDING.sql", import.meta.url).pathname;
function verify(expectState: "present" | "absent") {
  const u = new URL(ADMIN_URL); u.pathname = `/${db.name}`;
  const r = spawnSync("psql", ["-X", "-At", "-F", "|", "-v", "mig=0136", "-v", `expect=${expectState}`, "-f", VERIFY, u.toString()], { encoding: "utf8" });
  const lines = r.stdout.split("\n").filter((l) => l.includes("|"));
  return { stderr: r.stderr, rows: lines.length, failing: lines.filter((l) => l.includes("|f|")) };
}
async function runFile(rel: string) {
  const c = await db.admin.connect();
  try { await c.query("begin"); await c.query("set local role ogevia_owner"); await c.query(readFileSync(new URL(rel, import.meta.url), "utf8")); await c.query("reset role"); await c.query("commit"); }
  catch (e) { await c.query("rollback"); throw e; } finally { c.release(); }
}
let fx: { client: string; service: string }; let token: string; let day = 5;
/** A 4-hour request on a new day (a 3-hour minimum, 8-hour maximum), then the staff user ids that were alerted for it. */
async function request() {
  day += 1;
  const s = (await admin(`select (date_trunc('day', now()) + interval '${day} days 18 hours')::text a, (date_trunc('day', now()) + interval '${day} days 22 hours')::text b`))[0];
  const r = await asPublic(async (c) => (await c.query("select * from ogevia_api.public_create_care_request($1,$2,$3,$4,'n',$5)", [sha(token), fx.service, s.a, s.b, randomUUID()])).rows[0]);
  return r.request_id as string;
}
const alerted = async (id: string, key: string) => (await admin("select recipient_user_id from ogevia.care_notifications where care_request_id=$1 and recipient_type='staff' and event_key=$2", [id, key])).map((r) => r.recipient_user_id as string).sort();
const mayManage = async (org: string) => (await admin("select m.user_id from ogevia.organization_memberships m where m.organization_id=$1 and m.status='active' and exists(select 1 from ogevia.role_permissions rp where rp.role=m.role and rp.permission_key='care_requests.manage')", [org])).map((r) => r.user_id as string).sort();

beforeAll(async () => {
  db = await createTestDb(); w = await seedWorld(db, 600);
  fx = await freshClient(db, w, w.caregiverA1, 9000, w.orgA, { before: 10, after: 40 });
  await runFile("../pending/migrations/0135_family_portal.sql");
  token = randomBytes(32).toString("hex");
  await asActor(db, w.managerA.sub, (c) => c.query("select ogevia_api.create_client_care_portal($1,$2,$3,null)", [w.orgA, fx.client, sha(token)]));
  // ONE saved recipient, as in the agency that reported this: everyone else with manager or scheduler access was silenced.
  await asActor(db, w.managerA.sub, (c) => c.query("select ogevia_api.replace_care_alert_staff($1,$2::uuid[])", [w.orgA, [w.ownerA.userId]]));
}, 240_000);
afterAll(async () => db?.drop());

describe("0136: alerts follow the role", () => {
  it("control (0135 only): with one saved recipient, only that person is alerted", async () => {
    const id = await request();
    expect(await alerted(id, "care_request_created")).toEqual([w.ownerA.userId]);
  });
  it("after 0136 every active member who may manage care requests is alerted, whatever the saved recipients, for a new request and for a cancellation", async () => {
    await runFile("../pending/migrations/0136_care_alerts_by_role.sql");
    const expected = await mayManage(w.orgA);
    expect(expected).toEqual(expect.arrayContaining([w.managerA.userId, w.schedulerA.userId, w.ownerA.userId]));
    const id = await request();
    expect(await alerted(id, "care_request_created")).toEqual(expected);
    await asPublic((c) => c.query("select ogevia_api.public_cancel_care_request($1,$2,null)", [sha(token), id]));
    const cancelled = (await admin("select recipient_user_id from ogevia.care_notifications where care_request_id=$1 and recipient_type='staff' and event_key like 'client_cancelled%'", [id])).map((r) => r.recipient_user_id as string).sort();
    expect(cancelled).toEqual(expected);
  });
  it("another agency's managers and a caregiver are never alerted", async () => {
    const id = await request();
    const got = await alerted(id, "care_request_created");
    expect(got).not.toContain(w.managerB.userId); expect(got).not.toContain(w.caregiverA1.userId);
  });
  it("the TEST toolchain's verification: every check true except the ledger row", () => {
    const present = verify("present");
    expect(present.stderr).toBe(""); expect(present.failing).toEqual(["ledger row 0136 present|f|"]);
  });
  it("the rollback puts the recipient rule back (one saved recipient narrows the alerts again) and the verification says absent", async () => {
    await runFile("../pending/rollback/0136_care_alerts_by_role.down.sql");
    const id = await request();
    expect(await alerted(id, "care_request_created")).toEqual([w.ownerA.userId]);
    const absent = verify("absent"); expect(absent.stderr).toBe(""); expect(absent.failing).toEqual([]);
  });
});
