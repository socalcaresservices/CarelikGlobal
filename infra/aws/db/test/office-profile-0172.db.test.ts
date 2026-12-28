// 0172: travel preferences, main office, per-office service offering and receipt details. SYNTHETIC data only.
import { readdirSync, readFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { asActor, createTestDb, expectPgError, seedWorld, type Actor, type TestDb, type World } from "./harness.js";

const PENDING = new URL("../pending/migrations/", import.meta.url);
let db: TestDb; let w: World; let caregiver: string; let office: string; let foreignOffice: string; let service: string;
const runSql = async (sql: string) => { const c = await db.admin.connect(); try { await c.query("begin"); await c.query("set local role ogevia_owner"); await c.query(sql); await c.query("commit"); } catch (e) { await c.query("rollback"); throw e; } finally { c.release(); } };
const call = <T = any>(a: Actor, sql: string, params: unknown[] = []) => asActor(db, a.sub, async (c) => (await c.query(sql, params)).rows as any[] as T[]);
const profile = async (a: Actor) => (await call(a, "select ogevia_api.get_office_profile($1) as r", [w.orgA]))[0].r;
const travel = async (a: Actor) => (await call(a, "select ogevia_api.get_caregiver_travel_preference($1,$2) as r", [w.orgA, caregiver]))[0].r;
const setTravel = (a: Actor, radius: number | null, coverage: string | null) => call(a, "select ogevia_api.set_caregiver_travel_preference($1,$2,$3,$4) as r", [w.orgA, caregiver, radius, coverage]);
const count = async (sql: string, p: unknown[] = []) => (await db.admin.query(sql, p)).rows[0].n as number;

beforeAll(async () => {
  db = await createTestDb({ includeLiveTest: true });
  w = await seedWorld(db);
  for (const f of readdirSync(PENDING).filter((x) => x.endsWith(".sql")).sort()) await runSql(readFileSync(new URL(f, PENDING), "utf8"));
  caregiver = (await call(w.managerA, "select * from ogevia_api.create_caregiver($1,'Synthetic','Traveller',null,'onboarding',null)", [w.orgA]))[0].caregiver_record_id;
  office = (await call(w.ownerA, "select ogevia_api.create_office($1,'Synthetic North',null) as id", [w.orgA]))[0].id;
  foreignOffice = (await db.admin.query("insert into ogevia.offices (organization_id, name, created_by) select $1, $2, id from ogevia.app_users where cognito_sub = $3 returning id", [w.orgB, "Other agency office", w.managerB.sub])).rows[0].id;
  service = (await db.admin.query("select id from ogevia.services where organization_id = $1 order by created_at, id limit 1", [w.orgA])).rows[0].id;
}, 240_000);
afterAll(async () => db?.drop());

describe("travel preference", () => {
  it("starts at the agency's 40 miles with nothing saved for the caregiver", async () => {
    expect(await travel(w.ownerA)).toEqual({ radiusMiles: null, coverage: null, agencyDefaultRadiusMiles: 40 });
  });
  it("saves a caregiver's own values once, with an audit event, and follows the agency setting when cleared", async () => {
    await setTravel(w.managerA, 25, "preferred_counties");
    await setTravel(w.managerA, 25, "preferred_counties");
    expect(await travel(w.managerA)).toMatchObject({ radiusMiles: 25, coverage: "preferred_counties" });
    expect(await count("select count(*)::int n from ogevia.audit_events where action = 'caregiver.travel_preference_set'")).toBe(1);
    await call(w.ownerA, "select ogevia_api.set_office_settings($1,55,null,false)", [w.orgA]);
    await setTravel(w.managerA, null, null);
    expect(await travel(w.managerA)).toEqual({ radiusMiles: null, coverage: null, agencyDefaultRadiusMiles: 55 });
  });
  it("refuses a value out of range, a scheduler, a caregiver and another agency", async () => {
    await expectPgError(setTravel(w.managerA, 500, null), "OGV22");
    await expectPgError(setTravel(w.schedulerA, 10, null), "OGA03");
    await expectPgError(setTravel(w.caregiverA1, 10, null), "OGA03");
    await expectPgError(setTravel(w.managerB, 10, null), "OGN04");
  });
});

describe("office settings and services per office", () => {
  it("marks a main office of this agency only, by the Administrator only", async () => {
    await call(w.ownerA, "select ogevia_api.set_office_settings($1,null,$2,false)", [w.orgA, office]);
    expect((await profile(w.ownerA)).mainOfficeId).toBe(office);
    await expectPgError(call(w.ownerA, "select ogevia_api.set_office_settings($1,null,$2,false)", [w.orgA, foreignOffice]), "OGV22");
    await expectPgError(call(w.managerA, "select ogevia_api.set_office_settings($1,10,null,false)", [w.orgA]), "OGA03");
    await call(w.ownerA, "select ogevia_api.set_office_settings($1,null,null,true)", [w.orgA]);
    expect((await profile(w.ownerA)).mainOfficeId).toBeNull();
  });
  it("saves where a service is offered without approving anyone, and refuses another agency's office", async () => {
    const approvals = () => count("select count(*)::int n from ogevia.caregiver_service_approvals");
    const before = await approvals();
    await call(w.ownerA, "select ogevia_api.set_service_offices($1,$2,$3::uuid[])", [w.orgA, service, [office]]);
    expect((await profile(w.ownerA)).services.find((s: any) => s.serviceId === service)).toEqual({ serviceId: service, colorIndex: 0, officeIds: [office] });
    await expectPgError(call(w.ownerA, "select ogevia_api.set_service_offices($1,$2,$3::uuid[])", [w.orgA, service, [foreignOffice]]), "OGN04");
    await expectPgError(call(w.schedulerA, "select ogevia_api.set_service_offices($1,$2,'{}')", [w.orgA, service]), "OGA03");
    await call(w.ownerA, "select ogevia_api.set_service_offices($1,$2,'{}')", [w.orgA, service]);
    expect((await profile(w.ownerA)).services.find((s: any) => s.serviceId === service).officeIds).toEqual([]);
    expect(await approvals()).toBe(before);
  });
});

describe("received details", () => {
  it("says who recorded a CPR document as received, within the agency only", async () => {
    await call(w.ownerA, "select ogevia_api.mark_cpr_tb_received($1,$2,'cpr',null,null)", [w.orgA, caregiver]);
    const rows = await call(w.ownerA, "select * from ogevia_api.list_cpr_tb_receipts($1,$2)", [w.orgA, caregiver]);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ requirement: "cpr" });
    expect(rows[0].received_by_name).toBeTruthy();
    await expectPgError(call(w.managerB, "select * from ogevia_api.list_cpr_tb_receipts($1,$2)", [w.orgA, caregiver]), "OGN04");
  });
});

describe("rollback", () => {
  it("drops everything 0172 added, and it applies again", async () => {
    await runSql(readFileSync(new URL("../pending/rollback/0172_office_profile.down.sql", import.meta.url), "utf8"));
    expect((await db.admin.query("select to_regclass('ogevia.caregiver_travel_preferences') t")).rows[0].t).toBeNull();
    await runSql(readFileSync(new URL("0172_office_profile.sql", PENDING), "utf8"));
    expect(await travel(w.ownerA)).toMatchObject({ agencyDefaultRadiusMiles: 40 });
  });
});
