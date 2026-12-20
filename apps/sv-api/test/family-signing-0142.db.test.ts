// 0142 through the real handler: a signed-in, agency-authorised family member reviews and signs a completed visit; the drawn signature arrives as strokes and the server draws it. SYNTHETIC data only.
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { asActor, createTestDb, endedVisit, freshClient, seedWorld, type TestDb, type World } from "../../../infra/aws/db/test/harness";
import { createHandler } from "../src/handler";
import { MemoryEvidenceStore } from "../src/evidence";
import { MemoryIdentityAdmin } from "../src/identity";
import { CONFIG, event } from "./fixtures";

let db: TestDb; let w: World; let identity: MemoryIdentityAdmin; let store: MemoryEvidenceStore; let handler: ReturnType<typeof createHandler>;
async function run(route: string, sub: string | null, o: { body?: Record<string, unknown>; path?: Record<string, string>; query?: Record<string, string> } = {}) {
  const r = await handler(event(route, { sub, ...(o.body ? { body: o.body } : {}), ...(o.path ? { path: o.path } : {}), ...(o.query ? { query: o.query } : {}) }));
  return { status: r.statusCode, body: JSON.parse(r.body || "{}") as any };
}
const stroke = (cx: number, t0: number) => Array.from({ length: 40 }, (_, i) => [cx + 60 * Math.cos(i / 6), 100 + 40 * Math.sin(i / 4), t0 + i * 15]);
const STROKES = { width: 600, height: 200, strokes: [stroke(200, 0), stroke(330, 700)] };
async function deferred(minutes = 45) {
  const c = await freshClient(db, w, w.caregiverA1, 9000, w.orgA, { before: 10, after: 90 });
  const visit = await endedVisit(db, w.caregiverA1, w, minutes, w.orgA, c.client, c.service);
  await asActor(db, w.caregiverA1.sub, (cx) => cx.query("select ogevia_api.defer_visit_signature($1,'signing_later',null)", [visit]));
  return { client: c.client, visit };
}
async function inviteSigner(client: string, email: string, relationship: string, canSign: boolean) {
  const r = await run("POST /v1/clients/{clientId}/family-access", w.managerA.sub, { path: { clientId: client }, body: { organizationId: w.orgA, email, displayName: "Maria Rivera", canViewHours: false, relationship, canSign } });
  expect(r.status, JSON.stringify(r.body)).toBe(201);
  return identity.users.get(email.toLowerCase())!.sub;
}

beforeAll(async () => {
  db = await createTestDb({ includeLiveTest: true }); w = await seedWorld(db, 2100);
  for (const f of ["0110_offices.sql", "0111_office_assignments_counties_colors.sql", "0124_nfc_qr_visit_verification.sql", "0135_family_portal.sql", "0136_care_alerts_by_role.sql", "0138_care_request_decision.sql", "0139_family_request_overlap_and_alert_dedupe.sql", "0140_family_representatives.sql", "0141_family_relationship_and_signing_authority.sql", "0142_family_visit_signing.sql"]) {
    const c = await db.admin.connect();
    try { await c.query("begin"); await c.query("set local role ogevia_owner"); await c.query(readFileSync(new URL(`../../../infra/aws/db/pending/migrations/${f}`, import.meta.url), "utf8")); await c.query("reset role"); await c.query("commit"); }
    catch (e) { await c.query("rollback"); throw e; } finally { c.release(); }
  }
  identity = new MemoryIdentityAdmin(); store = new MemoryEvidenceStore();
  handler = createHandler({ config: CONFIG, db: { connect: () => db.admin.connect() }, evidence: store, identity, log: () => {} });
}, 300_000);
afterAll(async () => db?.drop());

describe("family visit signing through the handler", () => {
  it("lists Needs signature, opens the visit, accepts a drawn signature as strokes, stores one private image, and a retry changes nothing", async () => {
    const d = await deferred();
    const sub = await inviteSigner(d.client, "signer@example.com", "mother", true);
    const list = await run("GET /v1/family/clients/{clientId}/visits", sub, { path: { clientId: d.client } });
    expect(list.body.visits.find((v: any) => v.visitId === d.visit)).toMatchObject({ signatureState: "needs_signature", canSign: true });
    const open = await run("GET /v1/family/clients/{clientId}/visits/{visitId}/signing", sub, { path: { clientId: d.client, visitId: d.visit } });
    expect(open.status).toBe(200);
    expect(open.body.visit).toMatchObject({ workedMinutes: 45, relationship: "mother" }); expect(open.body.visit.organizationId).toBeUndefined();
    const key = randomUUID();
    const signBody = { outcome: "confirmed", method: "draw", signerName: "Maria Rivera", attested: true, revisionHash: open.body.visit.revisionHash, responseKey: key, strokes: STROKES, language: "en" };
    const signed = await run("POST /v1/family/clients/{clientId}/visits/{visitId}/sign", sub, { path: { clientId: d.client, visitId: d.visit }, body: signBody });
    expect(signed.status, JSON.stringify(signed.body)).toBe(201); expect(signed.body).toMatchObject({ received: true, outcome: "confirmed" });
    const lateId = (await db.admin.query("select id from ogevia.visit_late_confirmations where visit_id=$1", [d.visit])).rows[0].id as string;
    const stored = store.objects.get(`${w.orgA}/${lateId}/client-signature.png`) ?? [];
    expect(stored).toHaveLength(1); expect(stored[0]!.bytes.subarray(0, 4).toString("hex")).toBe("89504e47");   // a PNG the server drew
    const retry = await run("POST /v1/family/clients/{clientId}/visits/{visitId}/sign", sub, { path: { clientId: d.client, visitId: d.visit }, body: signBody });
    expect(retry.status, JSON.stringify(retry.body)).toBe(201);
    expect(store.objects.get(`${w.orgA}/${lateId}/client-signature.png`)).toHaveLength(1);                   // no second upload
    expect((await db.admin.query("select count(*) n from ogevia.visit_late_confirmations where visit_id=$1", [d.visit])).rows[0].n).toBe("1");
    expect((await run("GET /v1/family/clients/{clientId}/visits", sub, { path: { clientId: d.client } })).body.visits.find((v: any) => v.visitId === d.visit).signatureState).toBe("signed");
  });

  it("refuses a person who may not sign, an image instead of strokes, a missing attestation and a stale revision; nothing is stored", async () => {
    const d = await deferred();
    const viewer = await inviteSigner(d.client, "viewer@example.com", "father", false);
    const signer = await inviteSigner(d.client, "signer2@example.com", "authorised_representative", true);
    const before = store.objects.size;
    expect((await run("GET /v1/family/clients/{clientId}/visits/{visitId}/signing", viewer, { path: { clientId: d.client, visitId: d.visit } })).status).toBe(403);
    expect((await run("POST /v1/family/clients/{clientId}/visits/{visitId}/sign", viewer, { path: { clientId: d.client, visitId: d.visit }, body: { outcome: "confirmed", method: "draw", signerName: "Fred", attested: true, revisionHash: "0".repeat(64), responseKey: randomUUID(), strokes: STROKES } })).status).toBe(403);
    const open = await run("GET /v1/family/clients/{clientId}/visits/{visitId}/signing", signer, { path: { clientId: d.client, visitId: d.visit } });
    const base = { outcome: "confirmed", method: "draw", signerName: "Maria Rivera", attested: true, revisionHash: open.body.visit.revisionHash, strokes: STROKES };
    const post = (extra: Record<string, unknown>) => run("POST /v1/family/clients/{clientId}/visits/{visitId}/sign", signer, { path: { clientId: d.client, visitId: d.visit }, body: { ...base, responseKey: randomUUID(), ...extra } });
    expect((await post({ signaturePng: "data:image/png;base64,AAAA" })).status).toBe(422);
    expect((await post({ strokes: undefined })).status).toBeGreaterThanOrEqual(400);
    expect((await post({ method: "typed", strokes: STROKES })).status).toBe(422);
    expect((await post({ attested: false })).status).toBe(422);
    expect((await post({ revisionHash: "f".repeat(64) })).status).toBe(409);
    expect((await post({ outcome: "disputed", method: undefined, strokes: undefined, disputeReason: "" })).status).toBeGreaterThanOrEqual(400);
    expect(store.objects.size).toBe(before);
    expect((await db.admin.query("select count(*) n from ogevia.visit_late_confirmations where visit_id=$1", [d.visit])).rows[0].n).toBe("0");
    const typed = await post({ method: "typed", strokes: undefined });
    expect(typed.status, JSON.stringify(typed.body)).toBe(201);
  });

  it("Report a problem is accepted from an authorised signer, is not a signature, and a person of another client cannot reach the visit", async () => {
    const d = await deferred(); const other = await deferred();
    const signer = await inviteSigner(d.client, "reporter@example.com", "legal_guardian", true);
    const stranger = await inviteSigner(other.client, "stranger@example.com", "mother", true);
    const open = await run("GET /v1/family/clients/{clientId}/visits/{visitId}/signing", signer, { path: { clientId: d.client, visitId: d.visit } });
    expect((await run("GET /v1/family/clients/{clientId}/visits/{visitId}/signing", stranger, { path: { clientId: d.client, visitId: d.visit } })).status).toBe(403);
    expect((await run("GET /v1/family/clients/{clientId}/visits/{visitId}/signing", stranger, { path: { clientId: other.client, visitId: d.visit } })).status).toBe(403);
    const r = await run("POST /v1/family/clients/{clientId}/visits/{visitId}/sign", signer, { path: { clientId: d.client, visitId: d.visit }, body: { outcome: "disputed", signerName: "Maria Rivera", disputeReason: "The visit ended earlier than shown (synthetic)", revisionHash: open.body.visit.revisionHash, responseKey: randomUUID() } });
    expect(r.status, JSON.stringify(r.body)).toBe(201); expect(r.body.outcome).toBe("disputed");
    expect((await run("GET /v1/family/clients/{clientId}/visits", signer, { path: { clientId: d.client } })).body.visits.find((v: any) => v.visitId === d.visit).signatureState).toBe("reported");
    expect((await db.admin.query("select count(*) n from ogevia.visit_late_confirmations where visit_id=$1 and outcome='confirmed'", [d.visit])).rows[0].n).toBe("0");
  });
  it("stores the exact attestation words the signer accepted, in the signer's language (Spanish here), with the version tag; a reported problem stores none", async () => {
    const d = await deferred(30);
    const sub = await inviteSigner(d.client, "es-signer@example.com", "father", true);
    const open = await run("GET /v1/family/clients/{clientId}/visits/{visitId}/signing", sub, { path: { clientId: d.client, visitId: d.visit } });
    const r = await run("POST /v1/family/clients/{clientId}/visits/{visitId}/sign", sub, { path: { clientId: d.client, visitId: d.visit }, body: { outcome: "confirmed", method: "typed", signerName: "Luis Rivera", attested: true, revisionHash: open.body.visit.revisionHash, responseKey: randomUUID(), language: "es", attestationText: "TEXT FROM THE CLIENT MUST BE IGNORED" } });
    expect(r.status, JSON.stringify(r.body)).toBe(201);
    const lc = (await db.admin.query("select attestation_version, attestation_text from ogevia.visit_late_confirmations where visit_id=$1", [d.visit])).rows[0];
    expect(lc.attestation_version).toBe("portal-signing-v1:es");
    expect(lc.attestation_text).toMatch(/^Confirmo que .* brindó .* el .*, de .* a .*\. Estos datos son correctos\.$/); expect(lc.attestation_text).not.toContain("IGNORED");
    const e = await deferred(20); const sub2 = await inviteSigner(e.client, "problem@example.com", "mother", true);
    const o2 = await run("GET /v1/family/clients/{clientId}/visits/{visitId}/signing", sub2, { path: { clientId: e.client, visitId: e.visit } });
    await run("POST /v1/family/clients/{clientId}/visits/{visitId}/sign", sub2, { path: { clientId: e.client, visitId: e.visit }, body: { outcome: "disputed", signerName: "Maria Rivera", disputeReason: "She left early", revisionHash: o2.body.visit.revisionHash, responseKey: randomUUID() } });
    expect((await db.admin.query("select attestation_text from ogevia.visit_late_confirmations where visit_id=$1", [e.visit])).rows[0].attestation_text).toBeNull();
  });
});
