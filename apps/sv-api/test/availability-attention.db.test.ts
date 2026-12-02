// 0130 through the real handler: the attention response carries the pending availability count for reviewers, a request creates one notification per reviewer, reading it changes nothing,
// and approve / decline / withdraw each lower the count. SYNTHETIC data only.
import { randomUUID } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { createTestDb, seedWorld, type Actor, type TestDb, type World } from "../../../infra/aws/db/test/harness";
import { createHandler } from "../src/handler";
import { MemoryEvidenceStore } from "../src/evidence";
import { MemoryIdentityAdmin } from "../src/identity";
import { CONFIG, event } from "./fixtures";

let db: TestDb, w: World, handler: ReturnType<typeof createHandler>;
beforeAll(async () => {
  vi.stubEnv("OGEVIA_QR_ENCRYPTION_KEY", "d".repeat(64));
  db = await createTestDb({ includeLiveTest: true });
  w = await seedWorld(db, 2000);
  const dir = new URL("../../../infra/aws/db/pending/migrations/", import.meta.url);
  const c = await db.admin.connect();
  try { for (const f of readdirSync(dir).filter((x) => x.endsWith(".sql")).sort()) { await c.query("begin"); await c.query("set local role ogevia_owner"); await c.query(readFileSync(new URL(f, dir), "utf8")); await c.query("reset role"); await c.query("commit"); } }
  finally { c.release(); }
  handler = createHandler({ config: CONFIG, db: { connect: () => db.admin.connect() }, evidence: new MemoryEvidenceStore(), identity: new MemoryIdentityAdmin(), log: () => {} });
}, 240_000);
afterAll(async () => { vi.unstubAllEnvs(); await db?.drop(); });

const call = async (route: string, a: Actor, o: { query?: Record<string, string>; body?: Record<string, unknown>; path?: Record<string, string>; key?: string } = {}) => {
  const r = await handler(event(route, { sub: a.sub, ...(o.query ? { query: o.query } : {}), ...(o.body ? { body: o.body } : {}), ...(o.path ? { path: o.path } : {}), ...(o.key ? { key: o.key } : {}) }));
  return { status: r.statusCode, body: JSON.parse(r.body || "{}") as any };
};
const attention = (a: Actor, org = w.orgA) => call("GET /v1/attention", a, { query: { organizationId: org } });
const submit = async (a: Actor, hour: number) => {
  const v = (await db.admin.query("select coalesce((select s.version from ogevia.caregiver_availability_state s join ogevia.caregiver_records c on c.id = s.caregiver_record_id where c.linked_user_id = $1), 0) v", [a.userId])).rows[0].v;
  const day = (await db.admin.query("select (ogevia.organization_local_date($1, now()) + 10)::text d", [w.orgA])).rows[0].d;
  const r = await call("POST /v1/availability/requests", a, { key: randomUUID(), body: { organizationId: w.orgA, kind: "weekly", windows: [{ weekday: 1, start_local: `${String(hour).padStart(2, "0")}:00`, end_local: `${String(hour).padStart(2, "0")}:30` }], effectiveFrom: day, reason: "School schedule changed", baseVersion: v } });
  expect(r.status, JSON.stringify(r.body)).toBe(201); return r.body.requestId as string;
};
const centre = (a: Actor, category?: string) => call("GET /v1/notification-center", a, { query: { organizationId: w.orgA, ...(category ? { category } : {}) } });

describe("Needs action: availability requests", () => {
  it("the owner's attention answer counts pending requests; the manager's is null; it rises on submission, ignores reading, and falls on approve, decline and withdraw", async () => {
    expect((await attention(w.ownerA)).body.availabilityRequests).toEqual({ pending: 0, oldestRequestedAt: null });
    expect((await attention(w.managerA)).body.availabilityRequests).toBeNull();
    const r1 = await submit(w.caregiverA1, 6); const r2 = await submit(w.caregiverA2, 7); const r3 = await submit(w.caregiverA3, 8);
    expect((await attention(w.ownerA)).body.availabilityRequests.pending).toBe(3);
    // the notification: one for the owner, opens the exact request; the manager and the caregivers get none
    const mine = (await centre(w.ownerA, "availability_request")).body.notifications;
    expect(mine.items).toHaveLength(3); expect(mine.items.map((i: any) => i.link).sort()).toEqual([r1, r2, r3].map((id) => `/care-team/availability-requests?request=${id}`).sort());
    expect((await centre(w.managerA, "availability_request")).body.notifications.items).toHaveLength(0);
    expect((await centre(w.caregiverA1, "availability_request")).body.notifications.items).toHaveLength(0);
    // reading changes nothing
    const ids = mine.items.map((i: any) => i.id);
    expect((await call("POST /v1/notification-center/mark", w.ownerA, { body: { organizationId: w.orgA, ids, action: "read" }, key: randomUUID() })).status).toBe(200);
    expect((await centre(w.ownerA, "availability_request")).body.notifications.unread).toBe(0);
    expect((await attention(w.ownerA)).body.availabilityRequests.pending).toBe(3);
    // each decision lowers it by one
    expect((await call("POST /v1/availability/requests/{requestId}/review", w.ownerA, { path: { requestId: r1 }, key: randomUUID(), body: { organizationId: w.orgA, decision: "approve" } })).status).toBe(200);
    expect((await attention(w.ownerA)).body.availabilityRequests.pending).toBe(2);
    expect((await call("POST /v1/availability/requests/{requestId}/review", w.ownerA, { path: { requestId: r2 }, key: randomUUID(), body: { organizationId: w.orgA, decision: "decline", note: "Cannot cover that day" } })).status).toBe(200);
    expect((await attention(w.ownerA)).body.availabilityRequests.pending).toBe(1);
    expect((await call("POST /v1/availability/requests/{requestId}/withdraw", w.caregiverA3, { path: { requestId: r3 }, body: { organizationId: w.orgA } })).status).toBe(200);
    expect((await attention(w.ownerA)).body.availabilityRequests).toEqual({ pending: 0, oldestRequestedAt: null });
  });
  it("another agency sees none of it", async () => {
    await submit(w.caregiverA1, 9);
    expect((await attention(w.managerB, w.orgA)).status).toBeGreaterThanOrEqual(400);
    expect((await call("GET /v1/notification-center", w.managerB, { query: { organizationId: w.orgB, category: "availability_request" } })).body.notifications.items).toHaveLength(0);
    expect((await call("GET /v1/notification-center", w.ownerA, { query: { organizationId: w.orgA, category: "bogus" } })).status).toBe(400);
  });
});
