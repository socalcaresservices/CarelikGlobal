// 0175 (PENDING): office gaps left by 0171 — office eligibility on every assignment path, the gate for reopened actions, staff notification recipients. SYNTHETIC data only.
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import type pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { asActor, createTestDb, endedVisit, expectPgError, freshClient, orgToday, seedWorld, type Actor, type TestDb, type World } from "./harness.js";

const PENDING = new URL("../pending/migrations/", import.meta.url);
const UP = new URL("0175_office_gaps.sql", PENDING);
const DOWN = new URL("../pending/rollback/0175_office_gaps.down.sql", import.meta.url);
const VIOLATIONS = new URL("../../../../docs/releases/2027-01-cleanup/step1/E2-office-eligibility.sql", import.meta.url);
let db: TestDb; let w: World; let today: string;
let admin: Actor; let north: string; let south: string; let officeB: string;
let cN: string; let cS: string; let cNone: string; let service: string; let legacyShift: string;
let cg: { n: string; s: string; none: string };

const runSql = async (sql: string) => { const c = await db.admin.connect(); try { await c.query("begin"); await c.query("set local role ogevia_owner"); await c.query(sql); await c.query("commit"); } catch (e) { await c.query("rollback"); throw e; } finally { c.release(); } };
const call = <T = any>(a: Actor, sql: string, params: unknown[] = []) => asActor(db, a.sub, async (c) => (await c.query(sql, params)).rows as any[] as T[]);
const q = async (sql: string, p: unknown[] = []) => (await db.admin.query(sql, p)).rows as any[];
const asPublic = async <T>(fn: (c: pg.PoolClient) => Promise<T>) => { const c = await db.admin.connect(); try { await c.query("begin"); await c.query("set local role ogevia_app"); const r = await fn(c); await c.query("commit"); return r; } catch (e) { await c.query("rollback"); throw e; } finally { c.release(); } };
const day = async (n: number) => (await q("select to_char($1::date + $2::int, 'YYYY-MM-DD') d", [today, n]))[0].d as string;
let dayN = 3;
const shift = async (client: string, caregiver: string | null, offset?: number, a: Actor = w.ownerA) =>
  (await call(a, "select * from ogevia_api.create_shift($1,$2,$3,$4::date,'09:00','10:00',$5,null)", [w.orgA, client, service, await day(offset ?? dayN++), caregiver]))[0].shift_id as string;
const standing = (caregiver: string, client: string) => call(w.ownerA, "select * from ogevia_api.create_assignment($1,$2,$3,$4,$5::date,null,null)", [w.orgA, caregiver, client, service, today]);
const offer = (ids: string[]) => call(w.ownerA, "select ogevia_api.set_service_offices($1,$2,$3::uuid[])", [w.orgA, service, ids]);
const enforce = (on: boolean) => call(w.ownerA, "select ogevia_api.set_office_access_enforcement($1,$2)", [w.orgA, on]);
const grant = (user: Actor, office: string, level: string) => call(w.ownerA, "select ogevia_api.set_office_access($1,$2,$3,$4)", [w.orgA, user.userId, office, level]);
const offices = (type: string, id: string, primary: string | null, more: string[] = []) => call(w.ownerA, "select ogevia_api.set_person_offices($1,$2,$3,$4,$5::uuid[])", [w.orgA, type, id, primary, more]);
const gate = (a: Actor, kind: string, id: string) => call(a, "select ogevia_api.office_target_gate($1,$2)", [kind, id]);
const sorted = (...x: string[]) => [...x].sort();
const refused = (p: Promise<unknown>, detail: string) => p.then(() => { throw new Error("expected refusal"); }, (e: any) => { expect(e.code).toBe("OGR30"); expect(e.detail).toBe(detail); });
const NOT_ASSIGNED = "office_caregiver_not_assigned"; const NOT_OFFERED = "office_service_not_offered";

/** A caregiver who passes every existing rule, so only the office rule can refuse them. */
async function eligible(name: string, types: { cpr: string; tb: string }) {
  const rec = (await call(w.managerA, "select * from ogevia_api.create_caregiver($1,'Synthetic',$2,null,'onboarding',null)", [w.orgA, name]))[0].caregiver_record_id as string;
  const sub = randomUUID(); const email = `synthetic.${randomUUID().slice(0, 8)}@example.test`;
  await call(w.managerA, "select ogevia_api.begin_caregiver_invitation($1,$2,$3)", [w.orgA, rec, email]);
  await call(w.managerA, "select * from ogevia_api.complete_caregiver_invitation($1,$2,$3,$4,false)", [w.orgA, rec, email, sub]);
  await asActor(db, sub, (c) => c.query("select ogevia_api.note_my_sign_in()"));
  await call(w.ownerA, "select ogevia_api.verify_background_check($1,$2,'approved','Synthetic clearance on file',null)", [w.orgA, rec]);
  await call(w.managerA, "select ogevia_api.record_onboarding_item($1,$2,'training','complete',$3::date,null,null,null)", [w.orgA, rec, today]);
  for (const d of [0, 1, 2, 3, 4, 5, 6]) await q("insert into ogevia.caregiver_availability_windows(organization_id, caregiver_record_id, weekday, start_local, end_local) values ($1,$2,$3,'00:00','23:59')", [w.orgA, rec, d]);
  for (const type of [types.cpr, types.tb]) {
    const doc = (await call(w.managerA, "select ogevia_api.request_staff_document($1,$2,$3,null,null) as id", [w.orgA, rec, type]))[0].id;
    const version = randomUUID();
    const row = (await call(w.ownerA, "select * from ogevia_api.register_document_version($1,$2,$3,'v1','application/pdf',1234,$4,$5::date,$6::date,null)", [doc, version, `${w.orgA}/documents/${doc}/${version}`, "c".repeat(64), await day(-1), await day(300)]))[0];
    await call(w.ownerA, "select ogevia_api.review_document_version($1,'verified',null,null)", [row.document_version_id]);
  }
  await call(w.ownerA, "select ogevia_api.approve_caregiver_for_work($1,$2,$3)", [w.orgA, rec, randomUUID()]);
  await call(w.ownerA, "select ogevia_api.approve_caregiver_service($1,$2,$3,$4::date,null,'Synthetic approval')", [w.orgA, rec, service, today]);
  return rec;
}

beforeAll(async () => {
  db = await createTestDb({ includeLiveTest: true });
  w = await seedWorld(db, 6000);
  for (const f of readdirSync(PENDING).filter((x) => x.endsWith(".sql")).sort()) await runSql(readFileSync(new URL(f, PENDING), "utf8"));
  today = await orgToday(db);
  const person = async (org: string, name: string, role: string) => {
    const sub = randomUUID();
    const userId = (await q("insert into ogevia.app_users (cognito_sub, display_name) values ($1,$2) returning id", [sub, name]))[0].id;
    await q("insert into ogevia.organization_memberships (organization_id, user_id, role, status) values ($1,$2,$3,'active')", [org, userId, role]);
    return { sub, userId };
  };
  admin = await person(w.orgA, "ADMIN_A", "organization_admin");
  const ownerB = await person(w.orgB, "OWNER_B", "organization_owner");
  const office = async (a: Actor, org: string, name: string) => (await call(a, "select ogevia_api.create_office($1,$2,null) as id", [org, name]))[0].id as string;
  north = await office(w.ownerA, w.orgA, "North"); south = await office(w.ownerA, w.orgA, "South"); officeB = await office(ownerB, w.orgB, "Other agency office");
  const fx = await freshClient(db, w, w.caregiverA1, 600000, w.orgA, { before: 5, after: 300 });
  service = fx.service; cN = fx.client;
  const another = async () => {
    const c = (await q("insert into ogevia.clients (organization_id) values ($1) returning id", [w.orgA]))[0].id as string;
    await q(`insert into ogevia.client_authorizations (organization_id, client_id, service_id, payer, monthly_authorized_minutes, period_start, period_end)
             values ($1,$2,$3,'SYNTHETIC-PAYER',600000, $4::date - 40, $4::date + 300)`, [w.orgA, c, service, today]);
    return c;
  };
  cS = await another(); cNone = await another();
  const cpr = (await call(w.managerA, "select ogevia_api.create_document_type($1,'CPR card',true,null) as id", [w.orgA]))[0].id as string;
  const tb = (await call(w.managerA, "select ogevia_api.create_document_type($1,'TB result',true,null) as id", [w.orgA]))[0].id as string;
  for (const [type, key] of [[cpr, "cpr"], [tb, "tb"]]) {
    await call(w.ownerA, "select ogevia_api.set_document_work_requirement($1,$2,$3,'Agency policy')", [w.orgA, key, type]);
    await call(w.ownerA, "select ogevia_api.set_requirement_policy($1,$2,'document_expiry',null,'Per agency policy')", [w.orgA, key]);
  }
  cg = { n: await eligible("North", { cpr, tb }), s: await eligible("South", { cpr, tb }), none: await eligible("Nowhere", { cpr, tb }) };
  await offices("client", cN, north); await offices("client", cS, south);
  await offices("caregiver", cg.n, north); await offices("caregiver", cg.s, south);
  legacyShift = await shift(cN, cg.s);   // made while limits are off: allowed, and must stay
  await grant(w.managerA, north, "edit");
}, 240_000);
afterAll(async () => db?.drop());

describe("limits off: nothing changes", () => {
  it("a caregiver from another office can still be assigned, and staff alerts are not filtered", async () => {
    await shift(cS, cg.n);
    expect((await q("select ogevia.office_notice_recipients($1,'client',$2,array[$3::uuid]) as r", [w.orgA, cS, w.managerA.userId]))[0].r).toBe(w.managerA.userId);
  });
});

describe("office eligibility with limits on", () => {
  beforeAll(async () => { await enforce(true); });
  it("manual: a new shift or an assignment onto an open shift is refused for a caregiver of another office, and nothing is written", async () => {
    const before = (await q("select count(*)::int n from ogevia.shifts"))[0].n;
    await refused(shift(cN, cg.s, undefined, w.ownerA), NOT_ASSIGNED);
    expect((await q("select count(*)::int n from ogevia.shifts"))[0].n).toBe(before);
    const open = await shift(cN, null);
    await refused(call(w.ownerA, "select ogevia_api.assign_shift_caregiver($1,$2,$3,null,null)", [w.orgA, open, cg.s]), NOT_ASSIGNED);
    await call(w.ownerA, "select ogevia_api.assign_shift_caregiver($1,$2,$3,null,null)", [w.orgA, open, cg.n]);
  });
  it("replacement: the caregiver on a shift cannot be swapped for one of another office", async () => {
    const s = await shift(cN, cg.n);
    await refused(call(w.ownerA, "select ogevia_api.assign_shift_caregiver($1,$2,$3,'Synthetic replacement',null)", [w.orgA, s, cg.s]), NOT_ASSIGNED);
    expect((await q("select caregiver_record_id from ogevia.shifts where id = $1", [s]))[0].caregiver_record_id).toBe(cg.n);
  });
  it("series and standing assignments are refused the same way", async () => {
    const series = async (mode: "refuse" | "save_valid") => call(w.ownerA, "select * from ogevia_api.create_shift_series($1,$2,$3,$4,array[0,1,2,3,4,5,6]::smallint[],'13:00','14:00',$5::date,$6::date,$7)", [w.orgA, cN, service, cg.s, await day(60), await day(66), mode]);
    const count = async () => (await q("select count(*)::int n from ogevia.shifts where client_id = $1 and caregiver_record_id = $2", [cN, cg.s]))[0].n as number;
    const before = await count();
    for (const mode of ["refuse", "save_valid"] as const) {
      const outcome = await series(mode).then((r) => JSON.stringify(r), (e: any) => `${e.code}:${e.detail}:${e.message}`);
      expect(outcome).toMatch(/office_caregiver_not_assigned|not assigned to the client's office/);
      expect(await count()).toBe(before);
    }
    await refused(standing(cg.s, cN), NOT_ASSIGNED);
    await standing(cg.n, cN);
  });
  it("pickup: asking for another office's shift is refused, and so is confirming a request made before the offices changed", async () => {
    const open = await shift(cN, null);
    await refused(q("insert into ogevia.shift_pickup_requests (organization_id, shift_id, caregiver_record_id, requested_by) values ($1,$2,$3,$4)", [w.orgA, open, cg.s, w.ownerA.userId]), NOT_ASSIGNED);
    await offices("caregiver", cg.s, south, [north]);
    await standing(cg.s, cN);   // pickup needs a standing assignment to the client
    const request = (await q("insert into ogevia.shift_pickup_requests (organization_id, shift_id, caregiver_record_id, requested_by) values ($1,$2,$3,$4) returning id", [w.orgA, open, cg.s, w.ownerA.userId]))[0].id;
    await offices("caregiver", cg.s, south);
    await refused(call(w.ownerA, "select ogevia_api.confirm_shift_pickup($1,$2,null)", [w.orgA, request]), NOT_ASSIGNED);
    expect((await q("select caregiver_record_id from ogevia.shifts where id = $1", [open]))[0].caregiver_record_id).toBeNull();
  });
  it("service not offered at the client's office is refused; offered there it is allowed", async () => {
    await offer([south]);
    await refused(shift(cN, cg.n), NOT_OFFERED);
    await shift(cS, cg.s);
    await offer([]);
    await shift(cN, cg.n);
  });
  it("a client or a caregiver with no office is not blocked, and travel radius and counties never block", async () => {
    await shift(cNone, cg.s);
    await shift(cN, cg.none);
    await call(w.ownerA, "select ogevia_api.set_caregiver_travel_preference($1,$2,0,'preferred_counties')", [w.orgA, cg.n]);
    await call(w.ownerA, "select ogevia_api.set_office_settings($1,0,null,false)", [w.orgA]);
    await shift(cN, cg.n);
  });
  it("existing assignments stay, keep their time changes, and are listed by the read-only query", async () => {
    await call(w.ownerA, "select * from ogevia_api.reschedule_shift($1,$2,$3::date,'15:00','16:00','Synthetic reason',null)", [w.orgA, legacyShift, await day(40)]);
    expect((await q("select status::text, caregiver_record_id from ogevia.shifts where id = $1", [legacyShift]))[0]).toEqual({ status: "scheduled", caregiver_record_id: cg.s });
    const sql = readFileSync(VIOLATIONS, "utf8").replaceAll(":'org_id'", `'${w.orgA}'`).replace(/^--.*$/gm, "");
    const c = await db.admin.connect();
    try {
      await c.query("begin transaction read only");
      const rows = (await c.query(sql)).rows;
      expect(rows.find((r: any) => r.id === legacyShift)).toMatchObject({ kind: "shift", problem: NOT_ASSIGNED });
      expect(rows.every((r: any) => r.problem === NOT_ASSIGNED || r.problem === NOT_OFFERED)).toBe(true);
    } finally { await c.query("rollback"); c.release(); }
  });
  it("another agency is not affected by this agency's switch", async () => {
    await q("select ogevia.assert_office_eligible($1,$2,$3,$4)", [w.orgB, (await q("select id from ogevia.caregiver_records where organization_id = $1", [w.orgB]))[0].id, w.clientB1, w.serviceB]);
  });
});

describe("care request: assigning an accepted offer", () => {
  it("is refused for a caregiver outside the client's office, and staff alerts go only to people who may view the client", async () => {
    const fx = { client: cS };
    const token = randomBytes(32).toString("hex"); const offerToken = randomBytes(32).toString("hex");
    const hash = (v: string) => createHash("sha256").update(v, "hex").digest("hex");
    await call(w.ownerA, "select ogevia_api.create_client_care_portal($1,$2,$3,null)", [w.orgA, fx.client, hash(token)]);
    const slot = (await q("select (date_trunc('day', now()) + interval '30 days 17 hours')::text s, (date_trunc('day', now()) + interval '30 days 21 hours')::text e"))[0];
    const request = await asPublic(async (c) => (await c.query("select * from ogevia_api.public_create_care_request($1,$2,$3,$4,'Synthetic',$5)", [hash(token), service, slot.s, slot.e, randomUUID()])).rows[0].request_id as string);
    // managerA holds North only; the client is South's: the Owner is told instead of nobody or an outsider
    const told = (await q("select recipient_user_id from ogevia.care_notifications where care_request_id = $1 and recipient_type = 'staff'", [request])).map((r) => r.recipient_user_id);
    expect(told).toContain(w.ownerA.userId);
    expect(told).not.toContain(w.managerA.userId);
    await offices("caregiver", cg.n, north, [south]);
    const offerId = (await call(w.ownerA, "select ogevia_api.send_care_offer($1,$2,$3,$4) id", [w.orgA, request, cg.n, hash(offerToken)]))[0].id;
    await asPublic((c) => c.query("select ogevia_api.public_respond_care_offer($1,true,null)", [hash(offerToken)]));
    await offices("caregiver", cg.n, north);
    await refused(call(w.ownerA, "select ogevia_api.assign_care_request($1,$2,$3)", [w.orgA, request, offerId]), NOT_ASSIGNED);
    expect((await q("select assigned_shift_id from ogevia.care_requests where id = $1", [request]))[0].assigned_shift_id).toBeNull();
  });
  it("when none of the intended staff may view the client, the Owner and Administrators are told", async () => {
    const request = (await q("select id from ogevia.care_requests where client_id = $1 limit 1", [cS]))[0].id;
    await q("insert into ogevia.care_notifications (organization_id, care_request_id, recipient_type, recipient_user_id, event_key) values ($1,$2,'staff',$3,'synthetic_event')", [w.orgA, request, w.managerA.userId]);
    const told = (await q("select recipient_user_id from ogevia.care_notifications where event_key = 'synthetic_event'")).map((r) => r.recipient_user_id);
    expect(told).toEqual([w.ownerA.userId]);   // the Administrator has no office, so is not told either
    await grant(admin, south, "view");
    await q("insert into ogevia.care_notifications (organization_id, care_request_id, recipient_type, recipient_user_id, event_key) values ($1,$2,'staff',$3,'synthetic_event_2')", [w.orgA, request, w.managerA.userId]);
    expect((await q("select recipient_user_id from ogevia.care_notifications where event_key = 'synthetic_event_2'")).map((r) => r.recipient_user_id).sort()).toEqual(sorted(w.ownerA.userId, admin.userId));
    await grant(admin, south, "none");
  });
});

describe("other staff alerts", () => {
  const told = async (where: string, p: unknown[]) => (await q(`select recipient_user_id from ogevia.user_notifications where ${where}`, p)).map((r) => r.recipient_user_id as string);
  it("call-out alerts (and their email) reach only staff who may view the client's office", async () => {
    for (const [client, sees] of [[cS, false], [cN, true]] as const) {
      const s = await shift(client, null);
      await q("select ogevia.cover_tell_office($1, x, 'callout') from ogevia.shifts x where x.id = $2", [w.orgA, s]);
      const who = await told("shift_id = $1 and category = 'cover_office'", [s]);
      expect(who).toContain(w.ownerA.userId);
      expect(who.includes(w.managerA.userId)).toBe(sees);
      expect(who).not.toContain(w.schedulerA.userId);   // no office at all
    }
  });
  it("availability requests to review follow the caregiver's office", async () => {
    const before = await told("category = 'availability_request'", []);
    expect(before).toEqual([]);
    await q(`insert into ogevia.availability_requests (organization_id, caregiver_record_id, kind, effective_from, source, status, requested_by, reason, windows, base_version)
             values ($1,$2,'weekly',$3::date,'caregiver','pending',$4,'Synthetic reason','[]',0)`, [w.orgA, cg.s, today, w.caregiverA2.userId]);
    const who = await told("category = 'availability_request'", []);
    expect(who).toContain(w.ownerA.userId);
    expect(who).not.toContain(w.managerA.userId);
  });
  it("an overlapping-care alert about no particular client is sent as before", async () => {
    await q("select ogevia.cc_notify($1,'cc-window-synthetic','Synthetic','Synthetic')", [w.orgA]);
    expect((await told("dedupe_key = 'cc-window-synthetic'", [])).length).toBeGreaterThan(0);
  });
  it("the daily coverage email holds only the recipient's offices, and one with nothing to show is replaced by the Owner's", async () => {
    const shiftN = await shift(cN, null); const shiftS = await shift(cS, null);
    const type = (await q("insert into ogevia.staff_types (organization_id, name) values ($1,'Synthetic office') returning id", [w.orgA]))[0].id;
    for (const [who, role] of [[w.ownerA, "owner"], [w.managerA, "manager"]] as const) {
      await q(`insert into ogevia.staff_profiles (organization_id, user_id, display_name, login_email, status, staff_type_id) values ($1,$2,'Synthetic',$3,'active',$4)
               on conflict do nothing`, [w.orgA, who.userId, `synthetic.${role}@example.test`, type]);
    }
    const report = async (date: number, rows: object[], recipients: Actor[]) => {
      const id = (await q("insert into ogevia.coverage_exception_reports (organization_id, report_date, blocking_count, warning_count, shifts_affected, rows) values ($1,$2::date,$3,0,$3,$4) returning id", [w.orgA, await day(date), rows.length, JSON.stringify(rows)]))[0].id;
      for (const r of recipients) await q("insert into ogevia.coverage_report_deliveries (organization_id, report_id, recipient_user_id) values ($1,$2,$3)", [w.orgA, id, r.userId]);
      return id;
    };
    const claim = async () => asPublic(async (c) => (await c.query("select * from ogevia_api.system_coverage_digest_claim(25)")).rows);
    const line = (id: string) => ({ shiftId: id, severity: "blocking", code: "synthetic" });
    await report(0, [line(shiftN), line(shiftS)], [w.ownerA, w.managerA]);
    const sent = await claim();
    const to = (email: string) => sent.find((r: any) => r.to_email === email)!;
    expect(to("synthetic.owner@example.test").rows).toHaveLength(2);
    expect(to("synthetic.manager@example.test").rows.map((r: any) => r.shiftId)).toEqual([shiftN]);
    expect(to("synthetic.manager@example.test")).toMatchObject({ blocking_count: 1, shifts_affected: 1 });
    const only = await report(1, [line(shiftS)], [w.managerA]);
    expect(await claim()).toEqual([]);
    expect((await claim()).map((r: any) => r.to_email)).toEqual(["synthetic.owner@example.test"]);
    expect((await q("select status, last_error_code from ogevia.coverage_report_deliveries where report_id = $1 and recipient_user_id = $2", [only, w.managerA.userId]))[0]).toEqual({ status: "skipped", last_error_code: "no_office_rows" });
  });
});

describe("the gate for reopened actions", () => {
  let asg: { n: string; s: string };
  beforeAll(async () => {
    await offices("caregiver", cg.n, north);
    const make = async (client: string, caregiver: string) => (await q("insert into ogevia.caregiver_assignments (organization_id, client_id, service_id, caregiver_record_id, effective_start, effective_end) values ($1,$2,$3,$4,$5::date - 10, $5::date - 5) returning id", [w.orgA, client, service, caregiver, today]))[0].id as string;
    asg = { n: await make(cN, cg.n), s: await make(cS, cg.s) };
  });
  it("own office passes, another office is 'not found', view-only cannot change, unknown ids are closed", async () => {
    const approval = async (rec: string) => (await q("select id from ogevia.caregiver_service_approvals where caregiver_record_id = $1 limit 1", [rec]))[0].id as string;
    const document = async (rec: string) => (await q("select id from ogevia.staff_documents where caregiver_record_id = $1 limit 1", [rec]))[0].id as string;
    const version = async (rec: string) => (await q("select v.id from ogevia.document_versions v join ogevia.staff_documents d on d.id = v.document_id where d.caregiver_record_id = $1 limit 1", [rec]))[0].id as string;
    for (const [kind, own, other] of [["assignment", asg.n, asg.s], ["service_approval", await approval(cg.n), await approval(cg.s)], ["staff_document", await document(cg.n), await document(cg.s)], ["staff_document_version", await version(cg.n), await version(cg.s)]] as const) {
      await gate(w.managerA, kind, own);
      await expectPgError(gate(w.managerA, kind, other), "OGN04");
      await gate(w.ownerA, kind, other);
      await expectPgError(gate(w.managerA, kind, randomUUID()), "OGA03");
    }
    await grant(w.managerA, south, "view");
    await expectPgError(gate(w.managerA, "assignment", asg.s), "OGA03", /not change/);
    await grant(w.managerA, south, "none");
    for (const kind of ["client_document_version", "service_hold", "authorization_lineage", "billing_adjustment", "billing_approval", "review_decision", "confirmation_request", "late_confirmation"]) {
      await expectPgError(gate(w.managerA, kind, randomUUID()), "OGA03");
      await gate(w.ownerA, kind, randomUUID());
    }
    const lineage = (await q("select lineage_id from ogevia.client_authorizations where client_id = $1", [cS]))[0].lineage_id;
    await expectPgError(gate(w.managerA, "authorization_lineage", lineage), "OGN04");
  });
  it("the gate adds no permission, and another agency's record is left to the action to refuse", async () => {
    await expectPgError(call(w.schedulerA, "select ogevia_api.office_target_gate('assignment',$1)", [asg.n]), "OGN04");
    await grant(w.schedulerA, north, "edit");
    await gate(w.schedulerA, "assignment", asg.n);
    await expectPgError(call(w.schedulerA, "select ogevia_api.end_assignment($1,$2,null,'Synthetic reason',null)", [w.orgA, asg.n]), "OGA03");
    await grant(w.schedulerA, north, "none");
    await gate(w.managerB, "assignment", asg.n);
    await expectPgError(call(w.managerB, "select ogevia_api.end_assignment($1,$2,null,'Synthetic reason',null)", [w.orgA, asg.n]), "OGN04");
  });
});

describe("rollback", () => {
  it("removes the rule and the gate, restores the wrapped function, and applies again", async () => {
    await runSql(readFileSync(DOWN, "utf8"));
    await shift(cN, cg.s);
    expect((await q("select to_regprocedure('ogevia_api.office_target_gate(text,uuid)') as f"))[0].f).toBeNull();
    expect((await q("select count(*)::int n from pg_proc where proname in ('unscoped_system_coverage_digest_claim')"))[0].n).toBe(0);
    await asPublic((c) => c.query("select * from ogevia_api.system_coverage_digest_claim(1)"));
    await runSql(readFileSync(UP, "utf8"));
    await refused(shift(cN, cg.s), NOT_ASSIGNED);
  });
});

// G1: the before-and-after list the Owner reads before turning limits on.
describe("who gains or loses sight of each office", () => {
  it("the Owner keeps every office; a person keeps only the offices granted", async () => {
    const sql = readFileSync(new URL("../../../../docs/releases/2027-01-cleanup/step1/G1-gain-loss.sql", import.meta.url), "utf8").replaceAll(":'org_id'", `'${w.orgA}'`);
    const rows = await q(sql);
    const name = async (a: Actor) => (await q("select display_name from ogevia.app_users where id = $1", [a.userId]))[0].display_name as string;
    const of = async (a: Actor) => { const n = await name(a); return Object.fromEntries(rows.filter((r) => r.person === n).map((r) => [r.office, r.with_limits_on])); };
    expect(await of(w.ownerA)).toEqual({ North: "sees and edits", South: "sees and edits" });
    expect(await of(w.managerA)).toEqual({ North: "sees and edits", South: "LOSES" });
    expect(await of(w.caregiverA1)).toEqual({});
  });
});

// I5: one caregiver record, two offices, two services. Nothing is split into a second profile and the hours add up.
describe("one caregiver across two offices and two services", () => {
  it("keeps one profile; scheduled and worked hours add up across both", async () => {
    await enforce(false);
    const cpr = (await q("select id from ogevia.document_types where organization_id = $1 and name = 'CPR card'", [w.orgA]))[0].id as string;
    const tb = (await q("select id from ogevia.document_types where organization_id = $1 and name = 'TB result'", [w.orgA]))[0].id as string;
    const both = await eligible("Both", { cpr, tb });
    await offices("caregiver", both, north, [south]);
    const second = (await q("insert into ogevia.services (organization_id, code, name) values ($1,'PAS','Synthetic Personal Care') returning id", [w.orgA]))[0].id as string;
    await q(`insert into ogevia.client_authorizations (organization_id, client_id, service_id, payer, monthly_authorized_minutes, period_start, period_end)
             values ($1,$2,$3,'SYNTHETIC-PAYER',600000, $4::date - 40, $4::date + 300)`, [w.orgA, cS, second, today]);
    await call(w.ownerA, "select ogevia_api.approve_caregiver_service($1,$2,$3,$4::date,null,'Synthetic approval')", [w.orgA, both, second, today]);

    const on = await day(40);
    await call(w.ownerA, "select * from ogevia_api.create_shift($1,$2,$3,$4::date,'09:00','11:00',$5,null)", [w.orgA, cN, service, on, both]);
    await call(w.ownerA, "select * from ogevia_api.create_shift($1,$2,$3,$4::date,'13:00','16:00',$5,null)", [w.orgA, cS, second, on, both]);
    const load = await call<any>(w.ownerA, "select * from ogevia_api.list_caregiver_load($1,$2::date,$2::date)", [w.orgA, on]);
    const mine = load.filter((r) => r.caregiver_record_id === both);
    expect(mine).toHaveLength(1);
    expect(Number(mine[0].scheduled_minutes)).toBe(300);

    const signIn = (await q("select u.id, u.cognito_sub from ogevia.app_users u join ogevia.caregiver_records r on r.linked_user_id = u.id where r.id = $1", [both]))[0];
    const actor = { userId: signIn.id as string, sub: signIn.cognito_sub as string };
    for (const [client, svc, minutes] of [[cN, service, 60], [cS, second, 90]] as const) {
      await call(w.ownerA, "select * from ogevia_api.create_assignment($1,$2,$3,$4,$5::date,null,null)", [w.orgA, both, client, svc, today]);
      await endedVisit(db, actor, w, minutes, w.orgA, client, svc, "Synthetic unscheduled visit");
    }
    const worked = await q("select service_id, sum(worked_minutes)::int as minutes from ogevia.service_visits where organization_id = $1 and caregiver_record_id = $2 group by service_id", [w.orgA, both]);
    expect(Object.fromEntries(worked.map((r) => [r.service_id, r.minutes]))).toEqual({ [service]: 60, [second]: 90 });
    expect((await q("select count(*)::int as n from ogevia.caregiver_records where organization_id = $1 and last_name = 'Both'", [w.orgA]))[0].n).toBe(1);
  });
});
