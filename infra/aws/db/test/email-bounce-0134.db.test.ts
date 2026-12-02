// 0134 (PENDING): email bounce and complaint handling. A permanent bounce or a complaint suppresses an address; the outbox and the digest skip it; a delivery that bounced is marked failed with an audit row
// that holds only a masked address; staff see "bounced" on their own agency's caregiver only. SYNTHETIC data only.
import { randomUUID } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { asActor, createTestDb, seedWorld, type Actor, type TestDb, type World } from "./harness.js";

const PENDING = new URL("../pending/migrations/", import.meta.url);
const DOWN = new URL("../pending/rollback/0134_email_bounce_handling.down.sql", import.meta.url);
let db: TestDb; let w: World; let rec: string;
const ADDR = "Bounce.Test@Example.invalid";   // mixed case on purpose: matching is case-insensitive and trimmed
const run = async (sql: string) => { const c = await db.admin.connect(); try { await c.query("begin"); await c.query("set local role ogevia_owner"); await c.query(sql); await c.query("reset role"); await c.query("commit"); } catch (e) { await c.query("rollback"); throw e; } finally { c.release(); } };
const admin = async (sql: string, p: unknown[] = []) => (await db.admin.query(sql, p)).rows as any[];
const q = (a: Actor, sql: string, params: unknown[] = []) => asActor(db, a.sub, async (c) => (await c.query(sql, params)).rows as any[]);
/** The API login with no request identity, as the SNS-driven event path runs. */
const sys = async (sql: string, p: unknown[] = []) => { const c = await db.admin.connect(); try { await c.query("begin"); await c.query("set local role ogevia_app"); const r = await c.query(sql, p); await c.query("commit"); return r.rows as any[]; } catch (e) { await c.query("rollback"); throw e; } finally { c.release(); } };
const event = (kind: string, feedback: string, message: string | null, bounce: string | null, addrs: string[]) => sys("select ogevia_api.system_email_event($1,$2,$3,$4,$5::text[],now()) as r", [kind, feedback, message, bounce, addrs]).then((r) => r[0].r as { events: number; suppressed: number; deliveriesMarked: number });
const suppressed = async (e: string) => (await sys("select ogevia_api.email_is_suppressed($1) as s", [e]))[0].s as boolean;

beforeAll(async () => {
  db = await createTestDb({ includeLiveTest: true });
  w = await seedWorld(db, 7000);
  for (const file of readdirSync(PENDING).filter((x) => x.endsWith(".sql")).sort()) await run(readFileSync(new URL(file, PENDING), "utf8"));
  rec = (await admin("select id from ogevia.caregiver_records where linked_user_id = $1 and organization_id = $2", [w.caregiverA1.userId, w.orgA]))[0].id;
  await admin("insert into ogevia.caregiver_contacts (caregiver_record_id, organization_id, contact_email) values ($1,$2,$3) on conflict (caregiver_record_id) do update set contact_email = excluded.contact_email", [rec, w.orgA, ADDR]);
}, 300_000);
afterAll(async () => db?.drop());

describe("0134: what suppresses an address", () => {
  it("hashes the address lower-cased and trimmed, and masks it to the first letter and the domain", async () => {
    const r = (await admin("select ogevia.email_hash('  A@B.COM ') a, ogevia.email_hash('a@b.com') b, ogevia.email_masked('Jane.Doe@Example.COM') m"))[0];
    expect(r.a).toBe(r.b); expect(r.a).toMatch(/^[0-9a-f]{64}$/); expect(r.m).toBe("j***@example.com");
  });
  it("a transient bounce, an undetermined bounce and a reject are recorded but do not suppress", async () => {
    expect(await event("bounce", "fb-transient", null, "Transient", [ADDR])).toMatchObject({ events: 1, suppressed: 0 });
    expect(await event("bounce", "fb-undetermined", null, "Undetermined", [ADDR])).toMatchObject({ events: 1, suppressed: 0 });
    expect(await event("reject", "fb-reject", null, null, [ADDR])).toMatchObject({ events: 1, suppressed: 0 });
    expect(await suppressed(ADDR)).toBe(false);
    expect(Number((await admin("select count(*) n from ogevia.email_events"))[0].n)).toBe(3);
  });
  it("a permanent bounce suppresses it (case-insensitive); the same notification redelivered changes nothing", async () => {
    expect(await event("bounce", "fb-perm", "msg-x", "Permanent", [ADDR])).toMatchObject({ events: 1, suppressed: 1 });
    expect(await suppressed(ADDR.toLowerCase())).toBe(true); expect(await suppressed(`  ${ADDR.toUpperCase()} `)).toBe(true);
    expect(await event("bounce", "fb-perm", "msg-x", "Permanent", [ADDR])).toMatchObject({ events: 0, suppressed: 0 });
    const s = (await admin("select * from ogevia.email_suppressions"))[0];
    expect(s.reason).toBe("hard_bounce"); expect(s.event_count).toBe(1); expect(s.masked).toBe("b***@example.invalid");
    expect(JSON.stringify(await admin("select * from ogevia.email_suppressions"))).not.toContain("Bounce.Test");   // the address itself is never stored
  });
  it("a complaint suppresses and upgrades the reason; another address is untouched", async () => {
    await event("complaint", "fb-complaint", null, null, [ADDR]);
    expect((await admin("select reason, event_count from ogevia.email_suppressions"))[0]).toMatchObject({ reason: "complaint", event_count: 2 });
    expect(await suppressed("someone.else@example.invalid")).toBe(false);
  });
  it("refuses a malformed event and ignores a malformed address", async () => {
    await expect(event("explode", "fb-1", null, null, [ADDR])).rejects.toMatchObject({ code: "OGV22" });
    await expect(event("bounce", "", null, "Permanent", [ADDR])).rejects.toMatchObject({ code: "OGV22" });
    await expect(event("bounce", "fb-2", null, "Maybe", [ADDR])).rejects.toMatchObject({ code: "OGV22" });
    await expect(event("bounce", "fb-3", null, "Permanent", [])).rejects.toMatchObject({ code: "OGV22" });
    expect(await event("bounce", "fb-4", null, "Permanent", ["not an address", ""])).toMatchObject({ events: 0, suppressed: 0 });
  });
  it("the event log is append-only", async () => {
    await expect(db.admin.query("update ogevia.email_events set kind = 'reject'")).rejects.toMatchObject({ code: "OGC09" });
    await expect(db.admin.query("delete from ogevia.email_events")).rejects.toMatchObject({ code: "OGC09" });
  });
});

describe("0134: what a bounce does to the mail that was sent and to the mail that is queued", () => {
  const delivery = async (status: string, messageId: string | null) => {
    const n = (await admin("insert into ogevia.user_notifications (organization_id, recipient_user_id, category, title, body, dedupe_key) values ($1,$2,'cover_shift','Open shift','A shift is open',$3) returning id", [w.orgA, w.caregiverA1.userId, randomUUID()]))[0].id;
    return (await admin("insert into ogevia.notification_deliveries (organization_id, notification_id, channel, status, attempts, provider_message_id, sent_at) values ($1,$2,'email',$3,1,$4,case when $3 = 'sent' then now() end) returning id", [w.orgA, n, status, messageId]))[0].id as string;
  };
  it("a sent delivery whose message bounced permanently is marked failed with an audit row that holds only the masked address", async () => {
    const id = await delivery("sent", "ses-msg-1");
    expect(await event("bounce", "fb-d1", "ses-msg-1", "Permanent", [ADDR])).toMatchObject({ suppressed: 1, deliveriesMarked: 1 });
    expect((await admin("select status, last_error_code from ogevia.notification_deliveries where id = $1", [id]))[0]).toEqual({ status: "failed", last_error_code: "bounced" });
    expect(Number((await admin("select count(*) n from ogevia.notification_delivery_events where delivery_id = $1 and event = 'failed' and detail = 'hard_bounce'", [id]))[0].n)).toBe(1);
    const audit = await admin("select after_state::text s from ogevia.audit_events where action = 'notification.delivery_bounced' and entity_id = $1", [id]);
    expect(audit).toHaveLength(1); expect(audit[0].s).toContain("b***@example.invalid"); expect(audit[0].s.toLowerCase()).not.toContain("bounce.test");
    expect((await admin("select matched_delivery_id from ogevia.email_events where feedback_id = 'fb-d1'"))[0].matched_delivery_id).toBe(id);
  });
  it("a queued delivery to a suppressed address is skipped by the claim, never sent", async () => {
    const id = await delivery("queued", null);
    const claimed = await sys("select * from ogevia_api.system_email_claim(50)");
    expect(claimed.find((r) => r.delivery_id === id)).toBeUndefined();
    expect((await admin("select status, last_error_code from ogevia.notification_deliveries where id = $1", [id]))[0]).toEqual({ status: "skipped", last_error_code: "suppressed" });
  });
  it("an address that is not suppressed is still claimed", async () => {
    await admin("update ogevia.caregiver_contacts set contact_email = 'fine.address@example.invalid' where caregiver_record_id = $1", [rec]);
    const id = await delivery("queued", null);
    const claimed = await sys("select * from ogevia_api.system_email_claim(50)");
    expect(claimed.find((r) => r.delivery_id === id)?.to_email).toBe("fine.address@example.invalid");
    await admin("update ogevia.caregiver_contacts set contact_email = $2 where caregiver_record_id = $1", [rec, ADDR]);
  });
});

describe("0134: what staff can see", () => {
  it("an administrator of the agency sees the caregiver's contact address as bounced; the sign-in address is not", async () => {
    const r = (await q(w.managerA, "select ogevia_api.get_caregiver_email_status($1,$2) as r", [w.orgA, rec]))[0].r;
    expect(r.contactEmail).toMatchObject({ suppressed: true, reason: "complaint" })   // the earlier complaint upgraded the reason; expect(r.signinEmail.suppressed).toBe(false);
  });
  it("another agency's administrator and the caregiver cannot ask", async () => {
    await expect(q(w.managerB, "select ogevia_api.get_caregiver_email_status($1,$2) as r", [w.orgA, rec])).rejects.toThrow();
    await expect(q(w.caregiverA1, "select ogevia_api.get_caregiver_email_status($1,$2) as r", [w.orgA, rec])).rejects.toThrow();
  });
  it("no table or function is open to PUBLIC, and the tables cannot be read directly by the API login", async () => {
    expect(Number((await admin("select count(*) n from information_schema.routine_privileges where grantee = 'PUBLIC' and routine_name in ('system_email_event','email_is_suppressed','get_caregiver_email_status','email_hash','email_masked')"))[0].n)).toBe(0);
    await expect(sys("select * from ogevia.email_suppressions")).rejects.toMatchObject({ code: "42501" });
    await expect(sys("select * from ogevia.email_events")).rejects.toMatchObject({ code: "42501" });
  });
});

describe("0134 rollback", () => {
  it("restores the earlier claim, drops the new objects, and the outbox still works", async () => {
    await run(readFileSync(DOWN, "utf8"));
    expect(Number((await admin("select count(*) n from pg_class where relname in ('email_suppressions','email_events')"))[0].n)).toBe(0);
    expect(Number((await admin("select count(*) n from pg_proc where proname in ('system_email_event','email_is_suppressed','get_caregiver_email_status','email_hash','email_masked')"))[0].n)).toBe(0);
    const id = (await admin("insert into ogevia.user_notifications (organization_id, recipient_user_id, category, title, body, dedupe_key) values ($1,$2,'cover_shift','Open shift','A shift is open',$3) returning id", [w.orgA, w.caregiverA1.userId, randomUUID()]))[0].id;
    const d = (await admin("insert into ogevia.notification_deliveries (organization_id, notification_id, channel, status) values ($1,$2,'email','queued') returning id", [w.orgA, id]))[0].id;
    expect((await sys("select * from ogevia_api.system_email_claim(50)")).some((r) => r.delivery_id === d)).toBe(true);   // the pre-0134 behaviour: no suppression check, the address is claimed
  });
});
