// January cleanup, proof rows I1, I2, I8, D3, D7 and E6. SYNTHETIC data only.
// Seeds recorded work on the schema before 0170, applies the January pending migrations on top, and compares every existing row.
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { ageVisit, approveForService, asActor, createHelperShift, createTestDb, freshClient, orgToday, seedWorld, type Actor, type TestDb, type World } from "./harness.js";

const PENDING = new URL("../pending/migrations/", import.meta.url);
const files = readdirSync(PENDING).filter((x) => x.endsWith(".sql")).sort();
const JANUARY = files.filter((f) => f >= "0170");
let db: TestDb; let w: World; let today: string; let fx: { client: string; service: string; auth: string };
const runSql = async (sql: string) => { const c = await db.admin.connect(); try { await c.query("begin"); await c.query("set local role ogevia_owner"); await c.query(sql); await c.query("commit"); } catch (e) { await c.query("rollback"); throw e; } finally { c.release(); } };
const apply = async (list: string[]) => { for (const f of list) await runSql(readFileSync(new URL(f, PENDING), "utf8")); };
const call = <T = any>(a: Actor, sql: string, params: unknown[] = []) => asActor(db, a.sub, async (c) => (await c.query(sql, params)).rows as any[] as T[]);
const q = async (sql: string, p: unknown[] = []) => (await db.admin.query(sql, p)).rows as any[];
const add = async (n: number) => (await q("select to_char($1::date + $2::int, 'YYYY-MM-DD') d", [today, n]))[0].d as string;
const outcome = (p: Promise<unknown>) => p.then(() => "allowed", (e: any) => `refused:${e.code}`);
const recordOf = async (a: Actor) => (await q("select id from ogevia.caregiver_records where linked_user_id = $1", [a.userId]))[0].id as string;

/** Every row of every ogevia table, as JSON text over the columns that existed when `columns` was taken. */
type Columns = Map<string, string[]>;
const columnsNow = async (): Promise<Columns> => new Map((await q(`select c.table_name t, array_agg(c.column_name::text order by c.ordinal_position) cols
  from information_schema.columns c join information_schema.tables x using (table_schema, table_name)
  where c.table_schema = 'ogevia' and x.table_type = 'BASE TABLE' group by 1 order by 1`)).map((r) => [r.t as string, r.cols as string[]]));
async function snapshot(columns: Columns) {
  const out = new Map<string, string[]>();
  for (const [t, cols] of columns) {
    const rows = await q(`select row_to_json(x)::text j from (select ${cols.map((c) => `"${c}"`).join(",")} from ogevia."${t}") x`);
    out.set(t, rows.map((r) => r.j as string).sort());
  }
  return out;
}
/** Tables where a row that was there before is gone or different, and tables that gained rows. */
function compare(before: Map<string, string[]>, after: Map<string, string[]>) {
  const changed: string[] = []; const grew: string[] = [];
  for (const [t, rows] of before) {
    const left = new Map<string, number>();
    for (const r of after.get(t) ?? []) left.set(r, (left.get(r) ?? 0) + 1);
    if (rows.some((r) => { const n = left.get(r) ?? 0; left.set(r, n - 1); return n < 1; })) changed.push(t);
    if ((after.get(t)?.length ?? 0) > rows.length) grew.push(t);
  }
  return { changed, grew };
}

/** A finished visit by caregiver A1, so punches, visit records, reservations and audit history are not empty. */
async function recordedVisit() {
  const visit = (await call(w.caregiverA1, "select ogevia_api.start_ad_hoc_service_visit($1,$2,$3,'{}',null,null,'Synthetic unscheduled visit') id", [w.orgA, fx.client, fx.service]))[0].id as string;
  await ageVisit(db, visit, 90);
  await call(w.caregiverA1, "select ogevia_api.end_service_visit($1,null,null)", [visit]);
  return visit;
}

/** Recorded work and money data: none of it may be altered by the January changes. */
const RECORDS = ["service_visits", "client_authorizations", "clients", "caregiver_records", "audit_events", "caregiver_background_checks"];

beforeAll(async () => {
  db = await createTestDb({ includeLiveTest: true });
  w = await seedWorld(db, 1500);
  await apply(files.filter((f) => f < "0170"));
  today = await orgToday(db);
  fx = await freshClient(db, w, w.caregiverA1, 100000, w.orgA, { before: 5, after: 300 });
  await recordedVisit();
}, 240_000);
afterAll(async () => db?.drop());

describe("applying the January migrations over recorded work (I1, I2, I8)", () => {
  it("changes and deletes no existing row, and drops no table or column", async () => {
    const columns = await columnsNow();
    const before = await snapshot(columns);
    for (const t of RECORDS) expect(before.get(t)!.length, t).toBeGreaterThan(0);
    const money = () => q(`select (select coalesce(sum(monthly_authorized_minutes),0) from ogevia.client_authorizations)::text authorized,
      (select coalesce(sum(extract(epoch from time_out - time_in)),0) from ogevia.service_visits)::text worked_seconds`);
    const hours = await money();

    await apply(JANUARY);

    const now = await columnsNow();
    for (const [t, cols] of columns) expect(now.get(t), t).toEqual(expect.arrayContaining(cols));
    const { changed, grew } = compare(before, await snapshot(columns));
    expect(changed).toEqual([]);
    for (const t of RECORDS) expect(grew, t).not.toContain(t);
    expect(await money()).toEqual(hours);
  }, 240_000);
});

describe("background check (D3) and recording work already happening (D7)", () => {
  it("an Administrator needs the Owner's authorization, the same as a Manager", async () => {
    const admin: Actor = { sub: randomUUID(), userId: "" };
    const userId = (await q("insert into ogevia.app_users (cognito_sub, display_name) values ($1,'ADMIN_A') returning id", [admin.sub]))[0].id as string;
    await q("insert into ogevia.organization_memberships (organization_id, user_id, role, status) values ($1,$2,'organization_admin','active')", [w.orgA, userId]);
    const rec = await recordOf(w.caregiverA2);
    const verify = () => outcome(call(admin, "select ogevia_api.verify_background_check($1,$2,'approved','Synthetic evidence',null)", [w.orgA, rec]));
    expect(await verify()).toBe("refused:OGA03");
    await call(w.ownerA, "select ogevia_api.set_override_delegation($1,'background_check','organization_admin',true,'Synthetic delegation')", [w.orgA]);
    expect(await verify()).toBe("allowed");
    const [row] = await q("select result, verified_by, verified_at, evidence_note from ogevia.caregiver_background_checks where caregiver_record_id = $1", [rec]);
    expect(row).toMatchObject({ result: "approved", verified_by: userId, evidence_note: "Synthetic evidence" });
    expect(row.verified_at).toBeTruthy();
  });

  it("losing clearance during a visit does not stop ending it or change what was recorded; a new visit is refused", async () => {
    const rec = await recordOf(w.caregiverA1);
    const visit = (await call(w.caregiverA1, "select ogevia_api.start_ad_hoc_service_visit($1,$2,$3,'{}',null,null,'Synthetic unscheduled visit') id", [w.orgA, fx.client, fx.service]))[0].id as string;
    await ageVisit(db, visit, 45);
    const started = async () => (await q("select time_in, caregiver_record_id, client_id, service_id from ogevia.service_visits where id = $1", [visit]))[0];
    const before = await started();
    const others = async () => q("select row_to_json(v)::text j from ogevia.service_visits v where id <> $1 order by id", [visit]);
    const history = await others();
    await call(w.ownerA, "select ogevia_api.verify_background_check($1,$2,'not_approved','Synthetic result',null)", [w.orgA, rec]);
    await call(w.caregiverA1, "select ogevia_api.end_service_visit($1,null,null)", [visit]);
    expect(await started()).toEqual(before);
    expect(await others()).toEqual(history);
    expect(await outcome(call(w.caregiverA1, "select ogevia_api.start_ad_hoc_service_visit($1,$2,$3,'{}',null,null,'Synthetic unscheduled visit')", [w.orgA, fx.client, fx.service]))).toBe("refused:OGR30");
    await call(w.ownerA, "select ogevia_api.verify_background_check($1,$2,'approved','Synthetic clearance on file',null)", [w.orgA, rec]);
  });
});

describe("background check on standing assignments (D3, D8), with the enforcement switch off", () => {
  it("is refused while clearance is not approved, and allowed once it is", async () => {
    const rec = await recordOf(w.caregiverA3);
    await q("update ogevia.caregiver_records set status = 'active' where id = $1", [rec]);
    await call(w.ownerA, "select ogevia_api.verify_background_check($1,$2,'not_approved','Synthetic result',null)", [w.orgA, rec]);
    const other = await freshClient(db, w, w.caregiverA2, 1000, w.orgA);
    const assign = () => call(w.managerA, "select * from ogevia_api.create_assignment($1,$2,$3,$4,$5::date,null,null)", [w.orgA, rec, other.client, fx.service, today]);
    // Everything else is met, so the background check alone decides.
    for (const r of ["cpr", "tb"]) await call(w.ownerA, "select ogevia_api.set_worker_requirement_rule($1,$2,null,null,null,'not_required','Synthetic basis')", [w.orgA, r]);
    await call(w.ownerA, "select ogevia_api.approve_caregiver_service($1,$2,$3,$4::date,null,'Synthetic approval')", [w.orgA, rec, fx.service, today]);
    expect((await q("select ogevia.readiness_enforced($1,'background','assignment') e", [w.orgA]))[0].e).toBe(false);
    await expect(assign()).rejects.toMatchObject({ code: "OGR30", message: expect.stringMatching(/background/i) });
    expect((await q("select count(*)::int n from ogevia.caregiver_assignments where client_id = $1 and caregiver_record_id = $2", [other.client, rec]))[0].n).toBe(0);
    await call(w.ownerA, "select ogevia_api.verify_background_check($1,$2,'approved','Synthetic clearance on file',null)", [w.orgA, rec]);
    expect(await outcome(assign())).toBe("allowed");
  });
});

describe("a one-shift exception changes nothing else (E6)", () => {
  it("approves nothing, adds no hours, and leaves compliance, visits, punches, billing and history as they were", async () => {
    const rec = await recordOf(w.caregiverA1);
    const day = await add(20);
    const shift = (await call(w.managerA, "select * from ogevia_api.create_shift($1,$2,$3,$4::date,'09:00','10:00',null,null)", [w.orgA, fx.client, fx.service, day]))[0].shift_id as string;
    const eligible = (await call(w.ownerA, "select ogevia_api.list_shift_exceptions($1,$2) r", [w.orgA, rec]))[0].r.eligible.find((x: any) => x.shiftId === shift);
    expect(eligible, "the caregiver has a block the Owner may except").toBeTruthy();
    const expected = (eligible.covers as any[]).map((c) => `${c.check}:${c.code}`);
    const columns = await columnsNow();
    const before = await snapshot(columns);
    const checks = () => q("select check_name, status, code from ogevia.readiness_checks($1,$2,$3,now(),now()+interval '1 hour','shift') order by 1,2", [w.orgA, rec, fx.service]);
    const compliance = await checks();

    await call(w.ownerA, "select ogevia_api.record_shift_exception($1,$2,$3,'Synthetic: only person available',$4,$5)", [w.orgA, rec, shift, expected, randomUUID()]);
    await call(w.managerA, "select ogevia_api.assign_shift_caregiver($1,$2,$3,'Synthetic',$4)", [w.orgA, shift, rec, randomUUID()]);

    expect(await checks()).toEqual(compliance);
    const { changed, grew } = compare(before, await snapshot(columns));
    // The one shift now has a caregiver. Nothing that was already there is otherwise rewritten.
    expect(changed).toEqual(["shifts"]);
    for (const t of ["service_visits", "client_authorizations", "authorization_reservations", "caregiver_service_approvals", "caregiver_background_checks",
      "document_versions", "billing_approvals", "visit_review_decisions"]) {
      if (columns.has(t)) expect(grew, t).not.toContain(t);
    }
    expect(grew).toContain("operational_override_decisions");
    expect(grew).toContain("audit_events");
  });
});

describe("a block and the label, QR, NFC and visit-screen clock-in (D7)", () => {
  const sha = (v: string) => createHash("sha256").update(v).digest("hex");
  const punch = (hash: string | null, org: string | null, intent: "arrival" | "departure", shift: string | null, visit: string | null) =>
    call(w.caregiverA1, "select ogevia_api.record_punch($1,$2,$3,$4,$5,34.0522,-118.2437,20,$6,false) as r", [hash, org, intent, shift, visit, randomUUID()]).then((r) => r[0].r as { outcome: string; visitId: string });

  it("refuses to clock in while blocked, and still clocks out a visit that was already running", async () => {
    const rec = await recordOf(w.caregiverA1);
    const background = (result: "approved" | "not_approved") => call(w.ownerA, "select ogevia_api.verify_background_check($1,$2,$3,'Synthetic result',null)", [w.orgA, rec, result]);
    const home = await freshClient(db, w, w.caregiverA1, 600);
    const place = (await call(w.ownerA, "select ogevia_api.save_service_location($1,$2,null,'home','Client home','100 Synthetic Way','Synthetictown','CA','90001',34.0522,-118.2437) as id", [w.orgA, home.client]))[0].id as string;
    const token = randomBytes(32).toString("hex");
    await call(w.ownerA, "select ogevia_api.register_home_labels($1,$2::jsonb)", [w.orgA, JSON.stringify([{ code: "OGL-D7TESTAB", hash: sha(token), sealed: "sealed:synthetic" }])]);
    await call(w.ownerA, "select ogevia_api.assign_home_label($1,'OGL-D7TESTAB',$2,true,false)", [w.orgA, place]);
    await approveForService(db, w, w.caregiverA1, home.service);
    await createHelperShift(db, w.orgA, w.caregiverA1.userId, home.client, home.service);
    const shift = (await q("select id from ogevia.shifts where client_id = $1 and status = 'scheduled'", [home.client]))[0].id as string;
    const visits = async () => (await q("select count(*)::int n from ogevia.service_visits"))[0].n as number;

    await background("not_approved");
    const before = await visits();
    // by the label (QR or NFC carry the same token) and by the visit screen
    for (const attempt of [punch(sha(token), null, "arrival", null, null), punch(null, w.orgA, "arrival", shift, null)]) {
      expect(await attempt.then((r) => r.outcome, (e: { code: string }) => `refused:${e.code}`)).not.toBe("saved");
    }
    expect(await visits()).toBe(before);

    await background("approved");
    const arrived = await punch(sha(token), null, "arrival", null, null);
    expect(arrived).toMatchObject({ outcome: "saved" });
    await ageVisit(db, arrived.visitId, 30);
    await background("not_approved");
    expect(await punch(sha(token), null, "departure", null, null)).toMatchObject({ outcome: "saved" });
    await background("approved");
  });
});
