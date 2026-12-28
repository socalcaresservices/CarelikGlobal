// 0171 (PENDING): server-enforced office access. SYNTHETIC data only.
import { randomUUID } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { asActor, createTestDb, expectPgError, orgToday, seedWorld, type Actor, type TestDb, type World } from "./harness.js";

const PENDING = new URL("../pending/migrations/", import.meta.url);
const DOWN = new URL("../pending/rollback/0171_office_access.down.sql", import.meta.url);
let db: TestDb; let w: World; let today: string;
let admin: Actor; let north: string; let south: string; let officeB: string;
let cN: string; let cS: string; let cNone: string; let cg: Record<"n" | "s" | "both" | "none", string>; let cgOther: string; let shiftN: string; let shiftS: string; let service: string;

const runSql = async (sql: string) => { const c = await db.admin.connect(); try { await c.query("begin"); await c.query("set local role ogevia_owner"); await c.query(sql); await c.query("commit"); } catch (e) { await c.query("rollback"); throw e; } finally { c.release(); } };
const call = <T = any>(a: Actor, sql: string, params: unknown[] = []) => asActor(db, a.sub, async (c) => (await c.query(sql, params)).rows as any[] as T[]);
const selected = <T = any>(a: Actor, office: string, sql: string, params: unknown[] = []) => asActor(db, a.sub, async (c) => { await c.query("select ogevia_api.office_select($1)", [office]); return (await c.query(sql, params)).rows as any[] as T[]; });
const q = async (sql: string, p: unknown[] = []) => (await db.admin.query(sql, p)).rows as any[];
const access = (actor: Actor, user: Actor, office: string, level: string, org = w.orgA) => call(actor, "select ogevia_api.set_office_access($1,$2,$3,$4) as r", [org, user.userId, office, level]).then((r) => r[0].r as string);
const enforce = (actor: Actor, on: boolean) => call(actor, "select ogevia_api.set_office_access_enforcement($1,$2)", [w.orgA, on]);
const ids = async (a: Actor, fn: string, column: string, extra = "", params: unknown[] = []) => (await call(a, `select * from ogevia_api.${fn}($1${extra})`, [w.orgA, ...params])).map((r: any) => r[column] as string).sort();
const clients = (a: Actor) => ids(a, "list_clients", "client_id");
const caregivers = (a: Actor) => ids(a, "list_caregivers", "caregiver_record_id");
const sorted = (...x: string[]) => [...x].sort();
const shiftList = async (a: Actor, client: string | null = null) => (await call(a, "select * from ogevia_api.list_shifts($1,$2::date,$2::date + 30,$3)", [w.orgA, today, client])).map((r: any) => r.shift_id as string).sort();
const day = async (n: number) => (await q("select to_char($1::date + $2::int, 'YYYY-MM-DD') d", [today, n]))[0].d as string;
const newShift = async (a: Actor, client: string, offset: number, caregiver: string | null = null) =>
  (await call(a, "select * from ogevia_api.create_shift($1,$2,$3,$4::date,'09:00','10:00',$5,null)", [w.orgA, client, service, await day(offset), caregiver]))[0].shift_id as string;

beforeAll(async () => {
  db = await createTestDb({ includeLiveTest: true });
  w = await seedWorld(db, 6000);
  for (const f of readdirSync(PENDING).filter((x) => x.endsWith(".sql")).sort()) await runSql(readFileSync(new URL(f, PENDING), "utf8"));
  today = await orgToday(db);
  service = w.serviceA;
  const sub = randomUUID();
  admin = { sub, userId: (await q("insert into ogevia.app_users (cognito_sub, display_name) values ($1,'ADMIN_A') returning id", [sub]))[0].id };
  await q("insert into ogevia.organization_memberships (organization_id, user_id, role, status) values ($1,$2,'organization_admin','active')", [w.orgA, admin.userId]);
  const office = async (a: Actor, org: string, name: string) => (await call(a, "select ogevia_api.create_office($1,$2,null) as id", [org, name]))[0].id as string;
  north = await office(w.ownerA, w.orgA, "North"); south = await office(w.ownerA, w.orgA, "South");
  const ownerB = randomUUID(); const ownerBId = (await q("insert into ogevia.app_users (cognito_sub, display_name) values ($1,'OWNER_B') returning id", [ownerB]))[0].id;
  await q("insert into ogevia.organization_memberships (organization_id, user_id, role, status) values ($1,$2,'organization_owner','active')", [w.orgB, ownerBId]);
  officeB = await office({ sub: ownerB, userId: ownerBId }, w.orgB, "Other agency office");
  const client = async () => (await q("insert into ogevia.clients (organization_id) values ($1) returning id", [w.orgA]))[0].id as string;
  cN = await client(); cS = await client(); cNone = w.clientA2;   // the two seeded clients have no office
  const caregiver = async (code: string) => (await q("insert into ogevia.caregiver_records (organization_id, caregiver_code, first_name, last_name, status) values ($1,$2,'Synthetic',$2,'active') returning id", [w.orgA, code]))[0].id as string;
  cg = { n: await caregiver("CG-N"), s: await caregiver("CG-S"), both: await caregiver("CG-BOTH"), none: await caregiver("CG-NONE") };
  cgOther = (await q("select id from ogevia.caregiver_records where organization_id = $1", [w.orgB]))[0].id;
  const assign = (type: string, id: string, primary: string, more: string[] = []) => call(w.managerA, "select ogevia_api.set_person_offices($1,$2,$3,$4,$5::uuid[])", [w.orgA, type, id, primary, more]);
  await assign("client", cN, north); await assign("client", cS, south);
  await assign("caregiver", cg.n, north); await assign("caregiver", cg.s, south); await assign("caregiver", cg.both, south, [north]);
  for (const c of [cN, cS]) await q(`insert into ogevia.client_authorizations (organization_id, client_id, service_id, payer, monthly_authorized_minutes, period_start, period_end)
           values ($1,$2,$3,'SYNTHETIC-PAYER',6000, $4::date - 40, $4::date + 200)`, [w.orgA, c, service, today]);
  shiftN = await newShift(w.managerA, cN, 3); shiftS = await newShift(w.managerA, cS, 4);
}, 180_000);
afterAll(async () => db?.drop());

describe("off: nothing changes", () => {
  it("before the Owner turns it on, every staff member sees what they saw before, grants or no grants", async () => {
    expect(await clients(w.schedulerA)).toEqual(sorted(cN, cS, w.clientA1, w.clientA2));
    expect((await caregivers(w.managerA)).length).toBeGreaterThanOrEqual(7);
    expect(await shiftList(w.schedulerA)).toEqual(sorted(shiftN, shiftS));
    await call(w.schedulerA, "select ogevia_api.office_route_gate(true)");
  });
  it("the application role cannot reach the unwrapped functions or the helpers", async () => {
    await expectPgError(call(w.ownerA, "select * from ogevia.unscoped_list_clients($1)", [w.orgA]), "42501");
    await expectPgError(call(w.ownerA, "select ogevia.office_all($1,false)", [w.orgA]), "42501");
    await expectPgError(call(w.ownerA, "select * from ogevia.office_access_grants"), "42501");
  });
});

describe("who can grant", () => {
  it("only the Owner turns it on; only Owner or Admin grant; an Admin grants only what they hold; nobody changes their own; caregivers, the Owner and other agencies are refused", async () => {
    await expectPgError(enforce(admin, true), "OGA03", /Only the Owner/);
    await expectPgError(enforce(w.managerA, true), "OGA03");
    await expectPgError(access(w.managerA, w.schedulerA, north, "view"), "OGA03", /Owner or an Administrator/);
    await expectPgError(access(admin, w.schedulerA, north, "view"), "OGA03", /yourself/);
    expect(await access(w.ownerA, admin, north, "view")).toBe("set");
    await expectPgError(access(admin, w.schedulerA, north, "edit"), "OGA03", /yourself/);
    await expectPgError(access(admin, w.schedulerA, south, "view"), "OGA03", /yourself/);
    await expectPgError(access(admin, admin, north, "edit"), "OGA03", /your own/);
    await expectPgError(access(w.ownerA, w.ownerA, north, "edit"), "OGA03", /your own/);
    await expectPgError(access(w.ownerA, w.caregiverA1, north, "view"), "OGV22");
    await expectPgError(access(w.ownerA, w.managerB, north, "view"), "OGN04");
    await expectPgError(access(w.ownerA, w.schedulerA, officeB, "view"), "OGN04");
    await expectPgError(access(w.managerB, w.schedulerA, north, "view"), "OGN04");
    expect(await access(w.ownerA, admin, north, "edit")).toBe("set");
    expect(await access(admin, w.schedulerA, north, "edit")).toBe("set");
    expect(await access(admin, w.schedulerA, north, "edit")).toBe("unchanged");
  });
  it("every change is audited, and the history cannot be edited by the application", async () => {
    const h = await call(w.ownerA, "select * from ogevia_api.list_office_access_history($1,$2)", [w.orgA, w.schedulerA.userId]);
    expect(h).toHaveLength(1);
    expect(h[0]).toMatchObject({ actor_name: "ADMIN_A", subject_name: "SCHEDULER_A", office_name: "North", old_level: "none", new_level: "edit" });
    await expectPgError(call(w.ownerA, "update ogevia.audit_events set action = 'x'"), "42501");
    await expectPgError(call(w.managerA, "select * from ogevia_api.list_office_access_history($1)", [w.orgA]), "OGA03");
    await enforce(w.ownerA, true);
    expect((await q("select count(*)::int n from ogevia.audit_events where action = 'office_access.enforcement'"))[0].n).toBe(1);
  });
});

describe("on: a scheduler with North only", () => {
  it("lists show North only; records with no office are hidden; the Owner sees everything", async () => {
    expect(await clients(w.schedulerA)).toEqual([cN]);
    expect(await ids(w.schedulerA, "list_client_directory", "client_id")).toEqual([cN]);
    expect(await caregivers(w.schedulerA)).toEqual(sorted(cg.n, cg.both));
    expect(await shiftList(w.schedulerA)).toEqual([shiftN]);
    expect(await ids(w.schedulerA, "list_offices", "office_id")).toEqual([north]);
    expect((await ids(w.schedulerA, "list_client_offices", "client_id")).filter((x) => x !== cN)).toEqual([]);   // empty without clients.names.read, never another office
    const staff = await call(w.schedulerA, "select * from ogevia_api.list_staff($1)", [w.orgA]).catch(() => []);
    expect(staff.map((r: any) => r.caregiver_record_id).filter(Boolean)).not.toContain(cg.s);
    expect(await clients(w.ownerA)).toEqual(sorted(cN, cS, w.clientA1, w.clientA2));
    expect(await shiftList(w.ownerA)).toEqual(sorted(shiftN, shiftS));
    expect((await caregivers(w.ownerA))).toContain(cg.none);
  });
  it("people facets carry no hidden record and no hidden office (a shared caregiver shows only North)", async () => {
    const f = (await call(w.schedulerA, "select ogevia_api.list_people_facets($1) as f", [w.orgA]))[0].f;
    const text = JSON.stringify(f);
    for (const hidden of [cS, cg.s, south]) expect(text).not.toContain(hidden);
    expect(f.caregiverOffices.filter((x: any) => x.caregiverRecordId === cg.both).map((x: any) => x.officeId)).toEqual([north]);
  });
  it("direct ids: reads of another office's client, caregiver and shift answer 'not found', like a missing record", async () => {
    for (const [sql, p] of [
      ["select * from ogevia_api.list_client_authorizations($1,$2)", [w.orgA, cS]],
      ["select * from ogevia_api.list_client_authorizations($1,$2)", [w.orgA, cNone]],
      ["select * from ogevia_api.list_shifts($1, current_date, current_date + 30, $2)", [w.orgA, cS]],
      ["select * from ogevia_api.list_shift_coverage($1,$2)", [w.orgA, shiftS]],
      ["select ogevia_api.get_caregiver_readiness($1,$2)", [w.orgA, cg.s]],
      ["select ogevia_api.get_caregiver_employment($1,$2)", [w.orgA, cg.none]],
      ["select ogevia_api.office_record_gate('client',$1,false)", [cS]],
      ["select ogevia_api.office_record_gate('caregiver',$1,false)", [cg.s]],
      ["select ogevia_api.office_record_gate('shift',$1,false)", [shiftS]],
    ] as const) await expectPgError(call(w.schedulerA, sql, [...p]), "OGN04");
    await call(w.schedulerA, "select ogevia_api.office_record_gate('client',$1,true)", [cN]);
    await call(w.schedulerA, "select ogevia_api.office_record_gate('caregiver',$1,true)", [cg.both]);
  });
  it("forged ids cannot write: another office's client, shift or caregiver is refused and nothing changes", async () => {
    const before = await q("select (select count(*) from ogevia.shifts)::int s, (select count(*) from ogevia.audit_events)::int a");
    await expectPgError(newShift(w.schedulerA, cS, 6), "OGN04");
    await expectPgError(newShift(w.schedulerA, cN, 6, cg.s), "OGN04");
    await expectPgError(call(w.schedulerA, "select ogevia_api.cancel_shift($1,$2,'Synthetic reason',null)", [w.orgA, shiftS]), "OGN04");
    await expectPgError(call(w.schedulerA, "select * from ogevia_api.reschedule_shift($1,$2,current_date + 9,'11:00','12:00','Synthetic reason',null)", [w.orgA, shiftS]), "OGN04");
    await expectPgError(call(w.schedulerA, "select ogevia_api.assign_shift_caregiver($1,$2,$3,null,null)", [w.orgA, shiftS, cg.n]), "OGN04");
    await expectPgError(call(w.schedulerA, "select ogevia_api.assign_shift_caregiver($1,$2,$3,null,null)", [w.orgA, shiftN, cg.s]), "OGN04");
    // another agency's ids, with our agency id and with theirs
    await expectPgError(newShift(w.schedulerA, w.clientB1, 6), "OGN04");
    await expectPgError(call(w.schedulerA, "select ogevia_api.cancel_shift($1,$2,'Synthetic reason',null)", [w.orgB, shiftS]), "OGN04");
    expect(await call(w.schedulerA, "select * from ogevia_api.list_clients($1)", [w.orgB])).toEqual([]);
    await expectPgError(call(w.schedulerA, "select ogevia_api.office_select($1)", [officeB]), "OGN04");
    await expectPgError(newShift(w.schedulerA, cN, 6, cgOther), "OGN04");   // another agency's caregiver on our own client
    const after = await q("select (select count(*) from ogevia.shifts)::int s, (select count(*) from ogevia.audit_events)::int a");
    expect(after).toEqual(before);
    expect((await q("select status::text from ogevia.shifts where id = $1", [shiftS]))[0].status).not.toBe("cancelled");
  });
  it("own office works; the caregiver's eligibility rules are untouched by access", async () => {
    const s = await newShift(w.schedulerA, cN, 8);
    await call(w.schedulerA, "select ogevia_api.cancel_shift($1,$2,'Synthetic reason',null)", [w.orgA, s]);
    // cg.n is visible to the scheduler but has no clearance: access does not make them eligible
    await expectPgError(newShift(w.schedulerA, cN, 9, cg.n), "OGC02").catch(async () => { await expect(newShift(w.schedulerA, cN, 9, cg.n)).rejects.toThrow(/background|clearance|ready|approv/i); });
  });
  it("All Offices is only the person's own; choosing an office narrows; a forged or unheld office id is refused", async () => {
    await expectPgError(call(w.schedulerA, "select ogevia_api.office_select($1)", [south]), "OGN04");
    await expectPgError(call(w.schedulerA, "select ogevia_api.office_select($1)", [randomUUID()]), "OGN04");
    // forging the setting directly only narrows: it cannot add South
    const forged = await asActor(db, w.schedulerA.sub, async (c) => { await c.query("select set_config('ogevia.selected_office', $1, true)", [south]); return (await c.query("select client_id from ogevia_api.list_clients($1)", [w.orgA])).rows; });
    expect(forged).toEqual([]);
    expect((await selected(w.ownerA, south, "select client_id from ogevia_api.list_clients($1)", [w.orgA])).map((r: any) => r.client_id)).toEqual([cS]);
    expect((await selected(w.ownerA, north, "select caregiver_record_id from ogevia_api.list_caregivers($1)", [w.orgA])).map((r: any) => r.caregiver_record_id).sort()).toEqual(sorted(cg.n, cg.both));
  });
  it("what has no office rule is closed to a limited person, and open to the Owner", async () => {
    await expectPgError(call(w.schedulerA, "select ogevia_api.office_route_gate(false)"), "OGA03", /limited to certain offices/);
    await expectPgError(call(w.schedulerA, "select ogevia_api.office_route_gate(true)"), "OGA03");
    await call(w.ownerA, "select ogevia_api.office_route_gate(true)");
    await call(w.caregiverA1, "select ogevia_api.office_route_gate(true)");
  });
  it("view and edit are separate", async () => {
    await access(w.ownerA, w.schedulerA, south, "view");   // view of both offices, edit of North only
    expect(await clients(w.schedulerA)).toEqual(sorted(cN, cS, w.clientA1, w.clientA2));   // view of EVERY office includes records with no office
    expect(await shiftList(w.schedulerA)).toContain(shiftS);
    await expectPgError(newShift(w.schedulerA, cS, 12), "OGA03", /not change/);
    await expectPgError(call(w.schedulerA, "select ogevia_api.cancel_shift($1,$2,'Synthetic reason',null)", [w.orgA, shiftS]), "OGA03");
    await expectPgError(call(w.schedulerA, "select ogevia_api.office_record_gate('client',$1,true)", [cS]), "OGA03");
    // view of every office opens unscoped READS, never unscoped writes, and shows records with no office
    expect(await caregivers(w.schedulerA)).toContain(cg.none);
    await call(w.schedulerA, "select ogevia_api.office_route_gate(false)").catch(() => { throw new Error("view of every office should read"); });
    await expectPgError(call(w.schedulerA, "select ogevia_api.office_route_gate(true)"), "OGA03");
  });
  it("removing access takes effect at once", async () => {
    await access(w.ownerA, w.schedulerA, south, "none");
    expect(await clients(w.schedulerA)).toEqual([cN]);
  });
  it("a staff member with no office sees nothing", async () => {
    expect(await clients(w.managerA)).toEqual([]);
    expect(await caregivers(w.managerA)).toEqual([]);
    expect(await shiftList(w.managerA)).toEqual([]);
    expect(await ids(w.managerA, "list_offices", "office_id")).toEqual([]);
  });
  it("a limited editor changing a shared person's offices keeps the offices they cannot edit, and cannot add one", async () => {
    await access(w.ownerA, w.managerA, north, "edit");
    await expectPgError(call(w.managerA, "select ogevia_api.set_person_offices($1,'caregiver',$2,$3,$4::uuid[])", [w.orgA, cg.n, north, [south]]), "OGN04");
    await call(w.managerA, "select ogevia_api.set_person_offices($1,'caregiver',$2,$3,'{}')", [w.orgA, cg.both, south]);
    expect((await q("select office_id, is_primary from ogevia.office_assignments where caregiver_record_id = $1 order by is_primary desc", [cg.both])).map((r) => r.office_id)).toEqual([south]);
    await call(w.ownerA, "select ogevia_api.set_person_offices($1,'caregiver',$2,$3,$4::uuid[])", [w.orgA, cg.both, south, [north]]);
    await call(w.managerA, "select ogevia_api.set_person_offices($1,'caregiver',$2,null,'{}')", [w.orgA, cg.both]);
    expect((await q("select office_id from ogevia.office_assignments where caregiver_record_id = $1", [cg.both])).map((r) => r.office_id)).toEqual([south]);
    await call(w.ownerA, "select ogevia_api.set_person_offices($1,'caregiver',$2,$3,$4::uuid[])", [w.orgA, cg.both, south, [north]]);
    await expectPgError(call(w.managerA, "select ogevia_api.set_person_offices($1,'client',$2,$3,'{}')", [w.orgA, cS, north]), "OGN04");
  });
  it("a new record made by a limited person starts in their office", async () => {
    const id = (await call(w.managerA, "select * from ogevia_api.create_caregiver($1,'Synthetic','Newperson',null,'onboarding',null)", [w.orgA]))[0].caregiver_record_id;
    expect((await q("select office_id, is_primary from ogevia.office_assignments where caregiver_record_id = $1", [id]))).toEqual([{ office_id: north, is_primary: true }]);
    const c = (await call(w.managerA, "select * from ogevia_api.create_client($1,'Synthetic','Newclient',null,null,null,null)", [w.orgA]))[0].client_id;
    expect(await clients(w.managerA)).toContain(c);
  });
  it("another agency is unaffected, and cannot read this one's access", async () => {
    expect((await call(w.managerB, "select client_id from ogevia_api.list_clients($1)", [w.orgB])).map((r: any) => r.client_id)).toEqual([w.clientB1]);
    await expectPgError(call(w.managerB, "select ogevia_api.get_office_access($1)", [w.orgA]), "OGN04");
  });
});

describe("row scope (reads)", () => {
  const scoped = <T = any>(a: Actor, sql: string, params: unknown[] = [], office: string | null = null) => asActor(db, a.sub, async (c) => { await c.query("select ogevia_api.office_begin_read($1)", [office]); return (await c.query(sql, params)).rows as any[] as T[]; });
  it("every table that carries a client, visit, shift or caregiver is scoped, or is listed here with its reason", async () => {
    const missing = (await q(`select distinct c.relname from pg_class c join pg_namespace n on n.oid = c.relnamespace join pg_attribute a on a.attrelid = c.oid and not a.attisdropped
       where n.nspname = 'ogevia' and c.relkind in ('r','p') and a.attname in ('client_id','visit_id','shift_id','caregiver_record_id')
         and not exists (select 1 from pg_policy p where p.polrelid = c.oid and p.polname = 'office_scope') order by 1`)).map((r) => r.relname);
    expect(missing).toEqual(["office_assignments"]);   // the table the scope itself is computed from; only reachable through wrapped functions
  });
  it("a Scheduler gets read-only client and caregiver permissions only while limits apply", async () => {
    const perms = async (a: Actor) => (await call(a, "select * from ogevia_api.get_my_context()")).find((r: any) => r.organization_id === w.orgA).permissions as string[];
    const on = await perms(w.schedulerA);
    expect(on).toContain("clients.names.read");
    expect(on).toContain("caregivers.read");
    for (const edit of ["clients.manage", "clients.names.manage", "caregivers.manage"]) expect(on).not.toContain(edit);
    await enforce(w.ownerA, false);
    expect(await perms(w.schedulerA)).not.toContain("clients.names.read");
    await enforce(w.ownerA, true);
  });
  it("the client list, its names and the shift list read under scope hold only the person's office", async () => {
    await access(w.ownerA, w.schedulerA, north, "edit");
    const rows = await scoped(w.schedulerA, "select * from ogevia_api.list_clients($1)", [w.orgA]);
    const seen = rows.map((r: any) => r.client_id);
    expect(seen).toContain(cN);
    expect(seen).not.toContain(cS);
    expect(seen).not.toContain(cNone);
    const shifts = (await scoped(w.schedulerA, "select * from ogevia_api.list_shifts($1,$2::date,$2::date + 30,null)", [w.orgA, today])).map((r: any) => r.shift_id);
    expect(shifts).toContain(shiftN);
    expect(shifts).not.toContain(shiftS);
  });
  it("the header office narrows the Owner too, and another agency's office changes nothing", async () => {
    expect((await scoped(w.ownerA, "select * from ogevia_api.list_clients($1)", [w.orgA], south)).map((r: any) => r.client_id)).toEqual([cS]);
    await expectPgError(scoped(w.schedulerA, "select * from ogevia_api.list_clients($1)", [w.orgA], officeB), "OGN04");
  });
});

describe("rollback", () => {
  it("is refused while any agency has it on; once off, restores the functions, and 0171 applies again", async () => {
    await expectPgError(runSql(readFileSync(DOWN, "utf8")), "OGV22", /refused/);
    await enforce(w.ownerA, false);
    expect(await clients(w.managerA)).toContain(cS);
    await runSql(readFileSync(DOWN, "utf8"));
    expect(await clients(w.schedulerA)).toContain(cNone);
    expect((await q("select count(*)::int n from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'ogevia' and p.proname like 'unscoped\\_%'"))[0].n).toBe(0);
    await runSql(readFileSync(new URL("0171_office_access.sql", PENDING), "utf8"));
    expect(await clients(w.schedulerA)).toContain(cNone);
  });
});
