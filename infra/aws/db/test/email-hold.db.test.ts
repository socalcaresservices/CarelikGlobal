// PRD_EMAIL_HOLD.sql / PRD_EMAIL_RESTORE.sql (production email stage): the hold parks every deliverable email row (notification emails and coverage digests) so the new email function never sends or
// fails the backlog; it touches nothing else; it is repeatable; restore returns only the held rows. Runs the REAL reviewed files against the migrated schema. SYNTHETIC data only.
import { randomUUID } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createTestDb, seedWorld, type TestDb, type World } from "./harness.js";

const PENDING = new URL("../pending/migrations/", import.meta.url);
const TOOLS = new URL("../../../../docs/releases/2026-11-20-test-plan/toolchain/", import.meta.url);
const HOLD = readFileSync(new URL("PRD_EMAIL_HOLD.sql", TOOLS), "utf8"); const RESTORE = readFileSync(new URL("PRD_EMAIL_RESTORE.sql", TOOLS), "utf8");
let db: TestDb; let w: World;
const run = async (sql: string) => { const c = await db.admin.connect(); try { await c.query("begin"); await c.query("set local role ogevia_owner"); await c.query(sql); await c.query("reset role"); await c.query("commit"); } catch (e) { await c.query("rollback"); throw e; } finally { c.release(); } };
const admin = async (sql: string, p: unknown[] = []) => (await db.admin.query(sql, p)).rows as any[];
const delivery = async (status: string, code: string | null = null) => {
  const n = (await admin("insert into ogevia.user_notifications (organization_id, recipient_user_id, category, title, body, dedupe_key) values ($1,$2,'cover_shift','Open shift','A shift is open',$3) returning id", [w.orgA, w.caregiverA1.userId, randomUUID()]))[0].id;
  return (await admin("insert into ogevia.notification_deliveries (organization_id, notification_id, channel, status, last_error_code) values ($1,$2,'email',$3,$4) returning id", [w.orgA, n, status, code]))[0].id as string;
};
const state = async (id: string) => (await admin("select status, last_error_code from ogevia.notification_deliveries where id = $1", [id]))[0];
// A file with its own begin/commit goes through the simple-query protocol (no parameters), exactly as psql -f runs it.
const sql = async (text: string) => { await db.admin.query(text); };

beforeAll(async () => {
  db = await createTestDb({ includeLiveTest: true }); w = await seedWorld(db, 7100);
  for (const file of readdirSync(PENDING).filter((x) => x.endsWith(".sql")).sort()) await run(readFileSync(new URL(file, PENDING), "utf8"));
}, 300_000);
afterAll(async () => db?.drop());

describe("production email backlog hold", () => {
  it("holds queued, retry and stale-sending email rows, leaves sent, failed and other skipped rows alone, and records an audit event per held row", async () => {
    const q = await delivery("queued"), r = await delivery("retry"), s = await delivery("sending"), sent = await delivery("sent"), f = await delivery("failed", "recipient_refused"), noEmail = await delivery("skipped", "no_email");
    const rep = (await admin("insert into ogevia.coverage_exception_reports (organization_id, report_date, blocking_count, warning_count, shifts_affected, rows) values ($1, current_date, 1, 0, 1, '[]') returning id", [w.orgA]))[0].id;
    const cov = (await admin("insert into ogevia.coverage_report_deliveries (organization_id, report_id, recipient_user_id, status) values ($1,$2,$3,'queued') returning id", [w.orgA, rep, w.caregiverA1.userId]))[0].id;
    await sql(HOLD);
    for (const id of [q, r, s]) expect(await state(id)).toEqual({ status: "skipped", last_error_code: "held_before_email" });
    expect(await state(sent)).toEqual({ status: "sent", last_error_code: null }); expect(await state(f)).toEqual({ status: "failed", last_error_code: "recipient_refused" }); expect(await state(noEmail)).toEqual({ status: "skipped", last_error_code: "no_email" });
    expect((await admin("select status, last_error_code from ogevia.coverage_report_deliveries where id = $1", [cov]))[0]).toEqual({ status: "skipped", last_error_code: "held_before_email" });
    expect((await admin("select count(*)::int n from ogevia.notification_delivery_events where event = 'skipped' and detail = 'held_before_email' and delivery_id = any($1)", [[q, r, s]]))[0].n).toBe(3);
  });
  it("after the hold the email claim has nothing to send, and the hold is repeatable (a second run holds nothing new)", async () => {
    const c = await db.admin.connect();
    try { await c.query("begin"); await c.query("set local role ogevia_app"); expect((await c.query("select count(*)::int n from ogevia_api.system_email_claim(20)")).rows[0].n).toBe(0); await c.query("commit"); } finally { c.release(); }
    const before = (await admin("select count(*)::int n from ogevia.notification_deliveries where last_error_code = 'held_before_email'"))[0].n;
    await sql(HOLD);
    expect((await admin("select count(*)::int n from ogevia.notification_deliveries where last_error_code = 'held_before_email'"))[0].n).toBe(before);
  });
  it("a row queued after the hold is held by the next run, and the hold file contains no delete, drop or truncate", async () => {
    const late = await delivery("queued"); await sql(HOLD); expect((await state(late)).status).toBe("skipped");
    expect(HOLD.split("\n").filter((l) => !l.trim().startsWith("--")).join("\n")).not.toMatch(/\b(delete|drop|truncate|alter|grant|revoke)\b/i);
  });
  it("restore puts back only the held rows (never an unrelated skipped row)", async () => {
    const held = await delivery("queued"); await sql(HOLD); const other = await delivery("skipped", "suppressed");
    await sql(RESTORE);
    expect(await state(held)).toEqual({ status: "queued", last_error_code: null }); expect(await state(other)).toEqual({ status: "skipped", last_error_code: "suppressed" });
    expect((await admin("select count(*)::int n from ogevia.notification_deliveries where last_error_code = 'held_before_email'"))[0].n).toBe(0);
  });
});
