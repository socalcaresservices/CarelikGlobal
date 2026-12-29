// 0132 through the real handler: GET /v1/reports/utilisation takes an optional location (officeId, or office=none), and without it behaves exactly as before. SYNTHETIC data only.
import { randomUUID } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { createTestDb, freshClient, orgToday, seedWorld, type Actor, type TestDb, type World } from "../../../infra/aws/db/test/harness";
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
  try { for (const f of readdirSync(dir).filter((x) => x.endsWith(".sql") && !x.startsWith("0177")).sort()) { await c.query("begin"); await c.query("set local role ogevia_owner"); await c.query(readFileSync(new URL(f, dir), "utf8")); await c.query("reset role"); await c.query("commit"); } }
  finally { c.release(); }
  handler = createHandler({ config: CONFIG, db: { connect: () => db.admin.connect() }, evidence: new MemoryEvidenceStore(), identity: new MemoryIdentityAdmin(), log: () => {} });
}, 240_000);
afterAll(async () => { vi.unstubAllEnvs(); await db?.drop(); });

const call = async (route: string, a: Actor, o: { query?: Record<string, string>; body?: Record<string, unknown>; path?: Record<string, string>; key?: string } = {}) => {
  const r = await handler(event(route, { sub: a.sub, ...(o.query ? { query: o.query } : {}), ...(o.body ? { body: o.body } : {}), ...(o.path ? { path: o.path } : {}), ...(o.key ? { key: o.key } : {}) }));
  return { status: r.statusCode, body: JSON.parse(r.body || "{}") as any };
};

const util = (a: Actor, query: Record<string, string> = {}) => call("GET /v1/reports/utilisation", a, { query: { organizationId: w.orgA, monthStart: month, ...query } });
const authorized = (b: any) => (b.services ?? []).reduce((t: number, r: any) => t + Number(r.authorizedMinutes ?? 0), 0);
let month = ""; let north = ""; let south = "";
beforeAll(async () => {
  month = `${(await orgToday(db)).slice(0, 7)}-01`;
  const a = await freshClient(db, w, w.caregiverA1, 600); const b = await freshClient(db, w, w.caregiverA1, 300);
  north = (await db.admin.query("insert into ogevia.offices (organization_id, name, created_by) values ($1,'North',$2) returning id", [w.orgA, w.ownerA.userId])).rows[0].id;
  south = (await db.admin.query("insert into ogevia.offices (organization_id, name, created_by) values ($1,'South',$2) returning id", [w.orgA, w.ownerA.userId])).rows[0].id;
  for (const [c, o, p] of [[a.client, north, true], [a.client, south, false], [b.client, south, true]] as const)
    await db.admin.query("insert into ogevia.office_assignments (organization_id, client_id, office_id, is_primary, assigned_by) values ($1,$2,$3,$4,$5)", [w.orgA, c, o, p, w.ownerA.userId]);
  // the two-office client above is a record from before 0177 (one office per client); 0177 is applied after it, as it would be on real data
  const m = await db.admin.connect();
  try { await m.query("begin"); await m.query("set local role ogevia_owner"); await m.query(readFileSync(new URL("../../../infra/aws/db/pending/migrations/0177_client_one_office.sql", import.meta.url), "utf8")); await m.query("reset role"); await m.query("commit"); } finally { m.release(); }
});

describe("Dashboard hours by location (route)", () => {
  it("no location answers as before; a location keeps the clients whose primary office it is, so none is counted twice; 'none' keeps clients with no office", async () => {
    const all = authorized((await util(w.ownerA)).body);
    expect(authorized((await util(w.ownerA, { officeId: north })).body)).toBe(600);
    expect(authorized((await util(w.ownerA, { officeId: south })).body)).toBe(300);
    const none = authorized((await util(w.ownerA, { office: "none" })).body);
    expect(600 + 300 + none).toBe(all);
  });
  it("refuses both choices at once and a malformed office id", async () => {
    expect((await util(w.ownerA, { officeId: north, office: "none" })).status).toBe(422);
    expect((await util(w.ownerA, { officeId: "not-a-uuid" })).status).toBeGreaterThanOrEqual(400);
  });
  it("is limited to the caller's agency: another agency's office returns nothing, and a caller outside the agency receives nothing", async () => {
    const foreign = (await db.admin.query("insert into ogevia.offices (organization_id, name, created_by) values ($1,'Foreign',$2) returning id", [w.orgB, w.managerB.userId])).rows[0].id;
    const r = await util(w.ownerA, { officeId: foreign });
    expect(r.status).toBe(200); expect(r.body.services).toEqual([]);
    const outside = await util(w.outsider, { officeId: north });   // as before this change, a caller with no access to the agency receives nothing (not a figure, not an error that names the agency)
    expect(outside.body.services ?? []).toEqual([]);
  });
});
