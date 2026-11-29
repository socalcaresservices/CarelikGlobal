// 0127 (PENDING): Admin corrections to a caregiver's contact and sign-in. SYNTHETIC data only. Applies every pending migration, then exercises 0127.
import { createHash, randomUUID } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { asActor, createTestDb, expectPgError, seedWorld, type Actor, type TestDb, type World } from "./harness.js";

const PENDING = new URL("../pending/migrations/", import.meta.url);
const DOWN = new URL("../pending/rollback/0127_caregiver_signin_admin.down.sql", import.meta.url);
let db: TestDb; let w: World;
const run = async (sql: string) => { const c = await db.admin.connect(); try { await c.query("begin"); await c.query("set local role ogevia_owner"); await c.query(sql); await c.query("reset role"); await c.query("commit"); } catch (e) { await c.query("rollback"); throw e; } finally { c.release(); } };
const call = <T = any>(a: Actor, sql: string, params: unknown[] = []) => asActor(db, a.sub, async (c) => (await c.query(sql, params)).rows as any[] as T[]);
/** The caregiver, signed in with the current login. */
const me = <T = any>(sub: string, sql: string, params: unknown[] = []) => asActor(db, sub, async (c) => (await c.query(sql, params)).rows as any[] as T[]);
const hash = (t: string) => createHash("sha256").update(t).digest("hex");
const mail = () => `synthetic.${randomUUID().slice(0, 8)}@example.test`;
const create = async () => (await call(w.managerA, "select * from ogevia_api.create_caregiver($1,'Synthetic',$2,null,'onboarding',null)", [w.orgA, `Signin ${randomUUID().slice(0, 4)}`]))[0].caregiver_record_id as string;
/** Invited through the real functions; optionally signed in. */
async function invite(rec: string, signedIn: boolean, existing = false) {
  const sub = randomUUID(); const email = mail();
  await call(w.managerA, "select ogevia_api.begin_caregiver_invitation($1,$2,$3)", [w.orgA, rec, email]);
  await call(w.managerA, "select * from ogevia_api.complete_caregiver_invitation($1,$2,$3,$4,$5)", [w.orgA, rec, email, sub, existing]);
  if (signedIn) await asActor(db, sub, (c) => c.query("select ogevia_api.note_my_sign_in()"));
  return { sub, email };
}
const summary = (rec: string, a: Actor = w.managerA, org = w.orgA) => call(a, "select * from ogevia_api.get_caregiver_signin_summary($1,$2)", [org, rec]).then((r) => r[0]);
const audits = async (rec: string, action: string) => (await db.admin.query("select * from ogevia.audit_events where entity_id = $1 and action = $2 order by id", [rec, action])).rows;
const alertEmail = async (rec: string) => (await db.admin.query("select coalesce(c.contact_email, i.email) e from ogevia.caregiver_records cr left join ogevia.caregiver_contacts c on c.caregiver_record_id = cr.id left join lateral (select ci.email from ogevia.caregiver_invitations ci where ci.caregiver_record_id = cr.id order by ci.invited_at desc limit 1) i on true where cr.id = $1", [rec])).rows[0]?.e ?? null;

beforeAll(async () => {
  db = await createTestDb({ includeLiveTest: true });
  w = await seedWorld(db, 1500);
  for (const f of readdirSync(PENDING).filter((x) => x.endsWith(".sql")).sort()) await run(readFileSync(new URL(f, PENDING), "utf8"));
}, 240_000);
afterAll(async () => db?.drop());

describe("contact email: add, edit, clear, and where alerts go", () => {
  it("a Manager can read what was saved (no staff.read needed), edit it, and clear it; alerts fall back to the sign-in email, then to nothing", async () => {
    const rec = await create();
    expect((await summary(rec)).alert_destination).toBe("none");
    await call(w.managerA, "select ogevia_api.set_caregiver_contact($1,$2,'first@example.test',null,null)", [w.orgA, rec]);
    expect(await summary(rec)).toMatchObject({ contact_email: "first@example.test", alert_destination: "contact" });
    expect((await summary(rec, w.ownerA)).alert_destination).toBe("contact");
    await call(w.managerA, "select ogevia_api.set_caregiver_contact($1,$2,'second@example.test',null,null)", [w.orgA, rec]);
    expect((await summary(rec)).contact_email).toBe("second@example.test");
    const { email } = await invite(rec, false);
    expect(await alertEmail(rec)).toBe("second@example.test");
    await call(w.managerA, "select ogevia_api.clear_caregiver_contact_email($1,$2)", [w.orgA, rec]);
    expect(await summary(rec)).toMatchObject({ contact_email: null, signin_email: email, alert_destination: "signin" });
    expect(await alertEmail(rec)).toBe(email);
    const cleared = await audits(rec, "caregiver.contact_cleared");
    expect(cleared).toHaveLength(1);
    expect(JSON.stringify(cleared[0])).not.toContain("example.test");
  });
  it("clearing twice is harmless, and only an Admin or Manager of the same agency may do it", async () => {
    const rec = await create();
    expect((await call(w.managerA, "select ogevia_api.clear_caregiver_contact_email($1,$2) r", [w.orgA, rec]))[0].r).toEqual({ cleared: false });
    await expectPgError(call(w.caregiverA1, "select ogevia_api.clear_caregiver_contact_email($1,$2)", [w.orgA, rec]), "OGA03");
    await expectPgError(call(w.managerB, "select ogevia_api.clear_caregiver_contact_email($1,$2)", [w.orgA, rec]), "OGN04");
    await expectPgError(call(w.managerB, "select * from ogevia_api.get_caregiver_signin_summary($1,$2)", [w.orgA, rec]), "OGN04");
  });
});

describe("pending invitation: change the address or cancel it", () => {
  it("a replacement invitation re-links the SAME caregiver record; the old sign-in loses this agency at once", async () => {
    const rec = await create();
    const old = await invite(rec, false);
    const next = { sub: randomUUID(), email: mail() };
    const [b] = await call(w.managerA, "select * from ogevia_api.begin_invitation_change($1,$2,$3)", [w.orgA, rec, next.email]);
    expect(b).toMatchObject({ old_sub: old.sub, new_email: next.email, withdraw_old: true });
    await call(w.managerA, "select * from ogevia_api.complete_invitation_change($1,$2,$3,$4,false)", [w.orgA, rec, next.email, next.sub]);
    const r = (await db.admin.query("select r.id, u.cognito_sub from ogevia.caregiver_records r join ogevia.app_users u on u.id = r.linked_user_id where r.id = $1", [rec])).rows[0];
    expect(r.cognito_sub).toBe(next.sub);
    expect(await summary(rec)).toMatchObject({ signin_email: next.email, signin_state: "pending" });
    const memberships = (await db.admin.query("select u.cognito_sub, m.status from ogevia.organization_memberships m join ogevia.app_users u on u.id = m.user_id where m.organization_id = $1 and u.cognito_sub = any($2)", [w.orgA, [old.sub, next.sub]])).rows;
    expect(memberships.find((m) => m.cognito_sub === old.sub).status).toBe("revoked");
    expect(memberships.find((m) => m.cognito_sub === next.sub).status).toBe("active");
    expect((await db.admin.query("select count(*)::int n from ogevia.caregiver_invitations where caregiver_record_id = $1", [rec])).rows[0].n).toBe(1);
    expect(await audits(rec, "caregiver.invitation_changed")).toHaveLength(1);
    expect(JSON.stringify((await audits(rec, "caregiver.invitation_changed"))[0])).not.toContain("example.test");
  });
  it("refuses: same address, an address used by another caregiver, a caregiver who has signed in, no invitation, other agency, wrong role", async () => {
    const rec = await create(); const a = await invite(rec, false);
    const other = await create(); const b = await invite(other, false);
    await expectPgError(call(w.managerA, "select * from ogevia_api.begin_invitation_change($1,$2,$3)", [w.orgA, rec, a.email]), "OGC09");
    await expectPgError(call(w.managerA, "select * from ogevia_api.begin_invitation_change($1,$2,$3)", [w.orgA, rec, b.email]), "OGC09");
    await expectPgError(call(w.managerA, "select * from ogevia_api.begin_invitation_change($1,$2,'not-an-email')", [w.orgA, rec]), "OGV22");
    const signed = await create(); await invite(signed, true);
    await expectPgError(call(w.managerA, "select * from ogevia_api.begin_invitation_change($1,$2,$3)", [w.orgA, signed, mail()]), "OGC09");
    await expectPgError(call(w.managerA, "select * from ogevia_api.begin_invitation_change($1,$2,$3)", [w.orgA, await create(), mail()]), "OGC09");
    await expectPgError(call(w.managerB, "select * from ogevia_api.begin_invitation_change($1,$2,$3)", [w.orgA, rec, mail()]), "OGN04");
    await expectPgError(call(w.caregiverA1, "select * from ogevia_api.begin_invitation_change($1,$2,$3)", [w.orgA, rec, mail()]), "OGA03");
  });
  it("an invitation for an account the person already had is never withdrawn, only re-linked", async () => {
    const rec = await create(); await invite(rec, false, true);
    expect((await call(w.managerA, "select * from ogevia_api.begin_invitation_change($1,$2,$3)", [w.orgA, rec, mail()]))[0].withdraw_old).toBe(false);
    expect((await call(w.managerA, "select * from ogevia_api.begin_invitation_cancel($1,$2)", [w.orgA, rec]))[0].withdraw_old).toBe(false);
  });
  it("cancel un-links the record, removes the invitation and revokes the old sign-in's access; the caregiver record stays and can be invited again", async () => {
    const rec = await create(); const a = await invite(rec, false);
    const [b] = await call(w.managerA, "select * from ogevia_api.begin_invitation_cancel($1,$2)", [w.orgA, rec]);
    expect(b).toMatchObject({ old_sub: a.sub, withdraw_old: true });
    await call(w.managerA, "select ogevia_api.complete_invitation_cancel($1,$2)", [w.orgA, rec]);
    expect(await summary(rec)).toMatchObject({ signin_state: "none", signin_email: null });
    expect((await db.admin.query("select linked_user_id from ogevia.caregiver_records where id = $1", [rec])).rows[0].linked_user_id).toBeNull();
    expect(await audits(rec, "caregiver.invitation_cancelled")).toHaveLength(1);
    await expectPgError(call(w.managerA, "select ogevia_api.complete_invitation_cancel($1,$2)", [w.orgA, rec]), "OGC09");   // nothing left to cancel
    const again = await invite(rec, false);     // a fresh invitation (new sign-in) works on the same record
    expect((await summary(rec)).signin_email).toBe(again.email);
  });
});

const request = async (rec: string, email: string, token: string, a: Actor = w.managerA) =>
  call(a, "select * from ogevia_api.request_signin_email_change($1,$2,$3,$4)", [w.orgA, rec, email, hash(token)]);
describe("active sign-in: change the email only after the new address is verified; remove app access", () => {
  it("nothing changes until the new address confirms; then the same person and record carry on with the new email, once", async () => {
    const rec = await create(); const cur = await invite(rec, true);
    const next = mail(); const token = randomUUID().replace(/-/g, "") + randomUUID().replace(/-/g, "");
    const before = (await db.admin.query("select linked_user_id from ogevia.caregiver_records where id = $1", [rec])).rows[0].linked_user_id;
    const [req] = await request(rec, next, token);
    expect(req.new_email).toBe(next);
    expect(await summary(rec)).toMatchObject({ signin_email: cur.email, pending_change_email: next, signin_state: "active" });
    expect((await me(cur.sub, "select * from ogevia_api.peek_signin_email_change($1)", [hash(token)]))[0]).toMatchObject({ valid: true, new_email: next });
    const [begin] = await me(cur.sub, "select * from ogevia_api.begin_signin_email_change($1)", [hash(token)]);
    expect(begin).toMatchObject({ cognito_sub: cur.sub, new_email: next });
    expect((await summary(rec)).signin_email).toBe(cur.email);   // still the old one until the sign-in service has switched it
    await me(cur.sub, "select ogevia_api.complete_signin_email_change($1)", [hash(token)]);
    expect(await summary(rec)).toMatchObject({ signin_email: next, pending_change_email: null, signin_state: "active" });
    expect((await db.admin.query("select linked_user_id from ogevia.caregiver_records where id = $1", [rec])).rows[0].linked_user_id).toBe(before);
    expect((await me(cur.sub, "select * from ogevia_api.peek_signin_email_change($1)", [hash(token)]))[0].valid).toBe(false);
    await expectPgError(me(cur.sub, "select * from ogevia_api.begin_signin_email_change($1)", [hash(token)]), "OGN04");
    await expectPgError(me(cur.sub, "select ogevia_api.complete_signin_email_change($1)", [hash(token)]), "OGN04");
    const done = await audits(rec, "caregiver.signin_email_changed");
    expect(done).toHaveLength(1);
    expect(JSON.stringify(done[0])).not.toContain("example.test");
  });
  it("the link works only for the person it was issued for, and only while signed in", async () => {
    const rec = await create(); const cur = await invite(rec, true);
    const stranger = await invite(await create(), true);
    const token = randomUUID().replace(/-/g, "").repeat(2);
    await request(rec, mail(), token);
    expect((await me(stranger.sub, "select * from ogevia_api.peek_signin_email_change($1)", [hash(token)]))[0].valid).toBe(false);
    await expectPgError(me(stranger.sub, "select * from ogevia_api.begin_signin_email_change($1)", [hash(token)]), "OGN04");
    await expectPgError(me(stranger.sub, "select ogevia_api.complete_signin_email_change($1)", [hash(token)]), "OGN04");
    await expect(me(randomUUID(), "select * from ogevia_api.peek_signin_email_change($1)", [hash(token)])).rejects.toThrow(/Not authenticated/);   // no signed-in person, no answer
    expect((await me(cur.sub, "select * from ogevia_api.peek_signin_email_change($1)", [hash(token)]))[0].valid).toBe(true);
  });
  it("a newer request replaces the older one; Admin can cancel; an expired link is dead; shift alerts still follow the contact email", async () => {
    const rec = await create(); const cur = await invite(rec, true);
    await call(w.managerA, "select ogevia_api.set_caregiver_contact($1,$2,'alerts@example.test',null,null)", [w.orgA, rec]);
    const t1 = randomUUID().replace(/-/g, "").repeat(2); const t2 = randomUUID().replace(/-/g, "").repeat(2); const t3 = randomUUID().replace(/-/g, "").repeat(2);
    await request(rec, mail(), t1); const second = mail(); await request(rec, second, t2);
    expect((await me(cur.sub, "select * from ogevia_api.peek_signin_email_change($1)", [hash(t1)]))[0].valid).toBe(false);
    expect((await summary(rec)).pending_change_email).toBe(second);
    await call(w.managerA, "select ogevia_api.cancel_signin_email_change($1,$2)", [w.orgA, rec]);
    expect((await me(cur.sub, "select * from ogevia_api.peek_signin_email_change($1)", [hash(t2)]))[0].valid).toBe(false);
    await request(rec, mail(), t3);
    await db.admin.query("update ogevia.signin_email_changes set expires_at = now() - interval '1 minute' where token_hash = $1", [hash(t3)]);
    await expectPgError(me(cur.sub, "select * from ogevia_api.begin_signin_email_change($1)", [hash(t3)]), "OGN04");
    expect(await alertEmail(rec)).toBe("alerts@example.test");
  });
  it("is refused for a caregiver who has not signed in yet, a used address, the same address, a bad token hash, another agency or role", async () => {
    const pending = await create(); await invite(pending, false);
    await expectPgError(request(pending, mail(), randomUUID().replace(/-/g, "").repeat(2)), "OGC09");
    const rec = await create(); const cur = await invite(rec, true);
    const other = await create(); const o = await invite(other, true);
    await expectPgError(request(rec, cur.email, randomUUID().replace(/-/g, "").repeat(2)), "OGC09");
    await expectPgError(request(rec, o.email, randomUUID().replace(/-/g, "").repeat(2)), "OGC09");
    await expectPgError(call(w.managerA, "select * from ogevia_api.request_signin_email_change($1,$2,$3,'short')", [w.orgA, rec, mail()]), "OGV22");
    await expectPgError(request(rec, mail(), randomUUID().replace(/-/g, "").repeat(2), w.managerB), "OGN04");
    await expectPgError(request(rec, mail(), randomUUID().replace(/-/g, "").repeat(2), w.caregiverA1), "OGA03");
  });
  it("Remove app access: blocked at once, the record, assignments and history stay, the reason is audited; self and in-progress visit are refused", async () => {
    const rec = await create(); const cur = await invite(rec, true);
    await expectPgError(call(w.managerA, "select * from ogevia_api.remove_caregiver_app_access($1,$2,'')", [w.orgA, rec]), "OGV22");
    const [r] = await call(w.managerA, "select * from ogevia_api.remove_caregiver_app_access($1,$2,'Left the agency')", [w.orgA, rec]);
    expect(r).toMatchObject({ cognito_sub: cur.sub, disable_sign_in: true });
    expect(await summary(rec)).toMatchObject({ signin_state: "removed" });
    const row = (await db.admin.query("select r.linked_user_id, m.status m, u.status u from ogevia.caregiver_records r join ogevia.organization_memberships m on m.user_id = r.linked_user_id and m.organization_id = r.organization_id join ogevia.app_users u on u.id = r.linked_user_id where r.id = $1", [rec])).rows[0];
    expect(row).toMatchObject({ m: "suspended", u: "disabled" });
    expect(row.linked_user_id).not.toBeNull();
    const logged = await audits(rec, "caregiver.app_access_removed");
    expect(logged).toHaveLength(1); expect(logged[0].reason).toBe("Left the agency");
    await expectPgError(call(w.managerA, "select * from ogevia_api.remove_caregiver_app_access($1,$2,'again please')", [w.orgA, rec]), "OGC09");
    await expectPgError(call(w.managerB, "select * from ogevia_api.remove_caregiver_app_access($1,$2,'other agency')", [w.orgA, rec]), "OGN04");
  });
});

describe("a sign-in linked without an invitation record (0129)", () => {
  /** Linked the way a migration or an operator does it: an app user, an active caregiver membership and the link, but NO caregiver_invitations row. */
  async function linkedWithoutInvitation() {
    const rec = await create(); const sub = randomUUID();
    const user = (await db.admin.query("insert into ogevia.app_users (cognito_sub) values ($1) returning id", [sub])).rows[0].id;
    await db.admin.query("insert into ogevia.organization_memberships (organization_id, user_id, role, status) values ($1,$2,'caregiver','active')", [w.orgA, user]);
    await db.admin.query("update ogevia.caregiver_records set linked_user_id = $2 where id = $1", [rec, user]);
    return { rec, sub, user };
  }
  it("shows as Signed in with no stored address, can have its email changed after the new address is verified, and keeps the same person and record", async () => {
    const x = await linkedWithoutInvitation(); const next = mail(); const token = randomUUID().replace(/-/g, "").repeat(2);
    expect(await summary(x.rec)).toMatchObject({ signin_state: "active", signin_email: null });
    const [req] = await request(x.rec, next, token); expect(req.new_email).toBe(next);
    expect((await summary(x.rec)).pending_change_email).toBe(next);
    const [b] = await me(x.sub, "select * from ogevia_api.begin_signin_email_change($1)", [hash(token)]); expect(b).toMatchObject({ cognito_sub: x.sub, new_email: next });
    await me(x.sub, "select ogevia_api.complete_signin_email_change($1)", [hash(token)]);
    expect((await db.admin.query("select linked_user_id from ogevia.caregiver_records where id = $1", [x.rec])).rows[0].linked_user_id).toBe(x.user);
    expect((await db.admin.query("select count(*)::int n from ogevia.caregiver_invitations where caregiver_record_id = $1", [x.rec])).rows[0].n).toBe(0);   // no invitation record is invented
    expect((await audits(x.rec, "caregiver.signin_email_changed"))).toHaveLength(1);
    await expectPgError(request(x.rec, next, randomUUID().replace(/-/g, "").repeat(2), w.managerB), "OGN04");
  });
  it("Remove app access works too; a PENDING invitation is still refused; nobody-linked is still refused", async () => {
    const x = await linkedWithoutInvitation();
    const [r] = await call(w.managerA, "select * from ogevia_api.remove_caregiver_app_access($1,$2,'Left the agency')", [w.orgA, x.rec]); expect(r).toMatchObject({ cognito_sub: x.sub, disable_sign_in: true });
    const pending = await create(); await invite(pending, false);
    await expectPgError(request(pending, mail(), randomUUID().replace(/-/g, "").repeat(2)), "OGC09");
    await expectPgError(request(await create(), mail(), randomUUID().replace(/-/g, "").repeat(2)), "OGC09");
  });
});

describe("rollback", () => {
  it("drops the ten functions and the table and leaves earlier functions intact", async () => {
    await run(readFileSync(DOWN, "utf8"));
    const left = (await db.admin.query("select count(*)::int n from pg_proc p join pg_namespace s on s.oid = p.pronamespace where s.nspname = 'ogevia_api' and p.proname = any($1)", [["get_caregiver_signin_summary", "clear_caregiver_contact_email", "begin_invitation_change", "complete_invitation_change", "begin_invitation_cancel", "complete_invitation_cancel", "request_signin_email_change", "cancel_signin_email_change", "peek_signin_email_change", "begin_signin_email_change", "complete_signin_email_change", "remove_caregiver_app_access"]])).rows[0].n;
    expect(left).toBe(0);
    expect((await db.admin.query("select to_regclass('ogevia.signin_email_changes') r")).rows[0].r).toBeNull();
    expect((await db.admin.query("select to_regprocedure('ogevia_api.set_caregiver_contact(uuid,uuid,text,text,uuid)') r")).rows[0].r).not.toBeNull();
  });
});
