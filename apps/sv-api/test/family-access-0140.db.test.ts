// 0140 through the real handler: invite, sign in as the representative, request care, refused everywhere else, revoke. SYNTHETIC data only.
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createTestDb, freshClient, seedWorld, type TestDb, type World } from "../../../infra/aws/db/test/harness";
import { createHandler } from "../src/handler";
import { MemoryEvidenceStore } from "../src/evidence";
import { MemoryIdentityAdmin } from "../src/identity";
import { CONFIG, event } from "./fixtures";

let db: TestDb; let w: World; let identity: MemoryIdentityAdmin; let handler: ReturnType<typeof createHandler>;
let A: { client: string; service: string }; let B: { client: string; service: string };
async function run(route: string, sub: string | null, o: { body?: Record<string, unknown>; path?: Record<string, string>; query?: Record<string, string> } = {}) {
  const r = await handler(event(route, { sub, ...(o.body ? { body: o.body } : {}), ...(o.path ? { path: o.path } : {}), ...(o.query ? { query: o.query } : {}) }));
  return { status: r.statusCode, body: JSON.parse(r.body || "{}") as any };
}
let n = 0;
const at = (h: number) => new Date(Date.now() + (40 + n) * 86_400_000 + h * 3_600_000).toISOString();
beforeAll(async () => {
  db = await createTestDb({ includeLiveTest: true }); w = await seedWorld(db, 2000);
  A = await freshClient(db, w, w.caregiverA1, 9000, w.orgA, { before: 10, after: 90 }); B = await freshClient(db, w, w.caregiverA1, 9000, w.orgA, { before: 10, after: 90 });
  for (const f of ["0110_offices.sql", "0111_office_assignments_counties_colors.sql", "0124_nfc_qr_visit_verification.sql", "0135_family_portal.sql", "0136_care_alerts_by_role.sql", "0138_care_request_decision.sql", "0139_family_request_overlap_and_alert_dedupe.sql", "0140_family_representatives.sql", "0141_family_relationship_and_signing_authority.sql"]) {
    const c = await db.admin.connect();
    try { await c.query("begin"); await c.query("set local role ogevia_owner"); await c.query(readFileSync(new URL(`../../../infra/aws/db/pending/migrations/${f}`, import.meta.url), "utf8")); await c.query("reset role"); await c.query("commit"); }
    catch (e) { await c.query("rollback"); throw e; } finally { c.release(); }
  }
  identity = new MemoryIdentityAdmin();
  handler = createHandler({ config: CONFIG, db: { connect: () => db.admin.connect() }, evidence: new MemoryEvidenceStore(), identity, log: () => {} });
}, 300_000);
afterAll(async () => db?.drop());

describe("family access through the handler", () => {
  it("invite (agency) then the representative signs in and uses the portal; nobody else can", async () => {
    const inv = await run("POST /v1/clients/{clientId}/family-access", w.managerA.sub, { path: { clientId: A.client }, body: { organizationId: w.orgA, email: "Parent.One@Example.com", displayName: "Pat Parent", canViewHours: true, relationship: "mother" } });
    expect(inv.status).toBe(201);
    const sub = identity.users.get("parent.one@example.com")!.sub;                       // the sign-in the identity service made: a normalised email, one person
    expect(identity.calls.map((c) => c.action)).toContain("invite");
    const me = await run("GET /v1/family/me", sub);
    expect(me.status).toBe(200); expect(me.body.representative).toMatchObject({ displayName: "Pat Parent" }); expect(me.body.clients).toEqual([expect.objectContaining({ clientId: A.client, canViewHours: true })]);
    const home = await run("GET /v1/family/clients/{clientId}/home", sub, { path: { clientId: A.client } });
    expect(home.status).toBe(200); expect(home.body.hours.length).toBeGreaterThan(0);
    expect(JSON.stringify(home.body)).not.toMatch(/rate|dollar|amount|payer|SYNTHETIC-PAYER|member/i);       // no money, no payer detail
    const mk = await run("POST /v1/family/clients/{clientId}/requests", sub, { path: { clientId: A.client }, body: { serviceId: A.service, startsAt: at(0), endsAt: at(4), note: "Synthetic", requestKey: randomUUID() } });
    expect(mk.status).toBe(201);
    const list = await run("GET /v1/family/clients/{clientId}/requests", sub, { path: { clientId: A.client } });
    expect(list.body.requests[0]).toMatchObject({ stage: "reviewing" }); expect(list.body.services.length).toBeGreaterThan(0);
    // another client of the same agency, a staff route, and a signed-out caller
    expect((await run("GET /v1/family/clients/{clientId}/home", sub, { path: { clientId: B.client } })).status).toBe(403);
    const staffList = await run("GET /v1/care-requests", sub, { query: { organizationId: w.orgA } });
    expect(staffList.status === 403 || (staffList.status === 200 && (staffList.body.requests ?? []).length === 0)).toBe(true);   // refused, or not one staff row
    expect((await run("GET /v1/clients/{clientId}/family-access", sub, { path: { clientId: A.client }, query: { organizationId: w.orgA } })).body.people ?? []).toEqual([]);
    expect((await run("GET /v1/family/me", null)).status).toBe(401);
    // staff and caregivers are not representatives
    expect((await run("GET /v1/family/me", w.caregiverA1.sub)).body).toMatchObject({ representative: null, clients: [] });
    expect((await run("GET /v1/family/clients/{clientId}/home", w.managerA.sub, { path: { clientId: A.client } })).status).toBe(403);
  });
  it("only the right staff invite; a caregiver and another agency are refused; a staff email cannot become a family sign-in", async () => {
    const body = { organizationId: w.orgA, email: "x1@example.com", relationship: "father" };
    expect((await run("POST /v1/clients/{clientId}/family-access", w.caregiverA1.sub, { path: { clientId: A.client }, body })).status).toBe(403);
    expect((await run("POST /v1/clients/{clientId}/family-access", w.managerB.sub, { path: { clientId: A.client }, body: { ...body, organizationId: w.orgB } })).status).toBe(404);
    expect((await run("POST /v1/clients/{clientId}/family-access", w.managerA.sub, { path: { clientId: A.client }, body: { ...body, email: "not-an-email" } })).status).toBe(422);
    identity.users.set("staff@example.com", { sub: w.caregiverA2.sub, confirmed: true });
    const refused = await run("POST /v1/clients/{clientId}/family-access", w.managerA.sub, { path: { clientId: A.client }, body: { ...body, email: "staff@example.com" } });
    expect(refused.status).toBe(409);
  });
  it("the sticker answers one generic 404 for every refusal, and the client for an entitled person; revoking switches the sign-in off and ends access at once", async () => {
    const inv = await run("POST /v1/clients/{clientId}/family-access", w.managerA.sub, { path: { clientId: B.client }, body: { organizationId: w.orgA, email: "parent.two@example.com", relationship: "authorised_representative" } });
    expect(inv.status).toBe(201);
    const sub = identity.users.get("parent.two@example.com")!.sub;
    for (const token of ["nope", "0".repeat(64), "f".repeat(64)]) expect((await run("POST /v1/family/sticker", sub, { body: { token } })).status).toBe(404);
    expect((await run("POST /v1/family/sticker", sub, { body: {} })).status).toBe(404);
    const list = await run("GET /v1/clients/{clientId}/family-access", w.managerA.sub, { path: { clientId: B.client }, query: { organizationId: w.orgA } });
    expect(list.body.people).toHaveLength(1);
    const rev = await run("POST /v1/family-access/entitlements/{entitlementId}/revoke", w.managerA.sub, { path: { entitlementId: list.body.people[0].entitlementId }, body: { organizationId: w.orgA } });
    expect(rev.status).toBe(200); expect(identity.disabled.has(sub)).toBe(true);
    expect((await run("GET /v1/family/clients/{clientId}/home", sub, { path: { clientId: B.client } })).status).toBe(403);
    expect((await run("GET /v1/family/me", sub)).body.clients).toEqual([]);
    // invited again: the sign-in is switched back on
    expect((await run("POST /v1/clients/{clientId}/family-access", w.managerA.sub, { path: { clientId: B.client }, body: { organizationId: w.orgA, email: "parent.two@example.com", relationship: "authorised_representative" } })).status).toBe(201);
    expect(identity.disabled.has(sub)).toBe(false);
    expect((await run("GET /v1/family/clients/{clientId}/home", sub, { path: { clientId: B.client } })).status).toBe(200);
  });

  it("0141: an invitation without a relationship is refused BEFORE any sign-in is created; the details route sets relationship and signing, and the person sees it", async () => {
    const before = identity.calls.length;
    for (const body of [{ organizationId: w.orgA, email: "norel@example.com" }, { organizationId: w.orgA, email: "norel@example.com", relationship: "uncle" }, { organizationId: w.orgA, email: "norel@example.com", relationship: "other" }]) {
      const r = await run("POST /v1/clients/{clientId}/family-access", w.managerA.sub, { path: { clientId: A.client }, body });
      expect([400, 422], JSON.stringify(r.body)).toContain(r.status);
    }
    expect(identity.calls.length).toBe(before);                                           // nobody was invited, nothing emailed
    const inv = await run("POST /v1/clients/{clientId}/family-access", w.managerA.sub, { path: { clientId: A.client }, body: { organizationId: w.orgA, email: "guardian@example.com", displayName: "Gail Guardian", relationship: "legal_guardian" } });
    expect(inv.status).toBe(201);
    const sub = identity.users.get("guardian@example.com")!.sub;
    expect((await run("GET /v1/family/me", sub)).body.clients[0]).toMatchObject({ relationship: "legal_guardian", canSign: false });      // being a guardian does not allow signing
    const ent = inv.body.access.entitlementId as string;
    const set = await run("POST /v1/family-access/entitlements/{entitlementId}/details", w.managerA.sub, { path: { entitlementId: ent }, body: { organizationId: w.orgA, relationship: "legal_guardian", canSign: true, canViewHours: false } });
    expect(set.status).toBe(200);
    expect((await run("GET /v1/family/me", sub)).body.clients[0]).toMatchObject({ relationship: "legal_guardian", canSign: true, canViewHours: false });
    const list = await run("GET /v1/clients/{clientId}/family-access", w.managerA.sub, { path: { clientId: A.client }, query: { organizationId: w.orgA } });
    expect(list.body.people.find((x: any) => x.entitlementId === ent)).toMatchObject({ relationship: "legal_guardian", canSign: true });
    // the family member cannot change their own authority (refused: they are not a member of the agency), and a caregiver cannot either
    const own = await run("POST /v1/family-access/entitlements/{entitlementId}/details", sub, { path: { entitlementId: ent }, body: { organizationId: w.orgA, relationship: "mother", canSign: false, canViewHours: false } });
    expect(own.status, JSON.stringify(own.body)).toBeGreaterThanOrEqual(400); expect(own.status).toBeLessThan(500);
    { const cg = await run("POST /v1/family-access/entitlements/{entitlementId}/details", w.caregiverA1.sub, { path: { entitlementId: ent }, body: { organizationId: w.orgA, relationship: "mother", canSign: false, canViewHours: false } }); expect(cg.status, JSON.stringify(cg.body)).toBe(403); }
    expect((await run("POST /v1/family-access/entitlements/{entitlementId}/details", w.managerB.sub, { path: { entitlementId: ent }, body: { organizationId: w.orgB, relationship: "mother", canSign: false, canViewHours: false } })).status).toBe(404);
    expect((await run("GET /v1/family/me", sub)).body.clients[0]).toMatchObject({ relationship: "legal_guardian", canSign: true });     // none of those changed it
  });
});
