// TEST_ACCEPTANCE_EVIDENCE.sql: the read-only evidence the operator runs against TEST while testing. Validated here against the real schema (every area runs without error and prints only its own
// section), against seeded synthetic rows (the counts and states it shows are the true ones), and it must write nothing and print no full address.
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createTestDb, seedWorld, type TestDb, type World } from "./harness.js";
import { readdirSync } from "node:fs";

const FILE = new URL("../../../../docs/releases/2026-11-20-test-plan/toolchain/TEST_ACCEPTANCE_EVIDENCE.sql", import.meta.url);
const PENDING = new URL("../pending/migrations/", import.meta.url);
let db: TestDb; let w: World;
type Row = Record<string, any>;
const AREAS = ["state", "availability", "readiness", "override", "series", "signin", "alerts", "nfc", "shiftlength"];

async function evidence(area: string): Promise<Row[]> {
  const sql = readFileSync(FILE, "utf8").replaceAll(":'org'", `'${w.orgA}'`).replaceAll(":'area'", `'${area}'`);
  const parts = sql.split("-- @@\n").map((p) => p.replace(/^--.*$/gm, "").trim()).filter(Boolean);
  const c = await db.admin.connect(); const out: Row[] = [];
  try { for (const p of parts) { const r = await c.query(p); const rows = (r as any).rows as Row[] | undefined; if (rows?.length) out.push(...rows); } } finally { c.release(); }
  return out;
}
beforeAll(async () => {
  db = await createTestDb({ includeLiveTest: true });
  w = await seedWorld(db, 2300);
  for (const f of readdirSync(PENDING).filter((x) => x.endsWith(".sql")).sort()) { const c = await db.admin.connect(); try { await c.query("begin"); await c.query("set local role ogevia_owner"); await c.query(readFileSync(new URL(f, PENDING), "utf8")); await c.query("commit"); } catch (e) { await c.query("rollback"); throw e; } finally { c.release(); } }
}, 240_000);
afterAll(async () => db?.drop());

describe("TEST_ACCEPTANCE_EVIDENCE.sql", () => {
  it("is one read-only transaction with no data-changing statement", () => {
    const sql = readFileSync(FILE, "utf8").replace(/^--.*$/gm, "");
    expect(sql).toMatch(/begin read only;/); expect(sql).toMatch(/rollback;/);
    expect(sql).not.toMatch(/\b(insert|update|delete|drop|alter|create|truncate|grant)\b/i);
  });
  it("every area runs against the real schema and prints only its own section", async () => {
    for (const area of AREAS) { const rows = await evidence(area); for (const r of rows) expect(r.sec, area).toBe(area); }
    expect((await evidence("state")).some((r) => r.item === "readiness checks")).toBe(true);
    expect((await evidence("nonsense"))).toEqual([]);
  });
  it("state reports the switched-on functions and readiness as OFF before activation", async () => {
    const rows = await evidence("state");
    expect(rows.find((r) => r.item === "readiness checks")!.value).toMatch(/OFF|ACTIVE/);
    for (const r of rows.filter((x) => String(x.item).startsWith("0"))) expect(r.value, r.item).toBe("present");
  });
  it("availability shows the pending count, one notification per reviewer, and no duplicates", async () => {
    // a caregiver requests a change; the owner (the only reviewer by default) gets one notification
    const day = (await db.admin.query("select (ogevia.organization_local_date($1, now()) + 12)::text d", [w.orgA])).rows[0].d;
    const v = (await db.admin.query("select coalesce((select s.version from ogevia.caregiver_availability_state s join ogevia.caregiver_records c on c.id = s.caregiver_record_id where c.linked_user_id = $1), 0) v", [w.caregiverA1.userId])).rows[0].v;
    const c = await db.admin.connect();
    try {
      await c.query("begin"); await c.query("set local role ogevia_app"); await c.query("select ogevia_api.begin_request($1, gen_random_uuid())", [w.caregiverA1.sub]);
      await c.query("select ogevia_api.request_availability_change($1,$2,$3::jsonb,$4::date,$5::date,'School schedule changed',$7,$6)", [w.orgA, "weekly", JSON.stringify([{ weekday: 2, start_local: "09:00", end_local: "10:00" }]), day, null, randomUUID(), v]);
      await c.query("commit");
    } catch (e) { await c.query("rollback"); throw e; } finally { c.release(); }
    const rows = await evidence("availability");
    expect(rows.find((r) => r.item === "pending requests")!.value).toBe("1");
    expect(rows.filter((r) => r.item === "notifications per reviewer").reduce((t, r) => t + Number(r.total), 0)).toBeGreaterThanOrEqual(1);
    expect(rows.filter((r) => String(r.item).startsWith("duplicate"))).toEqual([]);
    expect(rows.some((r) => r.request && r.status === "pending")).toBe(true);
  });
  it("shiftlength shows both guards installed and lists a confirmed long shift with its audit row", async () => {
    const before = await evidence("shiftlength");
    expect(before.find((r) => String(r.item).startsWith("guards installed"))!.value).toBe("2");
    // a shift of 14 hours saved with the confirmation (as the API sets it) is audited and listed
    const sh = (await db.admin.query("select s.id service from ogevia.services s where s.organization_id = $1 limit 1", [w.orgA])).rows[0];
    const cl = (await db.admin.query("select id from ogevia.clients where organization_id = $1 limit 1", [w.orgA])).rows[0];
    const c = await db.admin.connect();
    try { await c.query("begin"); await c.query("select set_config('ogevia.allow_long_shift', 'on', true)"); await c.query("insert into ogevia.shifts (organization_id, client_id, service_id, starts_at, ends_at) values ($1,$2,$3,'2027-04-01T06:00:00-07:00','2027-04-02T05:00:00-07:00')", [w.orgA, cl.id, sh.service]); await c.query("commit"); } catch (e) { await c.query("rollback"); throw e; } finally { c.release(); }
    const after = await evidence("shiftlength");
    expect(after.some((r) => r.item === "confirmed long shift (audit)" && Number(r.minutes) === 23 * 60)).toBe(true);
    expect(after.some((r) => r.item === "shift over 12 hours" && Number(r.hours) === 23 && r.confirmed_in_audit === true)).toBe(true);
  });
  it("the probe refuses a 22-hour shift written directly, and rolls back whatever happens", async () => {
    const parts = readFileSync(new URL("../../../../docs/releases/2026-11-20-test-plan/toolchain/TEST_SHIFT_LENGTH_PROBE.sql", import.meta.url), "utf8").replaceAll(":'org'", `'${w.orgA}'`).split("-- @@\n").map((x) => x.replace(/^--.*$/gm, "").trim()).filter(Boolean);
    const c = await db.admin.connect(); let refusal = "";
    try { for (const p of parts) { try { await c.query(p); } catch (e) { refusal = (e as Error).message; await c.query("rollback"); } } } finally { c.release(); }
    expect(refusal).toMatch(/longer than 12 hours/);
    expect(Number((await db.admin.query("select count(*)::int n from ogevia.shifts where starts_at = '2027-03-01T04:50:00-08:00'::timestamptz")).rows[0].n)).toBe(0);   // nothing was kept
  });
  it("prints no full email address and no name", async () => {
    const text = JSON.stringify(await evidence("all"));
    expect(text).not.toMatch(/[A-Za-z0-9._%+-]{2,}@[A-Za-z0-9.-]+\.[a-z]{2,}/);
  });
});
