// 0144 through the real handler: a signed-in person reads and sets only their own language. SYNTHETIC data only.
import { readdirSync, readFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createTestDb, seedWorld, type TestDb, type World } from "../../../infra/aws/db/test/harness";
import { createHandler } from "../src/handler";
import { MemoryEvidenceStore } from "../src/evidence";
import { MemoryIdentityAdmin } from "../src/identity";
import { CONFIG, event } from "./fixtures";

let db: TestDb; let w: World; let handler: ReturnType<typeof createHandler>; let identity: MemoryIdentityAdmin;
const run = async (route: string, sub: string | null, body?: Record<string, unknown>) => { const r = await handler(event(route, { sub, ...(body ? { body } : {}) })); return { status: r.statusCode, body: JSON.parse(r.body || "{}") as any }; };
beforeAll(async () => {
  db = await createTestDb({ includeLiveTest: true }); w = await seedWorld(db, 2200);
  const dir = new URL("../../../infra/aws/db/pending/migrations/", import.meta.url);
  const c = await db.admin.connect();
  try { for (const f of readdirSync(dir).filter((x) => x.endsWith(".sql")).sort()) { await c.query("begin"); await c.query("set local role ogevia_owner"); await c.query(readFileSync(new URL(f, dir), "utf8")); await c.query("reset role"); await c.query("commit"); } }
  finally { c.release(); }
  identity = new MemoryIdentityAdmin();
  handler = createHandler({ config: CONFIG, db: { connect: () => db.admin.connect() }, evidence: new MemoryEvidenceStore(), identity, log: () => {} });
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
  it("saving a language also stores it on the person's own sign-in (their verified sub, never one from the request); a failed sign-in update never fails the save", async () => {
    identity.calls.length = 0;
    const r = await run("POST /v1/me/language", w.caregiverA1.sub, { language: "es", sub: "00000000-0000-4000-8000-000000000000" });
    expect(r.body).toEqual({ language: "es" });
    expect(identity.calls).toEqual([{ action: "set_language", sub: w.caregiverA1.sub, language: "es" }]);
    const broken = createHandler({ config: CONFIG, db: { connect: () => db.admin.connect() }, evidence: new MemoryEvidenceStore(), identity: { ...identity, setLanguage: async () => { throw new Error("down"); } } as never, log: () => {} });
    const res = await broken(event("POST /v1/me/language", { sub: w.managerA.sub, body: { language: "en" } }));
    expect(res.statusCode).toBe(200); expect(JSON.parse(res.body)).toEqual({ language: "en" });
  });
});
