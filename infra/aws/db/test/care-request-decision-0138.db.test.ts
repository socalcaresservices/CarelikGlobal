// 0138 (PENDING): Approve and Reject for care requests. Approve = the agency accepts and will work on coverage (assigns nobody, reserves nothing).
// Reject = a required reason, status closed, shown to the family. Allowed only from "New request" and "Caregiver available, needs assignment". SYNTHETIC data only.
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
  const r = spawnSync("psql", ["-X", "-At", "-F", "|", "-v", "mig=0138", "-v", `expect=${expectState}`, "-f", VERIFY, u.toString()], { encoding: "utf8" });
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
  for (const f of ["0135_family_portal.sql", "0136_care_alerts_by_role.sql", "0138_care_request_decision.sql"]) await runFile(`../pending/migrations/${f}`);
  token = randomBytes(32).toString("hex");
  await asActor(db, w.managerA.sub, (c) => c.query("select ogevia_api.create_client_care_portal($1,$2,$3,null)", [w.orgA, fx.client, sha(token)]));
}, 240_000);
afterAll(async () => db?.drop());

describe("0138: Approve", () => {
  it("a manager approves a New request: status unchanged, nobody assigned, nothing reserved, one event and one audit row; the family sees it approved", async () => {
    const id = await request(); const reserved = await reservations();
    const r = await decide(w.managerA, id, "approved");
    expect(r).toMatchObject({ status: "requested", decision: "approved", decision_reason: null });
    const db1 = await row(id);
    expect(db1.decided_by).toBe(w.managerA.userId); expect(db1.decided_at).not.toBeNull();
    expect(await reservations()).toBe(reserved);
    expect((await admin("select assigned_shift_id from ogevia.care_requests where id=$1", [id]))[0].assigned_shift_id).toBeNull();
    expect(await events(id, "request_approved")).toBe(1); expect(await audits(id, "care_request.approved")).toBe(1);
    expect(await familyOne(id)).toMatchObject({ status: "requested", decision: "approved", decision_reason: null });
    expect((await familyList()).find((x) => x.request_id === id)).toMatchObject({ decision: "approved" });
    expect(await staffRow(id)).toMatchObject({ decision: "approved", status: "requested" });
  });
  it("a repeat or double tap changes nothing (no second event, no second audit row, same decided_at)", async () => {
    const id = await request(); await decide(w.schedulerA, id, "approved"); const first = await row(id);
    await decide(w.schedulerA, id, "approved"); await decide(w.managerA, id, "approved");
    expect(await events(id, "request_approved")).toBe(1); expect(await audits(id, "care_request.approved")).toBe(1);
    expect((await row(id)).decided_at).toEqual(first.decided_at); expect((await row(id)).decided_by).toBe(w.schedulerA.userId);
  });
  it("Owner and Administrator may decide too; a caregiver and another agency's manager may not", async () => {
    const id = await request();
    await expectPgError(decide(w.caregiverA1, id, "approved"), "OGA03");
    await expectPgError(decide(w.managerB, id, "approved"), "OGA03");
    await expectPgError(decide(w.managerB, id, "approved", null, w.orgB), "OGN04");       // the request id of another agency is not found
    expect((await row(id)).decision).toBeNull();
    await decide(w.ownerA, id, "approved");
    // An Administrator (not in the shared test world): added here, then decides.
    const adminSub = randomUUID();
    const adminId = (await admin("insert into ogevia.app_users (cognito_sub, display_name) values ($1,'ADMIN_A') returning id", [adminSub]))[0].id;
    await admin("insert into ogevia.organization_memberships (organization_id, user_id, role, status) values ($1,$2,'organization_admin','active')", [w.orgA, adminId]);
    const id2 = await request();
    expect((await decide({ sub: adminSub }, id2, "approved")).decision).toBe("approved");
    expect((await row(id2)).decided_by).toBe(adminId);
  });
  it("only New request and Caregiver available, needs assignment can be approved; offered, assigned, filled, cancelled, closed and past requests are refused", async () => {
    for (const status of ["offering", "assigned", "coverage_needed", "filled", "client_cancelled", "closed"]) {
      const id = await request(); await admin("update ogevia.care_requests set status=$2 where id=$1", [id, status]);
      await expectPgError(decide(w.managerA, id, "approved"), "OGC09"); await expectPgError(decide(w.managerA, id, "rejected", "Not able to cover this"), "OGC09");
      expect((await row(id)).decision).toBeNull();
    }
    const ok = await request(); await admin("update ogevia.care_requests set status='accepted_pending_assignment' where id=$1", [ok]);
    expect((await decide(w.managerA, ok, "approved")).decision).toBe("approved");
    const past = await request(); await admin("update ogevia.care_requests set starts_at=now()-interval '5 hours', ends_at=now()-interval '1 hour' where id=$1", [past]);
    await expectPgError(decide(w.managerA, past, "approved"), "OGC09");
  });
});

describe("0138: Reject", () => {
  it("needs a reason of 3 to 300 characters; nothing changes without one", async () => {
    const id = await request();
    await expectPgError(decide(w.managerA, id, "rejected"), "OGV22"); await expectPgError(decide(w.managerA, id, "rejected", "  "), "OGV22");
    await expectPgError(decide(w.managerA, id, "rejected", "no"), "OGV22"); await expectPgError(decide(w.managerA, id, "rejected", "x".repeat(301)), "OGV22");
    expect(await row(id)).toMatchObject({ status: "requested", decision: null });
  });
  it("closes the request, stores the reason, cancels waiting offers, audits it, and shows the reason to the family exactly as written", async () => {
    const id = await request();
    const cg = (await admin("select id from ogevia.caregiver_records where linked_user_id=$1 and organization_id=$2", [w.caregiverA1.userId, w.orgA]))[0].id;
    await admin("insert into ogevia.care_request_offers(organization_id,care_request_id,caregiver_record_id,token_hash,status) values($1,$2,$3,$4,'available')", [w.orgA, id, cg, randomBytes(32).toString("hex")]);
    await admin("update ogevia.care_requests set status='accepted_pending_assignment' where id=$1", [id]);
    const reason = "We do not have a caregiver who can cover that evening. Please call the office to talk about other times.";
    const r = await decide(w.schedulerA, id, "rejected", `  ${reason}  `);
    expect(r).toMatchObject({ status: "closed", decision: "rejected", decision_reason: reason });
    expect((await admin("select status from ogevia.care_request_offers where care_request_id=$1", [id]))[0].status).toBe("cancelled");
    expect(await events(id, "request_rejected")).toBe(1); expect(await audits(id, "care_request.rejected")).toBe(1);
    expect((await admin("select reason from ogevia.audit_events where entity_id=$1 and action='care_request.rejected'", [id]))[0].reason).toBe(reason);
    expect(await familyOne(id)).toMatchObject({ status: "closed", decision: "rejected", decision_reason: reason });
    expect((await staffRow(id))).toMatchObject({ decision: "rejected", decision_reason: reason });
  });
  it("a rejected request cannot be approved or rejected again; a repeat of the same rejection is a no-op", async () => {
    const id = await request(); await decide(w.managerA, id, "rejected", "Outside the hours we cover");
    await expectPgError(decide(w.managerA, id, "approved"), "OGC09");
    await decide(w.managerA, id, "rejected", "A different reason typed later");
    expect((await row(id)).decision_reason).toBe("Outside the hours we cover"); expect(await events(id, "request_rejected")).toBe(1);
  });
  it("an approved request can still be rejected while it is New request; the family sees the reason only for a rejected request", async () => {
    const id = await request(); await decide(w.managerA, id, "approved");
    expect((await familyOne(id)).decision_reason).toBeNull();
    await decide(w.managerA, id, "rejected", "We cannot find coverage for this time");
    expect(await familyOne(id)).toMatchObject({ status: "closed", decision: "rejected", decision_reason: "We cannot find coverage for this time" });
    expect(await events(id, "request_approved")).toBe(1); expect(await events(id, "request_rejected")).toBe(1);
  });
  it("the family cannot see another family's decision", async () => {
    const id = await request(); await decide(w.managerA, id, "rejected", "Private to this client");
    const other = await freshClient(db, w, w.caregiverA1, 9000, w.orgA, { before: 10, after: 60 });
    const t2 = randomBytes(32).toString("hex");
    await asActor(db, w.managerA.sub, (c) => c.query("select ogevia_api.create_client_care_portal($1,$2,$3,null)", [w.orgA, other.client, sha(t2)]));
    const seen = await asPublic(async (c) => (await c.query("select * from ogevia_api.public_get_care_request($1,$2)", [sha(t2), id])).rows);
    expect(seen).toHaveLength(0);
  });
});

describe("0138: toolchain verification and rollback", () => {
  it("every check is true except the ledger row", () => {
    const present = verify("present"); expect(present.stderr).toBe(""); expect(present.failing).toEqual(["ledger row 0138 present|f|"]);
  });
  it("the rollback restores the 0135 functions and removes the decision; the verification says absent", async () => {
    await runFile("../pending/rollback/0138_care_request_decision.down.sql");
    const id = await request();
    expect(Object.keys((await familyList()).find((x) => x.request_id === id))).not.toContain("decision");
    expect((await admin("select count(*)::int n from information_schema.columns where table_schema='ogevia' and table_name='care_requests' and column_name='decision'"))[0].n).toBe(0);
    const absent = verify("absent"); expect(absent.stderr).toBe(""); expect(absent.failing).toEqual([]);
  });
});
