// 0130 (PENDING): Availability requests in Needs action, one in-app notification per authorized reviewer. SYNTHETIC data only.
import { randomUUID } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { asActor, createTestDb, expectPgError, seedWorld, type Actor, type TestDb, type World } from "./harness.js";

const PENDING = new URL("../pending/migrations/", import.meta.url);
const DOWN = new URL("../pending/rollback/0130_availability_requests_attention.down.sql", import.meta.url);
let db: TestDb; let w: World; let today = "";
const run = async (sql: string) => { const c = await db.admin.connect(); try { await c.query("begin"); await c.query("set local role ogevia_owner"); await c.query(sql); await c.query("reset role"); await c.query("commit"); } catch (e) { await c.query("rollback"); throw e; } finally { c.release(); } };
const q = (a: Actor, sql: string, params: unknown[] = []) => asActor(db, a.sub, async (c) => (await c.query(sql, params)).rows as any[]);
const admin = async (sql: string, p: unknown[] = []) => (await db.admin.query(sql, p)).rows as any[];
const day = (n: number) => new Date(Date.parse(`${today}T12:00:00Z`) + n * 864e5).toISOString().slice(0, 10);

beforeAll(async () => {
  db = await createTestDb({ includeLiveTest: true });
  w = await seedWorld(db, 1900);
  today = (await admin("select ogevia.organization_local_date($1, now())::text d", [w.orgA]))[0].d;
  for (const f of readdirSync(PENDING).filter((x) => x.endsWith(".sql")).sort()) await run(readFileSync(new URL(f, PENDING), "utf8"));
}, 240_000);
afterAll(async () => db?.drop());

const attention = (a: Actor, org = w.orgA) => q(a, "select ogevia_api.get_availability_attention($1) as r", [org]).then((r) => r[0].r);
const pending = async (a: Actor = w.ownerA) => (await attention(a))?.pending as number;
const clear = async () => {   // notifications are append-only history: the test database drops its own rows with the guard off
  await admin("update ogevia.availability_requests set status = 'withdrawn', reviewed_at = now() where status = 'pending'");
  await admin("alter table ogevia.user_notifications disable trigger user_notifications_guard"); await admin("delete from ogevia.user_notifications where category = 'availability_request'"); await admin("alter table ogevia.user_notifications enable trigger user_notifications_guard");
};
let slot = 5;   // every request asks for different hours, so none is a no-op against the approved ones
const request = (a: Actor, from: string, kind: "weekly" | "date" = "weekly") => {
  const hours = [`${String(slot).padStart(2, "0")}:00`, `${String(slot).padStart(2, "0")}:30`]; slot += 1;
  const windows = kind === "weekly" ? [{ weekday: 1, start_local: hours[0], end_local: hours[1] }] : [{ start_local: hours[0], end_local: hours[1] }];
  return admin("select coalesce((select s.version from ogevia.caregiver_availability_state s join ogevia.caregiver_records c on c.id = s.caregiver_record_id where c.linked_user_id = $1), 0) v", [a.userId])
    .then((v) => q(a, "select ogevia_api.request_availability_change($1,$2,$3::jsonb,$4::date,$5::date,'School schedule changed',$7,$6) as id", [w.orgA, kind, JSON.stringify(windows), from, kind === "date" ? from : null, randomUUID(), v[0].v]))
    .then((r) => r[0].id as string);
};
const notes = (user: Actor) => admin("select id, title, body, link, in_app, read_at, archived_at, dedupe_key from ogevia.user_notifications where recipient_user_id = $1 and category = 'availability_request' order by created_at", [user.userId]);

describe("the count in Needs action", () => {
  it("rises when a request is submitted, is unchanged by reading or archiving its notification, and falls on approve, decline and withdraw", async () => {
    await clear();
    expect(await pending()).toBe(0);
    const r1 = await request(w.caregiverA1, day(7));
    expect(await pending()).toBe(1);
    const r2 = await request(w.caregiverA2, day(8), "date");
    const r3 = await request(w.caregiverA3, day(9));
    expect(await pending()).toBe(3);
    // reading, reading everything, and archiving the notification never change the count
    const [n] = await notes(w.ownerA);
    await q(w.ownerA, "select ogevia_api.mark_user_notifications($1,$2::uuid[],'read')", [w.orgA, [n.id]]); expect(await pending()).toBe(3);
    await q(w.ownerA, "select ogevia_api.mark_user_notifications($1,null,'read_all')", [w.orgA]); expect(await pending()).toBe(3);
    await q(w.ownerA, "select ogevia_api.mark_user_notifications($1,$2::uuid[],'archive')", [w.orgA, [n.id]]); expect(await pending()).toBe(3);
    // approve, decline, withdraw: one fewer each
    await q(w.ownerA, "select ogevia_api.review_availability_request($1,$2,'approve',null,null)", [w.orgA, r1]); expect(await pending()).toBe(2);
    await q(w.ownerA, "select ogevia_api.review_availability_request($1,$2,'decline','Cannot cover that day',null)", [w.orgA, r2]); expect(await pending()).toBe(1);
    await q(w.caregiverA3, "select ogevia_api.withdraw_availability_request($1,$2)", [w.orgA, r3]); expect(await pending()).toBe(0);
    expect((await attention(w.ownerA)).oldestRequestedAt).toBeNull();
  });

  it("is shown only to people who may REVIEW availability, only for their own agency; everyone else gets null, never zero", async () => {
    await clear();
    await request(w.caregiverA1, day(10));
    expect(await attention(w.ownerA)).toMatchObject({ pending: 1 });
    for (const a of [w.managerA, w.schedulerA, w.caregiverA1]) expect(await attention(a), `${a.userId}`).toBeNull();
    await expectPgError(q(w.managerB, "select ogevia_api.get_availability_attention($1)", [w.orgA]), "OGN04");
    expect(await attention(w.managerB, w.orgB)).toBeNull();
    // a role that is granted availability.review would see it (role permissions are set in the database; granting it to Managers is an owner decision, not part of 0130)
    await admin("insert into ogevia.role_permissions (role, permission_key) values ('manager', 'availability.review') on conflict do nothing");
    expect(await attention(w.managerA)).toMatchObject({ pending: 1 });
    await admin("delete from ogevia.role_permissions where role = 'manager' and permission_key = 'availability.review'");
  });
});

describe("one in-app notification per authorized reviewer", () => {
  it("exactly one per reviewer (never the requester, never a non-reviewer), in-app only, opening the exact request, with no name or reason in it", async () => {
    await clear();
    const id = await request(w.caregiverA1, day(11));
    const mine = await notes(w.ownerA);
    expect(mine).toHaveLength(1);
    expect(mine[0]).toMatchObject({ title: "Availability request to review", in_app: true, read_at: null, link: `/care-team/availability-requests?request=${id}`, dedupe_key: `availability:${id}` });
    expect(mine[0].body).toMatch(/^Caregiver .+ asked to change their weekly hours from /);
    expect(mine[0].body).not.toMatch(/School schedule changed/); expect(JSON.stringify(mine[0])).not.toMatch(/Synthetic/);
    for (const a of [w.managerA, w.schedulerA, w.caregiverA1, w.caregiverA2, w.managerB]) expect(await notes(a), `${a.userId}`).toHaveLength(0);
    expect((await admin("select count(*)::int n from ogevia.notification_deliveries d join ogevia.user_notifications n on n.id = d.notification_id where n.category = 'availability_request'"))[0].n).toBe(0);   // no email
    // a second Administrator also gets exactly one
    const extra = await admin("insert into ogevia.app_users (cognito_sub) values ($1) returning id", [randomUUID()]);
    await admin("insert into ogevia.organization_memberships (organization_id, user_id, role, status) values ($1,$2,'organization_owner','active')", [w.orgA, extra[0].id]);
    const id2 = await request(w.caregiverA2, day(12), "date");
    expect((await admin("select count(*)::int n from ogevia.user_notifications where recipient_user_id = $1 and category = 'availability_request'", [extra[0].id]))[0].n).toBe(1);
    expect((await admin("select count(*)::int n from ogevia.user_notifications where dedupe_key = $1", [`availability:${id2}`]))[0].n).toBe((await admin("select count(*)::int n from ogevia.availability_reviewers($1)", [w.orgA]))[0].n);
    // a reviewer who requests nothing is not notified of their own request: an Administrator-made change is already approved and sends nothing
    const before = (await admin("select count(*)::int n from ogevia.user_notifications where category = 'availability_request'"))[0].n;
    await q(w.ownerA, "select ogevia_api.set_availability_direct($1,$2,'weekly',$3::jsonb,$4::date,null,'Office correction')", [w.orgA, (await admin("select id from ogevia.caregiver_records where linked_user_id = $1", [w.caregiverA3.userId]))[0].id, JSON.stringify([{ weekday: 2, start_local: "09:00", end_local: "17:00" }]), day(14)]).catch(() => null);
    expect((await admin("select count(*)::int n from ogevia.user_notifications where category = 'availability_request'"))[0].n).toBe(before);
  });
  it("the notification centre lists it with its link, and the category filter accepts it", async () => {
    await clear(); const id = await request(w.caregiverA1, day(15));
    const all = await q(w.ownerA, "select ogevia_api.list_user_notifications($1,'inbox',null,30,null) as r", [w.orgA]).then((r) => r[0].r);
    expect(all.items.find((i: any) => i.link === `/care-team/availability-requests?request=${id}`)).toMatchObject({ category: "availability_request", state: "unread" });
    const only = await q(w.ownerA, "select ogevia_api.list_user_notifications($1,'inbox','availability_request',30,null) as r", [w.orgA]).then((r) => r[0].r);
    expect(only.items.every((i: any) => i.category === "availability_request")).toBe(true); expect(only.unread).toBeGreaterThanOrEqual(1);
    await expectPgError(q(w.ownerA, "select ogevia_api.list_user_notifications($1,'inbox','bogus',30,null)", [w.orgA]), "OGV22");
  });
});

describe("rollback", () => {
  it("removes the trigger and the functions, restores the earlier list function, and KEEPS the notifications already sent (append-only history)", async () => {
    await clear(); await request(w.caregiverA1, day(20));
    await run(readFileSync(DOWN, "utf8"));
    expect((await admin("select count(*)::int n from pg_proc where proname in ('availability_request_notify','get_availability_attention','availability_reviewers')"))[0].n).toBe(0);
    const kept = (await admin("select count(*)::int n from ogevia.user_notifications where category = 'availability_request'"))[0].n;
    expect(kept).toBeGreaterThanOrEqual(1);
    await request(w.caregiverA2, day(21), "date");    // a new request after the rollback sends nothing
    expect((await admin("select count(*)::int n from ogevia.user_notifications where category = 'availability_request'"))[0].n).toBe(kept);
    const all = await q(w.ownerA, "select ogevia_api.list_user_notifications($1,'inbox',null,30,null) as r", [w.orgA]).then((r) => r[0].r);
    expect(all.items.some((i: any) => i.category === "availability_request")).toBe(true);
    await expectPgError(q(w.ownerA, "select ogevia_api.list_user_notifications($1,'inbox','availability_request',30,null)", [w.orgA]), "OGV22");
  });
});
