// 0143 (PENDING, R65): missing-signature notifications and reminders for authorised family signers. SYNTHETIC data only.
// Proves: the signer's alert is derived (stops on signed / reported / revoked); one ledger row per visit, signer and stage (no duplicates); at most one email per person waiting; the email carries no client
// detail; settings are audited and validated; the agency list is permissioned and tenant-scoped; nothing here changes hours, status or billing.
import { createHash, randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { api, asActor, createTestDb, endedVisit, expectPgError, freshClient, seedWorld, type Actor, type TestDb, type World } from "./harness.js";

let db: TestDb; let w: World;
const MIGRATIONS = ["0110_offices.sql", "0111_office_assignments_counties_colors.sql", "0124_nfc_qr_visit_verification.sql", "0134_email_bounce_handling.sql", "0135_family_portal.sql", "0136_care_alerts_by_role.sql", "0138_care_request_decision.sql",
  "0139_family_request_overlap_and_alert_dedupe.sql", "0140_family_representatives.sql", "0141_family_relationship_and_signing_authority.sql", "0142_family_visit_signing.sql", "0143_family_signing_reminders.sql"];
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

const sweep = async () => (await admin("select ogevia_api.system_family_signing_run() as r"))[0].r as { people: number; queued: number };
const ageVisit = async (visit: string, hours: number) => {
  const c = await db.admin.connect();
  try { await c.query("begin"); await c.query("set local session_replication_role = replica"); await c.query("update ogevia.service_visits set time_out = now() - ($2::numeric * interval '1 hour'), time_in = now() - (($2::numeric + 1) * interval '1 hour') where id = $1", [visit, hours]); await c.query("commit"); }
  catch (e) { await c.query("rollback"); throw e; } finally { c.release(); }
};
const ledger = (visit: string) => admin("select stage from ogevia.family_signing_reminders where visit_id=$1 order by created_at, stage", [visit]);
const summary = (who: { sub: string }, client: string) => call(who, "select * from ogevia_api.family_signature_summary($1)", [client]).then((r) => r[0]);
const outboxFor = (entitlement: string) => admin("select m.* from ogevia.family_signing_emails m join ogevia.family_entitlements en on en.representative_id = m.representative_id where en.id=$1 order by m.created_at", [entitlement]);

beforeAll(async () => {
  db = await createTestDb({ includeLiveTest: true }); w = await seedWorld(db, 1430);
  for (const f of MIGRATIONS) await run(`../pending/migrations/${f}`);
}, 300_000);
afterAll(async () => db?.drop());

describe("0143 what the signer sees is derived and stops by itself", () => {
  it("counts visits waiting for a signer only; a person who may not sign sees none; signing or reporting a problem stops it", async () => {
    const d = await deferredVisit(); const d2 = await deferredVisit();
    const signer = await invite(d.client, "alert@example.com", "mother", true);
    const viewer = await invite(d.client, "alert-view@example.com", "father", false);
    expect(await summary(signer, d.client)).toMatchObject({ awaiting: 1, can_sign: true });
    expect(await summary(viewer, d.client)).toMatchObject({ awaiting: 0, can_sign: false });
    await expectPgError(call(signer, "select * from ogevia_api.family_signature_summary($1)", [d2.client]), "OGA03");     // not their client
    const shown = (await call(signer, "select * from ogevia_api.family_visit_for_signing($1,$2)", [d.client, d.visit]))[0];
    await call(signer, "select * from ogevia_api.family_sign_visit($1,$2,'disputed',null,'Maria Rivera','The caregiver left early',false,$3,$4,null,null,null,null,$5,'en')", [d.client, d.visit, shown.revision_hash, randomUUID(), randomUUID()]);
    expect(await summary(signer, d.client)).toMatchObject({ awaiting: 0 });
  });
});

describe("0143 reminders: one ledger row per visit, signer and stage; one email per person", () => {
  it("writes the initial, first and second stage once each, queues one email while one is waiting, and flags office follow-up after the second", async () => {
    const d = await deferredVisit();
    const signer = await invite(d.client, "remind@example.com", "legal_guardian", true);
    await admin("update ogevia.family_representatives set status='active', first_signed_in_at=now() where id=(select representative_id from ogevia.family_entitlements where id=$1)", [signer.entitlement]);
    expect((await sweep()).queued).toBeGreaterThanOrEqual(1);
    expect(await ledger(d.visit)).toEqual([{ stage: "initial" }]);
    await sweep(); await sweep();
    expect(await ledger(d.visit)).toEqual([{ stage: "initial" }]);                       // repeating the sweep adds nothing
    expect(await outboxFor(signer.entitlement)).toHaveLength(1);                         // and no second email
    // the email is claimed and sent; it carries only an address and a count
    const claimed = (await admin("select * from ogevia_api.system_family_signing_email_claim(50)")).filter((x) => x.to_email === "remind@example.com");
    expect(claimed).toHaveLength(1); expect(Object.keys(claimed[0]).sort()).toEqual(["attempt", "awaiting", "delivery_id", "to_email"]); expect(claimed[0].awaiting).toBe(1);
    expect((await admin("select ogevia_api.system_family_signing_email_record($1,'sent','m-1',null) s", [claimed[0].delivery_id]))[0].s).toBe("sent");
    expect((await admin("select ogevia_api.system_family_signing_email_record($1,'sent','m-1',null) s", [claimed[0].delivery_id]))[0].s).toBe("sent");   // a repeat changes nothing
    // 25 hours after check-out: first reminder; 49 hours: second reminder
    await ageVisit(d.visit, 25); await sweep();
    expect((await ledger(d.visit)).map((x) => x.stage).sort()).toEqual(["first", "initial"]);
    const list1 = (await call(w.managerA, "select * from ogevia_api.list_checked_out_without_signature($1)", [w.orgA])).find((x) => x.visit_id === d.visit);
    expect(list1).toMatchObject({ status: "needs_signature", last_reminder_stage: "first", needs_office_followup: false, signer_relationship: "legal_guardian" });
    await ageVisit(d.visit, 49); await sweep(); await sweep();
    expect((await ledger(d.visit)).map((x) => x.stage).sort()).toEqual(["first", "initial", "second"]);
    const list2 = (await call(w.managerA, "select * from ogevia_api.list_checked_out_without_signature($1)", [w.orgA])).find((x) => x.visit_id === d.visit);
    expect(list2).toMatchObject({ status: "needs_signature", last_reminder_stage: "second", needs_office_followup: true, next_reminder_at: null });
    expect(list2.signer_name).toContain("Maria Rivera");
    // the agency's own intervals are used
    await call(w.managerA, "select ogevia_api.set_family_signing_settings($1, 2, 3, true)", [w.orgA]);
    const d2 = await deferredVisit(); const s2 = await invite(d2.client, "remind2@example.com", "mother", true);
    await admin("update ogevia.family_representatives set status='active' where id=(select representative_id from ogevia.family_entitlements where id=$1)", [s2.entitlement]);
    await ageVisit(d2.visit, 2.5); await sweep();
    expect(await ledger(d2.visit)).toEqual([{ stage: "first" }]);
    await call(w.managerA, "select ogevia_api.set_family_signing_settings($1, 24, 48, true)", [w.orgA]);
  });

  it("stops when the visit is signed, reported or the person is revoked, and the queued email is skipped, not sent", async () => {
    const d = await deferredVisit(); const e = await deferredVisit(); const f = await deferredVisit();
    const a = await invite(d.client, "stop-a@example.com", "mother", true); const b = await invite(e.client, "stop-b@example.com", "mother", true); const c = await invite(f.client, "stop-c@example.com", "mother", true);
    for (const x of [a, b, c]) await admin("update ogevia.family_representatives set status='active' where id=(select representative_id from ogevia.family_entitlements where id=$1)", [x.entitlement]);
    await sweep();
    expect(await ledger(d.visit)).toHaveLength(1);
    const shown = (await call(a, "select * from ogevia_api.family_visit_for_signing($1,$2)", [d.client, d.visit]))[0];
    await call(a, "select * from ogevia_api.family_sign_visit($1,$2,'confirmed','typed','Maria Rivera',null,true,$3,$4,null,null,null,null,$5,'en')", [d.client, d.visit, shown.revision_hash, randomUUID(), randomUUID()]);
    await call(w.schedulerA, "select ogevia_api.revoke_family_access($1,$2)", [w.orgA, c.entitlement]);
    const claimed = await admin("select * from ogevia_api.system_family_signing_email_claim(50)");
    expect(claimed.map((x) => x.to_email)).toContain("stop-b@example.com");              // still waiting: sent
    expect(claimed.map((x) => x.to_email)).not.toContain("stop-a@example.com");          // signed: skipped
    expect(claimed.map((x) => x.to_email)).not.toContain("stop-c@example.com");          // revoked: skipped
    expect((await outboxFor(a.entitlement))[0]).toMatchObject({ status: "skipped", last_error_code: "nothing_waiting" });
    expect((await outboxFor(c.entitlement))[0]).toMatchObject({ status: "skipped", last_error_code: "no_email" });
    await ageVisit(d.visit, 60); await ageVisit(f.visit, 60); await sweep();
    expect(await ledger(d.visit)).toHaveLength(1);                                      // no further reminder once signed
    expect(await ledger(f.visit)).toHaveLength(1);                                      // none for a revoked person
  });

  it("agency email off queues nothing; the in-app alert still shows; a person not yet signed in gets no email", async () => {
    await call(w.managerA, "select ogevia_api.set_family_signing_settings($1, 24, 48, false)", [w.orgA]);
    const d = await deferredVisit(); const s = await invite(d.client, "off@example.com", "mother", true);
    await admin("update ogevia.family_representatives set status='active' where id=(select representative_id from ogevia.family_entitlements where id=$1)", [s.entitlement]);
    await sweep();
    expect(await outboxFor(s.entitlement)).toHaveLength(0);
    expect(await ledger(d.visit)).toEqual([{ stage: "initial" }]);
    expect(await summary(s, d.client)).toMatchObject({ awaiting: 1 });
    await call(w.managerA, "select ogevia_api.set_family_signing_settings($1, 24, 48, true)", [w.orgA]);
    const d2 = await deferredVisit(); const invited = await invite(d2.client, "invited@example.com", "mother", true);     // status stays 'invited': no verified sign-in yet
    await sweep();
    expect(await ledger(d2.visit)).toEqual([]); expect(await outboxFor(invited.entitlement)).toHaveLength(0);
  });
});

describe("0143 settings and the agency list", () => {
  it("validates and audits the intervals; only a person with the right sees or changes them; tenants are separate", async () => {
    await expectPgError(call(w.managerA, "select ogevia_api.set_family_signing_settings($1, 48, 24, true)", [w.orgA]), "OGV22");
    await expectPgError(call(w.managerA, "select ogevia_api.set_family_signing_settings($1, 0, 24, true)", [w.orgA]), "OGV22");
    await expectPgError(call(w.managerB, "select ogevia_api.set_family_signing_settings($1, 12, 36, true)", [w.orgA]), "OGA03");
    await expectPgError(call(w.managerB, "select * from ogevia_api.list_checked_out_without_signature($1)", [w.orgA]), "OGA03");
    await expectPgError(call(w.managerB, "select * from ogevia_api.get_family_signing_settings($1)", [w.orgA]), "OGA03");
    await call(w.managerA, "select ogevia_api.set_family_signing_settings($1, 12, 36, true)", [w.orgA]);
    expect((await call(w.managerA, "select * from ogevia_api.get_family_signing_settings($1)", [w.orgA]))[0]).toEqual({ first_reminder_hours: 12, second_reminder_hours: 36, email_enabled: true });
    expect(Number((await admin("select count(*) n from ogevia.audit_events where action='family_signing.settings_changed' and organization_id=$1", [w.orgA]))[0].n)).toBeGreaterThanOrEqual(1);
    await call(w.managerA, "select ogevia_api.set_family_signing_settings($1, 24, 48, true)", [w.orgA]);
    const rows = await call(w.managerA, "select * from ogevia_api.list_checked_out_without_signature($1)", [w.orgA]);
    expect(rows.length).toBeGreaterThan(0);
    expect(Object.keys(rows[0])).not.toContain("client_name");
  });

  it("the reminder ledger is append-only and nothing here touches hours, status or billing", async () => {
    const d = await deferredVisit(); const s = await invite(d.client, "ledger@example.com", "mother", true);
    await admin("update ogevia.family_representatives set status='active' where id=(select representative_id from ogevia.family_entitlements where id=$1)", [s.entitlement]);
    const before = (await admin("select status, worked_minutes from ogevia.service_visits where id=$1", [d.visit]))[0];
    await sweep();
    await expect(admin("update ogevia.family_signing_reminders set stage='second' where visit_id=$1", [d.visit])).rejects.toBeTruthy();
    expect((await admin("select status, worked_minutes from ogevia.service_visits where id=$1", [d.visit]))[0]).toEqual(before);
  });
});
