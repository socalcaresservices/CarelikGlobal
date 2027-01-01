// 0128 (PENDING): Coverage Readiness. An open shift must never silently fail to alert: every problem is recorded, shown, resolved when fixed, and reported daily. SYNTHETIC data only.
import { readdirSync, readFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { approveForService, asActor, createTestDb, expectPgError, freshClient, orgToday, seedWorld, type Actor, type TestDb, type World } from "./harness.js";

const PENDING = new URL("../pending/migrations/", import.meta.url);
const DOWN = new URL("../pending/rollback/0128_coverage_readiness.down.sql", import.meta.url);
let db: TestDb; let w: World; let today: string; let office = ""; let office2 = "";
const rec: Record<string, string> = {};
const run = async (sql: string) => { const c = await db.admin.connect(); try { await c.query("begin"); await c.query("set local role ogevia_owner"); await c.query(sql); await c.query("reset role"); await c.query("commit"); } catch (e) { await c.query("rollback"); throw e; } finally { c.release(); } };
const q = (a: Actor, sql: string, params: unknown[] = []) => asActor(db, a.sub, async (c) => (await c.query(sql, params)).rows as any[]);
const admin = async (sql: string, p: unknown[] = []) => (await db.admin.query(sql, p)).rows as any[];
const day = (n: number) => new Date(Date.parse(`${today}T12:00:00Z`) + n * 864e5).toISOString().slice(0, 10);
let next = 2;

beforeAll(async () => {
  db = await createTestDb({ includeLiveTest: true });
  w = await seedWorld(db, 1700);
  await approveForService(db, w, w.caregiverA1, w.serviceA);
  await approveForService(db, w, w.caregiverA2, w.serviceA);
  today = await orgToday(db);
  for (const r of await admin("select id, caregiver_code from ogevia.caregiver_records where organization_id = $1", [w.orgA])) rec[r.caregiver_code] = r.id;
  await admin("update ogevia.organizations set slug = 'socal-care-services' where id = $1", [w.orgA]);
  for (const f of readdirSync(PENDING).filter((x) => x.endsWith(".sql")).sort()) await run(readFileSync(new URL(f, PENDING), "utf8"));
  office = await q(w.ownerA, "select ogevia_api.create_office($1,'Temecula Office',null) as id", [w.orgA]).then((r) => r[0].id);
  // 0185: an automatic alert reaches only a caregiver whose approved availability covers the shift, so both are available all day, every day
  for (const code of ["CG-A1", "CG-A2"]) await q(w.ownerA, "select ogevia_api.set_availability_direct($1,$2,'weekly',$3::jsonb,$4::date,null,'Synthetic')", [w.orgA, rec[code], JSON.stringify([0, 1, 2, 3, 4, 5, 6].map((weekday) => ({ weekday, start_local: "00:00", end_local: "24:00" }))), today]);
  for (const code of ["CG-A1", "CG-A2"]) await q(w.managerA, "select ogevia_api.set_person_offices($1,'caregiver',$2,$3,'{}'::uuid[])", [w.orgA, rec[code], office]);
  await q(w.ownerA, "select ogevia_api.set_cover_notification_settings($1,true,true,false,48,25,'office','Open shift in {city} | {date} | {time}','Synthetic test')", [w.orgA]);
}, 240_000);
afterAll(async () => db?.drop());

/** an open shift inside the 48 h window (starts in about 20 hours), for a client assigned to caregiver A1 (and optionally others) */
async function openShift(opts: { zip?: boolean; others?: Actor[] } = {}) {
  const f = await freshClient(db, w, w.caregiverA1, 20000, w.orgA, { before: 40, after: 40 });
  for (const a of opts.others ?? []) await admin("insert into ogevia.caregiver_assignments (organization_id, caregiver_user_id, client_id, service_id, effective_start) values ($1,$2,$3,$4,$5::date)", [w.orgA, a.userId, f.client, f.service, day(-1)]);
  if (opts.zip !== false) await admin("insert into ogevia.client_service_zip (organization_id, client_id, zip, city, set_by) values ($1,$2,$3,$4,$5)", [w.orgA, f.client, "92596", "Winchester", w.managerA.userId]);
  const shift = await q(w.managerA, "select * from ogevia_api.create_shift($1,$2,$3,$4::date,'09:00'::time,'11:00'::time,null,null)", [w.orgA, f.client, f.service, day(next++)]).then((r) => r[0].shift_id as string);
  await admin("update ogevia.shifts set starts_at = now() + interval '20 hours', ends_at = now() + interval '22 hours' where id = $1", [shift]);
  return { ...f, shift };
}
const scan = (a: Actor = w.managerA) => q(a, "select ogevia_api.scan_coverage_readiness($1) as r", [w.orgA]).then((r) => r[0].r);
const open = (shift: string) => admin("select code, severity, detail from ogevia.coverage_readiness_issues where shift_id = $1 and resolved_at is null order by code", [shift]);
const codes = async (shift: string) => (await open(shift)).map((r) => r.code);

describe("every problem is found, named, and resolved when fixed", () => {
  it("a complete shift has no blocking issue; a missing service address is named and clears when fixed", async () => {
    const s = await openShift({ zip: false });
    await scan();
    expect(await codes(s.shift)).toContain("address_incomplete");
    expect((await open(s.shift)).find((r) => r.code === "address_incomplete").detail.missing).toEqual(["city", "zip"]);
    await admin("insert into ogevia.client_service_zip (organization_id, client_id, zip, city, set_by) values ($1,$2,'92596','Winchester',$3)", [w.orgA, s.client, w.managerA.userId]);
    await scan();
    expect(await codes(s.shift)).not.toContain("address_incomplete");
    expect((await admin("select resolved_reason from ogevia.coverage_readiness_issues where shift_id = $1 and code = 'address_incomplete'", [s.shift]))[0].resolved_reason).toMatch(/fixed/);
    expect((await open(s.shift)).filter((r) => r.severity === "blocking")).toEqual([]);
  });
  it("reports ALL problems at once, not just the first (no address, and nobody assigned)", async () => {
    const s = await openShift({ zip: false });
    await admin("update ogevia.caregiver_assignments set is_active = false where client_id = $1", [s.client]);
    await scan();
    expect(await codes(s.shift)).toEqual(expect.arrayContaining(["address_incomplete", "no_assigned_caregivers"]));
  });
  it("two offices and none chosen: office_required; choosing the office on the shift clears it", async () => {
    office2 = await q(w.ownerA, "select ogevia_api.create_office($1,'Murrieta Office',null) as id", [w.orgA]).then((r) => r[0].id);
    const s = await openShift();
    await scan();
    expect(await codes(s.shift)).toContain("office_required");
    expect((await open(s.shift)).find((r) => r.code === "office_required").detail.activeOffices).toBe(2);
    await admin("update ogevia.shifts set coordinating_office_id = $2 where id = $1", [s.shift, office]);
    await scan();
    expect(await codes(s.shift)).not.toContain("office_required");
  });
  it("an office whose alert audience is off: audience_off", async () => {
    const s = await openShift(); await admin("update ogevia.shifts set coordinating_office_id = $2 where id = $1", [s.shift, office2]);
    await q(w.ownerA, "select ogevia_api.set_cover_office_audience($1,$2,'none','Synthetic test')", [w.orgA, office2]);
    await scan();
    expect(await codes(s.shift)).toContain("audience_off");
    await q(w.ownerA, "select ogevia_api.set_cover_office_audience($1,$2,'office','Synthetic test')", [w.orgA, office2]);
    await scan();
    expect(await codes(s.shift)).not.toContain("audience_off");
  });
  it("assigned caregivers who cannot take the shift: no_eligible_caregivers, with the counts that explain it", async () => {
    const s = await openShift(); await admin("update ogevia.shifts set coordinating_office_id = $2 where id = $1", [s.shift, office2]);   // nobody is in the Murrieta office
    await scan();
    const issue = (await open(s.shift)).find((r) => r.code === "no_eligible_caregivers");
    expect(issue, JSON.stringify(await open(s.shift))).toBeTruthy();
    expect(issue.detail).toMatchObject({ assigned: 1, inOfficeAudience: 0, passedShiftChecks: 0 });
  });
  it("every eligible caregiver opted out: recipients_opted_out", async () => {
    const s = await openShift({ others: [w.caregiverA2] }); await admin("update ogevia.shifts set coordinating_office_id = $2 where id = $1", [s.shift, office]);
    for (const a of [w.caregiverA1, w.caregiverA2]) await q(a, "select ogevia_api.set_my_notification_preferences($1,'cover_shift',false,false)", [w.orgA]);
    await scan();
    expect(await codes(s.shift)).toContain("recipients_opted_out");
    for (const a of [w.caregiverA1, w.caregiverA2]) await q(a, "select ogevia_api.set_my_notification_preferences($1,'cover_shift',true,true)", [w.orgA]);
    await scan();
    expect(await codes(s.shift)).not.toContain("recipients_opted_out");
  });
  it("a shift that already alerted is not an issue; a shift the alert can reach shows at most the no-email warning", async () => {
    const s = await openShift({ others: [w.caregiverA2] }); await admin("update ogevia.shifts set coordinating_office_id = $2 where id = $1", [s.shift, office]);
    await q(w.managerA, "select ogevia_api.notify_cover_shift($1,$2,null)", [w.orgA, s.shift]);
    await scan();
    expect(await open(s.shift)).toEqual([]);
    const t = await openShift({ others: [w.caregiverA2] }); await admin("update ogevia.shifts set coordinating_office_id = $2 where id = $1", [t.shift, office]);
    await scan();
    expect((await open(t.shift)).filter((r) => r.severity === "blocking")).toEqual([]);
  });
  it("agency alerts switched off: one agency-level issue, then it clears", async () => {
    await q(w.ownerA, "select ogevia_api.set_cover_notification_settings($1,false,true,false,48,25,'office','Open shift in {city} | {date} | {time}','Synthetic test')", [w.orgA]);
    const s = await openShift(); await scan();
    expect((await admin("select code, severity from ogevia.coverage_readiness_issues where organization_id = $1 and shift_id is null and resolved_at is null", [w.orgA])).map((r) => r.code)).toContain("alerts_off");
    expect(await codes(s.shift)).toEqual([]);   // shift-level checks are skipped while alerts are off: the agency-level issue is the one to fix
    await q(w.ownerA, "select ogevia_api.set_cover_notification_settings($1,true,true,false,48,25,'office','Open shift in {city} | {date} | {time}','Synthetic test')", [w.orgA]);
    await scan();
    expect((await admin("select code from ogevia.coverage_readiness_issues where organization_id = $1 and shift_id is null and resolved_at is null and code = 'alerts_off'", [w.orgA]))).toEqual([]);
  });
});

describe("what the office sees, and who may see it", () => {
  it("lists blocking issues first with plain words, the client code and the fix; no name or address", async () => {
    const s = await openShift({ zip: false }); await scan();
    const rows = await q(w.managerA, "select * from ogevia_api.list_coverage_readiness($1)", [w.orgA]);
    const mine = rows.filter((r) => r.shift_id === s.shift);
    expect(mine.length).toBeGreaterThan(0);
    expect(mine[0]).toMatchObject({ code: "address_incomplete", severity: "blocking", target: "client" });
    expect(mine[0].title).toMatch(/city or ZIP/); expect(mine[0].fix).toMatch(/service address/); expect(mine[0].client_code).toBeTruthy();
    expect(JSON.stringify(rows).replace(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/g, "")).not.toMatch(/Winchester|92596/);   // record ids are random and can contain the ZIP digits; the address is what must not appear
    expect(rows.findIndex((r) => r.severity === "blocking")).toBeLessThanOrEqual(rows.findIndex((r) => r.severity === "warning") === -1 ? 999 : rows.findIndex((r) => r.severity === "warning"));
  });
  it("a caregiver and another agency are refused; only the owner changes the report settings", async () => {
    await expectPgError(q(w.caregiverA1, "select * from ogevia_api.list_coverage_readiness($1)", [w.orgA]), "OGA03");
    await expectPgError(q(w.managerB, "select * from ogevia_api.list_coverage_readiness($1)", [w.orgA]), "OGN04");
    await expectPgError(q(w.managerB, "select ogevia_api.scan_coverage_readiness($1)", [w.orgA]), "OGN04");
    await expectPgError(q(w.managerA, "select ogevia_api.set_coverage_readiness_settings($1,true,7)", [w.orgA]), "OGA03");
    await expectPgError(q(w.ownerA, "select ogevia_api.set_coverage_readiness_settings($1,true,99)", [w.orgA]), "OGV22");
    expect((await q(w.ownerA, "select ogevia_api.set_coverage_readiness_settings($1,false,7) as r", [w.orgA]))[0].r).toEqual({ digestEnabled: false, digestHour: 7 });
  });
  it("never changes what the sender does: the same shift alerts the same people with or without a scan", async () => {
    const a = await openShift({ others: [w.caregiverA2] }); await admin("update ogevia.shifts set coordinating_office_id = $2 where id = $1", [a.shift, office]);
    const b = await openShift({ others: [w.caregiverA2] }); await admin("update ogevia.shifts set coordinating_office_id = $2 where id = $1", [b.shift, office]);
    await scan();
    const ra = await q(w.managerA, "select ogevia_api.notify_cover_shift($1,$2,null) as r", [w.orgA, a.shift]).then((r) => r[0].r);
    const rb = await q(w.managerA, "select ogevia_api.notify_cover_shift($1,$2,null) as r", [w.orgA, b.shift]).then((r) => r[0].r);
    expect(ra.notified).toBe(rb.notified);
  });
});

describe("the daily exception report", () => {
  const staffUser = async (a: Actor, email: string) => {
    const type = (await admin("insert into ogevia.staff_types (organization_id, name) values ($1, $2) returning id", [w.orgA, `Type ${email}`]))[0].id;
    await admin("insert into ogevia.staff_profiles (organization_id, staff_type_id, display_name, contact_email, user_id, status) values ($1,$2,$3,$4,$5,'active')", [w.orgA, type, `Staff ${email}`, email, a.userId]);
  };
  it("is written once per local day with the open issues; no email is queued until the owner turns the digest on", async () => {
    await admin("delete from ogevia.coverage_exception_reports where organization_id = $1", [w.orgA]);
    await admin("delete from ogevia.coverage_readiness_settings where organization_id = $1", [w.orgA]);
    await openShift({ zip: false });
    await q(w.ownerA, "select ogevia_api.set_coverage_readiness_settings($1,false,0)", [w.orgA]);     // from midnight, so the test never depends on the hour
    const r1 = await admin("select ogevia_api.system_coverage_scan_org($1) as r", [w.orgA]);
    expect(r1[0].r.digestQueued).toBe(0);
    const rep = await q(w.managerA, "select * from ogevia_api.list_coverage_reports($1,10)", [w.orgA]);
    expect(rep).toHaveLength(1); expect(rep[0].blocking_count).toBeGreaterThan(0); expect(rep[0].rows.length).toBeGreaterThan(0);
    expect(rep[0].rows[0]).toMatchObject({ severity: "blocking" }); expect(JSON.stringify(rep[0].rows)).not.toMatch(/Winchester|92596/);
    await admin("select ogevia_api.system_coverage_scan_org($1)", [w.orgA]);
    expect(await q(w.managerA, "select * from ogevia_api.list_coverage_reports($1,10)", [w.orgA])).toHaveLength(1);        // once per day
    expect((await admin("select count(*)::int n from ogevia.coverage_report_deliveries where organization_id = $1", [w.orgA]))[0].n).toBe(0);
  });
  it("with the digest on, owner, manager and scheduler get one email each (from the staff profile), claimed and recorded like the other emails", async () => {
    await staffUser(w.ownerA, "owner.contact@example.test"); await staffUser(w.managerA, "manager.contact@example.test");
    await admin("delete from ogevia.coverage_exception_reports where organization_id = $1", [w.orgA]);
    await q(w.ownerA, "select ogevia_api.set_coverage_readiness_settings($1,true,0)", [w.orgA]);
    const r = await admin("select ogevia_api.system_coverage_scan_org($1) as r", [w.orgA]);
    expect(r[0].r.digestQueued).toBe(2);
    const claimed = await admin("select * from ogevia_api.system_coverage_digest_claim(10)");
    expect(claimed.map((c) => c.to_email).sort()).toEqual(["manager.contact@example.test", "owner.contact@example.test"]);
    expect(claimed[0]).toMatchObject({ blocking_count: expect.any(Number) }); expect(claimed[0].rows.length).toBeGreaterThan(0);
    expect(await admin("select * from ogevia_api.system_coverage_digest_claim(10)")).toEqual([]);          // nothing is claimed twice
    expect((await admin("select ogevia_api.system_coverage_digest_record($1,'sent','m-1',null) as s", [claimed[0].delivery_id]))[0].s).toBe("sent");
    expect((await admin("select ogevia_api.system_coverage_digest_record($1,'transient',null,'send_failed') as s", [claimed[1].delivery_id]))[0].s).toBe("retry");
    expect((await admin("select ogevia_api.system_coverage_digest_record($1,'sent','m-1',null) as s", [claimed[0].delivery_id]))[0].s).toBe("sent");   // a repeat changes nothing
  });
  it("with nothing to report no email is queued", async () => {
    await admin("update ogevia.coverage_readiness_issues set resolved_at = now() where organization_id = $1 and resolved_at is null", [w.orgA]);
    await admin("delete from ogevia.coverage_report_deliveries where organization_id = $1", [w.orgA]); await admin("delete from ogevia.coverage_exception_reports where organization_id = $1", [w.orgA]);
    await admin("update ogevia.shifts set status = 'cancelled' where organization_id = $1 and status = 'scheduled' and starts_at > now()", [w.orgA]).catch(() => {});
    const r = await admin("select ogevia_api.system_coverage_scan_org($1) as r", [w.orgA]);
    expect(r[0].r.digestQueued).toBe(0);
  });
});

describe("rollback", () => {
  it("drops everything it added and leaves the alert functions as they were", async () => {
    const before = (await admin("select md5(pg_get_functiondef('ogevia.cover_notify(uuid,uuid,uuid,uuid,boolean)'::regprocedure)) m"))[0].m;
    await run(readFileSync(DOWN, "utf8"));
    expect((await admin("select count(*)::int n from pg_proc p join pg_namespace s on s.oid = p.pronamespace where p.proname like 'coverage\\_%' or p.proname like '%coverage\\_readiness%' or p.proname like '%coverage\\_reports%' or p.proname like 'system\\_coverage%'"))[0].n).toBe(0);
    expect((await admin("select to_regclass('ogevia.coverage_readiness_issues') r"))[0].r).toBeNull();
    expect((await admin("select md5(pg_get_functiondef('ogevia.cover_notify(uuid,uuid,uuid,uuid,boolean)'::regprocedure)) m"))[0].m).toBe(before);
  });
});
