// 0141 (PENDING): the relationship and the agency's signing authority for each authorised family member, per client. SYNTHETIC data only.
// Proves: the relationship never grants signing authority; signing is separate from hours; the same person has independent details for each client;
// every change is audited with before and after; a revoked grant does not carry signing forward; only care_requests.manage in the same agency may change it.
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { asActor, createTestDb, expectPgError, freshClient, seedWorld, type Actor, type TestDb, type World } from "./harness.js";

let db: TestDb; let w: World;
const run = async (rel: string) => {
  const c = await db.admin.connect();
  try { await c.query("begin"); await c.query("set local role ogevia_owner"); await c.query(readFileSync(new URL(rel, import.meta.url), "utf8")); await c.query("reset role"); await c.query("commit"); }
  catch (e) { await c.query("rollback"); throw e; } finally { c.release(); }
};
const call = <T = any>(who: { sub: string }, sql: string, params: unknown[] = []) => asActor(db, who.sub, async (c) => (await c.query(sql, params)).rows as any[] as T[]);
const admin = async (sql: string, p: unknown[] = []) => (await db.admin.query(sql, p)).rows as any[];
async function invite(by: Actor, client: string, email: string, hours = false, org = w.orgA) {
  const s = randomUUID();
  const normalized = (await call(by, "select ogevia_api.begin_family_invitation($1,$2,$3) as e", [org, client, email]))[0].e as string;
  const r = (await call(by, "select * from ogevia_api.complete_family_invitation($1,$2,$3,$4,$5,$6)", [org, client, normalized, s, "Pat Parent", hours]))[0];
  return { sub: s, ...r } as { sub: string; representative_id: string; entitlement_id: string; created: boolean };
}
const details = (by: Actor, ent: string, rel: string | null, other: string | null, sign: boolean, hours: boolean, org = w.orgA) =>
  call(by, "select ogevia_api.set_family_access_details($1,$2,$3,$4,$5,$6)", [org, ent, rel, other, sign, hours]);
let A: { client: string }; let B: { client: string };

beforeAll(async () => {
  db = await createTestDb({ includeLiveTest: true }); w = await seedWorld(db, 1410);
  for (const f of ["0110_offices.sql", "0111_office_assignments_counties_colors.sql", "0124_nfc_qr_visit_verification.sql", "0135_family_portal.sql", "0136_care_alerts_by_role.sql", "0138_care_request_decision.sql", "0139_family_request_overlap_and_alert_dedupe.sql", "0140_family_representatives.sql", "0141_family_relationship_and_signing_authority.sql"])
    await run(`../pending/migrations/${f}`);
  A = await freshClient(db, w, w.caregiverA1, 9100, w.orgA, { before: 10, after: 60 });
  B = await freshClient(db, w, w.caregiverA1, 9100, w.orgA, { before: 10, after: 60 });
}, 300_000);
afterAll(async () => db?.drop());

describe("0141 relationship and signing authority", () => {
  it("a new grant has no relationship and no signing authority; being a mother, father or guardian never grants it", async () => {
    const r = await invite(w.schedulerA, A.client, "mother@example.com");
    expect((await admin("select relationship, can_sign from ogevia.family_entitlements where id=$1", [r.entitlement_id]))[0]).toEqual({ relationship: null, can_sign: false });
    for (const rel of ["mother", "father", "legal_guardian", "client_self", "authorised_representative"]) {
      await details(w.schedulerA, r.entitlement_id, rel, null, false, false);
      expect((await admin("select relationship, can_sign from ogevia.family_entitlements where id=$1", [r.entitlement_id]))[0], rel).toEqual({ relationship: rel, can_sign: false });
    }
    const me = (await call({ sub: r.sub }, "select * from ogevia_api.family_me()"))[0];
    expect(me).toMatchObject({ relationship: "authorised_representative", can_sign: false });
  });

  it("signing needs a stated relationship, 'other' needs words, and only the six relationships are accepted", async () => {
    const r = await invite(w.schedulerA, A.client, "rel-rules@example.com");
    await expectPgError(details(w.schedulerA, r.entitlement_id, null, null, true, false), "OGV22");
    await expectPgError(details(w.schedulerA, r.entitlement_id, "uncle", null, false, false), "OGV22");
    await expectPgError(details(w.schedulerA, r.entitlement_id, "other", null, false, false), "OGV22");
    await expectPgError(details(w.schedulerA, r.entitlement_id, "other", " x ", false, false), "OGV22");
    await details(w.schedulerA, r.entitlement_id, "other", "Family friend", true, false);
    expect((await admin("select relationship, relationship_other, can_sign from ogevia.family_entitlements where id=$1", [r.entitlement_id]))[0]).toEqual({ relationship: "other", relationship_other: "Family friend", can_sign: true });
    await details(w.schedulerA, r.entitlement_id, "mother", "ignored words", true, false);   // the free text only belongs to 'other'
    expect((await admin("select relationship_other from ogevia.family_entitlements where id=$1", [r.entitlement_id]))[0].relationship_other).toBeNull();
    // the database rule holds even for a direct write
    await expect(db.admin.query("update ogevia.family_entitlements set relationship = null where id=$1", [r.entitlement_id])).rejects.toThrow(/family_entitlements_sign_needs_relationship/);
  });

  it("signing authority is separate from seeing hours, in both directions", async () => {
    const r = await invite(w.schedulerA, A.client, "separate@example.com");
    await details(w.schedulerA, r.entitlement_id, "legal_guardian", null, true, false);
    expect((await call({ sub: r.sub }, "select * from ogevia_api.family_me()"))[0]).toMatchObject({ can_sign: true, can_view_hours: false });
    await expectPgError(call({ sub: r.sub }, "select * from ogevia_api.family_hours($1)", [A.client]), "OGA03");   // signing authority does not show hours
    await details(w.schedulerA, r.entitlement_id, "legal_guardian", null, false, true);
    expect((await call({ sub: r.sub }, "select * from ogevia_api.family_me()"))[0]).toMatchObject({ can_sign: false, can_view_hours: true });
  });

  it("one person linked to two clients has independent relationship and permissions for each", async () => {
    const s1 = await invite(w.schedulerA, A.client, "two-clients@example.com");
    // the same sign-in invited for a second client: reuse the identity (same sub)
    const second = (await call(w.schedulerA, "select * from ogevia_api.complete_family_invitation($1,$2,$3,$4,$5,$6)", [w.orgA, B.client, "two-clients@example.com", s1.sub, "Pat Parent", false]))[0];
    expect(second.representative_id).toBe(s1.representative_id);
    await details(w.schedulerA, s1.entitlement_id, "mother", null, true, true);
    await details(w.schedulerA, second.entitlement_id, "authorised_representative", null, false, false);
    const mine = await call({ sub: s1.sub }, "select client_id, relationship, can_sign, can_view_hours from ogevia_api.family_me()");
    expect(mine.find((x) => x.client_id === A.client)).toMatchObject({ relationship: "mother", can_sign: true, can_view_hours: true });
    expect(mine.find((x) => x.client_id === B.client)).toMatchObject({ relationship: "authorised_representative", can_sign: false, can_view_hours: false });
    const list = await call(w.schedulerA, "select * from ogevia_api.list_family_access($1,$2)", [w.orgA, B.client]);
    expect(list.find((x) => x.entitlement_id === second.entitlement_id)).toMatchObject({ relationship: "authorised_representative", can_sign: false });
  });

  it("every change is audited with before and after; a repeat that changes nothing is not", async () => {
    const r = await invite(w.schedulerA, A.client, "audited@example.com");
    const count = async () => Number((await admin("select count(*) n from ogevia.audit_events where action='family_access.details_changed' and (after_state->>'entitlement_id')::uuid = $1", [r.entitlement_id]))[0].n);
    await details(w.schedulerA, r.entitlement_id, "father", null, true, false);
    expect(await count()).toBe(1);
    await details(w.schedulerA, r.entitlement_id, "father", null, true, false);
    expect(await count()).toBe(1);
    await details(w.schedulerA, r.entitlement_id, "father", null, false, false);   // signing withdrawn
    const rows = await admin("select actor_user_id, before_state, after_state from ogevia.audit_events where action='family_access.details_changed' and (after_state->>'entitlement_id')::uuid = $1 order by id", [r.entitlement_id]);
    expect(rows).toHaveLength(2);
    expect(rows[0].before_state).toMatchObject({ relationship: null, can_sign: false });
    expect(rows[0].after_state).toMatchObject({ relationship: "father", can_sign: true });
    expect(rows[1].before_state).toMatchObject({ can_sign: true }); expect(rows[1].after_state).toMatchObject({ can_sign: false });
    expect(rows[0].actor_user_id).toBeTruthy();
  });

  it("revoking removes the access and signing authority is not carried into a new grant", async () => {
    const r = await invite(w.schedulerA, A.client, "revoked@example.com");
    await details(w.schedulerA, r.entitlement_id, "mother", null, true, true);
    await call(w.schedulerA, "select * from ogevia_api.revoke_family_access($1,$2)", [w.orgA, r.entitlement_id]);
    await expectPgError(details(w.schedulerA, r.entitlement_id, "mother", null, true, true), "OGN04");   // a revoked grant cannot be edited
    const again = (await call(w.schedulerA, "select * from ogevia_api.complete_family_invitation($1,$2,$3,$4,$5,$6)", [w.orgA, A.client, "revoked@example.com", r.sub, "Pat Parent", false]))[0];
    expect(again.entitlement_id).not.toBe(r.entitlement_id);
    expect((await admin("select relationship, can_sign from ogevia.family_entitlements where id=$1", [again.entitlement_id]))[0]).toEqual({ relationship: null, can_sign: false });
  });

  it("only care_requests.manage in the same agency may change it; others get the generic refusal", async () => {
    const r = await invite(w.schedulerA, A.client, "perm@example.com");
    await expectPgError(details(w.caregiverA1, r.entitlement_id, "mother", null, true, true), "OGA03");
    await expectPgError(details({ sub: r.sub } as Actor, r.entitlement_id, "mother", null, true, true), "OGA03");           // the family member cannot change their own authority
    await expectPgError(details(w.managerB, r.entitlement_id, "mother", null, true, true, w.orgB), "OGN04");               // another agency's manager: not found
    await expectPgError(details(w.managerB, r.entitlement_id, "mother", null, true, true, w.orgA), "OGA03");
    expect((await admin("select can_sign from ogevia.family_entitlements where id=$1", [r.entitlement_id]))[0].can_sign).toBe(false);
    expect(await call(w.caregiverA1, "select * from ogevia_api.list_family_access($1,$2)", [w.orgA, A.client])).toEqual([]);   // a caregiver sees nobody listed
  });
});
