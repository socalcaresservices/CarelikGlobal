// 0158: "Send offer" on a care request tells the caregiver in the Caregiver Portal, who can then accept or decline. SYNTHETIC data only.
//   * one in-app notification per offered caregiver (category care_offer, link /availability), text = service and local date and time (no client name, code or address)
//   * the caregiver sees it in the notification centre AND the offer in "opportunities", and accepting works
//   * a caregiver without a linked login gets nothing and the offer still succeeds; no email or text is created; permissions and tenants are unchanged
//   * the rollback restores the old behaviour and keeps the notifications already written
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import type pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { asActor, createTestDb, expectPgError, freshClient, seedWorld, type Actor, type TestDb, type World } from "./harness.js";

const PENDING = new URL("../pending/migrations/", import.meta.url);
const DOWN = readFileSync(new URL("../pending/rollback/0158_care_offer_notification.down.sql", import.meta.url), "utf8");
let db: TestDb; let w: World; let fx: { client: string; service: string }; let token: string; let day = 5;
const sha = (v: string) => createHash("sha256").update(v, "hex").digest("hex");
const admin = async (sql: string, p: unknown[] = []) => (await db.admin.query(sql, p)).rows as any[];
const runOwner = async (sql: string) => { const c = await db.admin.connect(); try { await c.query("begin"); await c.query("set local role ogevia_owner"); await c.query(sql); await c.query("reset role"); await c.query("commit"); } catch (e) { await c.query("rollback"); throw e; } finally { c.release(); } };
async function asPublic<T>(fn: (c: pg.PoolClient) => Promise<T>) { const c = await db.admin.connect(); try { await c.query("begin"); await c.query("set local role ogevia_app"); const r = await fn(c); await c.query("commit"); return r; } catch (e) { await c.query("rollback"); throw e; } finally { c.release(); } }
async function request() {
  day += 1;
  const s = (await admin(`select (date_trunc('day', now()) + interval '${day} days 18 hours')::text a, (date_trunc('day', now()) + interval '${day} days 22 hours')::text b`))[0];
  const r = await asPublic(async (c) => (await c.query("select * from ogevia_api.public_create_care_request($1,$2,$3,$4,'n',$5)", [sha(token), fx.service, s.a, s.b, randomUUID()])).rows[0]);
  return r.request_id as string;
}
const recordOf = async (a: Actor) => (await admin("select id from ogevia.caregiver_records where organization_id=$1 and linked_user_id=$2", [w.orgA, a.userId]))[0].id as string;
const offer = (a: Actor, req: string, rec: string, org = w.orgA) =>
  asActor(db, a.sub, async (c) => (await c.query("select ogevia_api.send_care_offer($1,$2,$3,$4) id", [org, req, rec, sha(randomBytes(32).toString("hex"))])).rows[0].id as string);
const notes = (a: Actor) => admin("select category, title, body, link, in_app from ogevia.user_notifications where recipient_user_id=$1 and category='care_offer' order by created_at", [a.userId]);
const center = (a: Actor, category: string | null = null) => asActor(db, a.sub, async (c) => (await c.query("select ogevia_api.list_user_notifications($1,'inbox',$2,30,null) r", [w.orgA, category])).rows[0].r as { unread: number; items: any[] });
const opportunities = (a: Actor) => asActor(db, a.sub, async (c) => (await c.query("select * from ogevia_api.list_my_care_opportunities($1)", [w.orgA])).rows as any[]);
const outbox = async () => Number((await admin("select (select count(*) from ogevia.notification_deliveries)::int n"))[0].n);

beforeAll(async () => {
  db = await createTestDb({ includeLiveTest: true }); w = await seedWorld(db, 700);
  fx = await freshClient(db, w, w.caregiverA1, 9000, w.orgA, { before: 10, after: 60 });
  for (const f of readdirSync(PENDING).filter((x) => x.endsWith(".sql")).sort()) await runOwner(readFileSync(new URL(f, PENDING), "utf8"));
  await admin("update ogevia.caregiver_records set status='active' where organization_id=$1", [w.orgA]);
  token = randomBytes(32).toString("hex");
  await asActor(db, w.managerA.sub, (c) => c.query("select ogevia_api.create_client_care_portal($1,$2,$3,null)", [w.orgA, fx.client, sha(token)]));
}, 300_000);
afterAll(async () => db?.drop());

describe("0158: Send offer notifies the caregiver", () => {
  it("one in-app notification per caregiver, with service and local time only; the caregiver sees it, sees the offer, and can accept", async () => {
    const req = await request(); const before = await outbox();
    const r1 = await recordOf(w.caregiverA1); const r2 = await recordOf(w.caregiverA2);
    const o1 = await offer(w.managerA, req, r1); await offer(w.managerA, req, r2);   // both caregivers at the same time
    for (const a of [w.caregiverA1, w.caregiverA2]) {
      const n = await notes(a);
      expect(n).toHaveLength(1);
      expect(n[0]).toMatchObject({ category: "care_offer", link: "/availability", in_app: true });
      expect(n[0].body).toMatch(/to /); expect(n[0].body).toMatch(/accept or decline/i);
    }
    const codes = (await admin("select client_code, coalesce(caregiver_display_code,'') d from ogevia.clients where id=$1", [fx.client]))[0];
    const joined = (await notes(w.caregiverA1)).map((x) => `${x.title} ${x.body}`).join(" ");
    expect(joined).not.toContain(codes.client_code); if (codes.d) expect(joined).not.toContain(codes.d);
    const c1 = await center(w.caregiverA1, "care_offer");
    expect(c1.unread).toBeGreaterThanOrEqual(1); expect(c1.items[0]).toMatchObject({ category: "care_offer", link: "/availability", state: "unread" });
    expect(await center(w.caregiverA3, "care_offer")).toMatchObject({ items: [] });          // a caregiver who was not offered the work sees nothing
    expect((await opportunities(w.caregiverA1)).map((x) => x.offer_id)).toContain(o1);
    const status = await asActor(db, w.caregiverA1.sub, async (c) => (await c.query("select ogevia_api.respond_my_care_opportunity($1,$2,true,null) s", [w.orgA, o1])).rows[0].s);
    expect(status).toBe("available");
    expect(await outbox()).toBe(before);                                                    // in-app only: no email or text was queued
  });
  it("a caregiver with no linked login gets no notification and the offer still succeeds", async () => {
    const req = await request();
    const rec = (await admin("insert into ogevia.caregiver_records (organization_id, linked_user_id, caregiver_code, first_name, last_name, status) values ($1,null,'UNL-0158','Synthetic','Unlinked','active') returning id", [w.orgA]))[0].id as string;
    const id = await offer(w.managerA, req, rec);
    expect(id).toBeTruthy();
    expect((await admin("select count(*)::int n from ogevia.user_notifications where category='care_offer' and body is not null and dedupe_key like $1", [`care_offer:${id}:%`]))[0].n).toBe(0);
  });
  it("permissions and tenants are unchanged: a caregiver cannot send an offer, another agency's manager is refused", async () => {
    const req = await request(); const r3 = await recordOf(w.caregiverA3);
    await expectPgError(offer(w.caregiverA1, req, r3), "OGA03");
    await expectPgError(offer(w.managerB, req, r3, w.orgA), "OGA03");
    expect(await notes(w.caregiverA3)).toHaveLength(0);
  });
});

describe("0158 rollback", () => {
  it("restores the old behaviour (no notification) and keeps the notifications already written", async () => {
    const kept = (await notes(w.caregiverA1)).length;
    await runOwner(DOWN);
    const req = await request(); await offer(w.managerA, req, await recordOf(w.caregiverA3));
    expect(await notes(w.caregiverA3)).toHaveLength(0);
    expect((await notes(w.caregiverA1)).length).toBe(kept);
    expect((await center(w.caregiverA1)).items.some((i) => i.category === "care_offer")).toBe(true);
  });
});
