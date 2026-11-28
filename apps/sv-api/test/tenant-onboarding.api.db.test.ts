// A newly onboarded agency through the REAL Lambda handler and a real PostgreSQL (the onboarding is deploy/17_onboard_agency.sql run with psql): the dedicated owner signs in and
// sees ONLY the new agency; the new agency starts empty on every list; neither side can read or change the other's records; existing agencies' records stay exactly as they were.
// SYNTHETIC data only; no AWS.
import { spawnSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { ADMIN_URL, createTestDb, seedWorld, type TestDb, type World } from "../../../infra/aws/db/test/harness";
import { MemoryEvidenceStore } from "../src/evidence";
import { createHandler } from "../src/handler";
import { claims, event } from "./fixtures";

const SQL = fileURLToPath(new URL("../../../infra/aws/db/deploy/17_onboard_agency.sql", import.meta.url));
const REGION = "us-west-2", POOL = "us-west-2_TESTPOOL01";
const id26 = (p: string) => (p + "0".repeat(26)).slice(0, 26);
const CLIENT_ID = id26("testwebclient");
const issuer = `https://cognito-idp.${REGION}.amazonaws.com/${POOL}`;
const CONFIG = { issuer, appClientIds: [CLIENT_ID], dbSetRole: "ogevia_app" };

let db: TestDb, w: World, newOrg = "";
let handler: ReturnType<typeof createHandler>;
const OWNER2 = randomUUID();
const q = (sql: string, p: unknown[] = []) => db.admin.query(sql, p).then((r) => r.rows as any[]);
async function call(routeKey: string, sub: string, opts: Parameters<typeof event>[1] = {}) {
  const r = await handler(event(routeKey, { ...opts, claims: claims(sub, { iss: issuer, client_id: CLIENT_ID }) }));
  return { status: r.statusCode, body: JSON.parse(r.body) as Record<string, any> };
}
const today = new Date().toISOString().slice(0, 10), later = new Date(Date.now() + 30 * 864e5).toISOString().slice(0, 10);
const TABLES = ["clients", "caregiver_records", "shifts", "service_visits", "client_authorizations", "authorization_reservations", "caregiver_assignments", "audit_events", "organization_memberships"];
/** whole-row hash of one agency across the operational tables (admin read, never printed) */
const clientCount = (f: Record<string, string>) => Number((f.clients ?? "0:").split(":")[0]);
const fingerprint = async (org: string) => {
  const out: Record<string, string> = {};
  for (const t of TABLES) { const [r] = await q(`select count(*)::int n, coalesce(md5(string_agg(x::text, '|' order by x::text)), '') h from ogevia.${t} x where organization_id = $1`, [org]); out[t] = `${r.n}:${r.h}`; }
  return out;
};
let beforeA: Record<string, string>, beforeB: Record<string, string>;
const totals = async (org: string) => JSON.stringify((await q(
  `select (select count(*) from ogevia.clients where organization_id = $1)::int c, (select count(*) from ogevia.caregiver_records where organization_id = $1)::int g, (select count(*) from ogevia.shifts where organization_id = $1)::int s,
          (select count(*) from ogevia.service_visits where organization_id = $1)::int v, (select count(*) from ogevia.client_authorizations where organization_id = $1)::int a, (select count(*) from ogevia.audit_events where organization_id = $1)::int e`, [org]))[0]);

beforeAll(async () => {
  db = await createTestDb(); w = await seedWorld(db, 600);
  beforeA = await fingerprint(w.orgA); beforeB = await fingerprint(w.orgB);
  handler = createHandler({ config: CONFIG, db: { connect: () => db.admin.connect() }, evidence: new MemoryEvidenceStore(), log: () => undefined });
  const u = new URL(ADMIN_URL); u.pathname = `/${db.name}`;
  const r = spawnSync("psql", [u.toString(), "-X", "-q", "-At", "-v", "ON_ERROR_STOP=1", "-v", `expected_db=${db.name}`, "-v", "agency_slug=synthetic-two", "-v", "agency_name=Synthetic Agency Two", "-v", "agency_timezone=America/Los_Angeles",
    "-v", `owner_sub=${OWNER2}`, "-v", "owner_name=Synthetic Owner Two", "-v", "approval_ref=owner-go-test-agency-1", "-f", SQL], { encoding: "utf8" });
  expect(r.status, `${r.stdout}${r.stderr}`).toBe(0);
  [{ id: newOrg }] = await q("select id from ogevia.organizations where slug = 'synthetic-two'");
});
afterAll(async () => db?.drop());

describe("the new owner's login", () => {
  it("returns ONLY the new agency, as its owner, with the owner permissions", async () => {
    const r = await call("GET /v1/me", OWNER2);
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect(r.body.memberships).toHaveLength(1);
    expect(r.body.memberships[0]).toMatchObject({ organizationId: newOrg, organizationSlug: "synthetic-two", role: "organization_owner" });
    expect(r.body.memberships[0].permissions).toEqual(expect.arrayContaining(["accounts.manage", "billing.approve", "organization.update"]));
    expect(JSON.stringify(r.body)).not.toContain(w.orgA); expect(JSON.stringify(r.body)).not.toContain(w.orgB);
  });
  it("existing agencies' people still see exactly their own agency (the new agency is not added to anyone else)", async () => {
    for (const [actor, org] of [[w.ownerA, w.orgA], [w.managerB, w.orgB]] as const) {
      const r = await call("GET /v1/me", actor.sub);
      expect(r.status).toBe(200); expect(r.body.memberships.map((m: any) => m.organizationId)).toEqual([org]);
    }
  });
});

describe("the new agency starts empty", () => {
  it("every list is empty: clients, caregivers, shifts, visits (and the database counts are all zero)", async () => {
    expect(await totals(newOrg)).toBe(JSON.stringify({ c: 0, g: 0, s: 0, v: 0, a: 0, e: 2 }));
    for (const [route, query, key] of [["GET /v1/clients", {}, "clients"], ["GET /v1/caregivers", {}, "caregivers"], ["GET /v1/shifts", { from: today, to: later }, "shifts"], ["GET /v1/visits", {}, "visits"]] as const) {
      const r = await call(route, OWNER2, { query: { organizationId: newOrg, ...query } });
      expect(r.status, `${route} ${JSON.stringify(r.body)}`).toBe(200);
      const list = r.body[key] ?? Object.values(r.body).find(Array.isArray);
      expect(list, route).toEqual([]);
    }
  });
});

describe("isolation through the API", () => {
  it("the new owner cannot read any existing agency's records (clients, caregivers, visits come back empty or refused; no id of theirs appears)", async () => {
    for (const org of [w.orgA, w.orgB]) for (const [route, query] of [["GET /v1/clients", {}], ["GET /v1/caregivers", {}], ["GET /v1/visits", {}], ["GET /v1/shifts", { from: today, to: later }], ["GET /v1/accounts", {}]] as const) {
      const r = await call(route, OWNER2, { query: { organizationId: org, ...query } });
      const text = JSON.stringify(r.body);
      for (const secret of [w.clientA1, w.clientA2, w.clientB1, w.caregiverA1.userId, w.caregiverB1.userId]) expect(text, `${route} leaked ${secret}`).not.toContain(secret);
      expect([200, 403, 404]).toContain(r.status);
      if (r.status === 200) expect(Object.values(r.body).every((v) => !Array.isArray(v) || v.length === 0), `${route} must be empty`).toBe(true);
    }
  });

  it("existing agencies' owners and managers cannot read the new agency's records, and cannot write into it", async () => {
    const created = await call("POST /v1/clients", OWNER2, { body: { organizationId: newOrg, firstName: "Synthetic", lastName: "Newclient" } });
    expect(created.status, JSON.stringify(created.body)).toBe(201);
    const mine = await call("GET /v1/clients", OWNER2, { query: { organizationId: newOrg } }); expect(JSON.stringify(mine.body)).toContain("Newclient");
    for (const actor of [w.ownerA, w.managerA, w.managerB]) {
      const r = await call("GET /v1/clients", actor.sub, { query: { organizationId: newOrg } });
      expect(JSON.stringify(r.body), "must not see the new agency's client").not.toContain("Newclient");
      const w1 = await call("POST /v1/clients", actor.sub, { body: { organizationId: newOrg, firstName: "Synthetic", lastName: "Intruder" } });
      expect(w1.status, `${JSON.stringify(w1.body)}`).toBeGreaterThanOrEqual(400);
    }
    const w2 = await call("POST /v1/clients", OWNER2, { body: { organizationId: w.orgA, firstName: "Synthetic", lastName: "Intruder" } });
    expect(w2.status).toBeGreaterThanOrEqual(400);
    expect((await q("select count(*)::int n from ogevia.clients where organization_id = $1", [newOrg]))[0].n).toBe(1);
    expect((await q("select count(*)::int n from ogevia.clients where organization_id in ($1,$2)", [w.orgA, w.orgB]))[0].n).toBe(clientCount(beforeA) + clientCount(beforeB));
  });

  it("the existing agencies' records are exactly as before (every row of the operational tables): only the new agency has changed", async () => {
    expect(await fingerprint(w.orgA)).toEqual(beforeA); expect(await fingerprint(w.orgB)).toEqual(beforeB);
    expect(clientCount(beforeA)).toBeGreaterThan(0); expect(clientCount(beforeB)).toBeGreaterThan(0);
    expect(clientCount(await fingerprint(newOrg))).toBe(1);
  });
});
