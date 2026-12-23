// 0144 through the real handler: a signed-in person reads and sets only their own language. SYNTHETIC data only.
import { readdirSync, readFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createTestDb, seedWorld, type TestDb, type World } from "../../../infra/aws/db/test/harness";
import { createHandler } from "../src/handler";
import { MemoryEvidenceStore } from "../src/evidence";
import { MemoryIdentityAdmin } from "../src/identity";
import { CONFIG, event } from "./fixtures";

let db: TestDb; let w: World; let handler: ReturnType<typeof createHandler>;
const run = async (route: string, sub: string | null, body?: Record<string, unknown>) => { const r = await handler(event(route, { sub, ...(body ? { body } : {}) })); return { status: r.statusCode, body: JSON.parse(r.body || "{}") as any }; };
beforeAll(async () => {
  db = await createTestDb({ includeLiveTest: true }); w = await seedWorld(db, 2200);
  const dir = new URL("../../../infra/aws/db/pending/migrations/", import.meta.url);
  const c = await db.admin.connect();
  try { for (const f of readdirSync(dir).filter((x) => x.endsWith(".sql")).sort()) { await c.query("begin"); await c.query("set local role ogevia_owner"); await c.query(readFileSync(new URL(f, dir), "utf8")); await c.query("reset role"); await c.query("commit"); } }
  finally { c.release(); }
  handler = createHandler({ config: CONFIG, db: { connect: () => db.admin.connect() }, evidence: new MemoryEvidenceStore(), identity: new MemoryIdentityAdmin(), log: () => {} });
}, 300_000);
afterAll(async () => db?.drop());

describe("language preference through the handler", () => {
  it("starts empty, saves Spanish for the signed-in person only, and refuses another language", async () => {
    expect((await run("GET /v1/me/language", w.managerA.sub)).body).toEqual({ language: null });
    expect((await run("POST /v1/me/language", w.managerA.sub, { language: "es" })).body).toEqual({ language: "es" });
    expect((await run("GET /v1/me/language", w.managerA.sub)).body).toEqual({ language: "es" });
    expect((await run("GET /v1/me/language", w.caregiverA1.sub)).body).toEqual({ language: null });
    expect((await run("POST /v1/me/language", w.managerA.sub, { language: "fr" })).status).toBe(400);
    expect((await run("POST /v1/me/language", w.managerA.sub, {})).status).toBe(400);
    expect((await run("GET /v1/me/language", null)).status).toBe(401);
  });
});
