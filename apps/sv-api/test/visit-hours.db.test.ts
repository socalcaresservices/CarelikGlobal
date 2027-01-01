// 0178 through the real handler: GET /v1/visits/active carries the caregiver's hours when asked, and nothing on a database without the function. SYNTHETIC data only.
import { randomUUID } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createTestDb, freshClient, seedWorld, type Actor, type TestDb, type World } from "../../../infra/aws/db/test/harness";
import { MemoryEvidenceStore } from "../src/evidence";
import { createHandler } from "../src/handler";
import { MemoryIdentityAdmin } from "../src/identity";
import { CONFIG, event } from "./fixtures";

let db: TestDb, w: World, h: ReturnType<typeof createHandler>;
let f: { client: string; service: string };
const DIR = "../../../infra/aws/db/pending/migrations/";
const apply = async (only: (f: string) => boolean) => {
  const c = await db.admin.connect();
  try { for (const n of readdirSync(new URL(DIR, import.meta.url)).filter((x) => x.endsWith(".sql") && only(x)).sort()) { await c.query("begin"); await c.query("set local role ogevia_owner"); await c.query(readFileSync(new URL(`${DIR}${n}`, import.meta.url), "utf8")); await c.query("commit"); } } finally { c.release(); }
};
const call = async (actor: Actor, query: Record<string, string>) => {
  const r = await h(event("GET /v1/visits/active", { sub: actor.sub, query: { organizationId: w.orgA, ...query } }));
  return { status: r.statusCode, body: JSON.parse(r.body) as Record<string, any> };
};
beforeAll(async () => {
  db = await createTestDb({ includeLiveTest: true });
  w = await seedWorld(db, 1790);
  await apply((n) => n < "0178");
  h = createHandler({ config: CONFIG, db: { connect: () => db.admin.connect() }, evidence: new MemoryEvidenceStore(), identity: new MemoryIdentityAdmin(), log: () => undefined });
  f = await freshClient(db, w, w.caregiverA1, 1800);
}, 240_000);
afterAll(async () => db?.drop());

describe("visit hours over HTTP", () => {
  it("is null before the migration, then carries the figures; another caregiver is refused; a bad id is 400", async () => {
    const ask = { clientId: f.client, serviceId: f.service };
    expect((await call(w.caregiverA1, ask)).body).toEqual({ visit: null, hours: null });
    await apply((n) => n >= "0178");
    const r = await call(w.caregiverA1, ask);
    expect(r.status).toBe(200);
    expect(r.body.hours).toMatchObject({ authorizedMinutes: 1800, usedMinutes: 0, availableMinutes: 1800, canStart: true });
    expect((await call(w.caregiverA1, {})).body).toEqual({ visit: null });
    expect((await call(w.caregiverA2, ask)).status).toBeGreaterThanOrEqual(403);
    expect((await call(w.caregiverA1, { visitId: "nope" })).status).toBe(400);
    // 0179: a reason is asked of everyone but an EOR Flexible caregiver
    const startWith = async () => (await h(event("POST /v1/visit-punch/unscheduled", { sub: w.caregiverA1.sub, key: randomUUID(), body: { organizationId: w.orgA, clientId: f.client, serviceId: f.service, intent: "arrival", latitude: 34.05, longitude: -118.24, accuracyM: 12 } })));
    expect(r.body.hours.scheduleFree).toBe(false);
    expect((await startWith()).statusCode).toBe(400);
    await db.admin.query("update ogevia.caregiver_records set hire_type = 'eor', scheduling_mode = 'flexible' where linked_user_id = $1", [w.caregiverA1.userId]);
    expect((await call(w.caregiverA1, ask)).body.hours.scheduleFree).toBe(true);
    const started = await startWith();
    expect(started.statusCode, started.body).toBe(200);
    expect(JSON.parse(started.body)).toMatchObject({ outcome: "saved" });
  });
});
