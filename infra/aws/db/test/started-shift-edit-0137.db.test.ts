// 0137 (PENDING): staff may change the start and end time of a shift that has STARTED while no visit exists for it. SYNTHETIC data only.
// Control first (0136 state): a started shift is refused. Then 0137: allowed with the same authorization, balance, caregiver and audit rules; frozen again once a visit exists. Then rollback.
import { readFileSync } from "node:fs";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { api, asActor, createTestDb, expectPgError, freshClient, pinOrgLocalClock, seedWorld, type Actor, type TestDb, type World } from "./harness.js";

const FILE = (n: string) => new URL(`../pending/${n}`, import.meta.url);
let db: TestDb; let w: World;
const admin = async (sql: string, p: unknown[] = []) => (await db.admin.query(sql, p)).rows as any[];
async function runSql(sql: string) { const c = await db.admin.connect(); try { await c.query("begin"); await c.query("set local role ogevia_owner"); await c.query(sql); await c.query("reset role"); await c.query("commit"); } catch (e) { await c.query("rollback"); throw e; } finally { c.release(); } }
const recordOf = async (a: Actor, org: string) => (await admin("select id from ogevia.caregiver_records where linked_user_id=$1 and organization_id=$2", [a.userId, org]))[0].id as string;

/** A scheduled shift with its reservation, placed `startMin` minutes from now (negative = already started) and lasting `minutes`. */
async function shiftAt(f: { client: string; service: string; auth: string }, startMin: number, minutes: number) {
  const record = await recordOf(w.caregiverA1, w.orgA);
  const s = (await admin(`insert into ogevia.shifts (organization_id, client_id, service_id, caregiver_user_id, caregiver_record_id, starts_at, ends_at)
    values ($1,$2,$3,$4,$5, now()+make_interval(mins=>$6), now()+make_interval(mins=>$6+$7)) returning id`, [w.orgA, f.client, f.service, w.caregiverA1.userId, record, startMin, minutes]))[0].id as string;
  const lineage = (await admin("select lineage_id from ogevia.client_authorizations where id=$1", [f.auth]))[0].lineage_id;
  await admin(`insert into ogevia.authorization_reservations (organization_id, authorization_lineage_id, shift_id, service_date, reserved_minutes)
    select $1,$2,$3,(starts_at at time zone o.timezone)::date,$4 from ogevia.shifts s join ogevia.organizations o on o.id=s.organization_id where s.id=$3`, [w.orgA, lineage, s, minutes]);
  return s;
}
/** Change time as a manager, giving the new window as minutes from now in the agency's local clock. */
async function change(shift: string, startMin: number, endMin: number) {
  const t = (await admin(`select to_char((now()+make_interval(mins=>$1)) at time zone o.timezone,'YYYY-MM-DD') d, to_char((now()+make_interval(mins=>$1)) at time zone o.timezone,'HH24:MI') s,
      to_char((now()+make_interval(mins=>$2)) at time zone o.timezone,'HH24:MI') e from ogevia.organizations o where o.id=$3`, [startMin, endMin, w.orgA]))[0];
  return asActor(db, w.managerA.sub, async (c) => (await c.query("select * from ogevia_api.reschedule_shift($1,$2,$3::date,$4::time,$5::time,'Synthetic: agreed a different time',null)", [w.orgA, shift, t.d, t.s, t.e])).rows[0]);
}
const times = async (s: string) => (await admin("select starts_at, ends_at from ogevia.shifts where id=$1", [s]))[0];
const reserved = async (s: string) => Number((await admin("select reserved_minutes from ogevia.authorization_reservations where shift_id=$1 and released_at is null", [s]))[0].reserved_minutes);
const audits = async (s: string) => await admin("select action, after_state, reason from ogevia.audit_events where entity_id=$1 and action='shift.rescheduled' order by id", [s]);

beforeAll(async () => { db = await createTestDb(); w = await seedWorld(db, 600); await pinOrgLocalClock(db, w.orgA); }, 240_000); // pinned calendar: no repeated or skipped local hour around now (see harness)
afterAll(async () => db?.drop());
// Every test places shifts around "now" for the same caregiver: clear earlier ones so they do not overlap (test setup only, as the other DB tests do).
beforeEach(async () => { await admin("update ogevia.authorization_reservations set released_at=now(), release_reason='test cleanup' where released_at is null"); await admin("update ogevia.shifts set status='cancelled' where status='scheduled'"); });

describe("0137: edit the times of a started shift that has no visit", () => {
  it("control (before 0137): a started shift cannot be changed", async () => {
    const f = await freshClient(db, w, w.caregiverA1, 600);
    const s = await shiftAt(f, -30, 120);
    await expectPgError(change(s, -10, 100), "OGC09", /has started/);
  });

  it("after 0137 a started shift with no visit takes a new start and end; the reservation and audit follow", async () => {
    await runSql(readFileSync(FILE("migrations/0137_started_shift_time_edit.sql"), "utf8"));
    const f = await freshClient(db, w, w.caregiverA1, 600);
    const s = await shiftAt(f, -30, 120);                    // started 30 minutes ago, ends in 90
    const before = await times(s);
    const r = await change(s, -10, 170);                     // new window: 10 minutes ago to 170 minutes ahead = 180 minutes
    expect(r.reserved_minutes).toBe(180);
    const after = await times(s);
    expect(new Date(after.starts_at).getTime()).not.toBe(new Date(before.starts_at).getTime());
    expect(await reserved(s)).toBe(180);
    const a = await audits(s);
    expect(a).toHaveLength(1);
    expect(a[0].after_state.shift_already_started).toBe(true); expect(a[0].reason).toMatch(/agreed/);
  });

  it("the new END must be in the future; a not-yet-started shift still cannot start in the past; an ended shift stays closed", async () => {
    const f = await freshClient(db, w, w.caregiverA1, 600);
    const started = await shiftAt(f, -30, 120);
    await expectPgError(change(started, -60, -5), "OGV22", /end time is in the past/);
    const future = await shiftAt(f, 600, 60);
    await expectPgError(change(future, -20, 60), "OGV22", /in the past/);
    const ended = await shiftAt(f, -240, 60);
    await expectPgError(change(ended, -10, 60), "OGC09", /has ended/);
  });

  it("balance is still checked: a started shift cannot be stretched beyond the month's authorized time", async () => {
    const f = await freshClient(db, w, w.caregiverA1, 600);
    const s = await shiftAt(f, -30, 120);
    await expectPgError(change(s, -10, 700), "OGC09");
    expect(await reserved(s)).toBe(120);
  });

  it("once a visit exists the times are frozen again", async () => {
    const f = await freshClient(db, w, w.caregiverA1, 600);
    const s = await shiftAt(f, -30, 120);
    const visit = await api.start(db, w.caregiverA1, w.orgA, f.client, f.service, null, null);
    expect((await admin("select scheduled_shift_id from ogevia.service_visits where id=$1", [visit]))[0].scheduled_shift_id).toBe(s);
    await expectPgError(change(s, -10, 100), "OGC09", /visit is linked/);
    expect(await audits(s)).toHaveLength(0);
  });

  it("only staff who manage shifts can do it: a caregiver is refused", async () => {
    const f = await freshClient(db, w, w.caregiverA1, 600);
    const s = await shiftAt(f, -30, 120);
    await expectPgError(asActor(db, w.caregiverA1.sub, (c) => c.query("select * from ogevia_api.reschedule_shift($1,$2,current_date,'09:00','10:00','x y z',null)", [w.orgA, s])), "OGA03");
  });

  it("rollback restores the earlier rule", async () => {
    await runSql(readFileSync(FILE("rollback/0137_started_shift_time_edit.down.sql"), "utf8"));
    const f = await freshClient(db, w, w.caregiverA1, 600);
    const s = await shiftAt(f, -30, 120);
    await expectPgError(change(s, -10, 100), "OGC09", /has started/);
  });
});
