// 0135 through the real handler: one permanent family link per client, the family's schedule on the one public load, the 8-hour request limit, and
// the same routes on a database that has NOT applied 0135 yet (earlier behaviour, nothing breaks). SYNTHETIC data only.
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createTestDb, freshClient, seedWorld, type Actor, type TestDb, type World } from "../../../infra/aws/db/test/harness";
import { createHandler } from "../src/handler";
import { MemoryEvidenceStore } from "../src/evidence";
import { MemoryIdentityAdmin } from "../src/identity";
import { CONFIG, event } from "./fixtures";

const mk = (db: TestDb) => createHandler({ config: CONFIG, db: { connect: () => db.admin.connect() }, evidence: new MemoryEvidenceStore(), identity: new MemoryIdentityAdmin(), log: () => {} });
async function run(handler: ReturnType<typeof mk>, route: string, sub: string | null, o: { body?: Record<string, unknown>; path?: Record<string, string> } = {}) {
  const r = await handler(event(route, { sub, ...(o.body ? { body: o.body } : {}), ...(o.path ? { path: o.path } : {}) }));
  return { status: r.statusCode, body: JSON.parse(r.body || "{}") as any };
}

describe("0135 applied", () => {
  let db: TestDb, w: World, handler: ReturnType<typeof mk>, fx: { client: string; service: string };
  beforeAll(async () => {
    db = await createTestDb(); w = await seedWorld(db, 2000);
    fx = await freshClient(db, w, w.caregiverA1, 9000, w.orgA, { before: 10, after: 40 });
    const c = await db.admin.connect();
    try { await c.query("begin"); await c.query("set local role ogevia_owner"); await c.query(readFileSync(new URL("../../../infra/aws/db/pending/migrations/0135_family_portal.sql", import.meta.url), "utf8")); await c.query("reset role"); await c.query("commit"); } finally { c.release(); }
    handler = mk(db);
  }, 240_000);
  afterAll(async () => db?.drop());
  const link = (replace?: boolean) => run(handler, "POST /v1/care-portals", w.managerA.sub, { body: { organizationId: w.orgA, clientId: fx.client, ...(replace === undefined ? {} : { replace }) } });

  it("asking twice returns the same link; replace makes a new one and the old one stops working", async () => {
    const a = await link(); const b = await link();
    expect(a.status).toBe(201); expect(a.body.portal.created).toBe(true);
    expect(b.body.portal).toMatchObject({ portalId: a.body.portal.portalId, token: a.body.portal.token, created: false, needsReplace: false });
    const c = await link(true);
    expect(c.body.portal.created).toBe(true); expect(c.body.portal.token).not.toBe(a.body.portal.token);
    expect((await run(handler, "GET /v1/public/care-portals/{token}", null, { path: { token: a.body.portal.token } })).status).toBe(404);
    expect((await run(handler, "GET /v1/public/care-portals/{token}", null, { path: { token: c.body.portal.token } })).status).toBe(200);
    expect((await link()).body.portal.token).toBe(c.body.portal.token);
  });
  it("replace must be a boolean, and a caregiver cannot ask for the link", async () => {
    expect((await link("yes" as never)).status).toBe(400);
    expect((await run(handler, "POST /v1/care-portals", w.caregiverA1.sub, { body: { organizationId: w.orgA, clientId: fx.client } })).status).toBe(403);
  });
  it("the one public load carries the family header and schedule; the request list works through the current link", async () => {
    const token = (await link()).body.portal.token as string;
    await db.admin.query("insert into ogevia.shifts(organization_id,client_id,service_id,caregiver_record_id,starts_at,ends_at,status) values($1,$2,$3,null,now()+interval '10 hours',now()+interval '14 hours','scheduled')", [w.orgA, fx.client, fx.service]);
    const r = await run(handler, "GET /v1/public/care-portals/{token}", null, { path: { token } });
    expect(r.body.family.schedule).toHaveLength(1);
    expect(r.body.family.schedule[0]).toMatchObject({ coverage: "not_covered", caregiverFirstName: null });
    expect(typeof r.body.family.clientName).toBe("string");
    expect(r.body.services.length).toBeGreaterThan(0);
    expect((await run(handler, "GET /v1/public/care-portals/{token}/requests", null, { path: { token } })).status).toBe(200);
  });
  it("a request over 8 hours is refused with the policy message (422); 8 hours is accepted", async () => {
    const token = (await link()).body.portal.token as string;
    const base = Date.now() + 6 * 86_400_000;   // read the clock ONCE: two separate Date.now() calls can differ by a millisecond, which turned "exactly 8 hours" into 8 h + 1 ms and a correct 422
    const at = (h: number) => new Date(base + h * 3_600_000).toISOString();
    const send = (hours: number) => run(handler, "POST /v1/public/care-portals/{token}/requests", null, { path: { token }, body: { serviceId: fx.service, startsAt: at(0), endsAt: at(hours), note: "Synthetic", requestKey: randomUUID() } });
    for (const hours of [8.5, 9, 147]) { const r = await send(hours); expect(r.status, String(hours)).toBe(422); expect(r.body.error.message).toBe("Maximum request length is 8 hours."); }
    expect((await send(8)).status).toBe(201);
  });
});

describe("0135 NOT applied (deploy order must never break the family page)", () => {
  let db: TestDb, w: World, handler: ReturnType<typeof mk>, fx: { client: string; service: string }, actor: Actor;
  beforeAll(async () => { db = await createTestDb(); w = await seedWorld(db, 2000); actor = w.managerA; fx = await freshClient(db, w, w.caregiverA1, 9000, w.orgA, { before: 10, after: 40 }); handler = mk(db); }, 240_000);
  afterAll(async () => db?.drop());
  it("the link route still creates a link (earlier behaviour) and the public load answers with family: null", async () => {
    const r = await run(handler, "POST /v1/care-portals", actor.sub, { body: { organizationId: w.orgA, clientId: fx.client } });
    expect(r.status).toBe(201); expect(r.body.portal.token).toMatch(/^[0-9a-f]{64}$/); expect(r.body.portal.created).toBe(true);
    const get = await run(handler, "GET /v1/public/care-portals/{token}", null, { path: { token: r.body.portal.token } });
    expect(get.status).toBe(200); expect(get.body.family).toBeNull(); expect(get.body.services.length).toBeGreaterThan(0);
  });
  it("an invalid link is still a 404, not swallowed by the fallback", async () => {
    expect((await run(handler, "GET /v1/public/care-portals/{token}", null, { path: { token: "ab".repeat(32) } })).status).toBe(404);
  });
});
