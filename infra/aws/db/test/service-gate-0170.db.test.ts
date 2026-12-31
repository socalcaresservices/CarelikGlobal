// 0170 (E1): a caregiver not approved for a service is never newly assigned to it, with both readiness switches off. SYNTHETIC data only.
import { randomBytes, randomUUID } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { ageVisit, asActor, createTestDb, expectPgError, freshClient, orgToday, seedWorld, type Actor, type TestDb, type World } from "./harness.js";

const PENDING = new URL("../pending/migrations/", import.meta.url);
const ROLLBACK = new URL("../pending/rollback/0170_cpr_tb_background_blocks.down.sql", import.meta.url);
const E1 = new URL("../../../../docs/releases/2027-01-cleanup/step1/E1-not-approved.sql", import.meta.url);
let db: TestDb; let w: World; let today: string; let fx: { client: string; service: string; auth: string };
const runSql = async (sql: string) => { const c = await db.admin.connect(); try { await c.query("begin"); await c.query("set local role ogevia_owner"); await c.query(sql); await c.query("commit"); } catch (e) { await c.query("rollback"); throw e; } finally { c.release(); } };
const call = <T = any>(a: Actor, sql: string, params: unknown[] = []) => asActor(db, a.sub, async (c) => (await c.query(sql, params)).rows as any[] as T[]);
const q = async (sql: string, p: unknown[] = []) => (await db.admin.query(sql, p)).rows as any[];
const add = async (n: number) => (await q("select to_char($1::date + $2::int, 'YYYY-MM-DD') d", [today, n]))[0].d as string;
let dayN = 3; let recA1: string; let recA2: string;

const recordOf = async (a: Actor) => (await q("select id from ogevia.caregiver_records where linked_user_id = $1", [a.userId]))[0].id as string;
const approve = async (rec: string, from?: string) => (await call(w.ownerA, "select ogevia_api.approve_caregiver_service($1,$2,$3,$4::date,null,'Synthetic approval') id", [w.orgA, rec, fx.service, from ?? today]))[0].id as string;
const revokeAll = async (rec: string) => {
  for (const a of await q("select id from ogevia.caregiver_service_approvals where caregiver_record_id = $1 and revoked_at is null", [rec])) {
    await call(w.ownerA, "select ogevia_api.revoke_caregiver_service($1,$2,'Synthetic revocation',$3::date)", [w.orgA, a.id, today]);
  }
};
const create = async (rec: string | null, day?: string) =>
  (await call(w.managerA, "select * from ogevia_api.create_shift($1,$2,$3,$4::date,'09:00','10:00',$5,null)", [w.orgA, fx.client, fx.service, day ?? (await add(dayN++)), rec]))[0].shift_id as string;
const assign = (rec: string, client = fx.client) => call(w.managerA, "select * from ogevia_api.create_assignment($1,$2,$3,$4,$5::date,null,null)", [w.orgA, rec, client, fx.service, today]);
const refusedService = (p: Promise<unknown>) => expectPgError(p, "OGR30", /[Aa]pprov/);
const shiftRow = async (id: string) => (await q("select caregiver_record_id, starts_at, ends_at, status, service_id from ogevia.shifts where id = $1", [id]))[0];

beforeAll(async () => {
  db = await createTestDb({ includeLiveTest: true });
  w = await seedWorld(db, 1500);
  for (const f of readdirSync(PENDING).filter((x) => x.endsWith(".sql")).sort()) await runSql(readFileSync(new URL(f, PENDING), "utf8"));
  today = await orgToday(db);
  fx = await freshClient(db, w, w.caregiverA1, 100000, w.orgA, { before: 5, after: 300 });
  await q("delete from ogevia.caregiver_assignments where client_id = $1", [fx.client]);
  // CPR and TB are taken out of the picture, so every refusal below is the service rule.
  for (const r of ["cpr", "tb"]) await call(w.ownerA, "select ogevia_api.set_worker_requirement_rule($1,$2,null,null,null,'not_required','Synthetic basis')", [w.orgA, r]);
  recA1 = await recordOf(w.caregiverA1);
  recA2 = await recordOf(w.caregiverA2);
}, 240_000);
afterAll(async () => db?.drop());

describe("every assignment path refuses a caregiver without the approval, with both switches off", () => {
  it("the switches are off", async () => {
    expect((await q("select ogevia.readiness_enforced($1,'service','shift') s, ogevia.readiness_enforced($1,'cpr','shift') c", [w.orgA]))[0]).toEqual({ s: false, c: false });
  });
  it("new manual shift and replacement; approval opens both", async () => {
    const open = await create(null);
    await refusedService(create(recA1));
    const replace = () => call(w.managerA, "select ogevia_api.assign_shift_caregiver($1,$2,$3,'Synthetic fill',null)", [w.orgA, open, recA1]);
    await refusedService(replace());
    expect((await shiftRow(open)).caregiver_record_id).toBeNull();
    await approve(recA1);
    await replace();
    expect(await create(recA1)).toBeTruthy();
    await refusedService(create(recA2));
    await revokeAll(recA1);
  });
  it("an approval that starts after the shift, or was revoked before it, does not count", async () => {
    await approve(recA1, await add(150));
    await refusedService(create(recA1, await add(149)));
    expect(await create(recA1, await add(151))).toBeTruthy();
    await revokeAll(recA1);
    await refusedService(create(recA1, await add(152)));
  });
  it("repeating shifts: every date is refused and recorded, also through change-from", async () => {
    const args = [w.orgA, fx.client, fx.service, recA2, await add(30), await add(43)];
    const [s] = await call(w.managerA, "select * from ogevia_api.create_shift_series($1,$2,$3,$4,'{1,3}'::smallint[],'11:00','12:00',$5::date,$6::date,'save_valid',null,null)", args);
    expect(s.created).toBe(0);
    expect(new Set((s.rejected as any[]).map((r) => r.reason))).toEqual(new Set(["service_not_approved"]));
    await expectPgError(call(w.managerA, "select * from ogevia_api.create_shift_series($1,$2,$3,$4,'{1,3}'::smallint[],'11:00','12:00',$5::date,$6::date,'refuse',null,null)", args), "OGC09", /service not approved/);
    await approve(recA1);
    const [ok] = await call(w.managerA, "select * from ogevia_api.create_shift_series($1,$2,$3,$4,'{2}'::smallint[],'13:00','14:00',$5::date,$6::date,'refuse',null,null)", [w.orgA, fx.client, fx.service, recA1, args[4], args[5]]);
    expect(ok.created).toBeGreaterThan(0);
    await expectPgError(call(w.managerA, "select * from ogevia_api.change_shift_series_from($1,$2,$3::date,$4,'{2}'::smallint[],'13:00','14:00',$5::date,'refuse','Synthetic change',null)", [w.orgA, ok.series_id, args[4], recA2, args[5]]), "OGC09", /service not approved/);
    await revokeAll(recA1);
  });
  it("open-shift pickup: refused at the request, and again at confirmation if approval is withdrawn in between", async () => {
    await approve(recA1);
    await assign(recA1);
    const shift = await create(null);
    await revokeAll(recA1);
    const pick = () => call(w.caregiverA1, "select ogevia_api.pickup_open_shift($1,$2,null) s", [w.orgA, shift]);
    await refusedService(pick());
    await approve(recA1);
    await pick();
    const request = (await q("select id from ogevia.shift_pickup_requests where shift_id = $1", [shift]))[0].id;
    await revokeAll(recA1);
    await refusedService(call(w.managerA, "select ogevia_api.confirm_shift_pickup($1,$2,null)", [w.orgA, request]));
    expect((await shiftRow(shift)).caregiver_record_id).toBeNull();
  });
  it("care request assignment", async () => {
    const day = await add(60);
    const req = (await q(`insert into ogevia.care_requests(organization_id, client_id, service_id, authorization_lineage_id, starts_at, ends_at, requested_minutes, request_key, status)
      select $1,$2,$3,a.lineage_id, ($4 || ' 09:00')::timestamp at time zone 'America/Los_Angeles', ($4 || ' 12:30')::timestamp at time zone 'America/Los_Angeles', 210, gen_random_uuid(), 'requested'
        from ogevia.client_authorizations a where a.id = $5 returning id`, [w.orgA, fx.client, fx.service, day, fx.auth]))[0].id;
    const offer = (await call(w.managerA, "select ogevia_api.send_care_offer($1,$2,$3,$4) id", [w.orgA, req, recA2, randomBytes(32).toString("hex")]))[0].id;
    await q("update ogevia.care_request_offers set status = 'available', responded_at = now() where id = $1", [offer]);
    await refusedService(call(w.managerA, "select ogevia_api.assign_care_request($1,$2,$3)", [w.orgA, req, offer]));
  });
  it("standing assignments, for a working caregiver and for one not yet Ready", async () => {
    const other = await freshClient(db, w, w.caregiverA2, 1000, w.orgA);
    await q("delete from ogevia.caregiver_assignments where client_id = $1", [other.client]);
    await refusedService(assign(recA2));
    const planned = (await call(w.managerA, "select * from ogevia_api.create_caregiver($1,'Synthetic','Planned',null,'onboarding',null)", [w.orgA]))[0].caregiver_record_id as string;
    await refusedService(assign(planned));
    await approve(planned);
    expect(await assign(planned)).toHaveLength(1);
  });
  it("a shift written without the gate is refused too, for a new row and for a changed caregiver", async () => {
    const open = await create(null);
    await expectPgError(q("update ogevia.shifts set caregiver_record_id = $2, caregiver_user_id = $3 where id = $1", [open, recA2, w.caregiverA2.userId]), "OGR30", /^Service not approved$/);
    await expectPgError(q("insert into ogevia.shifts(organization_id,client_id,service_id,caregiver_user_id,caregiver_record_id,starts_at,ends_at,status) values ($1,$2,$3,$4,$5,now()+interval '100 days',now()+interval '100 days 1 hour','scheduled')",
      [w.orgA, fx.client, fx.service, w.caregiverA2.userId, recA2]), "OGR30");
  });
  it("every function that puts a caregiver on a shift or a standing assignment is one reviewed here", async () => {
    const writers = (await q(`select p.proname from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname in ('ogevia','ogevia_api') and p.prokind = 'f'
      and (p.prosrc ~* 'insert into ogevia\\.(shifts|caregiver_assignments)\\M' or p.prosrc ~* 'update ogevia\\.shifts\\s+set[^;]*caregiver_(user_|record_)id') order by 1`)).map((r) => r.proname);
    expect(writers).toEqual(["assign_care_request", "confirm_shift_pickup", "create_assignment", "decide_series_dates", "save_shift_with_override", "series_materialize", "swap_shift_caregivers", "unscoped_assign_shift_caregiver", "unscoped_create_shift"]);
    // 0186 swap_shift_caregivers only RELEASES a caregiver itself (sets the shift to no caregiver); every placement goes through assign_shift_caregiver and the shift gate.
    // 0176 save_shift_with_override (Owner only, inside one transaction) records the one-shift approvals first and then writes through the shift gate, which still applies.
    // 0171 renamed the last two behind office-checking wrappers; only the wrappers may be callable by the application.
    expect(await q(`select p.proname from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname in ('ogevia','ogevia_api') and p.proname in ('unscoped_assign_shift_caregiver','unscoped_create_shift') and has_function_privilege('ogevia_app', p.oid, 'execute')`)).toEqual([]);
  });
});

describe("existing work is left alone, and recording it is never blocked", () => {
  let future: string; let current: string;
  it("revoking an approval changes no shift", async () => {
    await approve(recA1);
    await assign(recA1).catch(() => undefined);   // already there from the pickup test
    future = await create(recA1);
    current = (await q(`insert into ogevia.shifts(organization_id,client_id,service_id,caregiver_user_id,caregiver_record_id,starts_at,ends_at,status)
      values ($1,$2,$3,$4,$5,now()-interval '1 minute',now()+interval '119 minutes','scheduled') returning id`, [w.orgA, fx.client, fx.service, w.caregiverA1.userId, recA1]))[0].id;
    const before = [await shiftRow(future), await shiftRow(current)];
    await revokeAll(recA1);
    expect([await shiftRow(future), await shiftRow(current)]).toEqual(before);
  });
  it("the visit on the started shift can be started and ended", async () => {
    const visit = (await call(w.caregiverA1, "select ogevia_api.start_ad_hoc_service_visit($1,$2,$3,'{}',null,null,null) id", [w.orgA, fx.client, fx.service]))[0].id;
    expect((await q("select scheduled_shift_id from ogevia.service_visits where id = $1", [visit]))[0].scheduled_shift_id).toBe(current);
    await ageVisit(db, visit, 30);
    await call(w.caregiverA1, "select ogevia_api.end_service_visit($1,null,null)", [visit]);
  });
  it("E1 lists exactly the current and future shifts the rule would now refuse, and changes nothing", async () => {
    await approve(recA2, await add(dayN + 1));
    const partial = (await q(`insert into ogevia.shifts(organization_id,client_id,service_id,caregiver_user_id,caregiver_record_id,starts_at,ends_at,status)
      select $1,$2,$3,null,$4, ($5::date + time '23:00') at time zone 'America/Los_Angeles', ($5::date + 1 + time '01:00') at time zone 'America/Los_Angeles','cancelled' returning id`, [w.orgA, fx.client, fx.service, recA2, await add(dayN)]))[0].id;
    await (async () => { const c = await db.admin.connect(); try { await c.query("begin"); await c.query("set local session_replication_role = replica"); await c.query("update ogevia.shifts set status = 'scheduled' where id = $1", [partial]); await c.query("commit"); } finally { c.release(); } })();
    const count = async () => (await q("select md5(string_agg(s::text, ',' order by s.id)) h from ogevia.shifts s"))[0].h;
    const before = await count();
    // psql variable -> literal; the file is run exactly as written otherwise.
    const out = await db.admin.query(readFileSync(E1, "utf8").replaceAll(":'org_id'", `'${w.orgA}'`)) as any;
    const [shifts, standing] = (Array.isArray(out) ? out : [out]).map((r: any) => r.rows as any[]);
    const expected = (await q(`select s.id from ogevia.shifts s where s.organization_id = $1 and s.status = 'scheduled' and s.ends_at > now() and s.caregiver_record_id is not null and not ogevia.shift_is_called_out(s.id)
      and ogevia.service_approval_status(s.organization_id, s.caregiver_record_id, s.service_id, s.starts_at, s.ends_at) <> 'approved'`, [w.orgA])).map((r) => r.id);
    expect(shifts!.map((r) => r.shift_id).sort()).toEqual(expected.sort());
    expect(expected).toContain(future);
    expect(shifts!.find((r) => r.shift_id === partial)?.problem).toBe("partial");
    expect(standing!.length).toBeGreaterThan(0);
    expect(await count()).toBe(before);
  });
  it("moving such a shift is refused; cancelling it is not", async () => {
    await refusedService(call(w.managerA, "select * from ogevia_api.reschedule_shift($1,$2,$3::date,'15:00','16:00','Synthetic move',null)", [w.orgA, future, await add(dayN++)]));
    await call(w.managerA, "select ogevia_api.cancel_shift($1,$2,'Synthetic cancel',null)", [w.orgA, future]);
    expect((await shiftRow(future)).status).toBe("cancelled");
  });
});

describe("what the screens are told, and rollback", () => {
  const status = async () => (await call(w.ownerA, "select ogevia_api.get_readiness_status($1) s", [w.orgA]))[0].s.serviceChecks;
  it("reports that assignment is always blocked", async () => {
    expect(await status()).toMatchObject({ enabled: false, alwaysBlocksAssignment: true, offMessage: expect.stringMatching(/still requires service approval/) });
  });
  it("rollback restores the earlier answers, and 0170 applies again", async () => {
    await runSql(readFileSync(ROLLBACK, "utf8"));
    expect(await status()).not.toHaveProperty("alwaysBlocksAssignment");
    expect(await create(recA2, await add(200))).toBeTruthy();
    const planned = (await call(w.managerA, "select * from ogevia_api.create_caregiver($1,'Synthetic','Later',null,'onboarding',null)", [w.orgA]))[0].caregiver_record_id as string;
    expect(await assign(planned)).toHaveLength(1);
    await runSql(readFileSync(new URL("0170_cpr_tb_background_blocks.sql", PENDING), "utf8"));
    await refusedService(create(recA1, await add(dayN++)));
  });
});
