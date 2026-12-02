// CHECK_DASHBOARD_RECONCILIATION.sql: the read-only query the operator runs against TEST. It is validated here, on synthetic rows, against the server
// function the Dashboard uses: the totals must equal the sum of the listed rows, the rows behind "reserved on shifts with no visit record" must be
// listed, an overnight shift (4:50 AM to 3:00 AM the next day) must be traceable, and the file must write nothing.
import { readFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createTestDb, freshClient, orgToday, seedWorld, type TestDb, type World } from "./harness.js";

const FILE = new URL("../../../../docs/releases/2026-11-20-test-plan/toolchain/CHECK_DASHBOARD_RECONCILIATION.sql", import.meta.url);
let db: TestDb; let w: World; let month = "";
type Row = Record<string, any>;

async function runFile(): Promise<Record<string, Row[]>> {
  const sql = readFileSync(FILE, "utf8").replaceAll(":'org'", `'${w.orgA}'`).replaceAll(":'month'", `'${month}'`);
  const parts = sql.split("-- @@\n").map((p) => p.replace(/^--.*$/gm, "").trim()).filter(Boolean);
  const c = await db.admin.connect(); const out: Record<string, Row[]> = {};
  try {
    for (const p of parts) {
      const r = await c.query(p);
      const rows = (r as any).rows as Row[] | undefined;
      if (rows?.length && rows[0]!.sec) (out[rows[0]!.sec] ??= []).push(...rows);
    }
  } finally { c.release(); }
  return out;
}

async function pastShift(f: { client: string; service: string; auth: string }, startHoursAgo: number, minutes: number) {
  const record = (await db.admin.query<{ id: string }>("select id from ogevia.caregiver_records where linked_user_id = $1 and organization_id = $2", [w.caregiverA1.userId, w.orgA])).rows[0]!.id;
  const shift = (await db.admin.query<{ id: string }>(
    `insert into ogevia.shifts (organization_id, client_id, service_id, caregiver_user_id, caregiver_record_id, starts_at, ends_at)
     values ($1,$2,$3,$4,$5, now() - make_interval(hours => $6), now() - make_interval(hours => $6) + make_interval(mins => $7)) returning id`,
    [w.orgA, f.client, f.service, w.caregiverA1.userId, record, startHoursAgo, minutes])).rows[0]!.id;
  await db.admin.query(
    `insert into ogevia.authorization_reservations (organization_id, authorization_lineage_id, shift_id, service_date, reserved_minutes)
     select $1, a.lineage_id, $2, ogevia.organization_local_date($1, now()), $3 from ogevia.client_authorizations a where a.id = $4`, [w.orgA, shift, minutes, f.auth]);
  return shift;
}

beforeAll(async () => { db = await createTestDb(); w = await seedWorld(db, 2100); month = `${(await orgToday(db)).slice(0, 7)}-01`; }, 240_000);
afterAll(async () => db?.drop());

describe("CHECK_DASHBOARD_RECONCILIATION.sql", () => {
  it("writes nothing: it is one read-only transaction with no data-changing statement", () => {
    const sql = readFileSync(FILE, "utf8").replace(/^--.*$/gm, "");
    expect(sql).toMatch(/begin read only;/); expect(sql).toMatch(/rollback;/);
    expect(sql).not.toMatch(/\b(insert|update|delete|drop|alter|create|truncate|grant)\b/i);
  });

  it("the totals equal the sum of the listed authorization rows, and the unreconciled shifts behind the 'no visit record' hours are listed, including an overnight one", async () => {
    const f = await freshClient(db, w, w.caregiverA1, 3000);
    const overnight = await pastShift(f, 26, 22 * 60 + 10);   // 22 h 10 min: starts 4:50 AM, ends 3:00 AM the next day
    await pastShift(f, 5, 120);
    const r = await runFile();
    const mine = r.B!.filter((x) => x.client_code === r.E![0]!.client_code);
    expect(r.A![0]!.month_start).toBeTruthy();
    // C is exactly the sum of the B rows, for every column the Dashboard shows
    const sum = (k: string) => Math.round(r.B!.reduce((t, x) => t + Number(x[k] ?? 0), 0) * 10) / 10;
    expect(Number(r.C![0]!.authorized_h)).toBeCloseTo(sum("authorized_h"), 1);
    expect(Number(r.C![0]!.worked_h)).toBeCloseTo(sum("worked_h"), 1);
    expect(Number(r.C![0]!.reserved_no_visit_h)).toBeCloseTo(sum("reserved_no_visit_h"), 1);
    expect(Number(r.C![0]!.available_to_schedule_h)).toBeCloseTo(sum("hours_left_h"), 1);
    expect(Number(r.C![0]!.authorizations)).toBe(r.B!.length);
    // E lists both ended shifts with no visit; its hours equal the reserved-with-no-visit column for that authorization
    expect(mine.length).toBeGreaterThan(0);
    const e = r.E!.filter((x) => x.shift === overnight.slice(0, 8));
    expect(e).toHaveLength(1);
    expect(Number(e[0]!.shift_hours)).toBeCloseTo(22.17, 2);
    expect(e[0]!.bucket).toBe("unreconciled");
    const listed = r.E!.reduce((t, x) => t + Number(x.reserved_h), 0);
    expect(Number(r.C![0]!.reserved_no_visit_h)).toBeCloseTo(Math.round(listed * 10) / 10, 1);
    // F finds the overnight shift by its length; D shows the bucket; G finds no reservation outside the month's rows
    expect(r.F!.some((x) => x.shift === overnight.slice(0, 8) && Number(x.visits_linked) === 0)).toBe(true);
    expect(r.D!.some((x) => x.bucket === "unreconciled")).toBe(true);
    expect(Number(r.G![0]!.reservations_outside_the_month_rows)).toBe(0);
  });

  it("flags an authorization without a rate and values the unused hours of the rated ones only", async () => {
    const f = await freshClient(db, w, w.caregiverA1, 600);
    const c = await db.admin.connect();   // the test database sets the rate with triggers off (a real authorization is amended, never edited)
    try { await c.query("set session_replication_role = replica"); await c.query("update ogevia.client_authorizations set hourly_rate_cents = 2000 where id = $1", [f.auth]); await c.query("set session_replication_role = origin"); } finally { c.release(); }
    const r = await runFile();
    const row = r.B!.find((x) => x.rate_cents === 2000)!;
    expect(Number(row.unused_h)).toBeGreaterThan(0);
    expect(Math.abs(Number(row.unused_value_cents) - Number(row.unused_h) * 2000)).toBeLessThan(20);   // unused_h is rounded to 0.01 h
    expect(Number(r.C![0]!.authorizations_without_rate)).toBe(r.B!.filter((x) => x.rate_cents === null).length);
  });
});
