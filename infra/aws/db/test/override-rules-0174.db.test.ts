// 0174: what a decision may still cover (one named shift, operational only), CPR/TB on standing assignments, authorized hours on every path (E7). SYNTHETIC data only.
import { randomUUID } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { approveForService, asActor, createTestDb, expectPgError, freshClient, orgToday, seedWorld, type Actor, type TestDb, type World } from "./harness.js";

const PENDING = new URL("../pending/migrations/", import.meta.url);
let db: TestDb; let w: World; let today: string; let recA1: string; let recA2: string;
const q = (a: Actor, sql: string, params: unknown[] = []) => asActor(db, a.sub, async (c) => (await c.query(sql, params)).rows as any[]);
const sql = async (text: string, params: unknown[] = []) => (await db.admin.query(text, params)).rows as any[];
const runSql = async (text: string) => { const c = await db.admin.connect(); try { await c.query("begin"); await c.query("set local role ogevia_owner"); await c.query(text); await c.query("commit"); } catch (e) { await c.query("rollback"); throw e; } finally { c.release(); } };
const outcome = (p: Promise<unknown>) => p.then(() => "allowed", (e: any) => `refused:${e.code ?? e.message}`);
const day = (n: number) => new Date(Date.parse(`${today}T12:00:00Z`) + n * 864e5).toISOString().slice(0, 10);
const client = (minutes = 100000) => freshClient(db, w, w.caregiverA1, minutes, w.orgA, { before: 40, after: 60 });
const mk = (fx: { client: string; service: string }, n: number, s: string, e: string, cg: string | null = null) =>
  q(w.managerA, "select * from ogevia_api.create_shift($1,$2,$3,$4::date,$5::time,$6::time,$7,$8)", [w.orgA, fx.client, fx.service, day(n), s, e, cg, randomUUID()]).then((r) => r[0].shift_id as string);
const assign = (shift: string, cg: string) => q(w.managerA, "select ogevia_api.assign_shift_caregiver($1,$2,$3,'Synthetic',$4)", [w.orgA, shift, cg, randomUUID()]);
const decide = (family: string, issue: string, type: string, subject: string, a: Actor = w.ownerA) =>
  q(a, "select ogevia_api.record_operational_override($1,$2,$3,$4,$5,'{\"message\":\"Synthetic\"}'::jsonb,'Synthetic: care must go ahead',null,$6) as id", [w.orgA, family, issue, type, subject, randomUUID()]).then((r) => r[0].id as string);
const earlier = (family: string, issue: string, type: string, subject: string) => sql(
  "insert into ogevia.operational_override_decisions (organization_id, family, issue_key, subject_type, subject_id, original_warning, reason, decided_by, idempotency_key) values ($1,$2,$3,$4,$5,'{\"message\":\"Synthetic\"}','Synthetic: earlier decision',$6,$7)",
  [w.orgA, family, issue, type, subject, w.ownerA.userId, randomUUID()]);
const active = async (family: string, issue: string, type: string, subject: string) => (await sql("select ogevia.override_active($1,$2,$3,$4,$5) a", [w.orgA, family, issue, type, subject]))[0].a as boolean;

beforeAll(async () => {
  db = await createTestDb({ includeLiveTest: true });
  w = await seedWorld(db, 2000);
  await approveForService(db, w, w.caregiverA1, w.serviceA);
  await approveForService(db, w, w.caregiverA2, w.serviceA);
  for (const f of readdirSync(PENDING).filter((x) => x.endsWith(".sql")).sort()) await runSql(readFileSync(new URL(f, PENDING), "utf8"));
  today = await orgToday(db);
  const rec = async (a: Actor) => (await sql("select id from ogevia.caregiver_records where linked_user_id = $1", [a.userId]))[0].id as string;
  recA1 = await rec(w.caregiverA1); recA2 = await rec(w.caregiverA2);
}, 240_000);
afterAll(async () => db?.drop());

describe("never overridable", () => {
  it("authorization, concurrent care, double-booking and documentation decisions are refused; earlier ones are inactive and can still be ended", async () => {
    const shift = await mk(await client(), 3, "09:00", "10:00");
    const cases: [string, string][] = [["authorization_shortfall", "shortfall"], ["authorization_shortfall", "no_authorization"], ["concurrent_care", "service_not_enabled"], ["schedule", "caregiver_overlap"], ["hours", "caregiver_overlap"], ["worker_documentation", "background"]];
    for (const [family, issue] of cases) {
      await expectPgError(decide(family, issue, "shift", shift), "OGR30");
      const subject = randomUUID(); await earlier(family, issue, "client_service", subject);
      expect(await active(family, issue, "client_service", subject)).toBe(false);
      const [row] = await q(w.ownerA, "select id from ogevia_api.list_operational_overrides($1,'client_service',$2)", [w.orgA, subject]);
      await q(w.ownerA, "select ogevia_api.revoke_operational_override($1,'Synthetic: ended')", [row.id]);
    }
    await expectPgError(decide("schedule", "client_hold", "shift", shift), "OGV22");
  });
});

describe("one named shift", () => {
  it("needs an existing future shift of this agency, and the Owner", async () => {
    const shift = await mk(await client(), 4, "09:00", "10:00");
    await expectPgError(decide("hours", "hours_limit", "caregiver", recA1), "OGV22");
    await expectPgError(decide("client_requirement", "client_requirement", "client_service", randomUUID()), "OGV22");
    await expectPgError(decide("hours", "hours_limit", "shift", randomUUID()), "OGN04");
    await expectPgError(decide("hours", "hours_limit", "shift", shift, w.managerA), "OGA03");
    const id = await decide("hours", "hours_limit", "shift", shift);
    const [row] = await sql("select d.effective_until = s.ends_at as ends_with_shift, d.original_warning -> 'shift' ->> 'clientId' = s.client_id::text as named from ogevia.operational_override_decisions d join ogevia.shifts s on s.id = d.subject_id where d.id = $1", [id]);
    expect(row).toEqual({ ends_with_shift: true, named: true });
    expect(await outcome(sql("update ogevia.operational_override_decisions set reason = 'changed' where id = $1", [id]))).toMatch(/refused/);
    expect((await sql("select count(*)::int n from ogevia.audit_events where entity_id = $1", [id]))[0].n).toBe(1);
  });
  it("client requirement: covers the named shift only, not another, not a standing assignment", async () => {
    const fx = await client();
    const a = await mk(fx, 6, "09:00", "10:00"); const b = await mk(fx, 7, "09:00", "10:00");
    const tag = (await q(w.ownerA, "select ogevia_api.create_experience_tag($1,'Synthetic experience') id", [w.orgA]))[0].id;
    await q(w.managerA, "select ogevia_api.set_client_experience_requirements($1,$2,$3::jsonb,'Synthetic need')", [w.orgA, fx.client, JSON.stringify([{ tagId: tag, mandatory: true }])]);
    expect((await sql("select count(*)::int n from ogevia.client_requirement_issues($1,$2,$3)", [w.orgA, fx.client, recA2]))[0].n).toBeGreaterThan(0);
    expect(await outcome(assign(a, recA2))).toBe("refused:OGR30");
    await decide("client_requirement", "client_requirement", "shift", a);
    expect(await outcome(assign(b, recA2))).toBe("refused:OGR30");
    expect(await outcome(assign(a, recA2))).toBe("allowed");
    expect(await outcome(q(w.managerA, "select * from ogevia_api.create_assignment($1,$2,$3,$4,$5::date,null,null)", [w.orgA, recA2, fx.client, fx.service, today]))).toBe("refused:OGR30");
  });
});

describe("authorized hours on every path (E7), even with earlier authorization decisions", () => {
  it("manual, reassignment and recurring are refused past the authorization or without one; existing shifts stay", async () => {
    const fx = await client(60);
    const unreserved = await mk(fx, 9, "09:00", "10:00");
    await sql("update ogevia.authorization_reservations set released_at = now(), release_reason = 'synthetic' where shift_id = $1", [unreserved]);
    await earlier("authorization_shortfall", "shortfall", "client_service", fx.client);
    await earlier("authorization_shortfall", "no_authorization", "client_service", fx.client);
    await expectPgError(assign(unreserved, recA1), "OGC09", /no authorization reserved/i);
    await expectPgError(mk(fx, 10, "09:00", "11:00"), "OGC09");
    const series = await q(w.managerA, "select * from ogevia_api.create_shift_series($1,$2,$3,null,'{0,1,2,3,4,5,6}'::smallint[],'09:00'::time,'11:00'::time,$4::date,$5::date,'refuse',$6,null)", [w.orgA, fx.client, fx.service, day(12), day(14), randomUUID()]).then(() => "allowed", (e: any) => `${e.code} ${e.message}`);
    expect(series).toMatch(/^OGC09 .*(exceeds authorization|no authorization)/);
    expect((await sql("select status from ogevia.shifts where id = $1", [unreserved]))[0].status).toBe("scheduled");
  });
});

describe("standing assignments need verified CPR/TB with the switch off (D2)", () => {
  const assignTo = (rec: string, fx: { client: string; service: string }) => q(w.managerA, "select * from ogevia_api.create_assignment($1,$2,$3,$4,$5::date,null,null)", [w.orgA, rec, fx.client, fx.service, today]);
  it("active and planned are both refused; nothing existing changes", async () => {
    const fx = await client();
    await approveForService(db, w, w.caregiverA1, fx.service);
    const planned = (await q(w.managerA, "select * from ogevia_api.create_caregiver($1,'Synthetic','Planned',null,'onboarding',null)", [w.orgA]))[0].caregiver_record_id as string;
    await q(w.ownerA, "select ogevia_api.approve_caregiver_service($1,$2,$3,$4::date,null,'Synthetic approval')", [w.orgA, planned, fx.service, today]);
    const before = (await sql("select count(*)::int n from ogevia.caregiver_assignments where is_active"))[0].n;
    expect((await sql("select ogevia.readiness_enforced($1,'cpr','assignment') as on", [w.orgA]))[0].on).toBe(false);
    for (const name of ["CPR card", "TB result"]) {
      const type = (await q(w.managerA, "select ogevia_api.create_document_type($1,$2,true,null) as id", [w.orgA, name]))[0].id;
      const req = name.startsWith("CPR") ? "cpr" : "tb";
      await q(w.ownerA, "select ogevia_api.set_document_work_requirement($1,$2,$3,'Agency policy')", [w.orgA, req, type]);
      await q(w.ownerA, "select ogevia_api.set_requirement_policy($1,$2,'document_expiry',null,'Per agency policy')", [w.orgA, req]);
    }
    await expectPgError(assignTo(recA1, fx), "OGR30", /CPR/);
    await expectPgError(assignTo(planned, fx), "OGR30", /CPR/);
    expect((await sql("select count(*)::int n from ogevia.caregiver_assignments where is_active"))[0].n).toBe(before);
  });
});

describe("rollback", () => {
  it("rolls back and re-applies", async () => {
    for (const f of ["0174_override_rules.down.sql"]) await runSql(readFileSync(new URL(`../pending/rollback/${f}`, import.meta.url), "utf8"));
    expect((await sql("select count(*)::int n from pg_proc where proname in ('never_overridable','shift_override_active')"))[0].n).toBe(0);
    await runSql(readFileSync(new URL("0174_override_rules.sql", PENDING), "utf8"));
    expect((await sql("select count(*)::int n from pg_proc where proname in ('never_overridable','shift_override_active')"))[0].n).toBe(2);
  });
});
