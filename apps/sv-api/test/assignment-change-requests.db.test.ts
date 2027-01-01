// 0183 through the real handler and a real database: a caregiver asks the office for a change to their client assignments; the office decides. SYNTHETIC data only.
import { randomUUID } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createTestDb, freshClient, seedWorld, type Actor, type TestDb, type World } from "../../../infra/aws/db/test/harness";
import { createHandler } from "../src/handler";
import { MemoryEvidenceStore } from "../src/evidence";
import { MemoryIdentityAdmin } from "../src/identity";
import { CONFIG, event } from "./fixtures";

let db: TestDb, w: World, h: ReturnType<typeof createHandler>;
let mine: string, other: string;   // a client assigned to caregiver A1, and one assigned only to caregiver A2
beforeAll(async () => {
  db = await createTestDb({ includeLiveTest: true });
  w = await seedWorld(db, 1800);
  const dir = "../../../infra/aws/db/pending/migrations/";
  const c = await db.admin.connect();
  try { for (const f of readdirSync(new URL(dir, import.meta.url)).filter((x) => x.endsWith(".sql")).sort()) { await c.query("begin"); await c.query("set local role ogevia_owner"); await c.query(readFileSync(new URL(`${dir}${f}`, import.meta.url), "utf8")); await c.query("reset role"); await c.query("commit"); } } finally { c.release(); }
  h = createHandler({ config: { ...CONFIG, serviceDeliveryAccess: "all" }, db: { connect: () => db.admin.connect() }, evidence: new MemoryEvidenceStore(), identity: new MemoryIdentityAdmin(), log: () => undefined });
  mine = (await freshClient(db, w, w.caregiverA1, 6000, w.orgA, { before: 10, after: 60 })).client;
  other = (await freshClient(db, w, w.caregiverA2, 6000, w.orgA, { before: 10, after: 60 })).client;
}, 240_000);
afterAll(async () => { await db?.drop(); });

const call = async (route: string, a: Actor, o: { query?: Record<string, string>; body?: unknown; path?: Record<string, string> } = {}) => {
  const res = await h(event(route, { sub: a.sub, ...o, key: route.startsWith("POST") ? randomUUID() : null }));
  return { status: res.statusCode, body: JSON.parse(res.body || "{}") as any };
};
const send = (a: Actor, body: Record<string, unknown>, org = w.orgA) => call("POST /v1/assignment-change-requests", a, { body: { organizationId: org, ...body } });
const list = (a: Actor, org = w.orgA) => call("GET /v1/assignment-change-requests", a, { query: { organizationId: org } });
const decide = (a: Actor, requestId: string, body: Record<string, unknown>, org = w.orgA) => call("POST /v1/assignment-change-requests/{requestId}/decision", a, { path: { requestId }, body: { organizationId: org, ...body } });
const snapshot = async () => JSON.stringify((await db.admin.query(
  "select (select count(*) from ogevia.caregiver_assignments) a, (select max(updated_at) from ogevia.caregiver_assignments) au, (select count(*) from ogevia.shifts) s, (select count(*) from ogevia.service_visits) v")).rows[0]);

describe("assignment change requests over HTTP (0183)", () => {
  it("a caregiver can name only a client assigned to them; no other client is accepted, named or revealed", async () => {
    expect((await send(w.caregiverA1, { kind: "remove_client", clientId: other, reason: "Synthetic: not mine" })).status).toBe(404);          // another caregiver's client
    expect((await send(w.caregiverA1, { kind: "remove_client", clientId: randomUUID(), reason: "Synthetic: unknown" })).status).toBe(404);    // same answer as a client that does not exist
    expect((await send(w.caregiverA1, { kind: "additional_client", clientId: mine, reason: "Synthetic: more work" })).status).toBe(422);      // the office chooses the client, never the caregiver
    expect((await send(w.caregiverA1, { kind: "remove_client", reason: "Synthetic: no client" })).status).toBe(422);
    expect((await send(w.caregiverA1, { kind: "remove_client", clientId: mine, reason: "x" })).status).toBe(422);
    expect((await send(w.ownerA, { kind: "other", reason: "Synthetic: not a caregiver" })).status).toBe(403);                                  // only a caregiver sends one
    expect((await send(w.caregiverB1, { kind: "other", reason: "Synthetic: wrong agency" }, w.orgA)).status).toBeGreaterThanOrEqual(400);      // never into another agency
    expect((await list(w.managerA)).body.requests).toEqual([]);
  });

  it("a request changes nothing by itself, is not duplicated, and the caregiver sees only their own without the office-only fields", async () => {
    const before = await snapshot();
    const first = await send(w.caregiverA1, { kind: "remove_client", clientId: mine, effectiveDate: null, reason: "Synthetic: schedule conflict", confidentialComments: "Synthetic confidential note" });
    expect(first.status).toBe(200);
    expect(first.body.request).toMatchObject({ status: "pending", urgent: false });
    expect((await send(w.caregiverA1, { kind: "remove_client", clientId: mine, reason: "Synthetic: again" })).status).toBe(409);               // no duplicate open request
    const safety = await send(w.caregiverA1, { kind: "safety_concern", clientId: mine, reason: "Synthetic: unsafe condition" });
    expect(safety.body.request).toMatchObject({ status: "pending", urgent: true });                                                          // escalated at once
    expect(await snapshot()).toBe(before);                                                                                                   // no assignment, shift or visit touched

    const own = await list(w.caregiverA1);
    expect(own.body).toMatchObject({ available: true, office: false });
    expect(own.body.requests.map((r: any) => r.kind)).toEqual(["safety_concern", "remove_client"]);                                          // urgent first
    expect(JSON.stringify(own.body.requests)).not.toMatch(/confidentialComments|caregiverRecordId|futureShifts|replacement/);
    expect((await list(w.caregiverA2)).body.requests).toEqual([]);                                                                           // a colleague sees none of it
    expect(JSON.stringify((await list(w.managerB, w.orgB)).body)).not.toContain(first.body.request.requestId);                               // nor another agency

    const office = await list(w.managerA);
    expect(office.body.office).toBe(true);
    const row = office.body.requests.find((r: any) => r.requestId === first.body.request.requestId);
    expect(row).toMatchObject({ kind: "remove_client", status: "pending", clientId: mine, confidentialComments: "Synthetic confidential note", futureShifts: expect.any(Number) });
    expect(office.body.requests[0]).toMatchObject({ kind: "safety_concern", urgent: true });
  });

  it("the office reviews, asks, the caregiver answers, the office approves and completes; a caregiver or another agency can decide nothing; every step is audited", async () => {
    const id = (await list(w.managerA)).body.requests.find((r: any) => r.kind === "remove_client").requestId as string;
    const before = await snapshot();
    expect((await decide(w.caregiverA1, id, { action: "approve" })).status).toBe(403);                                                       // caregivers cannot decide
    expect((await decide(w.managerB, id, { action: "approve" }, w.orgB)).status).toBe(404);                                                  // another agency: not found
    expect((await decide(w.managerA, id, { action: "decline" })).status).toBe(422);                                                          // a decline needs a reason for the caregiver
    expect((await decide(w.managerA, id, { action: "complete" })).status).toBe(409);                                                         // only an approved request is completed
    expect((await decide(w.managerA, id, { action: "clarify", note: "Synthetic: from which date?", expectedStatus: "pending" })).body.request.status).toBe("under_review");
    expect((await decide(w.managerA, id, { action: "approve", expectedStatus: "pending" })).status).toBe(409);                               // the screen was stale: refused, not overwritten
    expect((await send(w.caregiverA2, { requestId: id, reply: "Synthetic: not mine to answer" })).status).toBe(404);
    expect((await send(w.caregiverA1, { requestId: id, reply: "Synthetic: from next Monday" })).status).toBe(200);
    expect((await list(w.managerA)).body.requests.find((r: any) => r.requestId === id)).toMatchObject({ clarificationQuestion: "Synthetic: from which date?", clarificationReply: "Synthetic: from next Monday" });

    const rec1 = (await db.admin.query("select id from ogevia.caregiver_records where linked_user_id = $1", [w.caregiverA1.userId])).rows[0].id as string;
    const rec2 = (await db.admin.query("select id from ogevia.caregiver_records where linked_user_id = $1", [w.caregiverA2.userId])).rows[0].id as string;
    expect((await decide(w.managerA, id, { action: "approve", replacementCaregiverRecordId: rec1 })).status).toBe(422);                      // not the same caregiver
    const ok = await decide(w.managerA, id, { action: "approve", replacementCaregiverRecordId: rec2, note: "Synthetic: approved", expectedStatus: "under_review" });
    expect(ok.body.request.status).toBe("approved");
    expect((await decide(w.managerA, id, { action: "decline", note: "Synthetic: too late" })).status).toBe(409);                             // already decided
    expect(await snapshot()).toBe(before);                                                                                                   // approval itself changes no assignment
    expect((await list(w.caregiverA1)).body.requests.find((r: any) => r.requestId === id)).toMatchObject({ status: "approved", decisionNote: "Synthetic: approved" });
    expect((await decide(w.managerA, id, { action: "complete" })).body.request.status).toBe("completed");

    const audit = (await db.admin.query("select action from ogevia.audit_events where entity_id = $1 order by occurred_at", [id])).rows.map((r) => r.action);
    expect(audit).toEqual(["assignment_change_request.submitted", "assignment_change_request.clarification_asked", "assignment_change_request.clarified", "assignment_change_request.approved", "assignment_change_request.completed"]);
    expect((await send(w.caregiverA1, { kind: "remove_client", clientId: mine, reason: "Synthetic: a new one later" })).status).toBe(200);    // a decided request no longer blocks a new one
  });
});
