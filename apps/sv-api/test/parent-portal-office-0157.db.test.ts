// 0157 through the real handler: the Owner/Management Parent Portal section (parents, responses, activity) and the READ-ONLY preview of the existing Parent Portal. SYNTHETIC data only.
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { asActor, createTestDb, endedVisit, freshClient, seedWorld, type TestDb, type World } from "../../../infra/aws/db/test/harness";
import { createHandler } from "../src/handler";
import { MemoryEvidenceStore } from "../src/evidence";
import { MemoryIdentityAdmin } from "../src/identity";
import { CONFIG, event } from "./fixtures";

let db: TestDb; let w: World; let identity: MemoryIdentityAdmin; let handler: ReturnType<typeof createHandler>;
async function run(route: string, sub: string | null, o: { body?: Record<string, unknown>; path?: Record<string, string>; query?: Record<string, string> } = {}) {
  const r = await handler(event(route, { sub, ...(o.body ? { body: o.body } : {}), ...(o.path ? { path: o.path } : {}), ...(o.query ? { query: o.query } : {}) }));
  return { status: r.statusCode, body: JSON.parse(r.body || "{}") as any };
}
const stroke = (cx: number, t0: number) => Array.from({ length: 40 }, (_, i) => [cx + 60 * Math.cos(i / 6), 100 + 40 * Math.sin(i / 4), t0 + i * 15]);
const STROKES = { width: 600, height: 200, strokes: [stroke(200, 0), stroke(330, 700)] };
async function invite(client: string, email: string, name: string, canSign = true) {
  const r = await run("POST /v1/clients/{clientId}/family-access", w.managerA.sub, { path: { clientId: client }, body: { organizationId: w.orgA, email, displayName: name, canViewHours: true, relationship: "mother", canSign } });
  expect(r.status, JSON.stringify(r.body)).toBe(201);
  return identity.users.get(email.toLowerCase())!.sub;
}
const repId = async (email: string) => (await db.admin.query("select id from ogevia.family_representatives where lower(login_email)=lower($1)", [email])).rows[0].id as string;
const parents = (sub: string, org = w.orgA) => run("GET /v1/family-office/parents", sub, { query: { organizationId: org } });
const auditCount = async (action: string) => Number((await db.admin.query("select count(*) n from ogevia.audit_events where action=$1", [action])).rows[0].n);

beforeAll(async () => {
  db = await createTestDb({ includeLiveTest: true }); w = await seedWorld(db, 2200);
  for (const f of ["0110_offices.sql", "0111_office_assignments_counties_colors.sql", "0124_nfc_qr_visit_verification.sql", "0135_family_portal.sql", "0136_care_alerts_by_role.sql", "0138_care_request_decision.sql", "0139_family_request_overlap_and_alert_dedupe.sql", "0140_family_representatives.sql", "0141_family_relationship_and_signing_authority.sql", "0142_family_visit_signing.sql", "0157_parent_portal_office.sql"]) {
    const c = await db.admin.connect();
    try { await c.query("begin"); await c.query("set local role ogevia_owner"); await c.query(readFileSync(new URL(`../../../infra/aws/db/pending/migrations/${f}`, import.meta.url), "utf8")); await c.query("reset role"); await c.query("commit"); }
    catch (e) { await c.query("rollback"); throw e; } finally { c.release(); }
  }
  identity = new MemoryIdentityAdmin();
  handler = createHandler({ config: CONFIG, db: { connect: () => db.admin.connect() }, evidence: new MemoryEvidenceStore(), identity, log: (r: any) => { if (process.env.DBG) console.log(JSON.stringify(r)); } });
}, 300_000);
afterAll(async () => db?.drop());

describe("0157 parents list, last seen and permissions", () => {
  it("lists every parent across clients with the client's name added; one parent on two clients is two rows; another agency, a caregiver and a parent are refused", async () => {
    const A = await freshClient(db, w, w.caregiverA1, 9000, w.orgA, { before: 10, after: 90 }); const B = await freshClient(db, w, w.caregiverA1, 9000, w.orgA, { before: 10, after: 90 });
    await db.admin.query("insert into ogevia.client_private_names (organization_id, client_id, legal_first_name, legal_last_name, updated_by) values ($1,$2,'Ada','Synthetic',$3) on conflict (client_id) do update set legal_first_name='Ada', legal_last_name='Synthetic'", [w.orgA, A.client, w.managerA.userId]);
    const sub = await invite(A.client, "two.clients@example.com", "Pat Two");
    await invite(B.client, "two.clients@example.com", "Pat Two");
    await invite(A.client, "second.parent@example.com", "Sam Second");
    const r = await parents(w.managerA.sub);
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    const mine = r.body.parents.filter((p: any) => p.loginEmail === "two.clients@example.com");
    expect(mine).toHaveLength(2); expect(new Set(mine.map((p: any) => p.clientId))).toEqual(new Set([A.client, B.client]));
    expect(r.body.parents.filter((p: any) => p.clientId === A.client).every((p: any) => p.clientName === "Ada Synthetic")).toBe(true);   // names, with the code kept beside them
    expect(r.body.parents[0]).toEqual(expect.objectContaining({ status: "invited", lastSeenAt: null, firstSignedInAt: null }));
    expect((await parents(w.caregiverA1.sub)).status).toBe(403);
    expect((await parents(sub)).status).toBe(403);                                  // a parent can never list parents
    expect((await parents(w.managerB.sub, w.orgA)).status).toBe(403);                // another agency's manager naming this agency
    const other = await parents(w.managerB.sub, w.orgB); expect(other.status).toBe(200); expect(other.body.parents).toEqual([]);   // and sees only their own
  });
  it("last seen is recorded when the parent opens the portal (not more than every 15 minutes) and shows in the list", async () => {
    const A = await freshClient(db, w, w.caregiverA1, 9000, w.orgA, { before: 10, after: 90 });
    const sub = await invite(A.client, "seen@example.com", "Lee Seen");
    expect((await run("GET /v1/family/me", sub)).status).toBe(200);
    const first = (await db.admin.query("select last_seen_at, first_signed_in_at from ogevia.family_representatives where login_email='seen@example.com'")).rows[0];
    expect(first.last_seen_at).toBeTruthy(); expect(first.first_signed_in_at).toBeTruthy();
    await run("GET /v1/family/me", sub);
    expect((await db.admin.query("select last_seen_at from ogevia.family_representatives where login_email='seen@example.com'")).rows[0].last_seen_at.getTime()).toBe(first.last_seen_at.getTime());   // throttled
    const row = (await parents(w.managerA.sub)).body.parents.find((p: any) => p.loginEmail === "seen@example.com");
    expect(row).toMatchObject({ status: "active" }); expect(row.lastSeenAt).toBeTruthy();
  });
});

describe("0157 read-only preview", () => {
  it("shows the parent's real portal to the manager and changes NOTHING: an invited parent stays invited, last seen stays empty, and one audit row is written for the start", async () => {
    const A = await freshClient(db, w, w.caregiverA1, 9000, w.orgA, { before: 10, after: 90 });
    await invite(A.client, "preview.target@example.com", "Pia Preview"); const id = await repId("preview.target@example.com");
    const before = await auditCount("family_access.previewed");
    const me = await run("GET /v1/family/me", w.managerA.sub, { query: { previewRepresentative: id } });
    expect(me.status, JSON.stringify(me.body)).toBe(200);
    expect(me.body.representative).toMatchObject({ displayName: "Pia Preview" }); expect(me.body.clients).toEqual([expect.objectContaining({ clientId: A.client })]);
    for (const [route, path] of [["GET /v1/family/clients/{clientId}/home", { clientId: A.client }], ["GET /v1/family/clients/{clientId}/schedule", { clientId: A.client }], ["GET /v1/family/clients/{clientId}/requests", { clientId: A.client }], ["GET /v1/family/clients/{clientId}/visits", { clientId: A.client }], ["GET /v1/family/clients/{clientId}/notifications", { clientId: A.client }]] as const) {
      const r = await run(route, w.managerA.sub, { path, query: { previewRepresentative: id } }); expect(r.status, `${route} ${JSON.stringify(r.body)}`).toBe(200);
    }
    const row = (await db.admin.query("select status, first_signed_in_at, last_seen_at from ogevia.family_representatives where id=$1", [id])).rows[0];
    expect(row).toMatchObject({ status: "invited", first_signed_in_at: null, last_seen_at: null });
    expect(await auditCount("family_access.previewed")).toBe(before + 1);              // the start of the preview, not every screen
    const act = await run("GET /v1/family-office/activity", w.managerA.sub, { query: { organizationId: w.orgA } });
    expect(act.body.activity.find((a: any) => a.action === "family_access.previewed")).toMatchObject({ representativeName: "Pia Preview" });
  });
  it("can never sign, request, cancel or mark anything: every write route and every non-family route refuses the preview parameter", async () => {
    const A = await freshClient(db, w, w.caregiverA1, 9000, w.orgA, { before: 10, after: 90 });
    await invite(A.client, "readonly@example.com", "Rae Readonly"); const id = await repId("readonly@example.com"); const q = { previewRepresentative: id };
    const vid = randomUUID();
    for (const [route, path, body] of [
      ["POST /v1/family/clients/{clientId}/requests", { clientId: A.client }, { serviceId: A.service, startsAt: new Date(Date.now() + 90 * 86_400_000).toISOString(), endsAt: new Date(Date.now() + 90 * 86_400_000 + 3_600_000).toISOString(), requestKey: randomUUID() }],
      ["POST /v1/family/clients/{clientId}/visits/{visitId}/sign", { clientId: A.client, visitId: vid }, { outcome: "disputed", signerName: "Rae Readonly", disputeReason: "Not allowed in a preview", revisionHash: "x", responseKey: randomUUID() }],
      ["POST /v1/family/clients/{clientId}/notifications/read", { clientId: A.client }, {}],
      ["POST /v1/family/clients/{clientId}/requests/{requestId}/cancel", { clientId: A.client, requestId: randomUUID() }, { reason: "x" }],
    ] as const) { const r = await run(route, w.managerA.sub, { path, query: q, body }); expect(r.status, route).toBe(403); expect(r.body.error?.code, route).toBe("forbidden"); }
    for (const route of ["GET /v1/care-requests", "GET /v1/clients/{clientId}/family-access"] as const) {
      const r = await run(route, w.managerA.sub, { path: { clientId: A.client }, query: { ...q, organizationId: w.orgA } }); expect(r.status, route).toBe(403);
    }
    expect((await db.admin.query("select count(*) n from ogevia.care_requests where client_id=$1", [A.client])).rows[0].n).toBe("0");
  });
  it("is refused to a caregiver, to a parent, to another agency's manager, for a missing or ended parent, and for a malformed id, always with the same answer", async () => {
    const A = await freshClient(db, w, w.caregiverA1, 9000, w.orgA, { before: 10, after: 90 });
    const parentSub = await invite(A.client, "refused@example.com", "Ray Refused"); await invite(A.client, "other.parent@example.com", "Olive Other");
    const id = await repId("refused@example.com"); const otherId = await repId("other.parent@example.com");
    const before = await auditCount("family_access.previewed");
    const attempts = [await run("GET /v1/family/me", w.caregiverA1.sub, { query: { previewRepresentative: id } }),
      await run("GET /v1/family/me", parentSub, { query: { previewRepresentative: otherId } }),         // one parent cannot preview another
      await run("GET /v1/family/me", w.managerB.sub, { query: { previewRepresentative: id } }),         // another agency
      await run("GET /v1/family/me", w.managerA.sub, { query: { previewRepresentative: randomUUID() } })];
    for (const r of attempts) { expect(r.status).toBe(403); expect(r.body.error?.message).toBe(attempts[0]!.body.error?.message); }
    expect((await run("GET /v1/family/me", w.managerA.sub, { query: { previewRepresentative: "not-an-id" } })).status).toBe(403);
    await run("POST /v1/family-access/entitlements/{entitlementId}/revoke", w.managerA.sub, { path: { entitlementId: (await db.admin.query("select id from ogevia.family_entitlements where representative_id=$1", [id])).rows[0].id }, body: { organizationId: w.orgA } });
    expect((await run("GET /v1/family/me", w.managerA.sub, { query: { previewRepresentative: id } })).status).toBe(403);   // access ended
    expect(await auditCount("family_access.previewed")).toBe(before);                                 // none of them wrote a preview record
  });
});

describe("0157 responses (signatures and reported problems) and activity", () => {
  it("lists a confirmed visit (with its drawn signature) and a reported problem with the parent's own words, for staff only", async () => {
    const mk = async (minutes: number) => {
      const c = await freshClient(db, w, w.caregiverA1, 9000, w.orgA, { before: 10, after: 90 });
      const visit = await endedVisit(db, w.caregiverA1, w, minutes, w.orgA, c.client, c.service);
      await asActor(db, w.caregiverA1.sub, (cx) => cx.query("select ogevia_api.defer_visit_signature($1,'signing_later',null)", [visit]));
      return { client: c.client, visit };
    };
    const ok = await mk(45); const bad = await mk(30);
    const subOk = await invite(ok.client, "signs@example.com", "Maria Rivera"); const subBad = await invite(bad.client, "reports@example.com", "Rosa Reports");
    for (const [d, sub, outcome] of [[ok, subOk, "confirmed"], [bad, subBad, "disputed"]] as const) {
      const open = await run("GET /v1/family/clients/{clientId}/visits/{visitId}/signing", sub, { path: { clientId: d.client, visitId: d.visit } }); expect(open.status).toBe(200);
      const body = outcome === "confirmed"
        ? { outcome, method: "draw", signerName: "Maria Rivera", attested: true, revisionHash: open.body.visit.revisionHash, responseKey: randomUUID(), strokes: STROKES, language: "en" }
        : { outcome, signerName: "Rosa Reports", disputeReason: "The visit ended earlier than shown (synthetic)", revisionHash: open.body.visit.revisionHash, responseKey: randomUUID(), language: "en" };
      expect((await run("POST /v1/family/clients/{clientId}/visits/{visitId}/sign", sub, { path: { clientId: d.client, visitId: d.visit }, body })).status).toBe(201);
    }
    const r = await run("GET /v1/family-office/responses", w.managerA.sub, { query: { organizationId: w.orgA } });
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    const confirmed = r.body.responses.find((x: any) => x.visitId === ok.visit); const problem = r.body.responses.find((x: any) => x.visitId === bad.visit);
    expect(confirmed).toMatchObject({ outcome: "confirmed", method: "draw", signerName: "Maria Rivera", signerRelationship: "mother", hasSignatureImage: true }); expect(confirmed.lateConfirmationId).toBeTruthy();
    expect(problem).toMatchObject({ outcome: "disputed", disputeReason: "The visit ended earlier than shown (synthetic)", hasSignatureImage: false });
    expect((await run("GET /v1/family-office/responses", w.managerB.sub, { query: { organizationId: w.orgA } })).status).toBe(403);
    expect((await run("GET /v1/family-office/responses", subOk, { query: { organizationId: w.orgA } })).status).toBe(403);
    const act = await run("GET /v1/family-office/activity", w.managerA.sub, { query: { organizationId: w.orgA } });
    expect(act.status).toBe(200);
    expect(act.body.activity.map((a: any) => a.action)).toEqual(expect.arrayContaining(["family_access.granted", "visit.family_confirmation_received"]));
    expect(act.body.activity.find((a: any) => a.action === "visit.family_confirmation_received" && a.outcome === "disputed")).toBeTruthy();
    expect((await run("GET /v1/family-office/activity", w.caregiverA1.sub, { query: { organizationId: w.orgA } })).status).toBe(403);
  });
});
