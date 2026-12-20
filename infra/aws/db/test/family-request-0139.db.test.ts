// 0139 (PENDING): a retried family request adds no second staff alert (DEF-003), and a request that overlaps a visit already scheduled for the same client is refused (DEF-007).
// Builds on 0135, 0136 and 0138. SYNTHETIC data only.
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import type pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { asActor, createTestDb, expectPgError, freshClient, seedWorld, type TestDb, type World } from "./harness.js";

let db: TestDb; let w: World;
const sha = (v: string) => createHash("sha256").update(v, "hex").digest("hex");
const admin = async (sql: string, p: unknown[] = []) => (await db.admin.query(sql, p)).rows as any[];
async function asPublic<T>(fn: (c: pg.PoolClient) => Promise<T>) { const c = await db.admin.connect(); try { await c.query("begin"); await c.query("set local role ogevia_app"); const r = await fn(c); await c.query("commit"); return r; } catch (e) { await c.query("rollback"); throw e; } finally { c.release(); } }
async function runFile(rel: string) {
  const c = await db.admin.connect();
  try { await c.query("begin"); await c.query("set local role ogevia_owner"); await c.query(readFileSync(new URL(rel, import.meta.url), "utf8")); await c.query("reset role"); await c.query("commit"); }
  catch (e) { await c.query("rollback"); throw e; } finally { c.release(); }
}
let fx: { client: string; service: string }; let other: { client: string; service: string };
let token: string; let otherToken: string; let day = 5;
const OVERLAP = /overlaps a visit already scheduled for this client/;
/** A 4-hour window on a fresh future day (18:00 to 22:00), so tests do not collide with each other. */
async function window() {
  day += 1;
  return (await admin(`select (date_trunc('day', now()) + interval '${day} days 18 hours')::text a, (date_trunc('day', now()) + interval '${day} days 22 hours')::text b`))[0] as { a: string; b: string };
}
const create = (tok: string, svc: string, a: string, b: string, key: string = randomUUID()) =>
  asPublic(async (c) => (await c.query("select * from ogevia_api.public_create_care_request($1,$2,$3,$4,'n',$5)", [sha(tok), svc, a, b, key])).rows[0] as { request_id: string; status: string; short_notice: boolean });
const check = (tok: string, a: string, b: string) => asPublic(async (c) => (await c.query("select overlap from ogevia_api.public_check_care_request_overlap($1,$2,$3)", [sha(tok), a, b])).rows[0].overlap as string);
const alerts = async (id: string) => Number((await admin("select count(*)::int n from ogevia.care_notifications where care_request_id=$1 and event_key='care_request_created'", [id]))[0].n);
const requestCount = async (client: string) => Number((await admin("select count(*)::int n from ogevia.care_requests where client_id=$1", [client]))[0].n);
async function shift(client: string, service: string, startsAt: string, endsAt: string, status = "scheduled") {
  const c = await db.admin.connect();
  try {
    await c.query("set session_replication_role = replica");
    return (await c.query("insert into ogevia.shifts (organization_id, client_id, service_id, caregiver_user_id, caregiver_record_id, starts_at, ends_at, status) values ($1,$2,$3,null,null,$4,$5,$6) returning id", [w.orgA, client, service, startsAt, endsAt, status])).rows[0].id as string;
  } finally { await c.query("set session_replication_role = origin"); c.release(); }
}
let recipients = 0;

beforeAll(async () => {
  db = await createTestDb(); w = await seedWorld(db, 600);
  fx = await freshClient(db, w, w.caregiverA1, 9000, w.orgA, { before: 10, after: 60 });
  other = await freshClient(db, w, w.caregiverA1, 9000, w.orgA, { before: 10, after: 60 });
  for (const f of ["0135_family_portal.sql", "0136_care_alerts_by_role.sql", "0138_care_request_decision.sql", "0139_family_request_overlap_and_alert_dedupe.sql"]) await runFile(`../pending/migrations/${f}`);
  token = randomBytes(32).toString("hex"); otherToken = randomBytes(32).toString("hex");
  await asActor(db, w.managerA.sub, (c) => c.query("select ogevia_api.create_client_care_portal($1,$2,$3,null)", [w.orgA, fx.client, sha(token)]));
  await asActor(db, w.managerA.sub, (c) => c.query("select ogevia_api.create_client_care_portal($1,$2,$3,null)", [w.orgA, other.client, sha(otherToken)]));
  recipients = Number((await admin("select count(distinct m.user_id)::int n from ogevia.organization_memberships m where m.organization_id=$1 and m.status='active' and exists(select 1 from ogevia.role_permissions rp where rp.role=m.role and rp.permission_key='care_requests.manage')", [w.orgA]))[0].n);
}, 240_000);
afterAll(async () => db?.drop());

describe("0139 DEF-003: a retry adds no second alert", () => {
  it("the first submit alerts every staff recipient once; the same key sent again (retry, double tap) returns the same request and adds nothing", async () => {
    expect(recipients).toBeGreaterThan(0);
    const { a, b } = await window(); const key = randomUUID();
    const first = await create(token, fx.service, a, b, key);
    expect(await alerts(first.request_id)).toBe(recipients);
    const again = await create(token, fx.service, a, b, key); const third = await create(token, fx.service, a, b, key);
    expect(again.request_id).toBe(first.request_id); expect(third.request_id).toBe(first.request_id);
    expect(await alerts(first.request_id)).toBe(recipients);
    expect(await requestCount(fx.client)).toBe(1);
  });
  it("control: a different key for a different time is a new request and does alert", async () => {
    const { a, b } = await window(); const r = await create(token, fx.service, a, b);
    expect(await alerts(r.request_id)).toBe(recipients);
  });
  it("concurrent identical submits make one request and one set of alerts", async () => {
    const { a, b } = await window(); const key = randomUUID();
    const results = await Promise.allSettled([create(token, fx.service, a, b, key), create(token, fx.service, a, b, key), create(token, fx.service, a, b, key)]);
    const ok = results.filter((r): r is PromiseFulfilledResult<any> => r.status === "fulfilled").map((r) => r.value.request_id);
    expect(ok.length).toBeGreaterThan(0); expect(new Set(ok).size).toBe(1);
    expect(await alerts(ok[0])).toBe(recipients);
  });
  it("a retry after the request was approved still returns it and adds nothing (replay never re-validates the old time)", async () => {
    const { a, b } = await window(); const key = randomUUID(); const first = await create(token, fx.service, a, b, key);
    await asActor(db, w.managerA.sub, (c) => c.query("select * from ogevia_api.decide_care_request($1,$2,'approved',null)", [w.orgA, first.request_id]));
    expect((await create(token, fx.service, a, b, key)).request_id).toBe(first.request_id);
    expect(await alerts(first.request_id)).toBe(recipients);
  });
});

describe("0139 DEF-007: no request over a visit already scheduled for the same client", () => {
  it("a request that overlaps a scheduled visit is refused with one plain message and creates nothing", async () => {
    const { a, b } = await window(); await shift(fx.client, fx.service, a, b);
    const before = await requestCount(fx.client);
    await expectPgError(create(token, fx.service, a, b), "OGV22", OVERLAP);
    expect(await requestCount(fx.client)).toBe(before);
  });
  it("partial overlap at either end is refused; adjacent times (end equals start) are allowed", async () => {
    const { a, b } = await window(); await shift(fx.client, fx.service, a, b);
    const day0 = (await admin(`select (${"'" + a + "'"}::timestamptz - interval '3 hours')::text s, (${"'" + b + "'"}::timestamptz + interval '3 hours')::text e, (${"'" + a + "'"}::timestamptz - interval '1 hour')::text s2, (${"'" + b + "'"}::timestamptz + interval '1 hour')::text e2`))[0];
    await expectPgError(create(token, fx.service, day0.s, day0.e2.replace(/.*/, (await admin(`select ('${a}'::timestamptz + interval '1 hour')::text t`))[0].t)), "OGV22", OVERLAP);
    await expectPgError(create(token, fx.service, (await admin(`select ('${b}'::timestamptz - interval '1 hour')::text t`))[0].t, day0.e), "OGV22", OVERLAP);
    const adjacentBefore = await create(token, fx.service, day0.s, a);
    expect(adjacentBefore.request_id).toBeTruthy();
    const adjacentAfter = await create(token, fx.service, b, day0.e);
    expect(adjacentAfter.request_id).toBeTruthy();
  });
  it("a cancelled visit does not block; another client's visit at the same time does not block and is never mentioned", async () => {
    const { a, b } = await window(); await shift(fx.client, fx.service, a, b, "cancelled");
    expect((await create(token, fx.service, a, b)).request_id).toBeTruthy();
    const w2 = await window(); await shift(other.client, other.service, w2.a, w2.b);
    expect((await create(token, fx.service, w2.a, w2.b)).request_id).toBeTruthy();
    await expectPgError(create(otherToken, other.service, w2.a, w2.b), "OGV22", /overlaps a visit already scheduled for this client\./);
  });
  it("the refusal text is the same for any overlap (no times, names or other clients in it)", async () => {
    const { a, b } = await window(); await shift(fx.client, fx.service, a, b);
    let msg = ""; try { await create(token, fx.service, a, b); } catch (e: any) { msg = e.message; }
    expect(msg).toBe("That time overlaps a visit already scheduled for this client.");
  });
});

describe("0139: the pre-submit check", () => {
  it("says visit, request or none; a rejected request is not an open request; other clients are ignored; a bad link is refused", async () => {
    const w1 = await window(); expect(await check(token, w1.a, w1.b)).toBe("none");
    const req = await create(token, fx.service, w1.a, w1.b);
    expect(await check(token, w1.a, w1.b)).toBe("request");
    await asActor(db, w.managerA.sub, (c) => c.query("select * from ogevia_api.decide_care_request($1,$2,'rejected','No caregiver that evening')", [w.orgA, req.request_id]));
    expect(await check(token, w1.a, w1.b)).toBe("none");
    const w2 = await window(); await shift(fx.client, fx.service, w2.a, w2.b);
    expect(await check(token, w2.a, w2.b)).toBe("visit");
    expect(await check(otherToken, w2.a, w2.b)).toBe("none");
    await expectPgError(check(randomBytes(32).toString("hex"), w2.a, w2.b), "OGN04");
  });
});

describe("0139 rollback", () => {
  it("restores the 0136 behaviour (a retry alerts again, overlap allowed) and drops the check function; the migration can then be applied again", async () => {
    await runFile("../pending/rollback/0139_family_request_overlap_and_alert_dedupe.down.sql");
    const { a, b } = await window(); const key = randomUUID(); await shift(fx.client, fx.service, a, b);
    const first = await create(token, fx.service, a, b, key); await create(token, fx.service, a, b, key);
    expect(await alerts(first.request_id)).toBe(recipients * 2);
    await expectPgError(check(token, a, b), "42883");
    await runFile("../pending/migrations/0139_family_request_overlap_and_alert_dedupe.sql");
    expect(await check(token, a, b)).toBe("visit");
  });
});
