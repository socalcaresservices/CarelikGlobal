// 0133 (PENDING): the server-side shift-length limit. A shift or repeating-shift definition longer than 12 hours is refused unless the request confirms it. SYNTHETIC data only.
import { randomUUID } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { asActor, createTestDb, expectPgError, freshClient, midMonthAhead, seedWorld, type TestDb, type World } from "./harness.js";

const PENDING = new URL("../pending/migrations/", import.meta.url);
const DOWN = new URL("../pending/rollback/0133_shift_length_limit.down.sql", import.meta.url);
let db: TestDb; let w: World; let f: { client: string; service: string; auth: string }; let day = "";
const run = async (sql: string) => { const c = await db.admin.connect(); try { await c.query("begin"); await c.query("set local role ogevia_owner"); await c.query(sql); await c.query("reset role"); await c.query("commit"); } catch (e) { await c.query("rollback"); throw e; } finally { c.release(); } };
const admin = async (sql: string, p: unknown[] = []) => (await db.admin.query(sql, p)).rows as any[];

/** Calls a function as the owner, optionally with the confirmation the API sets when the request says confirmLongShift: true. */
const asOwner = (sql: string, params: unknown[], confirmed = false) => asActor(db, w.ownerA.sub, async (c) => {
  if (confirmed) await c.query("select set_config('ogevia.allow_long_shift', 'on', true)");
  return (await c.query(sql, params)).rows as any[];
});
const create = (start: string, end: string, d: string, confirmed = false) => asOwner("select * from ogevia_api.create_shift($1,$2,$3,$4::date,$5::time,$6::time,null,$7)", [w.orgA, f.client, f.service, d, start, end, randomUUID()], confirmed);
const auditCount = async (action: string) => Number((await admin("select count(*)::int n from ogevia.audit_events where organization_id = $1 and action = $2", [w.orgA, action]))[0].n);
const dayN = async (n: number) => (await admin("select ($1::date + $2::int)::text d", [day, n]))[0].d as string;

beforeAll(async () => {
  db = await createTestDb({ includeLiveTest: true });
  w = await seedWorld(db, 5000);
  for (const file of readdirSync(PENDING).filter((x) => x.endsWith(".sql")).sort()) { if (file.startsWith("0133")) continue; await run(readFileSync(new URL(file, PENDING), "utf8")); }
  day = await midMonthAhead(db);
  f = await freshClient(db, w, w.caregiverA1, 9000, w.orgA, { before: 5, after: 100 });
  await run(readFileSync(new URL("0133_shift_length_limit.sql", PENDING), "utf8"));
}, 240_000);
afterAll(async () => db?.drop());

describe("0133: a shift longer than 12 hours needs the confirmation", () => {
  it("12 hours exactly is allowed with no confirmation and no audit row; one minute more is refused", async () => {
    const before = await auditCount("shift.long_confirmed");
    expect(await create("08:00", "20:00", await dayN(0))).toHaveLength(1);
    expect(await auditCount("shift.long_confirmed")).toBe(before);
    await expectPgError(create("08:00", "20:01", await dayN(1)), "OGS12");
  });

  it("an end at or before the start is the next day: 4:50 AM to 3:00 AM (22 h 10 min) is refused, and 9:00 to 9:00 (24 h) too", async () => {
    await expectPgError(create("04:50", "03:00", await dayN(2)), "OGS12");
    await expectPgError(create("09:00", "09:00", await dayN(3)), "OGS12");
    expect(await create("22:00", "01:00", await dayN(4))).toHaveLength(1);   // 3 hours across midnight is fine
  });

  it("the refusal carries its own SQLSTATE (OGS12) so the API can answer 422 shift_too_long", async () => {
    await expect(create("04:50", "03:00", await dayN(5))).rejects.toMatchObject({ code: "OGS12" });
  });

  it("with the confirmation it is saved, and exactly one audit row records who and how long", async () => {
    const before = await auditCount("shift.long_confirmed");
    const [row] = await create("04:50", "03:00", await dayN(6), true);
    expect(await auditCount("shift.long_confirmed")).toBe(before + 1);
    const a = (await admin("select actor_user_id, entity_id, after_state from ogevia.audit_events where action = 'shift.long_confirmed' order by id desc limit 1"))[0];
    expect(a.actor_user_id).toBe(w.ownerA.userId); expect(a.entity_id).toBe(row.shift_id); expect(a.after_state.minutes).toBe(22 * 60 + 10);
  });

  it("Change time (reschedule) is covered: 13 hours is refused without the confirmation, allowed with it, and back to 2 hours needs nothing", async () => {
    const [s] = await create("09:00", "11:00", await dayN(7));
    const resched = (start: string, end: string, confirmed = false) => asOwner("select * from ogevia_api.reschedule_shift($1,$2,$3::date,$4::time,$5::time,'Fixing the time',$6)", [w.orgA, s.shift_id, w.orgA && null, start, end, randomUUID()], confirmed);
    // the day argument is the local date of the shift
    const d = await dayN(7);
    const go = (start: string, end: string, confirmed = false) => asOwner("select * from ogevia_api.reschedule_shift($1,$2,$3::date,$4::time,$5::time,'Fixing the time',$6)", [w.orgA, s.shift_id, d, start, end, randomUUID()], confirmed);
    void resched;
    await expectPgError(go("06:00", "19:00"), "OGS12");
    expect(await go("06:00", "19:00", true)).toHaveLength(1);
    expect(await go("09:00", "11:00")).toHaveLength(1);
  });

  it("existing long shifts are untouched by changes that do not write the time (assigning a caregiver, status)", async () => {
    const id = (await admin("select id from ogevia.shifts where organization_id = $1 and ends_at - starts_at > interval '20 hours' limit 1", [w.orgA]))[0].id;
    await admin("update ogevia.shifts set caregiver_record_id = null where id = $1", [id]);   // not a time change: no refusal
    await expect(admin("update ogevia.shifts set ends_at = ends_at + interval '1 minute' where id = $1", [id])).rejects.toMatchObject({ code: "OGS12" });
  });

  it("length is wall-clock time in the agency's timezone: 10 PM to 10 AM across the daylight-saving change (13 elapsed hours) is 12 hours and is allowed; 12 h 30 min is not", async () => {
    const ins = (s: string, e: string) => admin("insert into ogevia.shifts (organization_id, client_id, service_id, starts_at, ends_at) values ($1,$2,$3,$4::timestamptz,$5::timestamptz) returning id", [w.orgA, f.client, f.service, s, e]);
    // America/Los_Angeles fell back on 2026-11-01: 22:00 PDT on Oct 31 to 10:00 PST on Nov 1
    expect(await ins("2026-10-31T22:00:00-07:00", "2026-11-01T10:00:00-08:00")).toHaveLength(1);
    await expect(ins("2026-10-31T22:00:00-07:00", "2026-11-01T10:30:00-08:00")).rejects.toMatchObject({ code: "OGS12" });
  });
});

describe("0133: repeating shifts", () => {
  // 0154: one client and service cannot have two overlapping series unless the service allows concurrent care, so each series here uses its own client
  const series = async (start: string, end: string, from: string, confirmed = false) => { const own = await freshClient(db, w, w.caregiverA1, 9000, w.orgA, { before: 5, after: 100 }); return asOwner(
    "select * from ogevia_api.create_shift_series($1,$2,$3,null,$4::smallint[],$5::time,$6::time,$7::date,$8::date,'save_valid',$9,null)",
    [w.orgA, own.client, own.service, [1, 3], start, end, from, null, randomUUID()], confirmed); };
  it("a repeating shift longer than 12 hours is refused without the confirmation, and a normal one is not", async () => {
    const from = await dayN(20);
    await expectPgError(series("04:50", "03:00", from), "OGS12");
    expect(await series("09:00", "11:00", from)).toHaveLength(1);
  });
  it("with the confirmation the definition is saved with one audit row, and its occurrences are generated without a further confirmation", async () => {
    const before = await auditCount("shift_series.long_confirmed");
    const [r] = await series("06:00", "20:00", await dayN(40), true);
    expect(await auditCount("shift_series.long_confirmed")).toBe(before + 1);
    expect(Number(r.created)).toBeGreaterThan(0);   // the occurrences were inserted by the generator, which the guard does not re-ask
  });
});

describe("0133 rollback", () => {
  it("removes the guards (a long shift can be written again) and applies again cleanly", async () => {
    const own = await freshClient(db, w, w.caregiverA1, 9000, w.orgA, { before: 5, after: 100 });
    const ins = (n: number) => admin("insert into ogevia.shifts (organization_id, client_id, service_id, starts_at, ends_at) values ($1,$2,$3,$4::timestamptz,$5::timestamptz) returning id",
      [w.orgA, own.client, own.service, `2027-03-0${n}T04:50:00-08:00`, `2027-03-0${n + 1}T03:00:00-08:00`]);
    await run(readFileSync(DOWN, "utf8"));
    expect((await admin("select count(*)::int n from pg_trigger where tgname in ('shifts_length_guard', 'shift_series_length_guard')"))[0].n).toBe(0);
    expect(await ins(1)).toHaveLength(1);                                                  // 22 h 10 min is written again once the guards are gone
    await run(readFileSync(new URL("0133_shift_length_limit.sql", PENDING), "utf8"));
    await expect(ins(3)).rejects.toMatchObject({ code: "OGS12" });
  });
  it("the screen and the database use the same limit (12 hours)", () => {
    expect(readFileSync(new URL("../../../../apps/web/src/aws/shift-length.ts", import.meta.url), "utf8")).toMatch(/LONG_SHIFT_MINUTES = 12 \* 60/);
    expect(readFileSync(new URL("0133_shift_length_limit.sql", PENDING), "utf8")).toMatch(/v_min <= 720/);
  });
});
