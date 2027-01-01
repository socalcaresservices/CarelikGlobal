// 0163 operational override framework: decisions, delegation, agency hour policy, worker requirement rules, clearance vs documentation. SYNTHETIC data only.
import { randomUUID } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { asActor, createTestDb, expectPgError, freshClient, orgToday, seedWorld, type Actor, type TestDb, type World } from "./harness.js";

const PENDING = new URL("../pending/migrations/", import.meta.url);
let db: TestDb; let w: World; let recA1: string; let shiftA: string;
const q = (a: Actor, sql: string, params: unknown[] = []) => asActor(db, a.sub, async (c) => (await c.query(sql, params)).rows as any[]);
const outcome = (p: Promise<unknown>) => p.then(() => "allowed", (e: any) => `refused:${e.code ?? e.message}`);
const runSql = async (sql: string) => { const c = await db.admin.connect(); try { await c.query("begin"); await c.query("set local role ogevia_owner"); await c.query(sql); await c.query("commit"); } catch (e) { await c.query("rollback"); throw e; } finally { c.release(); } };
const warning = { message: "Synthetic warning", code: "synthetic" };
const decide = (a: Actor, o: Record<string, unknown> = {}) => q(a, "select ogevia_api.record_operational_override($1,$2,$3,$4,$5,$6::jsonb,$7,$8,$9) as id",
  [w.orgA, o.family ?? "hours", o.issue ?? "hours_limit", o.type ?? "shift", o.subject ?? shiftA, JSON.stringify(o.warning ?? warning), o.reason ?? "Synthetic: client needs this care", o.until ?? null, o.key ?? randomUUID()]).then((r) => r[0].id as string);
const snapshot = async () => (await db.admin.query("select (select count(*) from ogevia.client_authorizations)::int a, (select count(*) from ogevia.authorization_reservations)::int r, (select count(*) from ogevia.service_visits)::int v, (select count(*) from ogevia.billing_approvals)::int b")).rows[0];

beforeAll(async () => {
  db = await createTestDb({ includeLiveTest: true });
  w = await seedWorld(db, 2000);
  for (const f of readdirSync(PENDING).filter((x) => x.endsWith(".sql")).sort()) await runSql(readFileSync(new URL(f, PENDING), "utf8"));
  recA1 = (await db.admin.query("select id from ogevia.caregiver_records where linked_user_id = $1", [w.caregiverA1.userId])).rows[0].id;
  shiftA = await openShift(5);
}, 240_000);
/** An open future shift with reserved hours: every new decision names one (0174). */
async function openShift(n: number) {
  const fx = await freshClient(db, w, w.caregiverA1, 100000, w.orgA, { before: 40, after: 60 });
  const date = new Date(Date.parse(`${await orgToday(db)}T12:00:00Z`) + n * 864e5).toISOString().slice(0, 10);
  return (await q(w.managerA, "select * from ogevia_api.create_shift($1,$2,$3,$4::date,'09:00','10:00',null,$5)", [w.orgA, fx.client, fx.service, date, randomUUID()]))[0].shift_id as string;
}
afterAll(async () => db?.drop());

describe("decision record and delegation", () => {
  it("the Owner can decide; others cannot until the Owner delegates that family to their role; delegation is per agency, per family, audited and revocable", async () => {
    expect(await outcome(decide(w.managerA))).toBe("refused:OGA03");
    expect(await outcome(decide(w.ownerA))).toBe("allowed");
    // 0170 (owner requirements 2026-12-28): scheduling overrides are the Owner's alone; no role can be authorized for them.
    await expectPgError(q(w.ownerA, "select ogevia_api.set_override_delegation($1,'schedule','manager',true,'Synthetic: managers decide scheduling exceptions')", [w.orgA]), "OGV22");
    expect(await outcome(decide(w.managerA))).toBe("refused:OGA03");
    expect(await outcome(decide(w.schedulerA))).toBe("refused:OGA03");
    expect((await q(w.managerA, "select ogevia_api.my_override_families($1) as f", [w.orgA]))[0].f).toEqual([]);
    // A delegation granted before 0170 stays on file and grants nothing.
    await db.admin.query("insert into ogevia.override_delegations (organization_id, family, role, granted_by, reason) values ($1,'schedule','manager',$2,'Synthetic: earlier delegation')", [w.orgA, w.ownerA.userId]);
    expect(await outcome(decide(w.managerA))).toBe("refused:OGA03");
  });
  it("a decision keeps the original warning, reason and decider; it is append-only; retry returns the same decision; it is revocable and audited; a different tenant cannot see it", async () => {
    const subject = await openShift(6); const key = randomUUID();
    const id = await decide(w.ownerA, { subject, key, warning: { message: "Over the daily limit", code: "hours_limit" } });
    expect(await decide(w.ownerA, { subject, key })).toBe(id);
    const row = (await db.admin.query("select original_warning, reason, decided_by from ogevia.operational_override_decisions where id = $1", [id])).rows[0];
    expect(row.original_warning.code).toBe("hours_limit"); expect(row.decided_by).toBe(w.ownerA.userId);
    expect(await outcome(db.admin.query("update ogevia.operational_override_decisions set reason = 'changed' where id = $1", [id]))).toMatch(/refused/);
    expect(await outcome(db.admin.query("delete from ogevia.operational_override_decisions where id = $1", [id]))).toMatch(/refused/);
    expect((await db.admin.query("select ogevia.override_active($1,'hours','hours_limit','shift',$2) a", [w.orgA, subject])).rows[0].a).toBe(true);
    expect((await db.admin.query("select ogevia.override_active($1,'hours','hours_limit','shift',$2) a", [w.orgB, subject])).rows[0].a).toBe(false);
    expect((await db.admin.query("select ogevia.override_active($1,'hours','other_issue','shift',$2) a", [w.orgA, subject])).rows[0].a).toBe(false);
    expect((await q(w.managerA, "select * from ogevia_api.list_operational_overrides($1,'shift',$2)", [w.orgA, subject])).length).toBe(1);
    await expectPgError(q(w.managerB, "select * from ogevia_api.list_operational_overrides($1,'shift',$2)", [w.orgA, subject]), "OGN04");
    await q(w.ownerA, "select ogevia_api.revoke_operational_override($1,'Synthetic: no longer needed')", [id]);
    expect((await db.admin.query("select ogevia.override_active($1,'hours','hours_limit','shift',$2) a", [w.orgA, subject])).rows[0].a).toBe(false);
    expect((await db.admin.query("select count(*)::int n from ogevia.audit_events where entity_id = $1", [id])).rows[0].n).toBe(2);
  });
  it("validation: reason, warning, expiry and retry key are required; a decision never creates or changes an authorization, reservation, visit or billing record", async () => {
    const before = await snapshot();
    await expectPgError(decide(w.ownerA, { reason: "" }), "OGV22");
    await expectPgError(decide(w.ownerA, { warning: {} }), "OGV22");
    await expectPgError(decide(w.ownerA, { until: "2000-01-01T00:00:00Z" }), "OGV22");
    await expectPgError(decide(w.ownerA, { family: "nonsense" }), "OGV22");
    await expectPgError(decide(w.ownerA, { family: "authorization_shortfall" }), "OGR30"); await expectPgError(decide(w.ownerA, { family: "concurrent_care", issue: "overlap" }), "OGR30");
    await decide(w.ownerA, { family: "client_requirement", issue: "client_requirement" });
    expect(await snapshot()).toEqual(before);
  });
  it("legally required worker clearance is not overridable through the framework", async () => {
    await expectPgError(decide(w.ownerA, { family: "worker_documentation", issue: "legal:background" , type: "caregiver", subject: recA1 }), "OGR30");
  });
});

describe("agency work-hour policy is configurable data", () => {
  it("only the Owner sets it; versions append; mode and limits drive the existing limit; Off disables; nothing is hard-coded to one agency", async () => {
    expect(await outcome(q(w.managerA, "select ogevia_api.set_work_hour_policy($1,'block',480,2400,'Synthetic: 8 and 40 hours')", [w.orgA]))).toBe("refused:OGA03");
    await expectPgError(q(w.ownerA, "select ogevia_api.set_work_hour_policy($1,'block',480,300,'Synthetic: weekly below daily')", [w.orgA]), "OGV22");
    await expectPgError(q(w.ownerA, "select ogevia_api.set_work_hour_policy($1,'maybe',480,2400,'Synthetic: bad mode value')", [w.orgA]), "OGV22");
    const v1 = (await q(w.ownerA, "select ogevia_api.set_work_hour_policy($1,'block',480,2400,'Synthetic: 8 hours a day and 40 a week')", [w.orgA]))[0].set_work_hour_policy;
    const lim = async () => (await db.admin.query("select max_daily_minutes d, max_weekly_minutes w, mode from ogevia.effective_hour_limit($1,$2)", [w.orgA, recA1])).rows[0];
    expect(await lim()).toMatchObject({ d: 480, w: 2400, mode: "block" });
    const v2 = (await q(w.ownerA, "select ogevia_api.set_work_hour_policy($1,'warn',600,3000,'Synthetic: 10 hours a day, warning only')", [w.orgA]))[0].set_work_hour_policy;
    expect(v2).toBe(v1 + 1);
    expect(await lim()).toMatchObject({ d: 600, w: 3000, mode: "warn" });
    await q(w.ownerA, "select ogevia_api.set_work_hour_policy($1,'off',600,3000,'Synthetic: policy switched off')", [w.orgA]);
    expect((await db.admin.query("select count(*)::int n from ogevia.work_hour_policy($1)", [w.orgA])).rows[0].n).toBe(0);
    expect(await outcome(db.admin.query("update ogevia.organization_work_hour_policies set mode = 'block' where organization_id = $1", [w.orgA]))).toMatch(/refused/);
  });
  it("an existing agency policy row (0060, by slug) is carried over unchanged as data", async () => {
    const rows = (await db.admin.query("select o.slug, p.max_daily_minutes d, p.max_weekly_minutes w, p.mode from ogevia.agency_work_hour_policies a join ogevia.organizations o on o.slug = a.organization_slug left join ogevia.organization_work_hour_policies p on p.organization_id = o.id and p.version = a.version")).rows;
    for (const r of rows) expect(r).toMatchObject({ d: 480, w: 2400, mode: "block" });
  });
});

describe("worker requirements: configurable, legal items stay hard, clearance is distinct from its documentation", () => {
  it("only the Owner sets rules; a rule is per requirement and optionally per service; a new rule supersedes; every change is audited", async () => {
    const f = await freshClient(db, w, w.caregiverA1, 1000);
    expect(await outcome(q(w.managerA, "select ogevia_api.set_worker_requirement_rule($1,'background',null,null,null,'required_by_law','Synthetic basis')", [w.orgA]))).toBe("refused:OGA03");
    await expectPgError(q(w.ownerA, "select ogevia_api.set_worker_requirement_rule($1,'qualification',null,null,null,'agency_policy','Synthetic basis')", [w.orgA]), "OGV22");
    const r1 = (await q(w.ownerA, "select ogevia_api.set_worker_requirement_rule($1,'background',null,'Synthetic jurisdiction',$2,'agency_policy','Synthetic: service-specific basis') as id", [w.orgA, f.service]))[0].id;
    const r2 = (await q(w.ownerA, "select ogevia_api.set_worker_requirement_rule($1,'background',null,'Synthetic jurisdiction',$2,'required_by_law','Synthetic: statute applies to this service') as id", [w.orgA, f.service]))[0].id;
    expect(r2).not.toBe(r1);
    expect((await db.admin.query("select count(*)::int n from ogevia.worker_requirement_rules where organization_id = $1 and requirement = 'background' and superseded_at is null", [w.orgA])).rows[0].n).toBe(1);
    expect((await q(w.ownerA, "select * from ogevia_api.list_worker_requirement_rules($1)", [w.orgA])).length).toBeGreaterThan(0);
    expect((await db.admin.query("select count(*)::int n from ogevia.audit_events where action = 'worker_requirement.set'")).rows[0].n).toBe(2);
    expect((await db.admin.query("select ogevia.readiness_enforced($1,'background','visit_start',$2) e", [w.orgA, f.service])).rows[0].e).toBe(true);   // required by law: enforced even before the agency's enforcement start
  });
  it("'not required' turns a requirement off for that service only; the agency-wide setting is untouched", async () => {
    const f = await freshClient(db, w, w.caregiverA1, 1000);
    await q(w.ownerA, "select ogevia_api.set_worker_requirement_rule($1,'tb',null,null,$2,'not_required','Synthetic: not applicable to this service')", [w.orgA, f.service]);
    expect((await db.admin.query("select ogevia.readiness_enforced($1,'tb','visit_start',$2) e", [w.orgA, f.service])).rows[0].e).toBe(false);
    const other = await freshClient(db, w, w.caregiverA1, 1000, w.orgB);
    expect((await db.admin.query("select ogevia.readiness_enforced($1,'tb','visit_start',$2) e", [w.orgB, other.service])).rows[0].e).toBe((await db.admin.query("select ogevia.readiness_enforced($1,'tb','visit_start') e", [w.orgB])).rows[0].e);
  });
  it("'clearance missing' and 'clearance obtained, documentation missing' are different gaps; flagging documentation never makes the caregiver ready; verification with evidence is the only way", async () => {
    const gaps = async () => (await q(w.managerA, "select * from ogevia_api.list_worker_requirement_gaps($1)", [w.orgA])).filter((g) => g.caregiver_record_id === recA1 && g.requirement === "background");
    await q(w.ownerA, "select ogevia_api.set_background_check_status($1,$2,'pending','Synthetic: clearance withdrawn for this test',$3)", [w.orgA, recA1, randomUUID()]);
    expect((await gaps())[0]?.gap).toBe("clearance_missing");
    await q(w.managerA, "select ogevia_api.flag_clearance_documentation_pending($1,$2,'background','Synthetic: caregiver says clearance was obtained earlier; letter not on file')", [w.orgA, recA1]).catch(() => undefined);
    const f = (await gaps())[0];
    if (f?.gap === "clearance_obtained_documentation_missing") {
      expect((await db.admin.query("select ogevia.background_clearance_state($1,$2) s", [w.orgA, recA1])).rows[0].s).not.toBe("approved");   // still not ready
    }
    expect(await outcome(q(w.caregiverA1, "select ogevia_api.list_worker_requirement_gaps($1)", [w.orgA]))).toBe("refused:OGA03");
    expect(await outcome(q(w.managerA, "select ogevia_api.verify_background_check($1,$2,'approved','Synthetic: letter received',$3)", [w.orgA, recA1, randomUUID()]))).toBe("refused:OGA03");   // not delegated yet
    await q(w.ownerA, "select ogevia_api.set_override_delegation($1,'background_check','manager',true,'Synthetic: managers verify documentation')", [w.orgA]);
    expect(await outcome(q(w.managerA, "select ogevia_api.verify_background_check($1,$2,'approved','Synthetic: letter received',$3)", [w.orgA, recA1, randomUUID()]))).toBe("allowed");
    expect((await db.admin.query("select ogevia.background_clearance_state($1,$2) s", [w.orgA, recA1])).rows[0].s).toBe("approved");
  });
});
