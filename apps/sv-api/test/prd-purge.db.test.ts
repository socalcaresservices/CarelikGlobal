// The one-time production test-data purge script (docs/releases/2026-12-01-production-readiness/cleanup/PRD_PURGE.sql) against a production-shaped schema
// (migrations through 0112) with SYNTHETIC data. It must delete all shifts and inactive caregivers with their dependents, leave active caregivers, audit rows and authorizations,
// refuse (and change nothing) when an append-only guard blocks, and never disable a guard.
import { randomUUID } from "node:crypto";
import { spawnSync } from "node:child_process";
import { readdirSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createTestDb, seedWorld, type TestDb, type World } from "../../../infra/aws/db/test/harness";

const SQL = fileURLToPath(new URL("../../../docs/releases/2026-12-01-production-readiness/cleanup/PRD_PURGE.sql", import.meta.url));
const REPORT = fileURLToPath(new URL("../../../docs/releases/2026-12-01-production-readiness/cleanup/PRD_PURGE_REPORT.sql", import.meta.url));
let db: TestDb, w: World;

beforeAll(async () => {
  db = await createTestDb({ includeLiveTest: true });
  w = await seedWorld(db, 1900);
  const dir = new URL("../../../infra/aws/db/pending/migrations/", import.meta.url);
  const c = await db.admin.connect();
  try { for (const f of readdirSync(dir).filter((x) => x.slice(0, 4) <= "0112" && x.endsWith(".sql")).sort()) { await c.query("begin"); await c.query("set local role ogevia_owner"); await c.query(readFileSync(new URL(f, dir), "utf8")); await c.query("commit"); } } finally { c.release(); }
  // Production does not let the owner role create temporary objects (found on 2026-12-02: "permission denied to create temporary tables"). Reproduce that for every test here.
  await db.admin.query(`revoke temporary on database "${db.name}" from public`);
  await db.admin.query(`revoke temporary on database "${db.name}" from ogevia_owner`);
}, 240_000);
afterAll(async () => { await db?.drop(); });

const url = () => { const u = new URL(process.env.OGEVIA_TEST_DATABASE_URL!); u.pathname = "/" + db.name; return u.toString(); };
const psql = (file: string, vars: Record<string, string> = {}) => {
  const a = ["-X", "-q", "-A", "-F", "|", "-d", url()];
  for (const [k, v] of Object.entries(vars)) a.push("-v", `${k}=${v}`);
  const r = spawnSync("psql", [...a, "-f", file], { encoding: "utf8", env: { ...process.env, PGPASSWORD: process.env.PGPASSWORD ?? "postgres" } });
  return { status: r.status, out: (r.stdout ?? "") + (r.stderr ?? "") };
};
const purge = (mode: "dryrun" | "run", extra: Record<string, string> = {}) => psql(SQL, { mode, scope: "all", skip_blocked: "0", keep_user_rows: "0", allow_local: "1", ...extra });
const one = async (sql: string, p: unknown[] = []) => Number((await db.admin.query(sql, p)).rows[0].n);
const counts = async () => ({
  shifts: await one("select count(*) n from ogevia.shifts"), series: await one("select count(*) n from ogevia.shift_series"),
  held: await one("select count(*) n from ogevia.authorization_reservations where released_at is null"),
  active: await one("select count(*) n from ogevia.caregiver_records where status = 'active'"), inactive: await one("select count(*) n from ogevia.caregiver_records where status = 'inactive'"),
  audit: await one("select count(*) n from ogevia.audit_events"), auths: await one("select count(*) n from ogevia.client_authorizations where is_current"),
});
const newCaregiver = async (status: "inactive" | "active") => {
  const c = await db.admin.connect();
  try {
    await c.query("begin"); await c.query("set local role ogevia_app"); await c.query("select ogevia_api.begin_request($1,$2)", [w.managerA.sub, randomUUID()]);
    const r = await c.query("select * from ogevia_api.create_caregiver($1,'Synthetic',$2,null,'onboarding',null)", [w.orgA, `Purge ${randomUUID().slice(0, 4)}`]);
    await c.query("commit");
    const id = r.rows[0].caregiver_record_id as string;
    await db.admin.query("update ogevia.caregiver_records set status = $2 where id = $1", [id, status]);
    return id;
  } catch (e) { await c.query("rollback"); throw e; } finally { c.release(); }
};
const aShift = async (recordId: string | null) => (await db.admin.query(
  `insert into ogevia.shifts (organization_id, client_id, service_id, caregiver_record_id, starts_at, ends_at)
   values ($1, $2, $3, $4, now() + interval '3 days', now() + interval '3 days 2 hours') returning id`, [w.orgA, w.clientA1, w.serviceA, recordId])).rows[0].id as string;
const reserve = async (shiftId: string) => db.admin.query(
  `insert into ogevia.authorization_reservations (organization_id, authorization_lineage_id, shift_id, service_date, reserved_minutes)
   select a.organization_id, a.lineage_id, $1, (now() + interval '3 days')::date, 120 from ogevia.client_authorizations a where a.id = $2`, [shiftId, w.authA1]);

describe("production purge (synthetic data, local)", () => {
  it("dry run: reports, rolls back, changes nothing", async () => {
    const inactive = await newCaregiver("inactive"); const s = await aShift(inactive); await reserve(s);
    const before = await counts();
    const r = purge("dryrun");
    expect(r.status, r.out).toBe(0);
    expect(r.out).toContain("DRY RUN"); expect(r.out).toContain("== BEFORE"); expect(r.out).toContain("== AFTER");
    expect(await counts()).toEqual(before);
  });
  it("run: all shifts and their dependents are gone, held hours return, inactive caregivers go, active ones, audit rows and authorizations stay", async () => {
    const active = await newCaregiver("active"); const inactive = await newCaregiver("inactive");
    const s1 = await aShift(active); const s2 = await aShift(null); await reserve(s1); await reserve(s2);
    const before = await counts(); expect(before.shifts).toBeGreaterThan(0); expect(before.held).toBeGreaterThan(0); expect(before.inactive).toBeGreaterThan(0);
    const r = purge("run");
    expect(r.status, r.out).toBe(0); expect(r.out).toContain("COMMITTED");
    const after = await counts();
    expect(after.shifts).toBe(0); expect(after.series).toBe(0); expect(after.held).toBe(0); expect(after.inactive).toBe(0);
    expect(after.active).toBe(before.active); expect(after.auths).toBe(before.auths); expect(after.audit).toBeGreaterThanOrEqual(before.audit);
    expect(await one("select count(*) n from ogevia.caregiver_records where id = $1", [inactive])).toBe(0);
    expect(await one("select count(*) n from ogevia.caregiver_records where id = $1", [active])).toBe(1);
  });
  it("an inactive caregiver with a document request is blocked by the append-only document table; default stops, skip_blocked=1 keeps that caregiver and deletes the others", async () => {
    // start from a clean slate of shifts so the shift phase succeeds
    await purge("run");
    const blocked = await newCaregiver("inactive"); const free = await newCaregiver("inactive");
    const doc = await db.admin.query(`insert into ogevia.staff_documents (organization_id, caregiver_record_id, document_type_id, requested_by) select $1, $2, t.id, $3 from ogevia.document_types t where t.organization_id = $1 limit 1 returning id`, [w.orgA, blocked, w.managerA.userId]).then((r) => r.rowCount, () => 0);
    expect(doc, "fixture: a document request must be insertable").toBe(1);
    const before = await counts();
    const stop = purge("run");
    expect(stop.status).not.toBe(0); expect(stop.out).toContain("BLOCKED"); expect(stop.out).toMatch(/staff_documents/);
    expect(await counts()).toEqual(before);
    const skip = purge("run", { skip_blocked: "1" });
    expect(skip.status, skip.out).toBe(0); expect(skip.out).toContain("COMMITTED"); expect(skip.out).toContain("staff_documents");
    expect(await one("select count(*) n from ogevia.caregiver_records where id = $1", [blocked])).toBe(1);
    expect(await one("select count(*) n from ogevia.caregiver_records where id = $1", [free])).toBe(0);
  });
  it("a guarded (append-only) dependent of a shift blocks the run: it names the table and changes NOTHING", async () => {
    const cg = await newCaregiver("active"); const s = await aShift(cg); await reserve(s);
    const ins = await db.admin.query(`insert into ogevia.shift_pickup_requests (organization_id, shift_id, caregiver_record_id, requested_by, status) values ($1, $2, $3, $4, 'pending')`, [w.orgA, s, cg, w.managerA.userId]);
    expect(ins.rowCount, "fixture: a pickup request must be insertable").toBe(1);
    const before = await counts();
    const r = purge("run");
    expect(r.status).not.toBe(0); expect(r.out).toContain("BLOCKED"); expect(r.out).toContain("shift_pickup_requests");
    expect(await counts()).toEqual(before);
  });
  it("a dependent table the owner role cannot read is skipped when its parent has no rows (provably empty) and reported in plain words when the parent has rows", async () => {
    await db.admin.query("revoke all on ogevia.missing_visit_reason_labels from ogevia_owner");   // no SELECT and no DELETE, as the owner role has in production
    try {
      const cg = await newCaregiver("active"); const mine = await aShift(cg);                            // a shift, but NO service visit: the label table cannot have rows for it
      const ok = purge("dryrun"); expect(ok.status, ok.out).toBe(0); expect(ok.out).not.toContain("permission denied for table"); expect(ok.out).not.toContain("NO read permission");
      const rep = psql(REPORT); expect(rep.status, rep.out).toBe(0); expect(rep.out).toContain("== PRIVILEGE GAPS"); expect(rep.out).toContain("missing_visit_reason_labels");
      const before = await one("select count(*) n from ogevia.shifts");
      const real = purge("run", { scope: "each", skip_blocked: "1" });   // the real run, one at a time: the unreadable but provably empty table must not stop the shifts
      expect(real.status, real.out).toBe(0); expect(real.out).toContain("COMMITTED"); expect(before).toBeGreaterThan(0); expect(await one("select count(*) n from ogevia.shifts where id = $1", [mine])).toBe(0);   // (the shift with a protected reconciliation record from the previous test is kept)
    } finally { await db.admin.query("grant all on ogevia.missing_visit_reason_labels to ogevia_owner"); }
  });
  it("scope=each: shifts and series with protected records are kept and counted, everything else is deleted, and the run commits", async () => {
    await purge("run");
    const cg = await newCaregiver("active"); const keep = await aShift(cg); const gone = await aShift(null); await reserve(keep); await reserve(gone);
    const rec = await db.admin.query(`insert into ogevia.shift_reconciliations (organization_id, shift_id, reservation_id, outcome, note, reserved_minutes, decided_by) values ($1, $2, gen_random_uuid(), 'no_service_delivered', 'Synthetic reconciliation record for the purge test', 120, $3)`, [w.orgA, keep, w.managerA.userId]).then((x) => x.rowCount, (e) => { throw e; });
    expect(rec, "fixture: a reconciliation record must be insertable").toBe(1);
    const all = purge("run"); expect(all.status).not.toBe(0); expect(all.out).toContain("shift_reconciliations");   // all-or-nothing is blocked by the protected record
    const r = purge("run", { scope: "each", skip_blocked: "1" });   // an earlier test left one blocked caregiver; skip_blocked lets the run commit around it
    expect(r.status, r.out).toBe(0); expect(r.out).toContain("COMMITTED"); expect(r.out).toContain("kept (protected records)"); expect(r.out).toContain("shift_reconciliations");
    expect(await one("select count(*) n from ogevia.shifts where id = $1", [keep])).toBe(1);
    expect(await one("select count(*) n from ogevia.shifts where id = $1", [gone])).toBe(0);
    expect(await one("select count(*) n from ogevia.authorization_reservations where shift_id = $1", [gone])).toBe(0);
  });
  it("refuses any database that is not ogevia_prd unless the local-test switch is set", () => {
    const r = purge("run", { allow_local: "0" });
    expect(r.status).not.toBe(0); expect(r.out).toContain("Refused");
  });
  it("works with TEMP revoked, as in production, and creates no temporary object", async () => {
    // a NEW session (a pooled one may already own its temp schema): the owner role must be refused, exactly as production did
    const probe = spawnSync("psql", ["-X", "-q", "-d", url(), "-c", "set role ogevia_owner", "-c", "create temp table t_probe (a int)"], { encoding: "utf8", env: { ...process.env, PGPASSWORD: process.env.PGPASSWORD ?? "postgres" } });
    expect(probe.stderr + probe.stdout).toMatch(/permission denied to create temporary tables/);
    const sql = readFileSync(SQL, "utf8").split("\n").filter((l) => !l.trim().startsWith("--")).join("\n");
    expect(sql).not.toMatch(/pg_temp|create\s+(or\s+replace\s+)?function|create\s+temp/i);
    const r = purge("dryrun"); expect(r.status, r.out).toBe(0); expect(r.out).toContain("DRY RUN"); expect(r.out).not.toContain("ERROR");
  });
  it("the shell treats a failed dry run as a failure, never as 'no blockers'", () => {
    const sh = readFileSync(SQL.replace("PRD_PURGE.sql", "PRD_DELETE_SHIFTS.sh"), "utf8");
    expect(sh).toContain("the dry run did NOT complete"); expect(sh).toContain("PIPESTATUS[0]"); expect(sh).not.toMatch(/dryrun\.txt"\s*\|\|\s*true/);
  });
  it("the report script is read-only and runs", () => {
    const r = psql(REPORT);
    expect(r.status, r.out).toBe(0); expect(r.out).toContain("== COUNTS"); expect(r.out).toContain("== INACTIVE CAREGIVERS");
  });
  it("the script never disables a trigger, RLS, or audit logging", () => {
    const s = readFileSync(SQL, "utf8").split("\n").filter((l) => !l.trim().startsWith("--")).join("\n");
    expect(s).not.toMatch(/disable\s+trigger|session_replication_role|row\s+level\s+security|no\s+force|bypassrls|delete\s+from\s+ogevia\.audit_events/i);
  });
});
