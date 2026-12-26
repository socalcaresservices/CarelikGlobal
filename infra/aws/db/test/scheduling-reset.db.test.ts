// One-time production scheduling reset (docs/releases/2026-12-25-scheduling-reset/SCHED_RESET.sql), exercised on a scratch database. SYNTHETIC data only.
// The reset deletes obsolete shifts/series and their scheduling-only dependents for ONE organization, keeps (and reports) any shift with a genuine dependency (a worked visit), ENDS a series that still owns a kept shift,
// never touches another organization, never changes visit minutes, and its dry run changes nothing.
import { spawnSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { ageVisit, api, asActor, createTestDb, freshClient, orgToday, seedWorld, testDbUrl, type Actor, type TestDb, type World } from "./harness.js";

const PENDING = new URL("../pending/migrations/", import.meta.url);
const SQL = fileURLToPath(new URL("../../../../docs/releases/2026-12-25-scheduling-reset/SCHED_RESET.sql", import.meta.url));
const DIAG_SQL = fileURLToPath(new URL("../../../../docs/releases/2026-12-25-scheduling-reset/EXCEPTIONS_DIAG.sql", import.meta.url));
const LIST_SQL = fileURLToPath(new URL("../../../../docs/releases/2026-12-25-scheduling-reset/SCHED_LIST.sql", import.meta.url));
let db: TestDb; let w: World; let today: string; let recA: string; let keptVisit: string; let keptShift: string; let histShift: string; let histSeries: string; let fxA: { client: string; service: string }; let fxB: { client: string; service: string };
const q = async <T = any>(sql: string, params: unknown[] = []) => (await db.admin.query(sql, params)).rows as T[];
const call = (a: Actor, sql: string, params: unknown[] = []) => asActor(db, a.sub, async (c) => (await c.query(sql, params)).rows as any[]);
const day = (n: number) => new Date(Date.parse(`${today}T12:00:00Z`) + n * 864e5).toISOString().slice(0, 10);
const runSql = async (sql: string) => { const c = await db.admin.connect(); try { await c.query("begin"); await c.query("set local role ogevia_owner"); await c.query(sql); await c.query("commit"); } catch (e) { await c.query("rollback"); throw e; } finally { c.release(); } };
function reset(mode: "dryrun" | "run", org = "org-a") {
  const r = spawnSync("psql", [testDbUrl(db.name), "-X", "-A", "-F", " | ", "-v", "ON_ERROR_STOP=1", "-v", `mode=${mode}`, "-v", `org_name=${org}`, "-v", "allow_local=1", "-f", SQL], { encoding: "utf8" });
  return { code: r.status, out: `${r.stdout}\n${r.stderr}` };
}
const counts = async (org: string) => (await q(`select
  (select count(*)::int from ogevia.shifts where organization_id = $1) shifts,
  (select count(*)::int from ogevia.shift_series where organization_id = $1) series,
  (select count(*)::int from ogevia.shift_series where organization_id = $1 and status = 'active') active_series,
  (select count(*)::int from ogevia.authorization_reservations where organization_id = $1) reservations,
  (select count(*)::int from ogevia.service_visits where organization_id = $1) visits,
  (select coalesce(sum(worked_minutes), 0)::int from ogevia.service_visits where organization_id = $1) minutes,
  (select count(*)::int from ogevia.clients where organization_id = $1) clients,
  (select count(*)::int from ogevia.caregiver_records where organization_id = $1) caregivers,
  (select count(*)::int from ogevia.client_authorizations where organization_id = $1) authorizations,
  (select count(*)::int from ogevia.audit_events where organization_id = $1) audits`, [org]))[0];

beforeAll(async () => {
  db = await createTestDb({ includeLiveTest: true });
  w = await seedWorld(db, 2000);
  for (const f of readdirSync(PENDING).filter((x) => x.endsWith(".sql")).sort()) await runSql(readFileSync(new URL(f, PENDING), "utf8"));
  today = await orgToday(db);
  recA = (await q("select id from ogevia.caregiver_records where linked_user_id = $1", [w.caregiverA1.userId]))[0].id;
  fxA = await freshClient(db, w, w.caregiverA1, 100000, w.orgA, { before: 40, after: 60 });
  fxB = await freshClient(db, w, w.caregiverB1, 100000, w.orgB, { before: 40, after: 60 });
  // a genuine worked, signed visit on a scheduled shift (the helper creates its shift): this shift MUST be kept
  keptVisit = await api.start(db, w.caregiverA1, w.orgA, fxA.client, fxA.service);
  await ageVisit(db, keptVisit, 45); await api.end(db, w.caregiverA1, keptVisit);
  const evidence = await api.registerEvidence(db, w.caregiverA1, w.orgA, keptVisit); await api.confirm(db, w.caregiverA1, keptVisit, { evidence });
  keptShift = (await q("select scheduled_shift_id as shift_id from ogevia.service_visits where id = $1", [keptVisit]))[0].shift_id;
  // obsolete schedule: several future shifts (each holds an authorization reservation) and a recurring series
  for (const n of [5, 6, 7]) await call(w.managerA, "select * from ogevia_api.create_shift($1,$2,$3,$4::date,'10:00'::time,'12:00'::time,$5,$6)", [w.orgA, fxA.client, fxA.service, day(n), recA, randomUUID()]);
  await call(w.managerA, "select * from ogevia_api.create_shift_series($1,$2,$3,$4,'{0,1,2,3,4,5,6}'::smallint[],'13:00','14:00',$5::date,$6::date,'refuse')", [w.orgA, fxA.client, fxA.service, recA, day(10), day(24)]);
  // a SECOND series that still owns the kept shift (a genuine dependency): it must be ENDED, never deleted
  await call(w.managerA, "select * from ogevia_api.create_shift_series($1,$2,$3,$4,'{0,1,2,3,4,5,6}'::smallint[],'15:00','16:00',$5::date,$6::date,'refuse')", [w.orgA, fxA.client, fxA.service, recA, day(30), day(31)]);
  await q("update ogevia.shifts set series_id = (select id from ogevia.shift_series where organization_id = $1 and starts_on = $2::date order by created_at limit 1) where id = $3", [w.orgA, day(30), keptShift]);
  // history that a guard keeps: a cover notification about one future shift, and a skipped date on the first (obsolete) series
  histShift = (await q("select id from ogevia.shifts where organization_id = $1 and starts_at::date >= $2::date and id <> $3 order by starts_at limit 1", [w.orgA, day(5), keptShift]))[0].id;
  await q("insert into ogevia.user_notifications (organization_id, recipient_user_id, category, title, body, shift_id, dedupe_key) values ($1,$2,'cover_shift','Synthetic','Synthetic',$3,'synthetic-history')", [w.orgA, w.managerA.userId, histShift]);
  histSeries = (await q("select id from ogevia.shift_series where organization_id = $1 and starts_on = $2::date limit 1", [w.orgA, day(10)]))[0].id;
  await q("insert into ogevia.shift_series_skipped_dates (series_id, organization_id, local_date, reason, minutes, recorded_by) values ($1,$2,$3::date,'no_authorization',60,$4)", [histSeries, w.orgA, day(11), w.managerA.userId]);
  // another organization with its own schedule: must not change at all
  await call(w.managerB, "select * from ogevia_api.create_shift($1,$2,$3,$4::date,'10:00'::time,'12:00'::time,null,$5)", [w.orgB, fxB.client, fxB.service, day(5), randomUUID()]);
}, 300_000);
afterAll(async () => db?.drop());

describe("production scheduling reset (one organization)", () => {
  it("refuses an unknown organization name", () => {
    const r = reset("run", "No Such Agency"); expect(r.code).not.toBe(0); expect(r.out).toMatch(/expected exactly one organization/);
  });
  it("the dry run shows the plan and changes NOTHING", async () => {
    const before = await counts(w.orgA); const beforeB = await counts(w.orgB);
    expect(before.shifts).toBeGreaterThan(4); expect(before.series).toBe(2);
    const r = reset("dryrun"); expect(r.code, r.out).toBe(0);
    expect(r.out).toContain("DRY RUN: everything above was rolled back");
    expect(r.out).toMatch(/shifts kept \(genuine dependency\): 1/); expect(r.out).toMatch(/1 cancelled and kept/);
    expect(await counts(w.orgA)).toEqual(before); expect(await counts(w.orgB)).toEqual(beforeB);
  });
  it("the run deletes the obsolete schedule, keeps the worked shift and its visit, ends the series that owns it, and leaves everything else and the other organization alone", async () => {
    const before = await counts(w.orgA); const beforeB = await counts(w.orgB);
    const r = reset("run"); expect(r.code, r.out).toBe(0); expect(r.out).toContain("COMMITTED");
    const after = await counts(w.orgA);
    expect(after.shifts).toBe(2);                                                               // the shift with the worked visit, and the one whose notification is kept as history (cancelled)
    expect((await q("select id, status from ogevia.shifts where organization_id = $1 and id <> $2", [w.orgA, keptShift]))[0]).toMatchObject({ id: histShift, status: "cancelled" });
    expect((await q("select count(*)::int n from ogevia.authorization_reservations where shift_id = $1 and released_at is null", [histShift]))[0].n).toBe(0);   // its hours went back to the authorization
    expect(after.series).toBe(2); expect(after.active_series).toBe(0);                          // the series that owns the kept shift and the one with kept skipped dates are ENDED (no regeneration)
    expect((await q("select count(*)::int n from ogevia.shift_series where organization_id = $1 and status = 'ended'", [w.orgA]))[0].n).toBe(2);
    expect(after.visits).toBe(before.visits); expect(after.minutes).toBe(before.minutes);       // genuine utilized hours are unchanged
    expect(after.clients).toBe(before.clients); expect(after.caregivers).toBe(before.caregivers); expect(after.authorizations).toBe(before.authorizations);
    expect(after.audits).toBeGreaterThanOrEqual(before.audits);                                 // audit history is never deleted
    expect((await q("select count(*)::int n from ogevia.authorization_reservations r where r.organization_id = $1 and r.released_at is null and not exists (select 1 from ogevia.shifts s where s.id = r.shift_id)", [w.orgA]))[0].n).toBe(0);
    expect(await counts(w.orgB)).toEqual(beforeB);                                              // the other organization is untouched
  });
  it("a second run changes nothing and the series stay ended (nothing can regenerate)", async () => {
    const before = await counts(w.orgA);
    const r = reset("run"); expect(r.code, r.out).toBe(0); expect(r.out).toContain("COMMITTED");
    expect(await counts(w.orgA)).toEqual(before);                                              // a repeat changes nothing
    expect((await counts(w.orgA)).active_series).toBe(0);
  });
  it("the read-only listing shows what is left and why, and changes nothing", async () => {
    const before = await counts(w.orgA);
    const r = spawnSync("psql", [testDbUrl(db.name), "-X", "-A", "-F", " | ", "-v", "ON_ERROR_STOP=1", "-v", "org_name=org-a", "-f", LIST_SQL], { encoding: "utf8" });
    const out = `${r.stdout}\n${r.stderr}`; expect(r.status, out).toBe(0);
    expect(out).toContain("LIST COMPLETE"); expect(out).toContain("service visit"); expect(out).toContain("notification history"); expect(out).toMatch(/future_active_shifts/);
    expect(await counts(w.orgA)).toEqual(before);
  });
  it("the read-only exceptions diagnostic runs, prints each section, and changes nothing", async () => {
    const before = await counts(w.orgA);
    const r = spawnSync("psql", [testDbUrl(db.name), "-X", "-A", "-F", " | ", "-v", "ON_ERROR_STOP=1", "-v", "org_name=org-a", "-f", DIAG_SQL], { encoding: "utf8" });
    const out = `${r.stdout}\n${r.stderr}`; expect(r.status, out).toBe(0);
    for (const k of ["visits.manage", "== 2.", "== 3.", "== 4.", "== 5.", "DIAGNOSTIC COMPLETE"]) expect(out).toContain(k);
    expect(await counts(w.orgA)).toEqual(before);
  });
});
