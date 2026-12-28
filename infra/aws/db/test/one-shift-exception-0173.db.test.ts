// 0173: the Owner's one-shift exception (E5, E6, D2). SYNTHETIC data only.
import { randomUUID } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { asActor, createTestDb, expectPgError, freshClient, orgToday, seedWorld, type Actor, type TestDb, type World } from "./harness.js";

const PENDING = new URL("../pending/migrations/", import.meta.url);
let db: TestDb; let w: World; let today: string; let fx: { client: string; service: string; auth: string }; let cpr: string; let tb: string;
const runSql = async (sql: string) => { const c = await db.admin.connect(); try { await c.query("begin"); await c.query("set local role ogevia_owner"); await c.query(sql); await c.query("commit"); } catch (e) { await c.query("rollback"); throw e; } finally { c.release(); } };
const call = <T = any>(a: Actor, sql: string, params: unknown[] = []) => asActor(db, a.sub, async (c) => (await c.query(sql, params)).rows as any[] as T[]);
const q = async (sql: string, p: unknown[] = []) => (await db.admin.query(sql, p)).rows as any[];
const add = async (n: number) => (await db.admin.query<{ d: string }>("select to_char($1::date + $2::int, 'YYYY-MM-DD') d", [today, n])).rows[0]!.d;
let seq = 0; let dayN = 3;
const create = async (last: string) => (await call(w.managerA, "select * from ogevia_api.create_caregiver($1,'Synthetic',$2,null,'onboarding',null)", [w.orgA, `${last} ${++seq}`]))[0].caregiver_record_id as string;
async function invited(rec: string) {
  const sub = randomUUID(); const email = `synthetic.${randomUUID().slice(0, 8)}@example.test`;
  await call(w.managerA, "select ogevia_api.begin_caregiver_invitation($1,$2,$3)", [w.orgA, rec, email]);
  await call(w.managerA, "select * from ogevia_api.complete_caregiver_invitation($1,$2,$3,$4,false)", [w.orgA, rec, email, sub]);
  await asActor(db, sub, (c) => c.query("select ogevia_api.note_my_sign_in()"));
}
/** Everything the hard rules need EXCEPT the work approval: background clear, training done, signed in, available every day. */
async function readyForApproval(last: string, hireDaysAgo = 5) {
  const rec = await create(last);
  await invited(rec);
  await call(w.ownerA, "select ogevia_api.verify_background_check($1,$2,'approved','Synthetic clearance on file',null)", [w.orgA, rec]);
  await call(w.managerA, "select ogevia_api.record_onboarding_item($1,$2,'training','complete',$3::date,null,null,null)", [w.orgA, rec, today]);
  await q("update ogevia.caregiver_records set hire_date = $2::date - $3::int where id = $1", [rec, today, hireDaysAgo]);
  for (const d of [0, 1, 2, 3, 4, 5, 6]) await q("insert into ogevia.caregiver_availability_windows(organization_id, caregiver_record_id, weekday, start_local, end_local) values ($1,$2,$3,'00:00','23:59')", [w.orgA, rec, d]);
  return rec;
}
const workApprove = (rec: string) => call(w.ownerA, "select ogevia_api.approve_caregiver_for_work($1,$2,$3)", [w.orgA, rec, randomUUID()]);
const schedule = async (rec: string, start = "09:00", end = "10:00", day?: string) => { const d = day ?? (await add(dayN++)); return call(w.managerA, "select * from ogevia_api.create_shift($1,$2,$3,$4::date,$5::time,$6::time,$7,null)", [w.orgA, fx.client, fx.service, d, start, end, rec]); };
const sha = "c".repeat(64);
async function documentFor(rec: string, type: string, verdict: "verified" | "rejected", issued: number, expires: number | null) {
  let doc = (await q("select id from ogevia.staff_documents where caregiver_record_id=$1 and document_type_id=$2 and closed_at is null", [rec, type]))[0]?.id as string | undefined;
  if (!doc) doc = (await call(w.managerA, "select ogevia_api.request_staff_document($1,$2,$3,null,null) as id", [w.orgA, rec, type]))[0].id;
  const version = randomUUID();
  const row = (await call(w.ownerA, "select * from ogevia_api.register_document_version($1,$2,$3,'v1','application/pdf',1234,$4,$5::date,$6::date,null)", [doc, version, `${w.orgA}/documents/${doc}/${version}`, sha, await add(issued), expires === null ? null : await add(expires)]))[0];
  await call(w.ownerA, "select ogevia_api.review_document_version($1,$2,$3,$4)", [row.document_version_id, verdict, verdict === "rejected" ? "Synthetic: not legible" : null, null]);
  return row.document_version_id as string;
}
const outcome = (p: Promise<unknown>) => p.then(() => "allowed", (e: any) => `refused:${e.code}`);
/** A caregiver with a clear background check and no CPR or TB document at all. Hired today, so the old 30-day grace would have let them work.
 *  Approved for the service (0170, E1), so these scenarios are decided by CPR, TB and the background check alone. */
const newHire = async (name: string) => {
  const rec = await readyForApproval(name, 0); await workApprove(rec);
  await call(w.ownerA, "select ogevia_api.approve_caregiver_service($1,$2,$3,$4::date,null,'Synthetic approval')", [w.orgA, rec, fx.service, today]);
  return rec;
};

beforeAll(async () => {
  db = await createTestDb({ includeLiveTest: true });
  w = await seedWorld(db, 1730);
  for (const f of readdirSync(PENDING).filter((x) => x.endsWith(".sql")).sort()) await runSql(readFileSync(new URL(f, PENDING), "utf8"));
  today = await orgToday(db);
  fx = await freshClient(db, w, w.caregiverA1, 100000, w.orgA, { before: 5, after: 300 });
  cpr = (await call(w.managerA, "select ogevia_api.create_document_type($1,'CPR card',true,null) as id", [w.orgA]))[0].id;
  tb = (await call(w.managerA, "select ogevia_api.create_document_type($1,'TB result',true,null) as id", [w.orgA]))[0].id;
  await call(w.ownerA, "select ogevia_api.set_document_work_requirement($1,'cpr',$2,'Agency policy')", [w.orgA, cpr]);
  await call(w.ownerA, "select ogevia_api.set_document_work_requirement($1,'tb',$2,'Agency policy')", [w.orgA, tb]);
  await call(w.ownerA, "select ogevia_api.set_requirement_policy($1,'cpr','document_expiry',null,'Per agency policy')", [w.orgA]);
  await call(w.ownerA, "select ogevia_api.set_requirement_policy($1,'tb','document_expiry',null,'Per agency policy')", [w.orgA]);
}, 240_000);
afterAll(async () => db?.drop());


/** An open shift (no caregiver) with reserved, authorized hours. */
const openShift = async (start = "09:00", end = "10:00", day?: string) => (await call(w.managerA, "select * from ogevia_api.create_shift($1,$2,$3,$4::date,$5::time,$6::time,null,null)", [w.orgA, fx.client, fx.service, day ?? (await add(dayN++)), start, end]))[0].shift_id as string;
const list = async (rec: string, a: Actor = w.ownerA) => (await call(a, "select ogevia_api.list_shift_exceptions($1,$2) as r", [w.orgA, rec]))[0].r;
const offered = async (rec: string, shift: string) => (await list(rec)).eligible.find((x: any) => x.shiftId === shift);
const covers = (x: any) => (x.covers as any[]).map((c) => `${c.check}:${c.code}`).sort();
const except = (rec: string, shift: string, expected: string[] | null, a: Actor = w.ownerA, org = w.orgA, reason = "Synthetic: only nurse available") =>
  call(a, "select ogevia_api.record_shift_exception($1,$2,$3,$4,$5,$6) as r", [org, rec, shift, reason, expected, randomUUID()]).then((r) => r[0].r.id as string);
const assign = (rec: string, shift: string, a: Actor = w.managerA) => call(a, "select ogevia_api.assign_shift_caregiver($1,$2,$3,'Synthetic',$4)", [w.orgA, shift, rec, randomUUID()]);
const EXPECTED = ["cpr:missing", "tb:missing"];
/** Blocked by CPR and TB only. */
const hire = (name: string) => newHire(name);
const lapsed = async (id: string) => (await q("select revoke_reason from ogevia.operational_override_decisions where id=$1", [id]))[0].revoke_reason as string | null;

describe("one shift, one caregiver, one reason", () => {
  it("opens exactly the chosen shift; the next one stays blocked; nothing else changes", async () => {
    const rec = await hire("Chosen"); const a = await openShift(); const b = await openShift();
    await expectPgError(assign(rec, a), "OGR30", /CPR/);
    const offer = await offered(rec, a);
    expect(covers(offer)).toEqual(EXPECTED);
    const before = await q("select (select count(*) from ogevia.authorization_reservations)::int res, (select count(*) from ogevia.caregiver_service_approvals)::int appr, (select count(*) from ogevia.document_versions)::int docs");
    const id = await except(rec, a, EXPECTED);
    expect(await outcome(assign(rec, b))).toBe("refused:OGR30");
    expect(await outcome(schedule(rec))).toBe("refused:OGR30");                  // a new shift never uses an exception
    expect(await outcome(assign(rec, a))).toBe("allowed");
    expect(await q("select (select count(*) from ogevia.authorization_reservations)::int res, (select count(*) from ogevia.caregiver_service_approvals)::int appr, (select count(*) from ogevia.document_versions)::int docs")).toEqual(before);
    const server = await q("select status, enforced from ogevia.readiness_checks($1,$2,null,now(),now()+interval '1 hour','shift') where check_name='cpr'", [w.orgA, rec]);
    expect(server).toEqual([{ status: "blocked", enforced: true }]);             // compliance status unchanged
    const [row] = await q("select * from ogevia.operational_override_decisions where id=$1", [id]);
    expect(row).toMatchObject({ subject_id: a, decided_by: w.ownerA.userId, reason: "Synthetic: only nurse available", revoked_at: null });
    expect(row.original_warning.covered.map((c: any) => `${c.check}:${c.code}`).sort()).toEqual(EXPECTED);
    expect((await q("select count(*)::int n from ogevia.audit_events where action='override.decided' and entity_id=$1", [id]))[0].n).toBe(1);
  });
  it("covers a missing service approval, without approving the service", async () => {
    const rec = await readyForApproval("Unapproved", 0); await workApprove(rec);
    await documentFor(rec, cpr, "verified", -1, 300); await documentFor(rec, tb, "verified", -1, 300);
    const a = await openShift();
    await expectPgError(assign(rec, a), "OGR30", /approv/i);
    expect(covers(await offered(rec, a))).toEqual(["service:service_not_approved"]);
    await except(rec, a, ["service:service_not_approved"]);
    expect(await outcome(assign(rec, a))).toBe("allowed");
    expect((await q("select count(*)::int n from ogevia.caregiver_service_approvals where caregiver_record_id=$1", [rec]))[0].n).toBe(0);
  });
  it("needs a reason, and refuses when what blocks differs from what the Owner saw", async () => {
    const rec = await hire("Reason"); const a = await openShift();
    expect(await outcome(except(rec, a, EXPECTED, w.ownerA, w.orgA, " no "))).toBe("refused:OGV22");
    expect(await outcome(except(rec, a, ["cpr:missing"]))).toBe("refused:OGC09");
    expect(await outcome(except(rec, a, null))).toBe("refused:OGC09");
    await except(rec, a, EXPECTED);
    expect(await outcome(except(rec, a, EXPECTED))).toBe("refused:OGC09");        // one open exception per shift
  });
});

describe("who", () => {
  it("only the Owner; delegation and the general recording route are refused", async () => {
    const rec = await hire("Roles"); const a = await openShift();
    for (const actor of [w.managerA, w.schedulerA]) {
      expect(await outcome(except(rec, a, EXPECTED, actor))).toBe("refused:OGA03");
      expect(await outcome(list(rec, actor))).toBe("refused:OGA03");
    }
    expect(await outcome(call(w.ownerA, "select ogevia_api.set_override_delegation($1,'worker_documentation','manager',true,'Synthetic')", [w.orgA]))).toBe("refused:OGV22");
    await q("insert into ogevia.override_delegations (organization_id, family, role, granted_by, reason) values ($1,'worker_documentation','manager',$2,'Synthetic earlier delegation')", [w.orgA, w.ownerA.userId]);
    expect(await outcome(except(rec, a, EXPECTED, w.managerA))).toBe("refused:OGA03");
    expect(await outcome(call(w.ownerA, "select ogevia_api.record_operational_override($1,'worker_documentation','one_shift_exception','shift',$2,'{\"x\":1}'::jsonb,'Synthetic reason',null,$3)", [w.orgA, a, randomUUID()]))).toBe("refused:OGC09");
    const id = await except(rec, a, EXPECTED);
    expect(await outcome(call(w.managerA, "select ogevia_api.revoke_shift_exception($1,$2,'Synthetic reason')", [w.orgA, id]))).toBe("refused:OGA03");
  });
  it("another agency cannot read, record, withdraw or name this agency's records", async () => {
    const rec = await hire("Tenant"); const a = await openShift();
    expect(await outcome(except(rec, a, EXPECTED, w.managerB))).toBe("refused:OGN04");
    expect(await outcome(except(rec, a, EXPECTED, w.outsider))).toBe("refused:OGN04");
    await q("update ogevia.organization_memberships set role='organization_owner' where organization_id=$1 and user_id=$2", [w.orgB, w.managerB.userId]);   // now an Owner, of the OTHER agency
    expect(await outcome(except(rec, a, EXPECTED, w.managerB, w.orgB))).toBe("refused:OGN04");
    const id = await except(rec, a, EXPECTED);
    expect(await outcome(call(w.managerB, "select ogevia_api.revoke_shift_exception($1,$2,'Synthetic reason')", [w.orgB, id]))).toBe("refused:OGN04");
    expect(await outcome(call(w.outsider, "select ogevia_api.list_shift_exceptions($1,$2)", [w.orgA, rec]))).toBe("refused:OGN04");
  });
});

describe("what it never covers", () => {
  it("background clearance", async () => {
    const rec = await hire("Background"); const a = await openShift();
    await call(w.ownerA, "select ogevia_api.verify_background_check($1,$2,'not_approved','Synthetic result',null)", [w.orgA, rec]);
    expect(await offered(rec, a)).toBeUndefined();
    await expectPgError(except(rec, a, EXPECTED), "OGC09", /[Bb]ackground/);
    // one recorded while clear releases nothing once the check is no longer clear
    const other = await hire("BackgroundLater"); await except(other, a, EXPECTED);
    await call(w.ownerA, "select ogevia_api.verify_background_check($1,$2,'not_approved','Synthetic result',null)", [w.orgA, other]);
    await expectPgError(assign(other, a), "OGR30", /[Bb]ackground/);
  });
  it("authorization limits and missing authorization", async () => {
    const rec = await hire("Authorization");
    const small = await freshClient(db, w, w.caregiverA1, 90, w.orgA, { before: 5, after: 300 });
    const day = await add(dayN++);
    const a = (await call(w.managerA, "select * from ogevia_api.create_shift($1,$2,$3,$4::date,'09:00','10:00',null,null)", [w.orgA, small.client, small.service, day]))[0].shift_id as string;
    await call(w.ownerA, "select ogevia_api.approve_caregiver_service($1,$2,$3,$4::date,null,'Synthetic approval')", [w.orgA, rec, small.service, today]).catch(() => undefined);
    await except(rec, a, EXPECTED);
    // the reserved hour no longer fits: simulate later consumption by enlarging the reservation past the cap
    await q("update ogevia.authorization_reservations set reserved_minutes = 120 where shift_id=$1", [a]);
    expect(await outcome(assign(rec, a))).toBe("refused:OGC09");
    const other = await hire("AuthorizationTwo");
    await call(w.ownerA, "select ogevia_api.revoke_shift_exception($1,$2,'Synthetic')", [w.orgA, (await list(rec)).history[0].id]);
    expect(await offered(other, a)).toBeUndefined();
    await expectPgError(except(other, a, EXPECTED), "OGC09", /authorization does not cover/i);
    await q("update ogevia.authorization_reservations set released_at = now(), release_reason = 'synthetic' where shift_id=$1", [a]);
    await expectPgError(except(other, a, EXPECTED), "OGC09", /authorization does not cover/i);
  });
  it("overlapping care, even with an earlier overlap decision", async () => {
    const rec = await hire("Overlap"); const day = await add(dayN++);
    const first = await openShift("09:00", "11:00", day); const two = await freshClient(db, w, w.caregiverA1, 100000, w.orgA, { before: 5, after: 300 });
    const second = (await call(w.managerA, "select * from ogevia_api.create_shift($1,$2,$3,$4::date,'10:00','12:00',null,null)", [w.orgA, two.client, two.service, day]))[0].shift_id as string;
    await call(w.ownerA, "select ogevia_api.approve_caregiver_service($1,$2,$3,$4::date,null,'Synthetic approval')", [w.orgA, rec, two.service, today]).catch(() => undefined);
    await except(rec, first, EXPECTED); await assign(rec, first);
    expect(await offered(rec, second)).toBeUndefined();
    // 0174: no overlap decision can be recorded; one recorded earlier releases nothing
    expect(await outcome(call(w.ownerA, "select ogevia_api.record_operational_override($1,'schedule','caregiver_overlap','caregiver',$2,'{\"x\":1}'::jsonb,'Synthetic reason',null,$3)", [w.orgA, rec, randomUUID()]))).toBe("refused:OGR30");
    await q("insert into ogevia.operational_override_decisions (organization_id, family, issue_key, subject_type, subject_id, original_warning, reason, decided_by, idempotency_key) values ($1,'schedule','caregiver_overlap','caregiver',$2,'{\"x\":1}','Synthetic reason',$3,$4)", [w.orgA, rec, w.ownerA.userId, randomUUID()]);
    await expectPgError(except(rec, second, EXPECTED), "OGC09", /already|booked|shift/i);
  });
  it("a requirement the agency marks required by law", async () => {
    const rec = await hire("Law"); const a = await openShift();
    await call(w.ownerA, "select ogevia_api.set_worker_requirement_rule($1,'cpr',null,null,null,'required_by_law','Synthetic legal basis')", [w.orgA]);
    expect(await offered(rec, a)).toBeUndefined();
    expect(await outcome(except(rec, a, EXPECTED))).toBe("refused:OGC09");
    await call(w.ownerA, "select ogevia_api.set_worker_requirement_rule($1,'cpr',null,null,null,'agency_policy','Synthetic policy')", [w.orgA]);
    expect(await offered(rec, a)).toBeDefined();
  });
});

describe("nothing carries over", () => {
  it("a time change ends it, and changing the time back does not revive it", async () => {
    const rec = await hire("Moved"); const day = await add(dayN++); const a = await openShift("09:00", "10:00", day);
    const id = await except(rec, a, EXPECTED);
    const move = (s: string, e: string) => call(w.managerA, "select * from ogevia_api.reschedule_shift($1,$2,$3::date,$4::time,$5::time,'Synthetic change',$6)", [w.orgA, a, day, s, e, randomUUID()]);
    await move("11:00", "12:00");
    expect(await lapsed(id)).toBe("The shift was changed");
    await move("09:00", "10:00");
    expect(await outcome(assign(rec, a))).toBe("refused:OGR30");
  });
  it("an excepted assigned shift cannot be moved, and moving the caregiver off ends it", async () => {
    const rec = await hire("Assigned"); const day = await add(dayN++); const a = await openShift("09:00", "10:00", day);
    const id = await except(rec, a, EXPECTED); await assign(rec, a);
    await expectPgError(call(w.managerA, "select * from ogevia_api.reschedule_shift($1,$2,$3::date,'11:00','12:00','Synthetic change',$4)", [w.orgA, a, day, randomUUID()]), "OGR30", /CPR/);
    const ok = await hire("Replacement"); await documentFor(ok, cpr, "verified", -1, 300); await documentFor(ok, tb, "verified", -1, 300);
    await assign(ok, a);
    expect(await lapsed(id)).toBe("The caregiver on the shift was changed");
    expect(await outcome(assign(rec, a))).toBe("refused:OGR30");
  });
  it("another caregiver cannot use it; assigning someone else or cancelling ends it", async () => {
    const rec = await hire("Mine"); const other = await hire("Theirs"); const a = await openShift();
    const id = await except(rec, a, EXPECTED);
    expect(await outcome(assign(other, a))).toBe("refused:OGR30");
    const ok = await hire("Cleared"); await documentFor(ok, cpr, "verified", -1, 300); await documentFor(ok, tb, "verified", -1, 300);
    await assign(ok, a);
    expect(await lapsed(id)).toBe("The caregiver on the shift was changed");
    const b = await openShift(); const second = await except(rec, b, EXPECTED);
    await call(w.managerA, "select ogevia_api.cancel_shift($1,$2,'Synthetic cancel',$3)", [w.orgA, b, randomUUID()]);
    expect(await lapsed(second)).toBe("The shift was cancelled");
  });
  it("withdrawing it blocks again", async () => {
    const rec = await hire("Withdrawn"); const a = await openShift(); const id = await except(rec, a, EXPECTED);
    await call(w.ownerA, "select ogevia_api.revoke_shift_exception($1,$2,'Synthetic: no longer needed')", [w.orgA, id]);
    expect(await outcome(assign(rec, a))).toBe("refused:OGR30");
    expect((await list(rec)).history[0]).toMatchObject({ id, active: false, endedReason: "Synthetic: no longer needed" });
  });
});

describe("history", () => {
  it("cannot be edited or deleted", async () => {
    const rec = await hire("Immutable"); const a = await openShift(); const id = await except(rec, a, EXPECTED);
    for (const sql of ["update ogevia.operational_override_decisions set reason='Changed' where id=$1", "update ogevia.operational_override_decisions set original_warning='{\"a\":1}'::jsonb where id=$1",
      "update ogevia.operational_override_decisions set subject_id=gen_random_uuid() where id=$1", "delete from ogevia.operational_override_decisions where id=$1"])
      expect(await outcome(q(sql, [id])), sql).toBe("refused:OGC09");
    await expectPgError(call(w.ownerA, "delete from ogevia.operational_override_decisions"), "42501");
  });
});

describe("rollback", () => {
  it("restores the rules, keeps the history, and can be applied again", async () => {
    const rec = await hire("Rollback"); const a = await openShift(); const id = await except(rec, a, EXPECTED);
    await runSql(readFileSync(new URL("../pending/rollback/0173_one_shift_exception.down.sql", import.meta.url), "utf8"));
    expect((await q("select to_regprocedure('ogevia_api.record_shift_exception(uuid,uuid,uuid,text,text[],uuid)') as f"))[0].f).toBeNull();
    expect(await outcome(assign(rec, a))).toBe("refused:OGR30");
    expect((await q("select count(*)::int n from ogevia.operational_override_decisions where id=$1", [id]))[0].n).toBe(1);
    await runSql(readFileSync(new URL("../pending/migrations/0173_one_shift_exception.sql", import.meta.url), "utf8"));
    expect(await outcome(assign(rec, a))).toBe("allowed");
  });
});
