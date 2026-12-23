// 0142 (PENDING): an authorised family member signs a completed visit in the Parent Portal, through the EXISTING late-confirmation records. SYNTHETIC data only.
// Proves: only an agency-authorised signer can open and sign; the signer's identity, relationship and authority are recorded; stale, duplicate and cross-client signatures are refused;
// the same visit cannot be signed by the portal and a secure link; a signature changes no hours or billing by itself (the office still reviews it); a reported problem is not a signature.
import { createHash, randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { api, asActor, createTestDb, endedVisit, expectPgError, freshClient, seedWorld, type Actor, type TestDb, type World } from "./harness.js";

let db: TestDb; let w: World;
const MIGRATIONS = ["0110_offices.sql", "0111_office_assignments_counties_colors.sql", "0124_nfc_qr_visit_verification.sql", "0135_family_portal.sql", "0136_care_alerts_by_role.sql", "0138_care_request_decision.sql",
  "0139_family_request_overlap_and_alert_dedupe.sql", "0140_family_representatives.sql", "0141_family_relationship_and_signing_authority.sql", "0142_family_visit_signing.sql"];
const run = async (rel: string) => {
  const c = await db.admin.connect();
  try { await c.query("begin"); await c.query("set local role ogevia_owner"); await c.query(readFileSync(new URL(rel, import.meta.url), "utf8")); await c.query("reset role"); await c.query("commit"); }
  catch (e) { await c.query("rollback"); throw e; } finally { c.release(); }
};
const call = <T = any>(who: { sub: string }, sql: string, params: unknown[] = []) => asActor(db, who.sub, async (c) => (await c.query(sql, params)).rows as any[] as T[]);
const admin = async (sql: string, p: unknown[] = []) => (await db.admin.query(sql, p)).rows as any[];
const sha = (s: string) => createHash("sha256").update(s).digest("hex");

async function caregiverPerson(): Promise<Actor> {
  const sub = randomUUID();
  const userId = (await db.admin.query("insert into ogevia.app_users (cognito_sub, display_name) values ($1, 'Synthetic Pat Caregiver') returning id", [sub])).rows[0].id;
  await db.admin.query("insert into ogevia.organization_memberships (organization_id, user_id, role, status) values ($1,$2,'caregiver','active')", [w.orgA, userId]);
  await db.admin.query("insert into ogevia.caregiver_records (organization_id, linked_user_id, caregiver_code, first_name, last_name) values ($1,$2,$3,'Synthetic','Pat')", [w.orgA, userId, "CG-" + sub.slice(0, 6)]);
  return { userId, sub };
}
/** A visit the caregiver ended and deferred ("client will sign later"): in review without a client signature, with a pending follow-up. */
async function deferredVisit(minutes = 45) {
  const cg = await caregiverPerson();
  const c = await freshClient(db, w, cg, 600);
  const visit = await endedVisit(db, cg, w, minutes, w.orgA, c.client, c.service);
  await call(cg, "select ogevia_api.defer_visit_signature($1,'signing_later',null)", [visit]);
  return { visit, cg, client: c.client, service: c.service };
}
async function invite(client: string, email: string, relationship: string | null, canSign: boolean, hours = false) {
  const s = randomUUID();
  const e = (await call(w.schedulerA, "select ogevia_api.begin_family_invitation($1,$2,$3) as e", [w.orgA, client, email]))[0].e as string;
  const r = (await call(w.schedulerA, "select * from ogevia_api.complete_family_invitation($1,$2,$3,$4,$5,$6)", [w.orgA, client, e, s, "Maria Rivera", hours]))[0];
  if (relationship) await call(w.schedulerA, "select ogevia_api.set_family_access_details($1,$2,$3,null,$4,$5)", [w.orgA, r.entitlement_id, relationship, canSign, hours]);
  return { sub: s, entitlement: r.entitlement_id as string };
}
const open = (who: { sub: string }, client: string, visit: string) => call(who, "select * from ogevia_api.family_visit_for_signing($1,$2)", [client, visit]);
const sign = (who: { sub: string }, client: string, visit: string, o: Partial<{ outcome: string; method: string | null; name: string; dispute: string | null; attested: boolean; hash: string; id: string; key: string; evidence: string | null; lang: string }> = {}) => {
  const id = o.id ?? randomUUID();
  const draw = o.method === "draw";
  return call(who, "select * from ogevia_api.family_sign_visit($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15)", [client, visit, o.outcome ?? "confirmed", o.method === undefined ? "typed" : o.method, o.name ?? "Maria Rivera", o.dispute ?? null, o.attested ?? true,
    o.hash, id, draw ? (o.evidence ?? `${w.orgA}/${id}/client-signature.png`) : null, draw ? "v1" : null, draw ? 321 : null, draw ? sha("png") : null, o.key ?? randomUUID(), o.lang ?? "en"]);
};
const history = (who: { sub: string }, client: string) => call(who, "select * from ogevia_api.family_visit_history($1)", [client]);

beforeAll(async () => {
  db = await createTestDb({ includeLiveTest: true }); w = await seedWorld(db, 1420);
  for (const f of MIGRATIONS) await run(`../pending/migrations/${f}`);
}, 300_000);
afterAll(async () => db?.drop());

describe("0142 Visit History states and who may open a visit to sign", () => {
  it("an authorised signer sees Needs signature with a Review & Sign right; a person who may not sign sees the state but cannot open the visit", async () => {
    const d = await deferredVisit();
    const signer = await invite(d.client, "signer@example.com", "mother", true);
    const viewer = await invite(d.client, "viewer@example.com", "father", false);
    const noRelationship = await invite(d.client, "legacy@example.com", null, false);
    const mine = (await history(signer, d.client)).find((x) => x.visit_id === d.visit);
    expect(mine).toMatchObject({ signature_state: "needs_signature", can_sign: true });
    expect((await history(viewer, d.client)).find((x) => x.visit_id === d.visit)).toMatchObject({ signature_state: "needs_signature", can_sign: false });
    await expectPgError(open(viewer, d.client, d.visit), "OGA03");            // may not sign: the generic refusal
    await expectPgError(open(noRelationship, d.client, d.visit), "OGA03");
    const shown = (await open(signer, d.client, d.visit))[0];
    expect(shown).toMatchObject({ service_name: expect.any(String), worked_minutes: 45, relationship: "mother", signer_name: "Maria Rivera" });
    expect(shown.caregiver_name).toBeTruthy(); expect(shown.time_in).toBeTruthy(); expect(shown.time_out).toBeTruthy(); expect(shown.revision_hash).toMatch(/^[0-9a-f]{64}$/);
  });

  it("a person cannot open or sign a visit of a client they were not granted, or one that is not waiting for a signature", async () => {
    const d = await deferredVisit(); const other = await deferredVisit();
    const signer = await invite(d.client, "scope@example.com", "mother", true);
    await expectPgError(open(signer, other.client, other.visit), "OGA03");     // not their client
    await expectPgError(open(signer, d.client, other.visit), "OGA03");         // another client's visit through their own client id
    const done = (await open(signer, d.client, d.visit))[0];
    await sign(signer, d.client, d.visit, { hash: done.revision_hash });
    await expectPgError(open(signer, d.client, d.visit), "OGC09");             // already answered
  });
});

describe("0142 signing records who signed, once, against the exact visit", () => {
  it("records the signer, relationship, authority, identity, method, snapshot and attestation; hours and billing are untouched; the secure link is ended; the office reviews", async () => {
    const d = await deferredVisit(60);
    const signer = await invite(d.client, "rec@example.com", "legal_guardian", true);
    const before = (await admin("select status, worked_minutes from ogevia.service_visits where id=$1", [d.visit]))[0];
    // an open secure link for the same visit
    const token = sha(randomUUID()), codeHash = sha(token + ":123456");
    await call(w.managerA, "select * from ogevia_api.create_visit_confirmation_request($1,'link','Maria',  'parent','Called the number on file and confirmed her name',$2,$3,7,null)", [d.visit, token, codeHash]);
    const shown = (await open(signer, d.client, d.visit))[0];
    const r = (await sign(signer, d.client, d.visit, { hash: shown.revision_hash }))[0];
    expect(r).toMatchObject({ status: "ok", outcome: "confirmed" });
    const lc = (await admin("select lc.*, r.channel, r.signer_relationship, r.signer_user_id, r.family_entitlement_id, r.identity_check, r.recipient_role from ogevia.visit_late_confirmations lc join ogevia.visit_confirmation_requests r on r.id = lc.request_id where lc.id=$1", [r.late_confirmation_id]))[0];
    expect(lc).toMatchObject({ channel: "portal", outcome: "confirmed", method: "typed", signer_name: "Maria Rivera", signer_role: "guardian", signer_relationship: "legal_guardian", attestation_version: "portal-signing-v1:en", family_entitlement_id: signer.entitlement });
    expect(lc.signer_user_id).toBeTruthy(); expect(lc.identity_check).toMatch(/Signed in to the family portal as Maria Rivera/);
    expect(lc.confirmed_visit_snapshot).toMatchObject({ workedMinutes: 60, visitId: d.visit });
    // a signature alone changes no hours, no status and no billing
    expect((await admin("select status, worked_minutes from ogevia.service_visits where id=$1", [d.visit]))[0]).toEqual(before);
    expect(Number((await admin("select count(*) n from ogevia.billing_approvals where visit_id=$1", [d.visit]).catch(() => [{ n: 0 }]))[0].n)).toBe(0);
    // the open secure link can no longer be used (the same visit is not signed twice by two routes)
    expect((await admin("select count(*) n from ogevia.visit_confirmation_requests where visit_id=$1 and channel='link' and revoked_at is not null", [d.visit]))[0].n).toBe("1");
    // the follow-up is resolved as signed, the state reads Signed, the office sees a response to review
    expect((await admin("select state, resolution from ogevia.visit_signature_followups where visit_id=$1", [d.visit]))[0]).toEqual({ state: "resolved", resolution: "signed" });
    expect((await history(signer, d.client)).find((x) => x.visit_id === d.visit)!.signature_state).toBe("signed");
    expect((await admin("select ogevia.visit_recovery_state($1) s", [d.visit]))[0].s).toBe("response_to_review");
    expect((await admin("select count(*) n from ogevia.audit_events where action='visit.family_confirmation_received' and entity_id=$1", [r.late_confirmation_id]))[0].n).toBe("1");
    const reviewed = await call(w.managerA, "select * from ogevia_api.review_late_visit_confirmation($1,'accepted','Reviewed the family portal signature (synthetic)',null)", [r.late_confirmation_id]);
    expect(reviewed[0].accepted_minutes).toBeGreaterThan(0);                    // only the office's review makes the time count
  });

  it("a retry with the same key returns the first answer; a second signature on the same visit is refused", async () => {
    const d = await deferredVisit();
    const signer = await invite(d.client, "retry@example.com", "mother", true);
    const co = await invite(d.client, "cosigner@example.com", "father", true);
    const h = (await open(signer, d.client, d.visit))[0].revision_hash;
    const key = randomUUID(); const id = randomUUID();
    const first = (await sign(signer, d.client, d.visit, { hash: h, key, id }))[0];
    const again = (await sign(signer, d.client, d.visit, { hash: h, key, id: randomUUID() }))[0];       // an ambiguous failure, then a retry
    expect(again.late_confirmation_id).toBe(first.late_confirmation_id);
    expect((await admin("select count(*) n from ogevia.visit_late_confirmations where visit_id=$1", [d.visit]))[0].n).toBe("1");
    await expectPgError(sign(co, d.client, d.visit, { hash: h }), "OGC09");                              // a second authorised person cannot sign the same visit again
  });

  it("a visit that changed after it was opened is refused until reviewed again (stale revision)", async () => {
    const d = await deferredVisit();
    const signer = await invite(d.client, "stale@example.com", "mother", true);
    const h = (await open(signer, d.client, d.visit))[0].revision_hash;
    await admin("update ogevia.service_visits set worked_minutes = worked_minutes + 15, time_out = time_out + interval '15 minutes' where id=$1", [d.visit]).catch(async () => {
      await db.admin.query("set session_replication_role = replica"); await db.admin.query("update ogevia.service_visits set worked_minutes = worked_minutes + 15 where id=$1", [d.visit]); await db.admin.query("set session_replication_role = origin");
    });
    await expectPgError(sign(signer, d.client, d.visit, { hash: h }), "OGC09", /changed after you opened it/);
    const fresh = (await open(signer, d.client, d.visit))[0].revision_hash;
    expect(fresh).not.toBe(h);
    expect((await sign(signer, d.client, d.visit, { hash: fresh }))[0].status).toBe("ok");
  });

  it("validates the answer: attestation, method, name, drawn-signature evidence location; typed has no evidence", async () => {
    const d = await deferredVisit();
    const signer = await invite(d.client, "valid@example.com", "authorised_representative", true);
    const h = (await open(signer, d.client, d.visit))[0].revision_hash;
    await expectPgError(sign(signer, d.client, d.visit, { hash: h, attested: false }), "OGV22");
    await expectPgError(sign(signer, d.client, d.visit, { hash: h, method: "paper" }), "OGV22");
    await expectPgError(sign(signer, d.client, d.visit, { hash: h, name: "x" }), "OGV22");
    await expectPgError(sign(signer, d.client, d.visit, { hash: h, outcome: "maybe" }), "OGV22");
    await expectPgError(sign(signer, d.client, d.visit, { hash: h, method: "draw", evidence: `${w.orgA}/${randomUUID()}/other.png` }), "OGV22");   // the file must be where the server drew it
    await expectPgError(sign(signer, d.client, d.visit, { hash: h, lang: "fr" }), "OGV22");
    const id = randomUUID();
    const r = (await sign(signer, d.client, d.visit, { hash: h, method: "draw", id, lang: "es" }))[0];
    expect(r.status).toBe("ok");
    expect((await admin("select method, evidence_content_type, evidence_byte_size, attestation_version from ogevia.visit_late_confirmations where id=$1", [id]))[0]).toEqual({ method: "draw", evidence_content_type: "image/png", evidence_byte_size: 321, attestation_version: "portal-signing-v1:es" });   // the language accepted is kept
  });

  it("Report a problem records a response that is not a signature, resolves nothing as signed, and blocks a later signature until the office reviews", async () => {
    const d = await deferredVisit();
    const signer = await invite(d.client, "dispute@example.com", "mother", true);
    const h = (await open(signer, d.client, d.visit))[0].revision_hash;
    await expectPgError(sign(signer, d.client, d.visit, { hash: h, outcome: "disputed", dispute: "" }), "OGV22");
    const r = (await sign(signer, d.client, d.visit, { hash: h, outcome: "disputed", method: null, dispute: "The visit ended an hour earlier than shown (synthetic)" }))[0];
    expect(r.outcome).toBe("disputed");
    expect((await history(signer, d.client)).find((x) => x.visit_id === d.visit)!.signature_state).toBe("reported");
    expect((await admin("select state from ogevia.visit_signature_followups where visit_id=$1", [d.visit]))[0].state).toBe("pending");   // not resolved as signed
    expect((await admin("select method, evidence_object_key from ogevia.visit_late_confirmations where id=$1", [r.late_confirmation_id]))[0]).toEqual({ method: null, evidence_object_key: null });
    await expectPgError(sign(signer, d.client, d.visit, { hash: h }), "OGC09");
  });

  it("access that was withdrawn, or signing authority that was withdrawn, stops signing at once", async () => {
    const d = await deferredVisit(); const e = await deferredVisit();
    const a = await invite(d.client, "withdrawn@example.com", "mother", true);
    const h = (await open(a, d.client, d.visit))[0].revision_hash;
    await call(w.schedulerA, "select ogevia_api.set_family_access_details($1,$2,'mother',null,false,false)", [w.orgA, a.entitlement]);
    await expectPgError(sign(a, d.client, d.visit, { hash: h }), "OGA03");
    const b = await invite(e.client, "revoked@example.com", "father", true);
    const h2 = (await open(b, e.client, e.visit))[0].revision_hash;
    await call(w.schedulerA, "select * from ogevia_api.revoke_family_access($1,$2)", [w.orgA, b.entitlement]);
    await expectPgError(sign(b, e.client, e.visit, { hash: h2 }), "OGA03");
    expect((await admin("select count(*) n from ogevia.visit_late_confirmations where visit_id in ($1,$2)", [d.visit, e.visit]))[0].n).toBe("0");
  });

  it("a staff or caregiver identity and another agency's manager cannot sign through the family routes", async () => {
    const d = await deferredVisit();
    await expectPgError(open(w.managerA, d.client, d.visit), "OGA03");
    await expectPgError(sign(w.managerB, d.client, d.visit, { hash: "0".repeat(64) }), "OGA03");
    await expectPgError(sign(d.cg, d.client, d.visit, { hash: "0".repeat(64) }), "OGA03");
  });
});
