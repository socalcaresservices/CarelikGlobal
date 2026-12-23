// 0159 (PENDING): Close request. The office closes an UNASSIGNED request nobody can cover; an internal reason is required (3 to 300 characters), offers waiting are cancelled,
// nothing is released because nothing was reserved, the family sees the status Closed and never the reason. Assigned and filled requests are refused. SYNTHETIC data only.
import { spawnSync } from "node:child_process";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import type pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { ADMIN_URL, asActor, createTestDb, expectPgError, freshClient, seedWorld, type TestDb, type World } from "./harness.js";

let db: TestDb; let w: World;
const sha = (v: string) => createHash("sha256").update(v, "hex").digest("hex");
const admin = async (sql: string, p: unknown[] = []) => (await db.admin.query(sql, p)).rows as any[];
async function asPublic<T>(fn: (c: pg.PoolClient) => Promise<T>) { const c = await db.admin.connect(); try { await c.query("begin"); await c.query("set local role ogevia_app"); const r = await fn(c); await c.query("commit"); return r; } catch (e) { await c.query("rollback"); throw e; } finally { c.release(); } }
const VERIFY = new URL("../../../../docs/releases/2026-11-20-test-plan/toolchain/VERIFY_PENDING.sql", import.meta.url).pathname;
function verify(expectState: "present" | "absent") {
  const u = new URL(ADMIN_URL); u.pathname = `/${db.name}`;
  const r = spawnSync("psql", ["-X", "-At", "-F", "|", "-v", "mig=0159", "-v", `expect=${expectState}`, "-f", VERIFY, u.toString()], { encoding: "utf8" });
  const lines = r.stdout.split("\n").filter((l) => l.includes("|"));
  return { stderr: r.stderr, failing: lines.filter((l) => l.includes("|f|")) };
}
async function runFile(rel: string) {
  const c = await db.admin.connect();
  try { await c.query("begin"); await c.query("set local role ogevia_owner"); await c.query(readFileSync(new URL(rel, import.meta.url), "utf8")); await c.query("reset role"); await c.query("commit"); }
  catch (e) { await c.query("rollback"); throw e; } finally { c.release(); }
}
let fx: { client: string; service: string }; let token: string; let day = 5;
async function request() {
  day += 1;
  const s = (await admin(`select (date_trunc('day', now()) + interval '${day} days 18 hours')::text a, (date_trunc('day', now()) + interval '${day} days 22 hours')::text b`))[0];
  const r = await asPublic(async (c) => (await c.query("select * from ogevia_api.public_create_care_request($1,$2,$3,$4,'n',$5)", [sha(token), fx.service, s.a, s.b, randomUUID()])).rows[0]);
  return r.request_id as string;
}
type Row = { status: string; decision: string | null; decision_reason: string | null; decided_at: string | null };
const decide = (a: { sub: string }, id: string, d: string, reason: string | null = null, org = w.orgA) =>
  asActor(db, a.sub, async (c) => (await c.query("select * from ogevia_api.decide_care_request($1,$2,$3,$4)", [org, id, d, reason])).rows[0] as Row);
const row = async (id: string) => (await admin("select status, decision, decision_reason, decided_at, decided_by from ogevia.care_requests where id=$1", [id]))[0];
const events = async (id: string, key: string) => Number((await admin("select count(*)::int n from ogevia.care_request_events where care_request_id=$1 and event_key=$2", [id, key]))[0].n);
const audits = async (id: string, action: string) => Number((await admin("select count(*)::int n from ogevia.audit_events where entity_id=$1 and action=$2", [id, action]))[0].n);
const reservations = async () => Number((await admin("select count(*)::int n from ogevia.authorization_reservations where released_at is null"))[0].n);
const familyList = async () => asPublic(async (c) => (await c.query("select * from ogevia_api.public_list_care_requests($1)", [sha(token)])).rows as any[]);
const familyOne = async (id: string) => asPublic(async (c) => (await c.query("select * from ogevia_api.public_get_care_request($1,$2)", [sha(token), id])).rows[0] as any);
const staffRow = async (id: string) => asActor(db, w.managerA.sub, async (c) => (await c.query("select * from ogevia_api.list_care_requests($1,null)", [w.orgA])).rows.find((r: any) => r.request_id === id) as any);

beforeAll(async () => {
  db = await createTestDb(); w = await seedWorld(db, 600);
  fx = await freshClient(db, w, w.caregiverA1, 9000, w.orgA, { before: 10, after: 60 });
  for (const f of ["0135_family_portal.sql", "0136_care_alerts_by_role.sql", "0138_care_request_decision.sql", "0159_close_care_request.sql"]) await runFile(`../pending/migrations/${f}`);
  token = randomBytes(32).toString("hex");
  await asActor(db, w.managerA.sub, (c) => c.query("select ogevia_api.create_client_care_portal($1,$2,$3,null)", [w.orgA, fx.client, sha(token)]));
}, 240_000);
afterAll(async () => db?.drop());

describe("0159: Close request", () => {
  it("closes an approved request nobody can cover: status closed, decision closed, reason, who and when, one event and one audit row, offers cancelled, nothing reserved or released", async () => {
    const id = await request(); await decide(w.managerA, id, "approved");
    const cg = (await admin("select id from ogevia.caregiver_records where linked_user_id=$1 and organization_id=$2", [w.caregiverA1.userId, w.orgA]))[0].id;
    await admin("insert into ogevia.care_request_offers(organization_id,care_request_id,caregiver_record_id,token_hash,status) values($1,$2,$3,$4,'sent')", [w.orgA, id, cg, randomBytes(32).toString("hex")]);
    await admin("update ogevia.care_requests set status='coverage_needed' where id=$1", [id]);
    const reserved = await reservations();
    const r = await decide(w.schedulerA, id, "closed", "  No caregiver can cover this time.  ");
    expect(r).toMatchObject({ status: "closed", decision: "closed", decision_reason: "No caregiver can cover this time." });
    const db1 = await row(id); expect(db1.decided_by).toBe(w.schedulerA.userId); expect(db1.decided_at).not.toBeNull();
    expect((await admin("select status from ogevia.care_request_offers where care_request_id=$1", [id]))[0].status).toBe("cancelled");
    expect(await reservations()).toBe(reserved);
    expect(await events(id, "request_closed_by_office")).toBe(1); expect(await audits(id, "care_request.closed")).toBe(1);
    expect((await admin("select reason from ogevia.audit_events where entity_id=$1 and action='care_request.closed'", [id]))[0].reason).toBe("No caregiver can cover this time.");
    expect(await staffRow(id)).toMatchObject({ status: "closed", decision: "closed", decision_reason: "No caregiver can cover this time." });
  });
  it("the family sees the status Closed and never the reason; no message to the family is queued", async () => {
    const id = await request(); const before = Number((await admin("select count(*)::int n from ogevia.care_notifications where care_request_id=$1 and recipient_type='client_portal'", [id]))[0].n);
    await decide(w.managerA, id, "closed", "Internal: caregiver pool is full this week");
    expect(await familyOne(id)).toMatchObject({ status: "closed", decision: "closed", decision_reason: null });
    expect((await familyList()).find((x) => x.request_id === id)).toMatchObject({ status: "closed", decision_reason: null });
    expect(Number((await admin("select count(*)::int n from ogevia.care_notifications where care_request_id=$1 and recipient_type='client_portal'", [id]))[0].n)).toBe(before);
  });
  it("needs a reason of 3 to 300 characters; nothing changes without one", async () => {
    const id = await request();
    await expectPgError(decide(w.managerA, id, "closed"), "OGV22"); await expectPgError(decide(w.managerA, id, "closed", "  "), "OGV22");
    await expectPgError(decide(w.managerA, id, "closed", "no"), "OGV22"); await expectPgError(decide(w.managerA, id, "closed", "x".repeat(301)), "OGV22");
    expect(await row(id)).toMatchObject({ status: "requested", decision: null });
  });
  it("allowed from New request, Offered to caregivers, Caregiver available and Coverage needed; refused for assigned, filled, cancelled by family and already closed", async () => {
    for (const status of ["requested", "offering", "accepted_pending_assignment", "coverage_needed"]) {
      const id = await request(); await admin("update ogevia.care_requests set status=$2 where id=$1", [id, status]);
      expect((await decide(w.managerA, id, "closed", "Not able to cover this")).status).toBe("closed");
    }
    for (const status of ["assigned", "filled", "client_cancelled", "closed"]) {
      const id = await request(); await admin("update ogevia.care_requests set status=$2 where id=$1", [id, status]);
      await expectPgError(decide(w.managerA, id, "closed", "Not able to cover this"), "OGC09");
      expect((await row(id)).decision).toBeNull();
    }
  });
  it("an assigned request keeps its shift and reserved time: Close is refused and nothing moves", async () => {
    const id = await request(); await admin("update ogevia.care_requests set status='assigned' where id=$1", [id]);
    const reserved = await reservations();
    await expectPgError(decide(w.managerA, id, "closed", "Trying to close an assigned request"), "OGC09");
    expect((await row(id)).status).toBe("assigned"); expect(await reservations()).toBe(reserved);
  });
  it("a rejected request cannot be closed; a closed request cannot be approved or rejected; repeating the same Close is a no-op", async () => {
    const rej = await request(); await decide(w.managerA, rej, "rejected", "Outside the hours we cover");
    await expectPgError(decide(w.managerA, rej, "closed", "Closing a rejected request"), "OGC09");
    const id = await request(); await decide(w.managerA, id, "closed", "First reason"); const first = await row(id);
    await decide(w.schedulerA, id, "closed", "A different reason typed later");
    expect((await row(id)).decision_reason).toBe("First reason"); expect((await row(id)).decided_at).toEqual(first.decided_at);
    expect(await events(id, "request_closed_by_office")).toBe(1); expect(await audits(id, "care_request.closed")).toBe(1);
    await expectPgError(decide(w.managerA, id, "approved"), "OGC09"); await expectPgError(decide(w.managerA, id, "rejected", "Reject after close"), "OGC09");
  });
  it("only care_requests.manage may close; a caregiver and another agency's manager may not, and another agency's request id is not found", async () => {
    const id = await request();
    await expectPgError(decide(w.caregiverA1, id, "closed", "Not allowed"), "OGA03");
    await expectPgError(decide(w.managerB, id, "closed", "Not allowed"), "OGA03");
    await expectPgError(decide(w.managerB, id, "closed", "Not allowed", w.orgB), "OGN04");
    expect((await row(id)).decision).toBeNull();
    expect((await decide(w.ownerA, id, "closed", "Owner closes this")).decision).toBe("closed");
  });
  it("a request in the past can still be closed (clearing old items); Approve and Reject behave exactly as in 0138", async () => {
    const past = await request(); await admin("update ogevia.care_requests set starts_at=now()-interval '5 hours', ends_at=now()-interval '1 hour' where id=$1", [past]);
    expect((await decide(w.managerA, past, "closed", "Old request nobody covered")).decision).toBe("closed");
    const a = await request(); expect((await decide(w.managerA, a, "approved")).decision).toBe("approved");
    const rj = await request(); expect(await decide(w.managerA, rj, "rejected", "We cannot cover that time")).toMatchObject({ status: "closed", decision: "rejected" });
    expect(await familyOne(rj)).toMatchObject({ decision_reason: "We cannot cover that time" });
    await expectPgError(decide(w.managerA, a, "maybe"), "OGV22");
  });
});

describe("0159: toolchain verification and rollback", () => {
  it("every check is true except the ledger row", () => {
    const present = verify("present"); expect(present.stderr).toBe(""); expect(present.failing).toEqual(["ledger row 0159 present|f|"]);
  });
  it("the rollback restores the 0138 function and constraints, clears a closed decision (the request stays closed), and the verification says absent", async () => {
    const id = await request(); await decide(w.managerA, id, "closed", "Closed before the rollback");
    await runFile("../pending/rollback/0159_close_care_request.down.sql");
    expect(await row(id)).toMatchObject({ status: "closed", decision: null, decision_reason: null, decided_at: null });
    expect(await events(id, "request_closed_by_office")).toBe(1);
    await expectPgError(decide(w.managerA, await request(), "closed", "Not any more"), "OGV22");
    const a = await request(); expect((await decide(w.managerA, a, "approved")).decision).toBe("approved");
    const absent = verify("absent"); expect(absent.stderr).toBe(""); expect(absent.failing).toEqual([]);
  });
});
