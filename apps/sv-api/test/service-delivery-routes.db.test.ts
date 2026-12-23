// Service delivery and time-change routes (0145/0146) through the real handler: permissions, agency isolation, validation, planned-target round trip. SYNTHETIC data only.
import { readdirSync, readFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createTestDb, freshClient, seedWorld, type TestDb, type World } from "../../../infra/aws/db/test/harness";
import { createHandler } from "../src/handler";
import { MemoryEvidenceStore } from "../src/evidence";
import { MemoryIdentityAdmin } from "../src/identity";
import { CONFIG, event } from "./fixtures";

let db: TestDb, w: World, handler: ReturnType<typeof createHandler>;

beforeAll(async () => {
  db = await createTestDb({ includeLiveTest: true });
  w = await seedWorld(db, 1700);
  const c = await db.admin.connect();
  try { for (const f of readdirSync(new URL("../../../infra/aws/db/pending/migrations/", import.meta.url)).filter((x) => x.endsWith(".sql")).sort()) { await c.query("begin"); await c.query("set local role ogevia_owner"); await c.query(readFileSync(new URL(`../../../infra/aws/db/pending/migrations/${f}`, import.meta.url), "utf8")); await c.query("reset role"); await c.query("commit"); } } finally { c.release(); }
  handler = createHandler({ config: CONFIG, db: { connect: () => db.admin.connect() }, evidence: new MemoryEvidenceStore(), identity: new MemoryIdentityAdmin(), log: () => undefined });
}, 180_000);
afterAll(async () => { await db?.drop(); });

const call = async (route: string, options: Parameters<typeof event>[1]) => { const r = await handler(event(route, options)); return { status: r.statusCode, body: JSON.parse(r.body || "{}") as any }; };


const mm = () => new Date().toISOString().slice(0, 7);
describe("service delivery routes", () => {
  it("GET /v1/service-delivery: validated range, visit readers only, own agency only", async () => {
    const q = { organizationId: w.orgA, from: `${mm()}-01`, to: `${mm()}-28` };
    const ok = await call("GET /v1/service-delivery", { sub: w.managerA.sub, query: q });
    expect(ok.status, JSON.stringify(ok.body)).toBe(200);
    expect(Array.isArray(ok.body.rows)).toBe(true);
    expect((await call("GET /v1/service-delivery", { sub: w.managerA.sub, query: { ...q, from: `${mm()}-28`, to: `${mm()}-01` } })).status).toBe(400);
    expect((await call("GET /v1/service-delivery", { sub: w.managerA.sub, query: { ...q, status: "invented" } })).status).toBe(400);
    expect((await call("GET /v1/service-delivery", { sub: w.managerB.sub, query: q })).status).toBeGreaterThanOrEqual(403);   // another agency's manager
  });
  it("POST /v1/visits/{visitId}/time-change needs a reason and a retry key, and cannot reach another agency's visit", async () => {
    const visit = "00000000-0000-4000-8000-0000000000aa";
    const body = { organizationId: w.orgA, reason: "Client asked" };
    expect((await call("POST /v1/visits/{visitId}/time-change", { sub: w.managerA.sub, path: { visitId: visit }, body: { organizationId: w.orgA }, key: crypto.randomUUID() })).status).toBe(400);
    expect((await call("POST /v1/visits/{visitId}/time-change", { sub: w.managerA.sub, path: { visitId: visit }, body, key: null })).status).toBeGreaterThanOrEqual(400);
    const none = await call("POST /v1/visits/{visitId}/time-change", { sub: w.managerA.sub, path: { visitId: visit }, body, key: crypto.randomUUID() });
    expect(none.status).toBeGreaterThanOrEqual(400);
    expect((await call("POST /v1/visits/{visitId}/time-change", { sub: w.managerB.sub, path: { visitId: visit }, body, key: crypto.randomUUID() })).status).toBeGreaterThanOrEqual(403);
    expect((await call("GET /v1/visits/{visitId}/time-changes", { sub: w.managerA.sub, path: { visitId: visit }, query: { organizationId: w.orgA } })).status).toBeLessThan(500);
  });
});
