// 0181 caregiver reinstatement (Owner, 2026-12-31): resigned or terminated, within 30 days of the last official day a signed return-to-work form is uploaded;
// after 30 days a new signed application, everything on file checked off again, and a new hire date. SYNTHETIC data only.
import { randomUUID } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { asActor, createTestDb, orgToday, satisfyHardRequirements, seedWorld, type Actor, type TestDb, type World } from "./harness.js";

const PENDING = new URL("../pending/migrations/", import.meta.url);
const DOWN = new URL("../pending/rollback/0181_caregiver_reinstatement.down.sql", import.meta.url);
let db: TestDb; let w: World; let today: string;
const q = (a: Actor, sql: string, params: unknown[] = []) => asActor(db, a.sub, async (c) => (await c.query(sql, params)).rows as any[]);
const A = async (sql: string, params: unknown[] = []) => (await db.admin.query(sql, params)).rows as any[];
const runSql = async (sql: string) => { const c = await db.admin.connect(); try { await c.query("begin"); await c.query("set local role ogevia_owner"); await c.query(sql); await c.query("commit"); } catch (e) { await c.query("rollback"); throw e; } finally { c.release(); } };
const outcome = (p: Promise<unknown>) => p.then(() => "allowed", (e: any) => `refused:${e.code}:${e.message}`);
const day = (n: number) => new Date(Date.parse(`${today}T12:00:00Z`) + n * 864e5).toISOString().slice(0, 10);
const sha = "a".repeat(64);

beforeAll(async () => {
  db = await createTestDb({ includeLiveTest: true });
  w = await seedWorld(db, 2000);
  for (const f of readdirSync(PENDING).filter((x) => x.endsWith(".sql")).sort()) await runSql(readFileSync(new URL(f, PENDING), "utf8"));
  today = await orgToday(db);
}, 240_000);
afterAll(async () => db?.drop());

const emp = (a: Actor, rec: string, status: string, last: string | null, eff: string | null) =>
  q(a, "select * from ogevia_api.set_caregiver_employment_status($1,$2,$3,'Synthetic reason',$4::date,$5::date,$6)", [w.orgA, rec, status, last, eff, randomUUID()]).then((r) => r[0]);
const state = async (rec: string, a: Actor = w.ownerA) => (await q(a, "select ogevia_api.get_caregiver_reinstatement($1,$2) as j", [w.orgA, rec]))[0].j;
const record = (rec: string, hire: string | null, rechecked: string[] | null, a: Actor = w.ownerA) =>
  q(a, "select ogevia_api.record_caregiver_reinstatement($1,$2,$3::date,$4::text[],'Synthetic: rehired') as j", [w.orgA, rec, hire, rechecked]).then((r) => r[0].j);
const row = async (rec: string) => (await A("select status, employment_status, hire_date::text from ogevia.caregiver_records where id = $1", [rec]))[0];
async function newCaregiver(name: string): Promise<string> {
  const id = Object.values((await q(w.ownerA, "select * from ogevia_api.create_caregiver($1,$2,'Synthetic',null,'onboarding',$3)", [w.orgA, name, randomUUID()]))[0])[0] as string;
  await satisfyHardRequirements(db, w.orgA, id, w.ownerA.userId);
  await q(w.ownerA, "select ogevia_api.approve_signin_override($1,$2,'Synthetic: approved before first sign-in')", [w.orgA, id]);
  await q(w.ownerA, "select ogevia_api.approve_caregiver_for_work($1,$2,$3)", [w.orgA, id, randomUUID()]);
  await A("update ogevia.caregiver_records set hire_date = $2::date where id = $1", [id, "2026-01-05"]);
  return id;
}
/** The office uploads the signed form: an ordinary staff document of the type the rule names. */
async function upload(rec: string, review: "none" | "rejected" = "none"): Promise<void> {
  const s = await state(rec);
  const doc = s.documentId ?? (await q(w.ownerA, "select ogevia_api.request_staff_document($1,$2,$3,null,null) as id", [w.orgA, rec, s.documentTypeId]))[0].id;
  const version = randomUUID();
  const r = (await q(w.ownerA, "select * from ogevia_api.register_document_version($1,$2,$3,'v1','application/pdf',1234,$4,$5::date,null,null)", [doc, version, `${w.orgA}/documents/${doc}/${version}`, sha, today]))[0];
  if (review === "rejected") await q(w.managerA, "select ogevia_api.review_document_version($1,'rejected','Synthetic: not signed',null)", [r.document_version_id]);
}

describe("0181 within 30 days of the last official day", () => {
  it("every way out of inactive waits for the signed return-to-work form; with it the caregiver is reactivated and keeps the hire date", async () => {
    const id = await newCaregiver("Return");
    await emp(w.ownerA, id, "terminated", day(-30), day(-30));                                                   // day 30 is still within
    const s = await state(id);
    expect(s).toMatchObject({ kind: "return_to_work", separationStatus: "terminated", lastOfficialDay: day(-30), daysSince: 30, returnBy: today, formName: "Return to work form", formState: "missing", recheck: [] });
    expect(s).not.toHaveProperty("separationChangedAt");
    expect(await outcome(emp(w.ownerA, id, "active", null, null))).toMatch(/^refused:OGC09:This caregiver resigned or was terminated/);
    expect(await outcome(q(w.ownerA, "select ogevia_api.approve_caregiver_for_work($1,$2,$3)", [w.orgA, id, randomUUID()]))).toMatch(/^refused:OGC09:This caregiver resigned or was terminated/);
    expect(await outcome(q(w.ownerA, "select * from ogevia_api.set_caregiver_status($1,$2,'onboarding','Synthetic: old path',$3)", [w.orgA, id, randomUUID()]))).toMatch(/^refused:OGC09:This caregiver resigned or was terminated/);
    expect(await outcome(record(id, null, null))).toBe("refused:OGC09:Upload the signed return-to-work form before reactivating this caregiver");
    await upload(id, "rejected");
    expect((await state(id)).formState).toBe("rejected");
    expect(await outcome(record(id, null, null))).toMatch(/^refused:OGC09:Upload the signed return-to-work form/);
    await upload(id);
    expect((await state(id)).formState).toBe("uploaded");
    expect(await outcome(record(id, null, null, w.caregiverA1))).toMatch(/^refused:OGA03/);                       // not a caregiver's action
    expect(await record(id, null, null)).toEqual({ kind: "return_to_work", alreadyRecorded: false });
    expect(await record(id, null, null)).toEqual({ kind: "return_to_work", alreadyRecorded: true });           // a retry adds nothing
    expect(await emp(w.ownerA, id, "active", null, null)).toMatchObject({ applied: true, employment_status: "active" });
    expect(await row(id)).toEqual({ status: "ready", employment_status: "active", hire_date: "2026-01-05" });
    expect(await A("select kind, separation_status, last_official_day::text, new_hire_date, rechecked from ogevia.caregiver_reinstatements where caregiver_record_id = $1", [id]))
      .toEqual([{ kind: "return_to_work", separation_status: "terminated", last_official_day: day(-30), new_hire_date: null, rechecked: [] }]);
    expect((await A("select count(*)::int n from ogevia.audit_events where action = 'caregiver.reinstatement_recorded' and organization_id = $1 and after_state ->> 'kind' = 'return_to_work'", [w.orgA]))[0].n).toBeGreaterThan(0);
    expect(await state(id)).toBeNull();                                                                       // working again: the rule no longer applies

    // A second separation needs its own form: the copy from the earlier return does not count.
    await emp(w.ownerA, id, "resigned", today, today);
    expect((await state(id)).formState).toBe("missing");
    expect(await outcome(emp(w.ownerA, id, "active", null, null))).toMatch(/^refused:OGC09/);
    await upload(id);
    await record(id, null, null);
    expect(await outcome(emp(w.ownerA, id, "active", null, null))).toBe("allowed");
  });

  it("inactive and on leave come back as before; another agency sees nothing", async () => {
    const id = await newCaregiver("Leave");
    await emp(w.ownerA, id, "on_leave", today, today);
    expect(await state(id)).toBeNull();
    expect(await record(id, null, null)).toBeNull();
    expect(await outcome(emp(w.ownerA, id, "active", null, null))).toBe("allowed");
    await emp(w.ownerA, id, "terminated", today, today);
    expect(await outcome(q(w.managerB, "select ogevia_api.get_caregiver_reinstatement($1,$2)", [w.orgB, id]))).toBe("allowed");   // their own agency: no such record there
    expect((await q(w.managerB, "select ogevia_api.get_caregiver_reinstatement($1,$2) as j", [w.orgB, id]))[0].j).toBeNull();
    expect(await outcome(q(w.managerB, "select ogevia_api.get_caregiver_reinstatement($1,$2)", [w.orgA, id]))).toMatch(/^refused:OG[NA]0[34]/);
    expect(await outcome(q(w.managerB, "select ogevia_api.record_caregiver_reinstatement($1,$2,null,null,'Synthetic: cross tenant')", [w.orgB, id]))).toMatch(/^refused:OGN04/);
  });
});

describe("0181 after 30 days: reapplication", () => {
  it("needs the new signed application, everything on file checked off again and a new hire date, which starts the CPR/TB period again", async () => {
    const id = await newCaregiver("Reapply");
    await emp(w.ownerA, id, "resigned", day(-31), day(-31));
    await A("insert into ogevia.caregiver_compliance_holds (organization_id, caregiver_record_id, reasons, grace_closed) values ($1,$2,$3::jsonb,true)", [w.orgA, id, JSON.stringify([{ requirement: "cpr", code: "cpr_missing", message: "Synthetic", dueDate: null }])]);
    const s = await state(id);
    expect(s).toMatchObject({ kind: "reapplication", daysSince: 31, formName: "Employment application", formState: "missing", hireDate: "2026-01-05" });
    const keys = (s.recheck as { key: string; label: string }[]).map((x) => x.key);
    expect(keys).toEqual(expect.arrayContaining(["background", "training"]));
    expect(keys).not.toContain("signin");
    expect(await outcome(record(id, today, keys))).toBe("refused:OGC09:More than 30 days have passed since the last official day. Upload the new signed application before reactivating this caregiver");
    await upload(id);
    expect(await outcome(record(id, null, keys))).toBe("refused:OGV22:Enter the new hire date");
    expect(await outcome(record(id, day(-31), keys))).toMatch(/^refused:OGV22:The new hire date must be after the last official day/);
    expect(await outcome(record(id, today, keys.slice(1)))).toMatch(/^refused:OGV22:Check off again: /);
    expect(await outcome(record(id, today, keys, w.managerA))).toBe("refused:OGA03:Only an administrator can reactivate a caregiver with a new hire date");
    expect(await outcome(emp(w.ownerA, id, "active", null, null))).toMatch(/^refused:OGC09/);                   // nothing recorded yet
    expect((await row(id)).hire_date).toBe("2026-01-05");
    expect(await record(id, today, keys)).toEqual({ kind: "reapplication", alreadyRecorded: false });
    expect(await emp(w.ownerA, id, "active", null, null)).toMatchObject({ applied: true, employment_status: "active" });
    expect(await row(id)).toEqual({ status: "ready", employment_status: "active", hire_date: today });
    const [r] = await A("select kind, previous_hire_date::text, new_hire_date::text, jsonb_array_length(rechecked) n from ogevia.caregiver_reinstatements where caregiver_record_id = $1", [id]);
    expect(r).toEqual({ kind: "reapplication", previous_hire_date: "2026-01-05", new_hire_date: today, n: keys.length });
    expect((await A("select before_state ->> 'hire_date' as was, after_state ->> 'hire_date' as now from ogevia.audit_events where action = 'caregiver.hire_date_set' and entity_id = $1", [id]))).toEqual([{ was: "2026-01-05", now: today }]);
    expect((await A("select release_note from ogevia.caregiver_compliance_holds where caregiver_record_id = $1 and grace_closed and release_note = 'Reapplied with a new hire date'", [id])).length).toBe(1);
    expect((await q(w.ownerA, "select ogevia_api.get_caregiver_readiness($1,$2) as j", [w.orgA, id]))[0].j).toMatchObject({ hireDate: today });
  });
});

describe("0181 rollback", () => {
  it("removes the guard and the records, keeps uploaded forms, and applies again cleanly", async () => {
    const id = await newCaregiver("Rollback");
    await emp(w.ownerA, id, "terminated", today, today);
    await upload(id);
    await runSql(readFileSync(DOWN, "utf8"));
    expect((await A("select to_regclass('ogevia.caregiver_reinstatements') t"))[0].t).toBeNull();
    expect((await A("select count(*)::int n from ogevia.staff_documents where caregiver_record_id = $1", [id]))[0].n).toBe(1);            // the uploaded form stays
    expect((await A("select count(*)::int n from ogevia.document_types where organization_id = $1 and name in ('Employment application', 'Return to work form')", [w.orgA]))[0].n).toBe(2);   // both hold uploads: kept as ordinary types
    expect((await A("select count(*)::int n from ogevia.document_types where organization_id = $1 and name in ('Employment application', 'Return to work form')", [w.orgB]))[0].n).toBe(0);   // never used there: removed
    expect((await A("select count(*)::int n from information_schema.columns where table_schema = 'ogevia' and table_name = 'document_types' and column_name = 'reinstatement_form'"))[0].n).toBe(0);
    expect(await outcome(emp(w.ownerA, id, "active", null, null))).toBe("allowed");                             // as before 0181
    await runSql(readFileSync(new URL("0181_caregiver_reinstatement.sql", PENDING), "utf8"));
    const again = await newCaregiver("Again");
    await emp(w.ownerA, again, "terminated", today, today);
    expect((await state(again)).formName).toBe("Return to work form");                                         // the kept type is marked again the first time it is needed
    expect((await A("select count(*)::int n from ogevia.document_types where organization_id = $1 and reinstatement_form is not null and is_active", [w.orgA]))[0].n).toBe(2);
  });
});
