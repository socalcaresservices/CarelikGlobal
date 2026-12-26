// 0167 permanent data management: bulk cancel, archive and restore of shifts, void and restore of an authorization, client service closure, Records history. SYNTHETIC data only.
import { randomUUID } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { ageVisit, api, asActor, createTestDb, freshClient, orgToday, satisfyHardRequirements, seedWorld, type Actor, type TestDb, type World } from "./harness.js";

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
  for (const f of readdirSync(PENDING).filter((x) => x.endsWith(".sql")).sort()) await runSql(readFileSync(new URL(f, PENDING), "utf8"));
  today = await orgToday(db);
}, 240_000);
afterAll(async () => db?.drop());

async function futureShift(client: { client: string; service: string }, caregiverRecord: string | null, caregiverUser: string | null, daysAhead: number, hour = 9): Promise<string> {
  return (await A(`insert into ogevia.shifts (organization_id, client_id, service_id, caregiver_record_id, caregiver_user_id, starts_at, ends_at, status)
    values ($1,$2,$3,$4,$5, (now() + make_interval(days => $6))::date + make_interval(hours => $7), (now() + make_interval(days => $6))::date + make_interval(hours => $7 + 2), 'scheduled') returning id`,
    [w.orgA, client.client, client.service, caregiverRecord, caregiverUser, daysAhead, hour]))[0].id;
}
const mine = (rows: any[]) => rows[0];

describe("0167 shifts: bulk cancel, archive, restore", () => {
  let fx: { client: string; service: string }; let rec1: string;
  beforeAll(async () => {
    rec1 = (await A("select id from ogevia.caregiver_records where linked_user_id = $1", [w.caregiverA1.userId]))[0].id;
    fx = await freshClient(db, w, w.caregiverA1, 100000, w.orgA, { before: 40, after: 60 });
  });

  it("cancels and archives selected shifts through cancel_shift, skips what cannot be cancelled, and the schedule hides the archived ones", async () => {
    const s1 = await futureShift(fx, null, null, 20, 9), s2 = await futureShift(fx, null, null, 21, 9);
    const bad = randomUUID();
    const r = mine(await q(w.ownerA, "select * from ogevia_api.bulk_cancel_shifts($1,$2::uuid[],'Synthetic: obsolete test shifts', true)", [w.orgA, [s1, s2, bad]]));
    expect(r).toMatchObject({ cancelled: 2, archived: 2, skipped: 1 });
    expect((await A("select status, archived_at is not null a from ogevia.shifts where id = $1", [s1]))[0]).toMatchObject({ status: "cancelled", a: true });
    const listed = await q(w.ownerA, "select shift_id from ogevia_api.list_shifts($1, $2::date, $3::date)", [w.orgA, day(15), day(30)]);
    expect(listed.some((x) => x.shift_id === s1 || x.shift_id === s2)).toBe(false);                    // out of the active schedule
    const hist = (await q(w.ownerA, "select ogevia_api.list_records_history($1,'shifts',$2::date,$3::date) h", [w.orgA, day(15), day(30)]))[0].h.records;
    expect(hist.filter((x: any) => [s1, s2].includes(x.id)).every((x: any) => x.status === "archived" && x.restorable && /obsolete/.test(x.reason))).toBe(true);
    expect((await A("select count(*)::int n from ogevia.audit_events where action in ('shift.cancelled','shift.archived') and entity_id = any($1::uuid[])", [[s1, s2]]))[0].n).toBe(4);
    // 0169: Records history names who archived each shift (the staff member's display name, from shifts.archived_by)
    const who = (await A("select u.display_name n from ogevia.shifts s join ogevia.app_users u on u.id = s.archived_by where s.id = $1", [s1]))[0].n;
    expect(who).toBeTruthy();
    expect(hist.filter((x: any) => [s1, s2].includes(x.id)).every((x: any) => x.archivedBy === who)).toBe(true);
    // a cancelled shift that was never archived has no stored actor: the field is null, not a guess
    const s3 = await futureShift(fx, null, null, 22, 9);
    await q(w.ownerA, "select * from ogevia_api.bulk_cancel_shifts($1,$2::uuid[],'Synthetic: cancelled only', false)", [w.orgA, [s3]]);
    const hist2 = (await q(w.ownerA, "select ogevia_api.list_records_history($1,'shifts',$2::date,$3::date) h", [w.orgA, day(15), day(30)]))[0].h.records;
    expect(hist2.find((x: any) => x.id === s3)).toMatchObject({ status: "cancelled", archivedBy: null });
    // repeat is a no-op
    expect(mine(await q(w.ownerA, "select * from ogevia_api.bulk_cancel_shifts($1,$2::uuid[],'Synthetic: again', true)", [w.orgA, [s1, s2]]))).toMatchObject({ cancelled: 0, archived: 0, skipped: 2 });
  });

  it("restore puts the shift back in the schedule, still cancelled; a shift with a visit is never cancelled or archived", async () => {
    const s = await futureShift(fx, null, null, 22, 9);
    await q(w.ownerA, "select * from ogevia_api.bulk_cancel_shifts($1,$2::uuid[],'Synthetic: obsolete', true)", [w.orgA, [s]]);
    expect(mine(await q(w.ownerA, "select * from ogevia_api.restore_shifts($1,$2::uuid[],'Synthetic: needed after all')", [w.orgA, [s]]))).toMatchObject({ restored: 1, skipped: 0 });
    expect((await A("select status, archived_at from ogevia.shifts where id = $1", [s]))[0]).toMatchObject({ status: "cancelled", archived_at: null });
    expect((await q(w.ownerA, "select shift_id from ogevia_api.list_shifts($1, $2::date, $3::date)", [w.orgA, day(15), day(30)])).some((x) => x.shift_id === s)).toBe(true);
    const withVisit = (await A("select scheduled_shift_id id from ogevia.service_visits where organization_id = $1 and scheduled_shift_id is not null and status not in ('voided','corrected') limit 1", [w.orgA]))[0]?.id;
    if (withVisit) expect(mine(await q(w.ownerA, "select * from ogevia_api.bulk_cancel_shifts($1,$2::uuid[],'Synthetic: try', true)", [w.orgA, [withVisit]]))).toMatchObject({ cancelled: 0, archived: 0, skipped: 1 });
  });

  it("a caregiver is refused; another agency's manager reaches nothing; the reason is required; 0 and 201 ids are refused", async () => {
    const s = await futureShift(fx, null, null, 23, 9);
    expect(await outcome(q(w.caregiverA1, "select * from ogevia_api.bulk_cancel_shifts($1,$2::uuid[],'Synthetic: no', true)", [w.orgA, [s]]))).toMatch(/^refused/);
    expect(await outcome(q(w.managerB, "select * from ogevia_api.bulk_cancel_shifts($1,$2::uuid[],'Synthetic: cross', true)", [w.orgA, [s]]))).toMatch(/^refused/);
    expect(await outcome(q(w.ownerA, "select * from ogevia_api.bulk_cancel_shifts($1,$2::uuid[],'', true)", [w.orgA, [s]]))).toBe("refused:OGV22");
    expect(await outcome(q(w.ownerA, "select * from ogevia_api.bulk_cancel_shifts($1,'{}'::uuid[],'Synthetic: none', true)", [w.orgA]))).toBe("refused:OGV22");
    expect(await outcome(q(w.ownerA, "select * from ogevia_api.bulk_cancel_shifts($1,$2::uuid[],'Synthetic: many', true)", [w.orgA, Array.from({ length: 201 }, () => randomUUID())]))).toBe("refused:OGV22");
    expect((await A("select status from ogevia.shifts where id = $1", [s]))[0].status).toBe("scheduled");
  });

  it("cancelling releases the authorization reservation it held", async () => {
    const s = await futureShift(fx, null, null, 24, 9);
    await A("insert into ogevia.authorization_reservations (organization_id, authorization_lineage_id, care_request_id, shift_id, service_date, reserved_minutes) select $1, a.lineage_id, cr.id, $2, (now() + interval '24 days')::date, 120 from ogevia.client_authorizations a, ogevia.care_requests cr where a.client_id = $3 and a.is_current and cr.organization_id = $1 limit 1 on conflict do nothing", [w.orgA, s, fx.client]).catch(() => undefined);
    const held = (await A("select count(*)::int n from ogevia.authorization_reservations where shift_id = $1 and released_at is null", [s]))[0].n;
    const r = mine(await q(w.ownerA, "select * from ogevia_api.bulk_cancel_shifts($1,$2::uuid[],'Synthetic: release', false)", [w.orgA, [s]]));
    expect(r.cancelled).toBe(1);
    expect((await A("select count(*)::int n from ogevia.authorization_reservations where shift_id = $1 and released_at is null", [s]))[0].n).toBe(0);
    if (held) expect(r.released_minutes).toBe(120);
  });
});

describe("0167 authorizations: void and restore", () => {
  it("an unused authorization can be voided and restored; one with a visit under it cannot; every version goes together", async () => {
    const fx = await freshClient(db, w, w.caregiverA1, 100000, w.orgA, { before: 40, after: 60 });
    const auth = (await A("select id from ogevia.client_authorizations where client_id = $1 and is_current and deleted_at is null limit 1", [fx.client]))[0].id;
    await q(w.ownerA, "select ogevia_api.void_client_authorization($1,$2,'Synthetic: entered in error')", [w.orgA, auth]);
    expect((await A("select count(*)::int n from ogevia.client_authorizations where id = $1 and deleted_at is not null", [auth]))[0].n).toBe(1);
    expect(await outcome(q(w.ownerA, "select ogevia_api.void_client_authorization($1,$2,'Synthetic: twice')", [w.orgA, auth]))).toBe("refused:OGC09");
    const hist = (await q(w.ownerA, "select ogevia_api.list_records_history($1,'authorizations',$2::date,$3::date) h", [w.orgA, day(-150), day(150)]))[0].h.records;
    expect(hist.some((x: any) => x.id === auth && x.status === "voided" && /entered in error/.test(x.reason))).toBe(true);
    const aWho = (await A("select u.display_name n from ogevia.audit_events l join ogevia.app_users u on u.id = l.actor_user_id where l.entity_id = $1 and l.action = 'authorization.voided' order by l.occurred_at desc limit 1", [auth]))[0].n;
    expect(aWho).toBeTruthy(); expect(hist.find((x: any) => x.id === auth).archivedBy).toBe(aWho);
    await q(w.ownerA, "select ogevia_api.restore_client_authorization($1,$2,'Synthetic: it was right')", [w.orgA, auth]);
    expect((await A("select deleted_at from ogevia.client_authorizations where id = $1", [auth]))[0].deleted_at).toBeNull();
    expect(await outcome(q(w.caregiverA1, "select ogevia_api.void_client_authorization($1,$2,'Synthetic: no')", [w.orgA, auth]))).toMatch(/^refused/);
    expect(await outcome(q(w.managerB, "select ogevia_api.void_client_authorization($1,$2,'Synthetic: cross')", [w.orgA, auth]))).toMatch(/^refused/);
    // a visit recorded under it blocks the void: amend instead
    const used = (await A("select a.id from ogevia.client_authorizations a join ogevia.service_visits v on v.client_id = a.client_id and v.service_id = a.service_id and v.organization_id = a.organization_id and v.status <> 'voided' where a.organization_id = $1 and a.deleted_at is null and a.is_current limit 1", [w.orgA]))[0]?.id;
    if (used) expect(await outcome(q(w.ownerA, "select ogevia_api.void_client_authorization($1,$2,'Synthetic: used')", [w.orgA, used]))).toBe("refused:OGC09");
  });
});

describe("0167 client service closure", () => {
  it("shows the impact, then closes service: future shifts cancelled with reservations released, assignments ended, profile and history kept; reactivation works", async () => {
    const fx = await freshClient(db, w, w.caregiverA1, 100000, w.orgA, { before: 40, after: 60 });
    const s1 = await futureShift(fx, null, null, 30, 9), s2 = await futureShift(fx, null, null, 31, 9);
    const impact = (await q(w.ownerA, "select ogevia_api.client_closure_impact($1,$2) i", [w.orgA, fx.client]))[0].i;
    expect(impact.futureShifts).toBeGreaterThanOrEqual(2);
    const r = mine(await q(w.ownerA, "select * from ogevia_api.close_client_service($1,$2,'inactive','Synthetic: service ended',true)", [w.orgA, fx.client]));
    expect(r.shifts_cancelled).toBeGreaterThanOrEqual(2);
    expect((await A("select status from ogevia.shifts where id = any($1::uuid[])", [[s1, s2]])).every((x) => x.status === "cancelled")).toBe(true);
    expect((await A("select status, deleted_at from ogevia.clients where id = $1", [fx.client]))[0]).toMatchObject({ status: "inactive", deleted_at: null });
    expect((await q(w.ownerA, "select ogevia_api.client_closure_impact($1,$2) i", [w.orgA, fx.client]))[0].i).toMatchObject({ futureShifts: 0, activeAssignments: 0, openSeries: 0 });
    const hist = (await q(w.ownerA, "select ogevia_api.list_records_history($1,'clients',$2::date,$3::date) h", [w.orgA, day(-5), day(5)]))[0].h.records;
    expect(hist.some((x: any) => x.id === fx.client && x.status === "inactive" && /service ended/.test(x.reason))).toBe(true);
    expect(typeof hist.find((x: any) => x.id === fx.client).archivedBy).toBe("string");
    await q(w.ownerA, "select ogevia_api.set_client_status($1,$2,'active','Synthetic: back in service')", [w.orgA, fx.client]);
    expect((await A("select status from ogevia.clients where id = $1", [fx.client]))[0].status).toBe("active");
    expect(await outcome(q(w.caregiverA1, "select * from ogevia_api.close_client_service($1,$2,'inactive','Synthetic: no',true)", [w.orgA, fx.client]))).toMatch(/^refused/);
    expect(await outcome(q(w.managerB, "select ogevia_api.client_closure_impact($1,$2)", [w.orgA, fx.client]))).toMatch(/^refused/);
  });
});

describe("0167 records history", () => {
  it("lists closed exceptions and former caregivers, validates the request, and refuses a caregiver", async () => {
    expect(await outcome(q(w.ownerA, "select ogevia_api.list_records_history($1,'nonsense',$2::date,$3::date)", [w.orgA, day(-5), day(5)]))).toBe("refused:OGV22");
    expect(await outcome(q(w.ownerA, "select ogevia_api.list_records_history($1,'shifts',$2::date,$3::date)", [w.orgA, day(-500), day(5)]))).toBe("refused:OGV22");
    for (const k of ["shifts", "authorizations", "clients", "caregivers", "exceptions"])
      expect(await outcome(q(w.caregiverA1, "select ogevia_api.list_records_history($1,$2,$3::date,$4::date)", [w.orgA, k, day(-5), day(5)]))).toMatch(/^refused/);
    for (const k of ["shifts", "authorizations", "clients", "caregivers", "exceptions"])
      expect(Array.isArray((await q(w.ownerA, "select ogevia_api.list_records_history($1,$2,$3::date,$4::date) h", [w.orgA, k, day(-5), day(5)]))[0].h.records)).toBe(true);
    expect((await q(w.managerB, "select ogevia_api.list_records_history($1,'clients',$2::date,$3::date) h", [w.orgB, day(-5), day(5)]))[0].h.records.every((x: any) => x.kind === "client")).toBe(true);
  });

  it("0169 rollback restores the 0167 list (no archivedBy) and the migration can be applied again", async () => {
    const ROLLBACK = new URL("../pending/rollback/0169_records_history_archived_by.down.sql", import.meta.url);
    const has = async () => (await A("select pg_get_functiondef('ogevia_api.list_records_history(uuid,text,date,date,uuid,uuid)'::regprocedure) d"))[0].d.includes("archivedBy");
    expect(await has()).toBe(true);
    await runSql(readFileSync(ROLLBACK, "utf8"));
    expect(await has()).toBe(false);
    await runSql(readFileSync(new URL("0169_records_history_archived_by.sql", PENDING), "utf8"));
    expect(await has()).toBe(true);
  });
});
