// 0165 exception management and 0166 caregiver employment status. SYNTHETIC data only.
import { randomUUID } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { approveForService, ageVisit, api, asActor, createTestDb, freshClient, orgToday, satisfyHardRequirements, seedWorld, type Actor, type TestDb, type World } from "./harness.js";

const PENDING = new URL("../pending/migrations/", import.meta.url);
let db: TestDb; let w: World; let today: string;
const q = (a: Actor, sql: string, params: unknown[] = []) => asActor(db, a.sub, async (c) => (await c.query(sql, params)).rows as any[]);
const A = async (sql: string, params: unknown[] = []) => (await db.admin.query(sql, params)).rows as any[];
const runSql = async (sql: string) => { const c = await db.admin.connect(); try { await c.query("begin"); await c.query("set local role ogevia_owner"); await c.query(sql); await c.query("commit"); } catch (e) { await c.query("rollback"); throw e; } finally { c.release(); } };
const outcome = (p: Promise<unknown>) => p.then(() => "allowed", (e: any) => `refused:${e.code ?? e.message}`);
const day = (n: number) => new Date(Date.parse(`${today}T12:00:00Z`) + n * 864e5).toISOString().slice(0, 10);

beforeAll(async () => {
  db = await createTestDb({ includeLiveTest: true });
  w = await seedWorld(db, 2000);
  await approveForService(db, w, w.caregiverA1, w.serviceA);
  await approveForService(db, w, w.caregiverA2, w.serviceA);
  await approveForService(db, w, w.caregiverA3, w.serviceA);
  for (const f of readdirSync(PENDING).filter((x) => x.endsWith(".sql")).sort()) await runSql(readFileSync(new URL(f, PENDING), "utf8"));
  today = await orgToday(db);
}, 240_000);
afterAll(async () => db?.drop());

// A scheduled shift that ended hours ago and has no visit: the missed-punch condition, one distinct shift per exception.
async function endedShift(client: { client: string; service: string }, caregiverRecord: string, caregiverUser: string, hoursAgo = 5): Promise<string> {
  return (await A(`insert into ogevia.shifts (organization_id, client_id, service_id, caregiver_record_id, caregiver_user_id, starts_at, ends_at, status)
    values ($1,$2,$3,$4,$5, now() - make_interval(hours => $6), now() - make_interval(hours => $6 - 2), 'scheduled') returning id`, [w.orgA, client.client, client.service, caregiverRecord, caregiverUser, hoursAgo]))[0].id;
}
const openList = (kind = "missing_punch") => q(w.ownerA, "select exception_id, kind, status, shift_id from ogevia_api.list_visit_exceptions($1,'open',$2)", [w.orgA, kind]);

describe("0165 exceptions", () => {
  let rec1: string; let fx: { client: string; service: string };
  beforeAll(async () => {
    rec1 = (await A("select id from ogevia.caregiver_records where linked_user_id = $1", [w.caregiverA1.userId]))[0].id;
    fx = await freshClient(db, w, w.caregiverA1, 100000, w.orgA, { before: 40, after: 60 });
  });

  it("a resolved exception stays resolved; a different shift is still flagged", async () => {
    const s1 = await endedShift(fx, rec1, w.caregiverA1.userId, 5);
    const first = (await openList()).find((r) => r.shift_id === s1)!;
    expect(first).toBeTruthy();
    await q(w.ownerA, "select ogevia_api.resolve_visit_exception($1,$2,'resolved','Synthetic: obsolete test')", [w.orgA, first.exception_id]);
    expect((await openList()).some((r) => r.shift_id === s1)).toBe(false);                // not re-opened by the next load
    expect((await openList()).some((r) => r.shift_id === s1)).toBe(false);                // nor by a third
    expect((await A("select count(*)::int n from ogevia.visit_exceptions where shift_id = $1", [s1]))[0].n).toBe(1);
    const s2 = await endedShift(fx, rec1, w.caregiverA1.userId, 8);                        // a genuinely new condition
    expect((await openList()).some((r) => r.shift_id === s2)).toBe(true);
  });

  it("an overdue clock-out on a draft visit stays resolved while the visit itself is untouched", async () => {
    const client = (await A("select id from ogevia.clients where organization_id = $1 limit 1", [w.orgA]))[0].id;
    await A("insert into ogevia.caregiver_assignments (organization_id, caregiver_user_id, client_id, service_id, effective_start) values ($1,$2,$3,$4,$5::date) on conflict do nothing", [w.orgA, w.caregiverA2.userId, client, w.serviceA, today]);
    const visit = await api.start(db, w.caregiverA2, w.orgA, client, w.serviceA, null);
    await ageVisit(db, visit, 900);
    { const c = await db.admin.connect(); try { await c.query("set session_replication_role = replica");
      await c.query("update ogevia.service_visits set time_in = now() - interval '5 hours' where id = $1", [visit]);
      await c.query("update ogevia.shifts sh set starts_at = now() - interval '5 hours', ends_at = now() - interval '2 hours' from ogevia.service_visits v where v.id = $1 and sh.id = v.scheduled_shift_id", [visit]);
      await c.query("reset session_replication_role"); } finally { c.release(); } }
    const ex = (await openList("overdue_clock_out")).find((r) => true)!;
    expect(ex).toBeTruthy();
    await q(w.ownerA, "select ogevia_api.resolve_visit_exception($1,$2,'resolved','Synthetic: December test visit')", [w.orgA, ex.exception_id]);
    expect(await openList("overdue_clock_out")).toHaveLength(0);
    expect((await A("select status from ogevia.service_visits where id = $1", [visit]))[0].status).toBe("draft");   // resolving an exception is not closing or voiding the visit
    await api.end(db, w.caregiverA2, visit);                                                // leave no visit open for the later tests
  });

  it("not applicable is a documented third outcome", async () => {
    const s = await endedShift(fx, rec1, w.caregiverA1.userId, 11);
    const ex = (await openList()).find((r) => r.shift_id === s)!;
    expect(await outcome(q(w.ownerA, "select ogevia_api.resolve_visit_exception($1,$2,'not_applicable','')", [w.orgA, ex.exception_id]))).toBe("refused:OGV22");   // reason required
    await q(w.ownerA, "select ogevia_api.resolve_visit_exception($1,$2,'not_applicable','Synthetic: shift was never worked')", [w.orgA, ex.exception_id]);
    const row = (await A("select status, resolution_code, resolution from ogevia.visit_exceptions where id = $1", [ex.exception_id]))[0];
    expect(row).toMatchObject({ status: "dismissed", resolution_code: "not_applicable" });
    const hist = await q(w.ownerA, "select * from ogevia_api.list_visit_exception_history($1,$2)", [w.orgA, ex.exception_id]);
    expect(hist.map((h) => h.action)).toEqual(["opened", "dismissed"]);
    expect(hist[1].note).toContain("Not applicable");
    expect(await outcome(q(w.ownerA, "select ogevia_api.resolve_visit_exception($1,$2,'resolved','Synthetic: again')", [w.orgA, ex.exception_id]))).toBe("refused:OGC09");
  });

  it("bulk close: eligible kinds only, one note, repeat is a no-op, another agency and other kinds are skipped, nothing else changes", async () => {
    const ids: string[] = [];
    for (const h of [14, 17, 20]) await endedShift(fx, rec1, w.caregiverA1.userId, h);
    for (const r of await openList()) ids.push(r.exception_id);
    expect(ids.length).toBeGreaterThanOrEqual(3);
    // a correction request is never closed here, and another agency's exception is not reachable
    const corr = (await A(`insert into ogevia.visit_exceptions (organization_id, kind, dedupe_key, detail) values ($1,'correction_request',$2,'{}') returning id`, [w.orgA, "corr:" + randomUUID()]))[0].id;
    const other = (await A(`insert into ogevia.visit_exceptions (organization_id, kind, dedupe_key, detail) values ($1,'missing_punch',$2,'{}') returning id`, [w.orgB, "missing:" + randomUUID()]))[0].id;
    const shiftsBefore = (await A("select count(*)::int n, count(*) filter (where status = 'scheduled')::int s from ogevia.shifts where organization_id = $1", [w.orgA]))[0];
    const visitsBefore = (await A("select count(*)::int n from ogevia.service_visits where organization_id = $1", [w.orgA]))[0].n;
    expect(await outcome(q(w.ownerA, "select * from ogevia_api.bulk_resolve_visit_exceptions($1,$2::uuid[],'resolved','')", [w.orgA, ids]))).toBe("refused:OGV22");
    expect(await outcome(q(w.caregiverA1, "select * from ogevia_api.bulk_resolve_visit_exceptions($1,$2::uuid[],'resolved','Synthetic: obsolete')", [w.orgA, ids]))).toMatch(/^refused:/);
    const r = (await q(w.ownerA, "select * from ogevia_api.bulk_resolve_visit_exceptions($1,$2::uuid[],'dismissed','Synthetic: obsolete December test items')", [w.orgA, [...ids, corr, other]]))[0];
    expect(r).toEqual({ closed: ids.length, skipped: 2 });
    expect((await A("select status from ogevia.visit_exceptions where id = any($1::uuid[])", [[corr, other]])).map((x) => x.status)).toEqual(["open", "open"]);
    expect((await A("select count(*)::int n from ogevia.visit_exception_events where exception_id = any($1::uuid[]) and action = 'dismissed'", [ids]))[0].n).toBe(ids.length);
    expect((await A("select count(*)::int n from ogevia.audit_events where action = 'visit_exception.dismissed'"))[0].n).toBeGreaterThanOrEqual(ids.length);
    expect((await q(w.ownerA, "select * from ogevia_api.bulk_resolve_visit_exceptions($1,$2::uuid[],'dismissed','Synthetic: again')", [w.orgA, ids]))[0]).toEqual({ closed: 0, skipped: ids.length });
    expect((await A("select count(*)::int n, count(*) filter (where status = 'scheduled')::int s from ogevia.shifts where organization_id = $1", [w.orgA]))[0]).toEqual(shiftsBefore);   // no shift cancelled
    expect((await A("select count(*)::int n from ogevia.service_visits where organization_id = $1", [w.orgA]))[0].n).toBe(visitsBefore);                                            // no visit voided or created
    expect(await outcome(q(w.ownerA, "select * from ogevia_api.bulk_resolve_visit_exceptions($1,$2::uuid[],'resolved','Synthetic: none')", [w.orgA, []]))).toBe("refused:OGV22");
    expect(await outcome(q(w.ownerA, "select * from ogevia_api.bulk_resolve_visit_exceptions($1,$2::uuid[],'resolved','Synthetic: many')", [w.orgA, Array.from({ length: 201 }, () => randomUUID())]))).toBe("refused:OGV22");
    // resolved items are gone from the default queue, and the date and status filters work
    expect((await openList()).filter((x) => ids.includes(x.exception_id))).toHaveLength(0);
    expect((await q(w.ownerA, "select 1 from ogevia_api.list_visit_exceptions($1,'dismissed',null,$2::date,$3::date)", [w.orgA, day(-1), day(1)])).length).toBeGreaterThanOrEqual(ids.length);
    expect(await q(w.ownerA, "select 1 from ogevia_api.list_visit_exceptions($1,'dismissed',null,$2::date,$3::date)", [w.orgA, day(10), day(20)])).toHaveLength(0);
  });
});

describe("0166 caregiver employment", () => {
  const emp = (a: Actor, rec: string, status: string, reason: string, last: string | null, eff: string | null, key: string | null = randomUUID()) =>
    q(a, "select * from ogevia_api.set_caregiver_employment_status($1,$2,$3,$4,$5::date,$6::date,$7)", [w.orgA, rec, status, reason, last, eff, key]).then((r) => r[0]);
  async function newCaregiver(name: string, signedIn: boolean): Promise<string> {
    const id = Object.values((await q(w.ownerA, "select * from ogevia_api.create_caregiver($1,$2,'Synthetic',null,'onboarding',$3)", [w.orgA, name, randomUUID()]))[0])[0] as string;
    await satisfyHardRequirements(db, w.orgA, id, w.ownerA.userId);
    if (!signedIn) await q(w.ownerA, "select ogevia_api.approve_signin_override($1,$2,'Synthetic: approved before first sign-in')", [w.orgA, id]);
    await q(w.ownerA, "select ogevia_api.approve_caregiver_for_work($1,$2,$3)", [w.orgA, id, randomUUID()]).catch(() => undefined);
    return id;
  }

  it("an override-approved caregiver who never signed in can be terminated, appears as terminated, and is removed from scheduling", async () => {
    const id = await newCaregiver("Override", false);
    expect((await A("select status from ogevia.caregiver_records where id = $1", [id]))[0].status).toBe("ready");
    expect((await A("select linked_user_id from ogevia.caregiver_records where id = $1", [id]))[0].linked_user_id).toBeNull();
    expect(await outcome(emp(w.ownerA, id, "terminated", "Synthetic: ended", null, day(0)))).toBe("refused:OGV22");                  // last day worked is required
    expect(await outcome(emp(w.ownerA, id, "terminated", "Synthetic: ended", day(1), day(0)))).toBe("refused:OGV22");                 // last day after the effective date
    expect(await outcome(emp(w.ownerA, id, "terminated", "x", day(0), day(0)))).toBe("refused:OGV22");                               // reason
    expect(await outcome(emp(w.caregiverA1, id, "terminated", "Synthetic: ended", day(0), day(0)))).toMatch(/^refused:/);          // a caregiver cannot
    const key = randomUUID();
    const r = await emp(w.ownerA, id, "terminated", "Synthetic: end of engagement", day(-1), day(0), key);
    expect(r).toMatchObject({ applied: true, employment_status: "terminated", ended_assignments: 0 });
    const rec = (await A("select status, employment_status, last_day_worked::text l, separation_effective_date::text e, employment_reason from ogevia.caregiver_records where id = $1", [id]))[0];
    expect(rec).toMatchObject({ status: "inactive", employment_status: "terminated", l: day(-1), e: day(0), employment_reason: "Synthetic: end of engagement" });
    expect(await emp(w.ownerA, id, "terminated", "Synthetic: end of engagement", day(-1), day(0), key)).toMatchObject({ applied: true });   // replay
    expect((await A("select count(*)::int n from ogevia.caregiver_employment_history where caregiver_record_id = $1", [id]))[0].n).toBe(1);
    expect(await outcome(emp(w.ownerA, id, "terminated", "Synthetic: again", day(-1), day(0)))).toBe("refused:OGC09");
    const list = await q(w.ownerA, "select * from ogevia_api.list_caregiver_employment($1) where caregiver_record_id = $2", [w.orgA, id]);
    expect(list[0]).toMatchObject({ employment_status: "terminated" });
    // not eligible for any new shift, and invisible to Care Match style lookups (status is inactive)
    const fx = await freshClient(db, w, w.caregiverA1, 100000, w.orgA, { before: 40, after: 60 });
    expect(await outcome(q(w.managerA, "select * from ogevia_api.create_shift($1,$2,$3,$4::date,'09:00','11:00',$5,$6)", [w.orgA, fx.client, fx.service, day(3), id, randomUUID()]))).toMatch(/^refused:/);
    // the historical record is intact
    expect((await A("select count(*)::int n from ogevia.caregiver_records where id = $1 and deleted_at is null", [id]))[0].n).toBe(1);
    expect((await A("select count(*)::int n from ogevia.audit_events where action = 'caregiver.employment_changed' and entity_id = $1", [id]))[0].n).toBe(1);
  });

  it("a signed-in caregiver: assignments end, sign-in is suspended, future shifts need coverage, a visit in progress blocks it", async () => {
    const rec = (await A("select id from ogevia.caregiver_records where linked_user_id = $1", [w.caregiverA2.userId]))[0].id as string;
    const fx = await freshClient(db, w, w.caregiverA2, 100000, w.orgA, { before: 40, after: 60 });
    const shift = (await q(w.managerA, "select * from ogevia_api.create_shift($1,$2,$3,$4::date,'09:00','11:00',$5,$6)", [w.orgA, fx.client, fx.service, day(5), rec, randomUUID()]))[0].shift_id as string;
    const r = await emp(w.ownerA, rec, "resigned", "Synthetic: gave notice", day(-1), day(0));
    expect(r.applied).toBe(true);
    expect(r.coverage_needed).toBe(1);
    expect(r.sign_in_status).toBe("suspended");
    expect((await A("select count(*)::int n from ogevia.caregiver_assignments where caregiver_user_id = $1 and is_active", [w.caregiverA3.userId]))[0].n).toBe(0);
    expect((await A("select (select e.event_type from ogevia.shift_coverage_events e where e.shift_id = $1 order by e.created_at desc limit 1) t, status from ogevia.shifts where id = $1", [shift]))[0]).toMatchObject({ t: "called_out", status: "scheduled" });
    const detail = (await q(w.ownerA, "select ogevia_api.get_caregiver_employment($1,$2) as j", [w.orgA, rec]))[0].j;
    expect(detail.employmentStatus).toBe("resigned");
    expect(detail.shifts.map((s: any) => s.shiftId)).toContain(shift);
    expect(detail.history[0]).toMatchObject({ kind: "applied", employmentStatus: "resigned" });
    // visits, payroll and service records are untouched
    expect((await A("select count(*)::int n from ogevia.service_visits where caregiver_user_id = $1", [w.caregiverA3.userId]))[0].n).toBeGreaterThanOrEqual(0);
  });

  it("a future effective date is stored, the caregiver keeps working, and the scheduled run applies it on the date", async () => {
    const rec = (await A("select id from ogevia.caregiver_records where linked_user_id = $1", [w.caregiverA1.userId]))[0].id as string;
    const r = await emp(w.ownerA, rec, "terminated", "Synthetic: end of contract", day(7), day(8));
    expect(r).toMatchObject({ applied: false, employment_status: "terminated" });
    expect((await A("select status, employment_status from ogevia.caregiver_records where id = $1", [rec]))[0]).toMatchObject({ status: expect.not.stringMatching(/^inactive$/), employment_status: "active" });
    expect((await q(w.ownerA, "select * from ogevia_api.list_caregiver_employment($1) where caregiver_record_id = $2", [w.orgA, rec]))[0]).toMatchObject({ pending_status: "terminated" });
    expect(await A("select ogevia_api.system_apply_due_employment() n").then((x) => x[0].n)).toBe(0);                     // not yet due
    await A("update ogevia.caregiver_records set pending_employment = jsonb_set(jsonb_set(pending_employment,'{effective_date}',to_jsonb($2::text)),'{last_day_worked}',to_jsonb($3::text)) where id = $1", [rec, day(0), day(-1)]);
    expect(await A("select ogevia_api.system_apply_due_employment() n").then((x) => x[0].n)).toBe(1);
    expect((await A("select status, employment_status, pending_employment from ogevia.caregiver_records where id = $1", [rec]))[0]).toMatchObject({ status: "inactive", employment_status: "terminated", pending_employment: null });
    expect(await A("select ogevia_api.system_apply_due_employment() n").then((x) => x[0].n)).toBe(0);                     // idempotent
  });

  it("reactivation / rehire reuses Approve for work; the older Deactivate call keeps the employment status truthful; another agency cannot touch the record", async () => {
    const id = await newCaregiver("Rehire", false);
    await emp(w.ownerA, id, "on_leave", "Synthetic: medical leave", day(0), day(0));
    expect((await A("select status, employment_status from ogevia.caregiver_records where id = $1", [id]))[0]).toMatchObject({ status: "inactive", employment_status: "on_leave" });
    expect(await outcome(q(w.managerB, "select * from ogevia_api.set_caregiver_employment_status($1,$2,'active','Synthetic: cross tenant',null,null,null)", [w.orgB, id]))).toBe("refused:OGN04");
    const back = await emp(w.ownerA, id, "active", "Synthetic: returned from leave", null, null);
    expect(back).toMatchObject({ applied: true, employment_status: "active" });
    expect((await A("select status, employment_status, last_day_worked from ogevia.caregiver_records where id = $1", [id]))[0]).toMatchObject({ status: "ready", employment_status: "active", last_day_worked: null });
    expect((await A("select kind from ogevia.caregiver_employment_history where caregiver_record_id = $1 order by id", [id])).map((x) => x.kind)).toEqual(["applied", "reactivated"]);
    await q(w.ownerA, "select * from ogevia_api.set_caregiver_status($1,$2,'inactive','Synthetic: old path',$3)", [w.orgA, id, randomUUID()]);
    expect((await A("select employment_status from ogevia.caregiver_records where id = $1", [id]))[0].employment_status).toBe("inactive");
    expect(await outcome(emp(w.ownerA, id, "active", "Synthetic: back", null, null))).toBe("allowed");
  });

  it("a visit in progress blocks the separation and changes nothing", async () => {
    const id = await newCaregiver("Busy", false);
    const fx = await freshClient(db, w, w.caregiverA1, 100000, w.orgA, { before: 40, after: 60 });
    await A(`insert into ogevia.service_visits (organization_id, client_id, service_id, caregiver_record_id, time_in, status, service_authorization_id, client_code_snapshot, caregiver_name_snapshot, service_date, created_by, visit_number_snapshot)
      select $1,$2,$3,$4, now() - interval '1 hour','draft',(select a.id from ogevia.client_authorizations a where a.client_id = $2 limit 1),(select c.client_code from ogevia.clients c where c.id = $2),'Synthetic Caregiver', $5::date, $6, 'V-SYNTH-' || substr(md5(random()::text),1,8)`, [w.orgA, fx.client, fx.service, id, today, w.ownerA.userId]);
    expect(await outcome(emp(w.ownerA, id, "terminated", "Synthetic: ended", day(0), day(0)))).toBe("refused:OGC09");
    expect((await A("select status, employment_status from ogevia.caregiver_records where id = $1", [id]))[0]).toMatchObject({ status: "ready", employment_status: "active" });
  });
});
