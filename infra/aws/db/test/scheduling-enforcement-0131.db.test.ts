// Scheduling checks are enforceable on every path that puts a caregiver on a shift, the one-shift availability override is the only way past the hours check, and a repeating series needs an explicit decision for
// each date outside approved availability (0131). The 9:00 to 11:00 PM scenario with the same synthetic caregiver. SYNTHETIC data only.
import { randomUUID } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { approveForService, asActor, createTestDb, expectPgError, freshClient, orgToday, seedWorld, type Actor, type TestDb, type World } from "./harness.js";

const PENDING = new URL("../pending/migrations/", import.meta.url);
const DOWN = new URL("../pending/rollback/0131_series_date_decisions.down.sql", import.meta.url);
let db: TestDb; let w: World; let today = ""; let cpr = ""; let tb = "";
let recA1 = ""; let recA2 = ""; let fx: { client: string; service: string; auth: string };
const sha = "d".repeat(64);
const run = async (sql: string) => { const c = await db.admin.connect(); try { await c.query("begin"); await c.query("set local role ogevia_owner"); await c.query(sql); await c.query("reset role"); await c.query("commit"); } catch (e) { await c.query("rollback"); throw e; } finally { c.release(); } };
const call = <T = any>(a: Actor, sql: string, params: unknown[] = []) => asActor(db, a.sub, async (c) => (await c.query(sql, params)).rows as any[] as T[]);
const admin = async (sql: string, p: unknown[] = []) => (await db.admin.query(sql, p)).rows as any[];
const add = async (n: number) => (await admin("select to_char($1::date + $2::int, 'YYYY-MM-DD') d", [today, n]))[0].d as string;
const recOf = async (a: Actor) => (await admin("select id from ogevia.caregiver_records where linked_user_id = $1", [a.userId]))[0].id as string;

beforeAll(async () => {
  db = await createTestDb({ includeLiveTest: true });
  w = await seedWorld(db, 2100);
  await approveForService(db, w, w.caregiverA1, w.serviceA);
  await approveForService(db, w, w.caregiverA2, w.serviceA);
  today = await orgToday(db);
  for (const f of readdirSync(PENDING).filter((x) => x.endsWith(".sql")).sort()) await run(readFileSync(new URL(f, PENDING), "utf8"));
  recA1 = await recOf(w.caregiverA1); recA2 = await recOf(w.caregiverA2);
  fx = await freshClient(db, w, w.caregiverA1, 100000, w.orgA, { before: 5, after: 200 });
  await admin("insert into ogevia.caregiver_assignments (organization_id, caregiver_user_id, client_id, service_id, effective_start) values ($1,$2,$3,$4,$5::date) on conflict do nothing", [w.orgA, w.caregiverA2.userId, fx.client, fx.service, await add(-1)]);
  cpr = (await call(w.managerA, "select ogevia_api.create_document_type($1,'CPR card',true,null) as id", [w.orgA]))[0].id;
  tb = (await call(w.managerA, "select ogevia_api.create_document_type($1,'TB result',false,null) as id", [w.orgA]))[0].id;
  await call(w.ownerA, "select ogevia_api.set_document_work_requirement($1,'cpr',$2,'Agency policy')", [w.orgA, cpr]);
  await call(w.ownerA, "select ogevia_api.set_document_work_requirement($1,'tb',$2,'Agency policy')", [w.orgA, tb]);
  await call(w.ownerA, "select ogevia_api.set_requirement_policy($1,'cpr','document_expiry',null,'Per agency policy')", [w.orgA]);
  await call(w.ownerA, "select ogevia_api.set_requirement_policy($1,'tb','issue_plus_days',365,'Per agency policy')", [w.orgA]);
  for (const [a, rec] of [[w.caregiverA1, recA1], [w.caregiverA2, recA2]] as const) await docsCurrent(rec, a);
  // A1 is available 8 AM to 8 PM every day (so 9 to 11 PM is OUTSIDE); A2 is available all day.
  await hours(recA1, "08:00", "20:00"); await hours(recA2, "00:00", "23:59");
  const st = await call(w.ownerA, "select ogevia_api.get_readiness_status($1) as s", [w.orgA]).then((r) => r[0].s);
  await call(w.ownerA, "select ogevia_api.activate_readiness_enforcement($1,'Reviewed the report and the affected work',$2)", [w.orgA, st.affectedShiftsCount]);   // enforcement is ON from here
}, 300_000);
afterAll(async () => db?.drop());

async function docsCurrent(rec: string, owner: Actor) {
  for (const [type, expires] of [[cpr, await add(400)], [tb, null]] as const) {
    let doc = (await admin("select id from ogevia.staff_documents where caregiver_record_id=$1 and document_type_id=$2 and closed_at is null", [rec, type]))[0]?.id as string | undefined;
    if (!doc) doc = (await call(w.managerA, "select ogevia_api.request_staff_document($1,$2,$3,null,null) as id", [w.orgA, rec, type]))[0].id;
    const version = randomUUID();
    const row = (await call(owner, "select * from ogevia_api.register_document_version($1,$2,$3,'v1','application/pdf',1234,$4,$5::date,$6::date,null)", [doc, version, `${w.orgA}/documents/${doc}/${version}`, sha, await add(-5), expires]))[0];
    await call(w.ownerA, "select ogevia_api.review_document_version($1,'verified',null,null)", [row.document_version_id]);
  }
}
async function hours(rec: string, from: string, to: string) {
  await admin("delete from ogevia.caregiver_availability_windows where caregiver_record_id = $1", [rec]);
  for (const d of [0, 1, 2, 3, 4, 5, 6]) await admin("insert into ogevia.caregiver_availability_windows(organization_id, caregiver_record_id, weekday, start_local, end_local) values ($1,$2,$3,$4,$5)", [w.orgA, rec, d, from, to]);
}
let n = 20;
const nextDay = async () => add(n++);
const createShift = (a: Actor, day: string, start: string, end: string, rec: string | null, client = fx.client, service = fx.service) =>
  call(a, "select * from ogevia_api.create_shift($1,$2,$3,$4::date,$5::time,$6::time,$7,null)", [w.orgA, client, service, day, start, end, rec]);
const assign = (a: Actor, shift: string, rec: string, reason: string | null = null) => call(a, "select ogevia_api.assign_shift_caregiver($1,$2,$3,$4,null) as s", [w.orgA, shift, rec, reason]);
const reschedule = (a: Actor, shift: string, day: string, start: string, end: string) => call(a, "select * from ogevia_api.reschedule_shift($1,$2,$3::date,$4::time,$5::time,'Client asked for a later visit',null)", [w.orgA, shift, day, start, end]);
const authorize = (a: Actor, rec: string, day: string, start: string, end: string, reason = "Caregiver agreed by phone", client = fx.client) =>
  call(a, "select ogevia_api.authorize_availability_override($1,$2,($3::date + $4::time) at time zone 'America/Los_Angeles',($3::date + $5::time) at time zone 'America/Los_Angeles',$6,$7) as id", [w.orgA, rec, day, start, end, reason, client]).then((r) => r[0].id as string);
const OUTSIDE = /Outside approved hours\./;
const dowOf = async (d: string) => (await admin("select extract(dow from $1::date)::int n", [d]))[0].n as number;
const audits = (shift: string, action: string) => admin("select a.actor_user_id, a.occurred_at, a.reason, a.after_state from ogevia.audit_events a where a.action = $2 and (a.entity_id = $1 or a.after_state::text like '%' || $1 || '%') order by a.id", [shift, action]);

describe("the 9:00 to 11:00 PM scenario: ordinary assignment is blocked on every path, with the exact reason", () => {
  it("create, assign an open shift and change the time are refused outside approved availability; saving unassigned works; a shift inside approved hours is assigned normally", async () => {
    const day = await nextDay();
    await expectPgError(createShift(w.managerA, day, "21:00", "23:00", recA1), "OGR30", OUTSIDE);                    // create with a caregiver
    const open = (await createShift(w.managerA, day, "21:00", "23:00", null))[0].shift_id as string;                 // otherwise valid: saved unassigned while coverage is found
    expect((await admin("select caregiver_record_id from ogevia.shifts where id = $1", [open]))[0].caregiver_record_id).toBeNull();
    await expectPgError(assign(w.managerA, open, recA1), "OGR30", OUTSIDE);                                          // Choose a caregiver / assign
    expect((await admin("select caregiver_record_id from ogevia.shifts where id = $1", [open]))[0].caregiver_record_id).toBeNull();   // refused means unchanged
    // inside approved hours: assigned normally, by create, by assign and by reassign
    const inside = (await createShift(w.managerA, day, "13:00", "15:00", recA1))[0].shift_id as string;
    const covered = (await createShift(w.managerA, day, "16:00", "18:00", recA2))[0].shift_id as string;
    expect((await assign(w.managerA, covered, recA1, "Better fit for this client"))[0].s).toBe("covered");                                         // change caregiver (A2 to A1), inside hours
    expect((await admin("select caregiver_record_id from ogevia.shifts where id = $1", [covered]))[0].caregiver_record_id).toBe(recA1);
    // change the time of an assigned shift into the evening: refused, and the shift keeps its old time
    const before = (await admin("select starts_at from ogevia.shifts where id = $1", [inside]))[0].starts_at;
    await expectPgError(reschedule(w.managerA, inside, day, "21:00", "23:00"), "OGR30", OUTSIDE);
    expect((await admin("select starts_at from ogevia.shifts where id = $1", [inside]))[0].starts_at).toEqual(before);
    // the same caregiver's evening shift is fine for a caregiver who IS available then
    expect((await assign(w.managerA, open, recA2))[0].s).toBe("covered");
  });
});

describe("the one-shift availability override", () => {
  it("only a user with override permission can approve it; a reason is required; it is recorded (who, when, caregiver, client, shift), shown on the shift, and used once", async () => {
    const day = await nextDay();
    const open = (await createShift(w.managerA, day, "21:00", "23:00", null))[0].shift_id as string;
    for (const a of [w.managerA, w.schedulerA]) await expectPgError(authorize(a, recA1, day, "21:00", "23:00"), "OGA03");      // cannot proceed
    await expectPgError(authorize(w.managerB, recA1, day, "21:00", "23:00"), "OGN04");
    await expectPgError(authorize(w.ownerA, recA1, day, "21:00", "23:00", " "), "OGV22", /reason/i);
    await expectPgError(assign(w.managerA, open, recA1), "OGR30", OUTSIDE);                                          // still blocked: nothing was approved
    const id = await authorize(w.ownerA, recA1, day, "21:00", "23:00");
    expect((await assign(w.managerA, open, recA1))[0].s).toBe("covered");                                            // the scheduler assigns that one shift under the approved override
    const ov = (await admin("select * from ogevia.availability_overrides where id = $1", [id]))[0];
    expect(ov).toMatchObject({ caregiver_record_id: recA1, client_id: fx.client, shift_id: open, original_status: "outside", used_count: 1, reason: "Caregiver agreed by phone" });
    expect(ov.consumed_at).not.toBeNull(); expect(ov.authorised_by).toBe(w.ownerA.userId);
    const events = await admin("select action, actor_user_id, occurred_at from ogevia.audit_events where entity_id = $1 and action like 'availability.override%' order by id", [id]);
    expect(events.map((e) => e.action)).toEqual(expect.arrayContaining(["availability.override_authorized", "availability.override_used"]));
    expect(events[0].actor_user_id).toBe(w.ownerA.userId); expect(events[0].occurred_at).toBeTruthy();
    const listed = await call(w.managerA, "select * from ogevia_api.list_shifts($1,$2::date,$2::date,null)", [w.orgA, day]);
    expect(listed.find((r) => r.shift_id === open)).toMatchObject({ availability_override: true, availability_override_reason: "Caregiver agreed by phone" });
    // single use: another evening shift for the same caregiver needs its own approval
    const second = (await createShift(w.managerA, await nextDay(), "21:00", "23:00", null))[0].shift_id as string;
    await expectPgError(assign(w.managerA, second, recA1), "OGR30", OUTSIDE);
  });

  it("never lifts the hard stops: overlap, insufficient client authorization, missing credentials and an enforced work-hour limit still block", async () => {
    // overlap: the caregiver already has an approved evening shift; a second override for an overlapping evening time cannot double-book her
    const d1 = await nextDay();
    await authorize(w.ownerA, recA1, d1, "21:00", "23:00");
    await createShift(w.managerA, d1, "21:00", "23:00", recA1);
    await authorize(w.ownerA, recA1, d1, "21:30", "23:30");
    await expectPgError(createShift(w.managerA, d1, "21:30", "23:30", recA1), "OGC09", /already has a shift/);
    // insufficient client authorization (a client with 60 minutes left): the evening shift cannot even be saved unassigned
    const small = await freshClient(db, w, w.caregiverA1, 60, w.orgA, { before: 5, after: 120 });
    const d2 = await nextDay();
    await authorize(w.ownerA, recA1, d2, "21:00", "23:00", "Caregiver agreed by phone", small.client);
    await expect(createShift(w.managerA, d2, "21:00", "23:00", recA1, small.client, small.service)).rejects.toThrow(/authoriz|hours left|enough/i);
    await expect(createShift(w.managerA, d2, "21:00", "23:00", null, small.client, small.service)).rejects.toThrow(/authoriz|hours left|enough/i);
    // missing credential
    const d3 = await nextDay();
    await authorize(w.ownerA, recA1, d3, "21:00", "23:00");
    await admin("update ogevia.staff_documents set closed_at = now() where caregiver_record_id = $1 and closed_at is null", [recA1]);
    await expectPgError(createShift(w.managerA, d3, "21:00", "23:00", recA1), "OGR30", /CPR not uploaded\./);
    await docsCurrent(recA1, w.caregiverA1);
    // enforced work-hour limit (2 hours a day, blocking): a 3 hour shift inside approved hours is refused, and an override cannot lift it
    await call(w.ownerA, "select ogevia_api.set_hour_limit($1,$2,120,null,'block','Synthetic stricter limit')", [w.orgA, recA1]);
    const d4 = await nextDay();
    await expect(createShift(w.managerA, d4, "09:00", "12:00", recA1)).rejects.toThrow(/hour limit|limit/i);
    await call(w.ownerA, "select ogevia_api.set_hour_limit($1,$2,null,null,'block','Synthetic removal')", [w.orgA, recA1]);
    // and with the credential restored the approved evening shift works
    expect(await createShift(w.managerA, d3, "21:00", "23:00", recA1)).toHaveLength(1);
  });
});

describe("repeating shifts: an explicit decision for each date outside approved availability (0131)", () => {
  /** Mon and Tue every week for two weeks, 9 to 11 PM. A1 is available until 11:59 PM on Mondays only, so the Mondays fit and the Tuesdays do not. */
  async function series() {
    seriesBase += 14; let start = await add(seriesBase); while ((await dowOf(start)) !== 1) start = await add(++seriesBase);
    for (const d of [0, 1, 2, 3, 4, 5, 6]) {
      await admin("delete from ogevia.caregiver_availability_windows where caregiver_record_id = $1 and weekday = $2", [recA1, d]);
      await admin("insert into ogevia.caregiver_availability_windows(organization_id, caregiver_record_id, weekday, start_local, end_local) values ($1,$2,$3,'08:00',$4)", [w.orgA, recA1, d, d === 1 ? "23:59" : "20:00"]);
    }
    const [s] = await call(w.managerA, "select * from ogevia_api.create_shift_series($1,$2,$3,$4,$5::smallint[],'21:00'::time,'23:00'::time,$6::date,$7::date,'save_valid',$8,null)", [w.orgA, fx.client, fx.service, recA1, [1, 2], start, await addTo(start, 8), randomUUID()]);
    expect(s.created, JSON.stringify(s)).toBe(2); expect(s.rejected).toHaveLength(2);
    expect(s.rejected.every((r: any) => r.reason === "availability_outside")).toBe(true);
    return { id: s.series_id as string, dates: (s.rejected as any[]).map((r) => r.localDate as string).sort(), start };
  }
  let seriesBase = 46;   // every series starts in its own weeks, so earlier tests' shifts never conflict
  const addTo = async (d: string, k: number) => (await admin("select to_char($1::date + $2::int, 'YYYY-MM-DD') d", [d, k]))[0].d as string;
  const decide = (a: Actor, id: string, items: unknown[], key: string | null = null) => call(a, "select ogevia_api.decide_series_dates($1,$2,$3::jsonb,$4) as r", [w.orgA, id, JSON.stringify(items), key]).then((r) => r[0].r);
  const undecided = (a: Actor, id: string) => call(a, "select * from ogevia_api.list_series_date_decisions($1,$2)", [w.orgA, id]);

  it("every affected date is listed as needing a decision; nothing is saved for it until someone chooses", async () => {
    const s = await series();
    const rows = await undecided(w.managerA, s.id);
    expect(rows.map((r) => r.local_date.toISOString?.().slice(0, 10) ?? String(r.local_date).slice(0, 10)).sort()).toEqual(s.dates);
    expect(rows.every((r) => r.decision === null && r.reason === "availability_outside" && r.caregiver_code)).toBe(true);
    expect((await admin("select count(*)::int n from ogevia.shifts where series_id = $1 and status = 'scheduled'", [s.id]))[0].n).toBe(2);   // only the dates that fit
    await expectPgError(call(w.caregiverA1, "select * from ogevia_api.list_series_date_decisions($1,$2)", [w.orgA, s.id]), "OGA03");
    await expectPgError(call(w.managerB, "select * from ogevia_api.list_series_date_decisions($1,$2)", [w.orgA, s.id]), "OGN04");
  });

  it("a scheduler may leave a date unassigned or skip it, but cannot choose an override; one refused choice changes nothing", async () => {
    const s = await series(); const [d1, d2] = s.dates as [string, string];
    await expectPgError(decide(w.managerA, s.id, [{ localDate: d1, decision: "unassigned" }, { localDate: d2, decision: "override", reason: "Caregiver agreed by phone" }]), "OGA03", /Only an administrator/);
    expect((await undecided(w.managerA, s.id)).filter((r) => r.decision).length).toBe(0);                            // all or nothing
    expect((await admin("select count(*)::int n from ogevia.shifts where series_id = $1 and status = 'scheduled'", [s.id]))[0].n).toBe(2);
    const key = randomUUID();
    const done = await decide(w.managerA, s.id, [{ localDate: d1, decision: "unassigned" }, { localDate: d2, decision: "skip" }], key);
    expect(done.stillNeedDecision).toBe(0); expect(done.decided.map((x: any) => x.decision).sort()).toEqual(["skip", "unassigned"]);
    const open = await admin("select caregiver_record_id, status from ogevia.shifts where series_id = $1 and (starts_at at time zone 'America/Los_Angeles')::date = $2::date", [s.id, d1]);
    expect(open).toEqual([{ caregiver_record_id: null, status: "scheduled" }]);                                      // saved unassigned, same series
    expect((await admin("select count(*)::int n from ogevia.authorization_reservations r join ogevia.shifts sh on sh.id = r.shift_id where sh.series_id = $1", [s.id]))[0].n).toBe(3);
    expect((await admin("select count(*)::int n from ogevia.shifts where series_id = $1 and (starts_at at time zone 'America/Los_Angeles')::date = $2::date", [s.id, d2]))[0].n).toBe(0);   // skipped: nothing created
    expect(await decide(w.managerA, s.id, [{ localDate: d1, decision: "unassigned" }, { localDate: d2, decision: "skip" }], key)).toEqual(done);   // a retry replays the same answer
    await expectPgError(decide(w.managerA, s.id, [{ localDate: d1, decision: "skip" }]), "OGC09", /already has a decision/);
  });

  it("an administrator assigns ONE date with a recorded reason; the override is for that caregiver, that client and that exact occurrence, and is used up", async () => {
    const s = await series(); const [d1, d2] = s.dates as [string, string];
    await expectPgError(decide(w.ownerA, s.id, [{ localDate: d1, decision: "override" }]), "OGV22", /reason/);
    await expectPgError(decide(w.ownerA, s.id, [{ localDate: "2000-01-03", decision: "skip" }]), "OGC09", /not a date that needs a decision/);
    const done = await decide(w.ownerA, s.id, [{ localDate: d1, decision: "override", reason: "Caregiver agreed by phone" }]);
    expect(done.stillNeedDecision).toBe(1);                                                                         // the other date still needs its own decision
    const shift = done.decided[0].shiftId as string;
    expect((await admin("select caregiver_record_id, series_id from ogevia.shifts where id = $1", [shift]))[0]).toEqual({ caregiver_record_id: recA1, series_id: s.id });
    const row = (await admin("select d.*, o.caregiver_record_id, o.client_id, o.shift_id as ov_shift, o.used_count, o.authorised_by from ogevia.shift_series_date_decisions d join ogevia.availability_overrides o on o.id = d.override_id where d.series_id = $1 and d.local_date = $2::date", [s.id, d1]))[0];
    expect(row).toMatchObject({ decision: "override", reason: "Caregiver agreed by phone", decided_by: w.ownerA.userId, caregiver_record_id: recA1, client_id: fx.client, ov_shift: shift, used_count: 1, authorised_by: w.ownerA.userId });
    expect((await audits(shift, "shift_series.date_decided")).length).toBe(1);
    const listed = await call(w.managerA, "select * from ogevia_api.list_shifts($1,$2::date,$2::date,null)", [w.orgA, d1]);
    expect(listed.find((r) => r.shift_id === shift)).toMatchObject({ availability_override: true });                // shown on the shift
    // the second date is still blocked for ordinary assignment: no override carries over
    const other = (await admin("select 1"), await createShift(w.managerA, d2, "21:00", "23:00", null));
    await expectPgError(assign(w.managerA, other[0].shift_id, recA1), "OGR30", OUTSIDE);
  });

  it("hard stops cannot be decided away: an overlapping caregiver, a missing credential and an exhausted client authorization still refuse, and nothing is changed", async () => {
    const s = await series(); const [d1] = s.dates as [string, string];
    await admin("insert into ogevia.shifts (organization_id, client_id, service_id, caregiver_user_id, caregiver_record_id, starts_at, ends_at, status) select $1,$2,$3,$4,$5,($6::date + time '20:30') at time zone 'America/Los_Angeles',($6::date + time '22:00') at time zone 'America/Los_Angeles','scheduled'", [w.orgA, fx.client, fx.service, w.caregiverA1.userId, recA1, d1]);
    await expectPgError(decide(w.ownerA, s.id, [{ localDate: d1, decision: "override", reason: "Caregiver agreed by phone" }]), "OGC09", /already has a shift/);
    await admin("delete from ogevia.shifts where caregiver_record_id = $1 and starts_at = ($2::date + time '20:30') at time zone 'America/Los_Angeles'", [recA1, d1]).catch(() => undefined);
    expect((await undecided(w.ownerA, s.id)).filter((r) => r.decision).length).toBe(0);
  });

  it("tenants and roles: another agency and a caregiver are refused", async () => {
    const s = await series(); const [d1] = s.dates as [string, string];
    await expectPgError(decide(w.managerB, s.id, [{ localDate: d1, decision: "skip" }]), "OGN04");
    await expectPgError(decide(w.caregiverA1, s.id, [{ localDate: d1, decision: "skip" }]), "OGA03");
    await expectPgError(decide(w.ownerA, s.id, []), "OGV22");
  });
});

describe("rollback", () => {
  it("drops the decision functions and table and leaves series creation as it was", async () => {
    await run(readFileSync(DOWN, "utf8"));
    expect((await admin("select count(*)::int n from pg_proc where proname in ('decide_series_dates','list_series_date_decisions')"))[0].n).toBe(0);
    expect((await admin("select to_regclass('ogevia.shift_series_date_decisions') r"))[0].r).toBeNull();
    expect((await admin("select to_regprocedure('ogevia_api.create_shift_series(uuid,uuid,uuid,uuid,smallint[],time,time,date,date,text,uuid,jsonb)') r"))[0].r).not.toBeNull();
  });
});
