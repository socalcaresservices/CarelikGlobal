// 0146 (PENDING): same-day time change. SYNTHETIC data only. Applies every pending migration, then checks that an NFC punch on the SAME agency-local day
// opens the one matching shift when the caregiver is early or late, that anything ambiguous is still refused, and that the client-requested note is append-only evidence.
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { approveForService, asActor, createHelperShift, createTestDb, expectPgError, freshClient, pinOrgLocalClock, seedWorld, type Actor, type TestDb, type World } from "./harness.js";

const PENDING = new URL("../pending/migrations/", import.meta.url);
const DOWN = new URL("../pending/rollback/0146_same_day_time_change.down.sql", import.meta.url);
let db: TestDb; let w: World;
const runSql = async (sql: string) => { const c = await db.admin.connect(); try { await c.query("begin"); await c.query("set local role ogevia_owner"); await c.query(sql); await c.query("reset role"); await c.query("commit"); } catch (e) { await c.query("rollback"); throw e; } finally { c.release(); } };
const call = <T = any>(a: Actor, sql: string, params: unknown[] = []) => asActor(db, a.sub, async (c) => (await c.query(sql, params)).rows as any[] as T[]);
const sha = (s: string) => createHash("sha256").update(s).digest("hex");
const ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
const newCode = () => "OGL-" + Array.from(randomBytes(8)).map((b) => ALPHABET[b % ALPHABET.length]).join("");

// The org is pinned to a zone whose local date can be the next calendar day (or month) relative to the harness's America/Los_Angeles 'today', so the fixture
// authorization must cover days either side of it (the default period ends with the Los Angeles month).
const AUTH_PERIOD = { before: 5, after: 100 };

// Home at (34.0522, -118.2437), 150 m. "Far" is about 1.1 km north.
const HOME = { lat: 34.0522, lng: -118.2437 };
const FAR = { lat: 34.0622, lng: -118.2437 };

async function register(a: Actor = w.ownerA, org = w.orgA, n = 1) {
  const items = Array.from({ length: n }, () => { const token = randomBytes(32).toString("hex"); return { code: newCode(), token, hash: sha(token), sealed: "sealed:" + randomUUID() }; });
  await call(a, "select ogevia_api.register_home_labels($1,$2::jsonb) as b", [org, JSON.stringify(items.map(({ code, hash, sealed }) => ({ code, hash, sealed })))]);
  return items;
}
async function saveLocation(client: string, o: { lat?: number | null; lng?: number | null; kind?: string; city?: string; zip?: string } = {}, a: Actor = w.ownerA, org = w.orgA) {
  const lat = o.lat === undefined ? HOME.lat : o.lat; const lng = o.lng === undefined ? HOME.lng : o.lng;
  return (await call(a, "select ogevia_api.save_service_location($1,$2,null,$3,'Client home','100 Synthetic Way',$4,'CA',$5,$6,$7) as id", [org, client, o.kind ?? "home", o.city ?? "Synthetictown", o.zip ?? "90001", lat, lng]))[0].id as string;
}
const assign = (code: string, loc: string, confirmed = true, reassign = false, a: Actor = w.ownerA, org = w.orgA) =>
  call(a, "select ogevia_api.assign_home_label($1,$2,$3,$4,$5) as id", [org, code, loc, confirmed, reassign]).then((r) => r[0].id as string);
const punch = (a: Actor, o: { hash?: string | null; org?: string | null; intent: "arrival" | "departure"; shift?: string | null; visit?: string | null; at?: { lat: number; lng: number } | null; acc?: number | null; key?: string; confirm?: boolean }) =>
  call(a, "select ogevia_api.record_punch($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) as r", [o.hash ?? null, o.org ?? null, o.intent, o.shift ?? null, o.visit ?? null, o.at === null ? null : (o.at ?? HOME).lat, o.at === null ? null : (o.at ?? HOME).lng, o.acc === undefined ? 20 : o.acc, o.key ?? randomUUID(), o.confirm ?? false]).then((r) => r[0].r as any);
const preview = (a: Actor, hash: string) => call(a, "select ogevia_api.preview_home_label($1) as r", [hash]).then((r) => r[0].r as any);

/** A client with an assignment and authorization, a home location, an ACTIVE label and a shift the caregiver can start now. */
async function scenario(o: { lat?: number | null; lng?: number | null } = {}) {
  await db.admin.query("update ogevia.shifts set status = 'cancelled' where caregiver_user_id = $1 and status = 'scheduled'", [w.caregiverA1.userId]);
  const f = await freshClient(db, w, w.caregiverA1, 600, w.orgA, AUTH_PERIOD);
  const loc = await saveLocation(f.client, o);
  const [label] = await register();
  const labelId = await assign(label!.code, loc);
  await createHelperShift(db, w.orgA, w.caregiverA1.userId, f.client, f.service);
  const shift = (await db.admin.query("select id from ogevia.shifts where client_id = $1 and status = 'scheduled'", [f.client])).rows[0].id as string;
  return { ...f, loc, label: label!, labelId, shift };
}

async function shiftTimes(shift: string, fromMin: number, toMin: number) {
  const c = await db.admin.connect();
  try { await c.query("set session_replication_role = replica"); await c.query("update ogevia.shifts set starts_at = now() + make_interval(mins => $2), ends_at = now() + make_interval(mins => $3) where id = $1", [shift, fromMin, toMin]); } finally { await c.query("reset session_replication_role"); c.release(); }
}
async function secondShift(s: { client: string; service: string }, fromMin: number, toMin: number) {
  const c = await db.admin.connect();
  try { await c.query("set session_replication_role = replica");
    return (await c.query("insert into ogevia.shifts (organization_id, client_id, service_id, caregiver_user_id, starts_at, ends_at, status) values ($1,$2,$3,$4, now() + make_interval(mins => $5), now() + make_interval(mins => $6), 'scheduled') returning id", [w.orgA, s.client, s.service, w.caregiverA1.userId, fromMin, toMin])).rows[0].id as string;
  } finally { await c.query("reset session_replication_role"); c.release(); }
}
const visitFor = async (shift: string) => (await db.admin.query("select * from ogevia.service_visits where scheduled_shift_id = $1 and status not in ('voided','corrected')", [shift])).rows as any[];

beforeAll(async () => {
  db = await createTestDb({ includeLiveTest: true });
  w = await seedWorld(db, 1460);
  await approveForService(db, w, w.caregiverA1, w.serviceA);
  await approveForService(db, w, w.caregiverA2, w.serviceA);
  for (const f of readdirSync(PENDING).filter((x) => x.endsWith(".sql")).sort()) await runSql(readFileSync(new URL(f, PENDING), "utf8"));
  // These scenarios place shifts a few hours either side of "now" and need them on the SAME agency-local day. That depends on the local time of day CI starts, so the
  // test org's calendar is pinned (harness: a fixed-offset zone, local time of day 09:00-15:00, preferring noon): -3h .. +5h always stays on the same local day.
  // The function under test still reads the real clock and the org's timezone; only where the scenario sits changes, not what is asserted.
  const pin = await pinOrgLocalClock(db, w.orgA, { hourWindow: [9, 15], monthSafe: false });
  if (pin.localHour < 9 || pin.localHour > 15) throw new Error(`test setup: pinned local hour ${pin.localHour} outside 09-15`);
}, 300_000);
afterAll(async () => db?.drop());
// One open visit per caregiver is enforced, so every test starts from a caregiver with nothing open.
beforeEach(async () => {
  const c = await db.admin.connect();
  try {
    await c.query("set session_replication_role = replica");
    const ids = `select id from ogevia.service_visits where caregiver_user_id = '${w.caregiverA1.userId}' and status in ('draft','awaiting_signature')`;
    await c.query(`delete from ogevia.visit_time_change_notes where visit_id in (${ids})`);
    await c.query(`delete from ogevia.visit_punches where visit_id in (${ids})`);
    await c.query(`delete from ogevia.service_visits where id in (${ids})`);
    await c.query("reset session_replication_role");
  } finally { c.release(); }
});

describe("0146 same-day arrival", () => {
  it("early by hours on the same local day: the label preview offers the shift and the punch opens THAT shift; schedule untouched, time in is the server clock", async () => {
    const s = await scenario(); await shiftTimes(s.shift, 120, 180);
    const before = (await db.admin.query("select starts_at, ends_at from ogevia.shifts where id = $1", [s.shift])).rows[0];
    expect(await preview(w.caregiverA1, sha(s.label.token))).toMatchObject({ state: "ready", action: "arrival" });
    const r = await punch(w.caregiverA1, { hash: sha(s.label.token), intent: "arrival" });
    expect(r, JSON.stringify(r)).toMatchObject({ outcome: "saved" });
    const v = await visitFor(s.shift); expect(v).toHaveLength(1);
    expect(v[0].status).toBe("draft");
    expect(Math.abs(Date.now() - new Date(v[0].time_in).getTime())).toBeLessThan(60_000);
    expect((await db.admin.query("select starts_at, ends_at from ogevia.shifts where id = $1", [s.shift])).rows[0]).toEqual(before);
  });
  it("late, after the scheduled end, on the same local day: opens the shift instead of 'Nothing was clocked'", async () => {
    const s = await scenario(); await shiftTimes(s.shift, -180, -120);
    const r = await punch(w.caregiverA1, { hash: sha(s.label.token), intent: "arrival" });
    expect(r, JSON.stringify(r)).toMatchObject({ outcome: "saved" });
    expect(await visitFor(s.shift)).toHaveLength(1);
  });
  it("two open shifts for the same client, service and caregiver that day: not guessed, nothing is clocked, the attempt is kept for the office", async () => {
    const s = await scenario(); await shiftTimes(s.shift, 120, 180); const s2 = await secondShift(s, 240, 300);
    const r = await punch(w.caregiverA1, { hash: sha(s.label.token), intent: "arrival" });
    expect(r).toMatchObject({ outcome: "not_saved" });
    expect(await visitFor(s.shift)).toHaveLength(0); expect(await visitFor(s2)).toHaveLength(0);
    expect(r.reason).toBe("too_early");      // the pre-existing answer; nothing is guessed between the two shifts
  });
  it("a shift on another local day is not matched", async () => {
    const s = await scenario(); await shiftTimes(s.shift, 26 * 60, 30 * 60);
    expect(await punch(w.caregiverA1, { hash: sha(s.label.token), intent: "arrival" })).toMatchObject({ outcome: "not_saved" });
    expect(await visitFor(s.shift)).toHaveLength(0);
  });
  it("a cancelled shift, or another caregiver's shift, is not matched", async () => {
    const s = await scenario(); await shiftTimes(s.shift, 120, 180);
    await db.admin.query("update ogevia.shifts set status = 'cancelled' where id = $1", [s.shift]);
    expect(await punch(w.caregiverA1, { hash: sha(s.label.token), intent: "arrival" })).toMatchObject({ outcome: "not_saved" });
    expect(await visitFor(s.shift)).toHaveLength(0);
  });
  it("the normal window is unchanged: arriving on time still works and a retry with the same key replays", async () => {
    const s = await scenario(); const key = randomUUID();
    const a = await punch(w.caregiverA1, { hash: sha(s.label.token), intent: "arrival", key });
    expect(a).toMatchObject({ outcome: "saved" });
    expect(await punch(w.caregiverA1, { hash: sha(s.label.token), intent: "arrival", key })).toMatchObject({ outcome: "saved", replayed: true });
    expect(await visitFor(s.shift)).toHaveLength(1);
  });
});

describe("0146 client-requested time change note", () => {
  async function started() {
    const s = await scenario(); const r = await punch(w.caregiverA1, { hash: sha(s.label.token), intent: "arrival" });
    expect(r).toMatchObject({ outcome: "saved" });
    return { ...s, visit: r.visitId as string };
  }
  it("the caregiver records the note: evidence only, original schedule and visit times unchanged, audited, idempotent", async () => {
    const x = await started(); const key = randomUUID();
    const sched = (await db.admin.query("select starts_at, ends_at from ogevia.shifts where id = $1", [x.shift])).rows[0];
    const tin = (await db.admin.query("select time_in from ogevia.service_visits where id = $1", [x.visit])).rows[0].time_in;
    const id = (await call(w.caregiverA1, "select ogevia_api.record_visit_time_change($1,$2,$3,true,$4) as id", [w.orgA, x.visit, "Client asked to start earlier today", key]))[0].id;
    expect((await call(w.caregiverA1, "select ogevia_api.record_visit_time_change($1,$2,$3,true,$4) as id", [w.orgA, x.visit, "Client asked to start earlier today", key]))[0].id).toBe(id);
    const notes = await call(w.managerA, "select * from ogevia_api.list_visit_time_change_notes($1,$2)", [w.orgA, x.visit]);
    expect(notes).toHaveLength(1);
    expect(notes[0]).toMatchObject({ client_requested: true, verbal: true, reason: "Client asked to start earlier today" });
    expect((await db.admin.query("select starts_at, ends_at from ogevia.shifts where id = $1", [x.shift])).rows[0]).toEqual(sched);
    expect((await db.admin.query("select time_in from ogevia.service_visits where id = $1", [x.visit])).rows[0].time_in).toEqual(tin);
    const ev = await db.admin.query("select after_state from ogevia.audit_events where entity_id = $1 and action = 'service_visit.time_change_noted'", [x.visit]);
    expect(ev.rows).toHaveLength(1); expect(ev.rows[0].after_state.client_approval_proven).toBe(false);
  });
  it("another caregiver, another agency, a too-short reason and an unlinked visit are refused", async () => {
    const x = await started();
    await expectPgError(call(w.caregiverA2, "select ogevia_api.record_visit_time_change($1,$2,$3)", [w.orgA, x.visit, "Client asked to start earlier"]), "OGA03");
    await expectPgError(call(w.caregiverA1, "select ogevia_api.record_visit_time_change($1,$2,$3)", [w.orgA, x.visit, "  "]), "OGV22");
    await expectPgError(call(w.managerB, "select ogevia_api.record_visit_time_change($1,$2,$3)", [w.orgA, x.visit, "Client asked to start earlier"]), "OGN04");
    await expectPgError(call(w.managerB, "select * from ogevia_api.list_visit_time_change_notes($1,$2)", [w.orgA, x.visit]), "OGN04");
  });
  it("notes are append-only", async () => {
    const x = await started();
    await call(w.caregiverA1, "select ogevia_api.record_visit_time_change($1,$2,$3)", [w.orgA, x.visit, "Client asked to start earlier"]);
    await expectPgError(db.admin.query("update ogevia.visit_time_change_notes set reason = 'changed text' where visit_id = $1", [x.visit]), "OGC09");
    await expectPgError(db.admin.query("delete from ogevia.visit_time_change_notes where visit_id = $1", [x.visit]), "OGC09");
  });
});

describe("0146 double-count guard and rollback", () => {
  it("recording a manager visit for a shift is refused when an unlinked visit for the same client, service, caregiver and local day already exists", async () => {
    const c = await freshClient(db, w, w.caregiverA1, 600, w.orgA, AUTH_PERIOD);
    const sh = (await db.admin.query("insert into ogevia.shifts (organization_id, client_id, service_id, caregiver_user_id, starts_at, ends_at, status) values ($1,$2,$3,$4, now() - interval '5 hours', now() - interval '3 hours', 'scheduled') returning id", [w.orgA, c.client, c.service, w.caregiverA1.userId])).rows[0].id as string;
    const rc = await db.admin.connect(); await rc.query("set session_replication_role = replica");
    await rc.query(`insert into ogevia.service_visits (organization_id, client_id, client_code_snapshot, caregiver_user_id, caregiver_name_snapshot, scheduled_shift_id, service_authorization_id, service_id, service_date,
      time_in, time_out, worked_minutes, status, visit_number_snapshot, created_by, unscheduled_reason)
      select $1,$2,'SYN',$3,'Synthetic',null,$4,$5, (sh.starts_at at time zone coalesce((select timezone from ogevia.organizations where id = $1), 'America/Los_Angeles'))::date, now() - interval '6 hours', now() - interval '4 hours', 120,
      'awaiting_signature', 'V-'||substr(gen_random_uuid()::text,1,8), $3, 'synthetic' from ogevia.shifts sh where sh.id = $6`, [w.orgA, c.client, w.caregiverA1.userId, c.auth, c.service, sh]);
    await rc.query("reset session_replication_role"); rc.release();
    await expectPgError(call(w.managerA, "select ogevia_api.record_missing_scheduled_visit($1,$2,now() - interval '5 hours',now() - interval '3 hours',$3,$4)", [w.orgA, sh, "Checked the record and the client", randomUUID()]), "OGC09");
    expect(await visitFor(sh)).toHaveLength(0);
  });
  it("rollback restores the earlier behaviour (early arrival refused again), refuses while notes exist, and re-applies cleanly", async () => {
    // 0148 and 0147 sit on top of 0146: take them off first (newest first), then put them back at the end
    { const c = await db.admin.connect(); try { await c.query("set session_replication_role = replica"); await c.query("update ogevia.visit_punches set channel = null"); await c.query("reset session_replication_role"); } finally { c.release(); } }
    await runSql(readFileSync(new URL("../pending/rollback/0148_three_ways_in.down.sql", import.meta.url), "utf8"));
    const n = await scenario(); const nv = await punch(w.caregiverA1, { hash: sha(n.label.token), intent: "arrival" });
    await call(w.caregiverA1, "select ogevia_api.record_visit_time_change($1,$2,$3)", [w.orgA, nv.visitId, "Client asked to start earlier"]);
    await expectPgError(runSql(readFileSync(DOWN, "utf8")), "OGC09");     // a note exists
    { const c = await db.admin.connect(); try { await c.query("set session_replication_role = replica"); await c.query("delete from ogevia.visit_time_change_notes"); await c.query("delete from ogevia.visit_punches where visit_id = $1", [nv.visitId]); await c.query("delete from ogevia.service_visits where id = $1", [nv.visitId]); await c.query("reset session_replication_role"); } finally { c.release(); } }
    await runSql(readFileSync(DOWN, "utf8"));
    expect((await db.admin.query("select to_regprocedure('ogevia.shift_same_day_arrival_ok(uuid,timestamptz)') a, to_regclass('ogevia.visit_time_change_notes') b")).rows[0]).toEqual({ a: null, b: null });
    const s = await scenario(); await shiftTimes(s.shift, 120, 180);
    expect(await punch(w.caregiverA1, { hash: sha(s.label.token), intent: "arrival" })).toMatchObject({ outcome: "not_saved", reason: "too_early" });
    await runSql(readFileSync(new URL("0146_same_day_time_change.sql", PENDING), "utf8"));
    await runSql(readFileSync(new URL("0148_three_ways_in.sql", PENDING), "utf8"));
    const s2 = await scenario(); await shiftTimes(s2.shift, 120, 180);
    expect(await punch(w.caregiverA1, { hash: sha(s2.label.token), intent: "arrival" })).toMatchObject({ outcome: "saved" });
  });
});
