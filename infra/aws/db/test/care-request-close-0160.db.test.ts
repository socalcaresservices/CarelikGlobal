// 0160 (PENDING): Close request is refused while the request still owns a shift and reserved authorized time. The state is reached the REAL way: assign, then the caregiver calls out
// (Coverage needed keeps the shift and the live reservation). Found by the independent read of PR #160. SYNTHETIC data only.
import { spawnSync } from "node:child_process";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import type pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { ADMIN_URL, asActor, createTestDb, expectPgError, freshClient, seedWorld, setBaselineAvailability, type TestDb, type World } from "./harness.js";

let db: TestDb; let w: World;
const token = () => randomBytes(32).toString("hex");
const hash = (v: string) => createHash("sha256").update(v, "hex").digest("hex");
const admin = async (sql: string, p: unknown[] = []) => (await db.admin.query(sql, p)).rows as any[];
async function asPublic<T>(fn: (c: pg.PoolClient) => Promise<T>) { const c = await db.admin.connect(); try { await c.query("begin"); await c.query("set local role ogevia_app"); const r = await fn(c); await c.query("commit"); return r; } catch (e) { await c.query("rollback"); throw e; } finally { c.release(); } }
async function runFile(rel: string) {
  const c = await db.admin.connect();
  try { await c.query("begin"); await c.query("set local role ogevia_owner"); await c.query(readFileSync(new URL(rel, import.meta.url), "utf8")); await c.query("reset role"); await c.query("commit"); }
  catch (e) { await c.query("rollback"); throw e; } finally { c.release(); }
}
const VERIFY = new URL("../../../../docs/releases/2026-11-20-test-plan/toolchain/VERIFY_PENDING.sql", import.meta.url).pathname;
function verify(expectState: "present" | "absent") {
  const u = new URL(ADMIN_URL); u.pathname = `/${db.name}`;
  const r = spawnSync("psql", ["-X", "-At", "-F", "|", "-v", "mig=0160", "-v", `expect=${expectState}`, "-f", VERIFY, u.toString()], { encoding: "utf8" });
  const lines = r.stdout.split("\n").filter((l) => l.includes("|"));
  return { stderr: r.stderr, failing: lines.filter((l) => l.includes("|f|")) };
}
const decide = (a: { sub: string }, id: string, d: string, reason: string | null = null) =>
  asActor(db, a.sub, async (c) => (await c.query("select * from ogevia_api.decide_care_request($1,$2,$3,$4)", [w.orgA, id, d, reason])).rows[0] as any);
const row = async (id: string) => (await admin("select status, decision, assigned_shift_id from ogevia.care_requests where id=$1", [id]))[0];
let fx: { client: string; service: string }; let portal: string; let day = 2;

/** Real flow: a request, an offer, the caregiver accepts, the office assigns, and (optionally) the caregiver calls out. */
async function assigned(callOut: boolean) {
  day += 1;
  const s = (await admin(`select (date_trunc('day', now()) + interval '${day} days 17 hours')::text a, (date_trunc('day', now()) + interval '${day} days 21 hours')::text b, extract(dow from date_trunc('day', now()) + interval '${day} days')::int dow`))[0];
  for (const actor of [w.caregiverA1]) await setBaselineAvailability(db, w.orgA, actor, [{ weekday: s.dow, specific_date: null, start_local: "08:00", end_local: "23:00" }]);
  const created = await asPublic(async (c) => (await c.query("select * from ogevia_api.public_create_care_request($1,$2,$3,$4,'Need respite',$5)", [hash(portal), fx.service, s.a, s.b, randomUUID()])).rows[0]);
  const cands = await asActor(db, w.managerA.sub, async (c) => (await c.query("select * from ogevia_api.list_available_caregivers($1,$2)", [w.orgA, created.request_id])).rows);
  const ot = token();
  const offer = await asActor(db, w.managerA.sub, async (c) => (await c.query("select ogevia_api.send_care_offer($1,$2,$3,$4) offer_id", [w.orgA, created.request_id, cands[0].caregiver_record_id, hash(ot)])).rows[0]);
  await asPublic((c) => c.query("select ogevia_api.public_respond_care_offer($1,true,null)", [hash(ot)]));
  await asActor(db, w.managerA.sub, (c) => c.query("select ogevia_api.assign_care_request($1,$2,$3)", [w.orgA, created.request_id, offer.offer_id]));
  if (callOut) await asPublic((c) => c.query("select ogevia_api.public_cancel_assigned_offer($1,'Cannot work')", [hash(ot)]));
  return created.request_id as string;
}
const liveReservations = async (id: string) => Number((await admin("select count(*)::int n from ogevia.authorization_reservations where care_request_id=$1 and released_at is null", [id]))[0].n);

beforeAll(async () => {
  db = await createTestDb(); w = await seedWorld(db, 600);
  fx = await freshClient(db, w, w.caregiverA1, 9000, w.orgA, { before: 10, after: 60 });
  for (const f of ["0135_family_portal.sql", "0136_care_alerts_by_role.sql", "0138_care_request_decision.sql", "0159_close_care_request.sql"]) await runFile(`../pending/migrations/${f}`);
  portal = token();
  await asActor(db, w.managerA.sub, (c) => c.query("select ogevia_api.create_client_care_portal($1,$2,$3,null)", [w.orgA, fx.client, hash(portal)]));
}, 240_000);
afterAll(async () => db?.drop());

describe("0160: Close request and a request that owns a shift", () => {
  it("BEFORE 0160 (the 0159 behaviour, shown so the fix is proven): a caregiver call-out leaves Coverage needed with a shift and a live reservation, and Close would orphan both", async () => {
    const id = await assigned(true);
    const r = await row(id); expect(r.status).toBe("coverage_needed"); expect(r.assigned_shift_id).not.toBeNull(); expect(await liveReservations(id)).toBe(1);
    await decide(w.managerA, id, "closed", "Closing after a call-out");
    expect((await row(id)).status).toBe("closed"); expect(await liveReservations(id)).toBe(1);        // the defect: closed, yet the reservation is still live
  });
  it("AFTER 0160: Close is refused for a request that has a shift, and nothing changes (status, decision, shift, reservation)", async () => {
    await runFile("../pending/migrations/0160_close_request_shift_guard.sql");
    const id = await assigned(true);
    const shift = (await row(id)).assigned_shift_id; expect(shift).not.toBeNull();
    await expectPgError(decide(w.managerA, id, "closed", "Closing after a call-out"), "OGC09");
    expect(await row(id)).toMatchObject({ status: "coverage_needed", decision: null, assigned_shift_id: shift });
    expect(await liveReservations(id)).toBe(1);
    expect((await admin("select status from ogevia.shifts where id=$1", [shift]))[0].status).toBe("scheduled");
  });
  it("an assigned request is still refused; a Coverage needed request that never had a shift, and the other allowed statuses, still close", async () => {
    const asg = await assigned(false); await expectPgError(decide(w.managerA, asg, "closed", "Closing an assigned request"), "OGC09");
    day += 1;
    const s = (await admin(`select (date_trunc('day', now()) + interval '${day + 1} days 17 hours')::text a, (date_trunc('day', now()) + interval '${day + 1} days 21 hours')::text b`))[0];
    for (const status of ["requested", "offering", "accepted_pending_assignment", "coverage_needed"]) {
      const created = await asPublic(async (c) => (await c.query("select * from ogevia_api.public_create_care_request($1,$2,$3,$4,'n',$5)", [hash(portal), fx.service, s.a, s.b, randomUUID()])).rows[0]);
      await admin("update ogevia.care_requests set status=$2 where id=$1", [created.request_id, status]);
      expect((await decide(w.managerA, created.request_id, "closed", "Not able to cover this")).status).toBe("closed");
    }
  });
  it("Approve and Reject are unchanged, and the toolchain says every check is true except the ledger row", async () => {
    const created = await asPublic(async (c) => (await c.query("select * from ogevia_api.public_create_care_request($1,$2,$3,$4,'n',$5)", [hash(portal), fx.service, new Date(Date.now() + 15 * 86_400_000).toISOString(), new Date(Date.now() + 15 * 86_400_000 + 108e5).toISOString(), randomUUID()])).rows[0]);
    expect((await decide(w.managerA, created.request_id, "approved")).decision).toBe("approved");
    const present = verify("present"); expect(present.stderr).toBe(""); expect(present.failing).toEqual(["ledger row 0160 present|f|"]);
  });
  it("the rollback restores the 0159 function (Close from Coverage needed works again) and the verification says absent", async () => {
    await runFile("../pending/rollback/0160_close_request_shift_guard.down.sql");
    const id = await assigned(true); await decide(w.managerA, id, "closed", "After the rollback");
    expect((await row(id)).status).toBe("closed");
    const absent = verify("absent"); expect(absent.stderr).toBe(""); expect(absent.failing).toEqual([]);
  });
});
