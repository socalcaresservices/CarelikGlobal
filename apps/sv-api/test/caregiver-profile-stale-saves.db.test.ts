// B8 (SYNTHETIC data): the parts of a caregiver profile that carry no version of their own. Each save says what the screen started
// from; a save made from an older screen is refused and the newer value stays.
import { randomUUID } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createTestDb, seedWorld, type Actor, type TestDb, type World } from "../../../infra/aws/db/test/harness";
import { MemoryEvidenceStore } from "../src/evidence";
import { createHandler } from "../src/handler";
import { MemoryIdentityAdmin } from "../src/identity";
import { CONFIG, event } from "./fixtures";

const PENDING = new URL("../../../infra/aws/db/pending/migrations/", import.meta.url);
type Env = { db: TestDb; w: World; handler: ReturnType<typeof createHandler> };
async function make(seed: number, pending: boolean): Promise<Env> {
  const db = await createTestDb({ includeLiveTest: true });
  const w = await seedWorld(db, seed);
  if (pending) {
    const c = await db.admin.connect();
    try {
      for (const f of readdirSync(PENDING).filter((x) => x.endsWith(".sql")).sort()) { await c.query("begin"); await c.query("set local role ogevia_owner"); await c.query(readFileSync(new URL(f, PENDING), "utf8")); await c.query("reset role"); await c.query("commit"); }
    } finally { c.release(); }
  }
  return { db, w, handler: createHandler({ config: CONFIG, db: { connect: () => db.admin.connect() }, evidence: new MemoryEvidenceStore(), identity: new MemoryIdentityAdmin(), log: () => {} }) };
}
let full: Env, base: Env;
beforeAll(async () => { full = await make(1710, true); base = await make(1711, false); }, 240_000);
afterAll(async () => { await full?.db.drop(); await base?.db.drop(); });

async function call(e: Env, routeKey: string, actor: Actor, opts: Parameters<typeof event>[1] = {}) {
  const r = await e.handler(event(routeKey, { sub: actor.sub, ...opts }));
  return { status: r.statusCode, body: JSON.parse(r.body) as Record<string, any> };
}
const record = async (e: Env) => ((await call(e, "GET /v1/caregivers", e.w.ownerA, { query: { organizationId: e.w.orgA } })).body.caregivers[0].caregiverRecordId) as string;
const post = (e: Env, route: string, id: string, body: Record<string, unknown>) =>
  call(e, `POST /v1/caregivers/{caregiverRecordId}/${route}`, e.w.ownerA, { path: { caregiverRecordId: id }, body: { organizationId: e.w.orgA, ...body }, key: randomUUID() });
const get = async (e: Env, route: string, id: string) => (await call(e, `GET /v1/caregivers/{caregiverRecordId}/${route}`, e.w.ownerA, { path: { caregiverRecordId: id }, query: { organizationId: e.w.orgA } })).body;

describe("a save made from an older screen is refused", () => {
  it("contact email", async () => {
    const id = await record(full);
    const read = async () => ((await get(full, "signin-summary", id)).summary?.contactEmail ?? null) as string | null;
    const was = await read();
    expect((await post(full, "contact", id, { email: "first.sample@example.test", expectedEmail: was })).status).toBe(200);
    expect((await post(full, "contact", id, { email: "First.Sample@example.test", expectedEmail: was })).status).toBe(200);   // already holds it: a retry
    const late = await post(full, "contact", id, { email: "second.sample@example.test", expectedEmail: was });
    expect(late.status).toBe(409);
    expect(JSON.stringify(late.body)).toContain("Someone else changed this record");
    expect((await read())?.toLowerCase()).toBe("first.sample@example.test");
    expect((await post(full, "contact", id, { email: "second.sample@example.test", expectedEmail: "first.sample@example.test" })).status).toBe(200);
    expect((await post(full, "contact", id, { email: "third.sample@example.test" })).status).toBe(200);   // an older screen sends nothing to compare
  });

  it("hire date", async () => {
    const id = await record(full);
    const read = async () => ((await get(full, "readiness", id)).readiness.hireDate ?? null) as string | null;
    const was = await read();
    const reason = "Corrected from the offer letter";
    expect((await post(full, "hire-date", id, { hireDate: "2026-03-02", reason, expectedHireDate: was })).status).toBe(200);
    expect((await post(full, "hire-date", id, { hireDate: "2026-04-06", reason, expectedHireDate: was })).status).toBe(409);
    expect(String(await read()).slice(0, 10)).toBe("2026-03-02");
    expect((await post(full, "hire-date", id, { hireDate: "2026-04-06", reason, expectedHireDate: "2026-03-02" })).status).toBe(200);
  });

  it("home location", async () => {
    const id = await record(full);
    const read = async () => (await get(full, "zip", id)).location as { zip: string | null; city: string | null } | null;
    const was = await read();
    const from = { expectedZip: was?.zip ?? null, expectedCity: was?.city ?? null };
    expect((await post(full, "zip", id, { zip: "92501", city: "Riverside", ...from })).status).toBe(200);
    expect((await post(full, "zip", id, { zip: "92501", city: "Riverside", ...from })).status).toBe(200);
    expect((await post(full, "zip", id, { zip: "92590", city: "Temecula", ...from })).status).toBe(409);
    expect((await read())?.zip).toBe("92501");
    expect((await post(full, "zip", id, { zip: "92590", city: "Temecula", expectedZip: "92501", expectedCity: "Riverside" })).status).toBe(200);
  });

  it("travel preference", async () => {
    const id = await record(full);
    const read = async () => (await get(full, "travel-preference", id)).preference as { radiusMiles: number | null; coverage: string | null };
    const was = await read();
    const from = { expectedRadiusMiles: was.radiusMiles ?? null, expectedCoverage: was.coverage ?? null };
    expect((await post(full, "travel-preference", id, { radiusMiles: 15, coverage: "approved_areas", ...from })).status).toBe(200);
    expect((await post(full, "travel-preference", id, { radiusMiles: 40, coverage: "approved_areas", ...from })).status).toBe(409);
    expect((await read()).radiusMiles).toBe(15);
    expect((await post(full, "travel-preference", id, { radiusMiles: 40, coverage: "approved_areas", expectedRadiusMiles: 15, expectedCoverage: "approved_areas" })).status).toBe(200);
  });
});

describe("where the sign-in summary (0127) is not applied", () => {
  it("the contact email still saves: there is nothing to compare with", async () => {
    const id = await record(base);
    expect((await post(base, "contact", id, { email: "first.sample@example.test", expectedEmail: null })).status).toBe(200);
  });
});
