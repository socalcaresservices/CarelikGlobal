// B8 (SYNTHETIC data): a save made against an older copy of a caregiver or client record is refused, not applied over the newer change.
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createTestDb, freshClient, seedWorld, type Actor, type TestDb, type World } from "../../../infra/aws/db/test/harness";
import { MemoryEvidenceStore } from "../src/evidence";
import { createHandler } from "../src/handler";
import { MemoryIdentityAdmin } from "../src/identity";
import { CONFIG, event } from "./fixtures";

let db: TestDb;
let w: World;
let handler: ReturnType<typeof createHandler>;
let client: string;
beforeAll(async () => {
  db = await createTestDb();
  w = await seedWorld(db, 710);
  handler = createHandler({ config: CONFIG, db: { connect: () => db.admin.connect() }, evidence: new MemoryEvidenceStore(), identity: new MemoryIdentityAdmin(), log: () => {} });
  client = (await freshClient(db, w, w.caregiverA1, 5000, w.orgA)).client;
});
afterAll(async () => db?.drop());
async function call(routeKey: string, actor: Actor, opts: Parameters<typeof event>[1] = {}) {
  const r = await handler(event(routeKey, { sub: actor.sub, ...opts }));
  return { status: r.statusCode, body: JSON.parse(r.body) as Record<string, any> };
}
const ownerQuery = () => ({ organizationId: w.orgA });

describe("caregiver name", () => {
  const read = async (id?: string) => {
    const { body } = await call("GET /v1/caregivers", w.ownerA, { query: ownerQuery() });
    return (id ? body.caregivers.find((c: any) => c.caregiverRecordId === id) : body.caregivers[0]) as Record<string, any>;
  };
  const save = (id: string, first: string, expectedUpdatedAt?: string, key: string = randomUUID()) =>
    call("POST /v1/caregivers/{caregiverRecordId}/details", w.ownerA, { path: { caregiverRecordId: id }, body: { organizationId: w.orgA, firstName: first, lastName: "Sample", expectedUpdatedAt }, key });

  it("refuses the older copy, keeps the newer name, and still accepts a retry of a save that worked", async () => {
    const before = await read();
    const id = before.caregiverRecordId as string;
    const key = randomUUID();
    expect((await save(id, "Avery", before.updatedAt, key)).status).toBe(200);
    expect((await save(id, "Avery", before.updatedAt, key)).status).toBe(200);
    const late = await save(id, "Blake", before.updatedAt);
    expect(late.status).toBe(409);
    expect(JSON.stringify(late.body)).toContain("Someone else changed this record");
    expect((await read(id)).firstName).toBe("Avery");
    expect((await save(id, "Blake", (await read(id)).updatedAt)).status).toBe(200);
  });
});

describe("client details", () => {
  const read = async () => (await call("GET /v1/clients/{clientId}", w.ownerA, { path: { clientId: client }, query: ownerQuery() })).body.client as Record<string, any>;
  const save = (first: string, expectedUpdatedAt?: string) =>
    call("POST /v1/clients/{clientId}/details", w.ownerA, { path: { clientId: client }, body: { organizationId: w.orgA, firstName: first, lastName: "Sample", city: "Testville", expectedUpdatedAt }, key: randomUUID() });

  it("refuses the older copy and keeps the newer name", async () => {
    const before = await read();
    expect((await save("Casey", before.updatedAt)).status).toBe(200);
    expect((await save("Devon", before.updatedAt)).status).toBe(409);
    expect((await read()).legalFirstName).toBe("Casey");
  });
});

describe("caregiver hire type and scheduling", () => {
  const first = async () => ((await call("GET /v1/caregivers", w.ownerA, { query: ownerQuery() })).body.caregivers[0]) as Record<string, any>;

  it("refuses a hire type and scheduling change made from the older values", async () => {
    const c = await first();
    const path = { caregiverRecordId: c.caregiverRecordId as string };
    const was = { expectedHireType: c.hireType ?? null, expectedSchedulingMode: c.schedulingMode ?? "fixed" };
    const save = (hireType: string, schedulingMode: string) => call("POST /v1/caregivers/{caregiverRecordId}/employment", w.ownerA, { path, body: { organizationId: w.orgA, hireType, schedulingMode, ...was }, key: randomUUID() });
    expect((await save("eor", "flexible")).status).toBe(200);
    expect((await save("eor", "flexible")).status).toBe(200);   // already holds it: a retry
    expect((await save("direct_hire", "fixed")).status).toBe(409);
  });

});
