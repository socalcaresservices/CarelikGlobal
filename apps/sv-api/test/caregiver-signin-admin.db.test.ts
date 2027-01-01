// 0127 through the real handler with an in-memory sign-in service: replacement invitation, cancel, verified email change, remove app access, contact. SYNTHETIC data only.
import { randomUUID } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { createTestDb, satisfyHardRequirements, seedWorld, type TestDb, type World } from "../../../infra/aws/db/test/harness";
import { createHandler } from "../src/handler";
import { MemoryEvidenceStore } from "../src/evidence";
import { MemoryIdentityAdmin } from "../src/identity";
import type { EmailMessage, EmailResult } from "../src/notify";
import { CONFIG, event } from "./fixtures";

let db: TestDb, w: World, handler: ReturnType<typeof createHandler>;
const identity = new MemoryIdentityAdmin();
const sent: EmailMessage[] = []; let failSend = false;
beforeAll(async () => {
  vi.stubEnv("OGEVIA_QR_ENCRYPTION_KEY", "d".repeat(64));
  db = await createTestDb({ includeLiveTest: true });
  w = await seedWorld(db, 1600);
  const dir = new URL("../../../infra/aws/db/pending/migrations/", import.meta.url);
  const c = await db.admin.connect();
  try { for (const f of readdirSync(dir).filter((x) => x.endsWith(".sql")).sort()) { await c.query("begin"); await c.query("set local role ogevia_owner"); await c.query(readFileSync(new URL(f, dir), "utf8")); await c.query("reset role"); await c.query("commit"); } }
  finally { c.release(); }
  const send = async (m: EmailMessage): Promise<EmailResult> => { if (failSend) return { ok: false, error: "send_failed", transient: false }; sent.push(m); return { ok: true, messageId: "m1" }; };
  handler = createHandler({ config: CONFIG, db: { connect: () => db.admin.connect() }, evidence: new MemoryEvidenceStore(), identity, email: { send, appOrigin: "https://app.example.test" }, log: () => {} });
}, 240_000);
afterAll(async () => { vi.unstubAllEnvs(); await db?.drop(); });

const call = async (route: string, sub: string, o: { path?: Record<string, string>; query?: Record<string, string>; body?: Record<string, unknown> } = {}) => {
  const r = await handler(event(route, { sub, ...(o.path ? { path: o.path } : {}), ...(o.query ? { query: o.query } : {}), ...(o.body ? { body: o.body } : {}) }));
  return { status: r.statusCode, body: JSON.parse(r.body || "{}") as any, raw: r.body ?? "" };
};
const mail = () => `synthetic.${randomUUID().slice(0, 8)}@example.test`;
const admin = (route: string, rec: string, body: Record<string, unknown> = {}, sub = w.managerA.sub) => call(route, sub, { path: { caregiverRecordId: rec }, body: { organizationId: w.orgA, ...body } });
const summary = async (rec: string, sub = w.managerA.sub, org = w.orgA) => (await call("GET /v1/caregivers/{caregiverRecordId}/signin-summary", sub, { path: { caregiverRecordId: rec }, query: { organizationId: org } }));
const create = async () => (await db.admin.connect().then(async (c) => { try { await c.query("begin"); await c.query("set local role ogevia_app"); await c.query("select ogevia_api.begin_request($1,$2)", [w.managerA.sub, randomUUID()]); const r = await c.query("select * from ogevia_api.create_caregiver($1,'Synthetic',$2,null,'onboarding',null)", [w.orgA, `Route ${randomUUID().slice(0, 4)}`]); await c.query("commit"); return r.rows[0].caregiver_record_id as string; } catch (e) { await c.query("rollback"); throw e; } finally { c.release(); } }));
const invite = async (rec: string, email = mail()) => { const r = await admin("POST /v1/caregivers/{caregiverRecordId}/invitation", rec, { email }); expect(r.status, r.raw).toBe(201); return { email, sub: identity.users.get(email)!.sub }; };
const signIn = async (sub: string) => { const c = await db.admin.connect(); try { await c.query("begin"); await c.query("set local role ogevia_app"); await c.query("select ogevia_api.begin_request($1,$2)", [sub, randomUUID()]); await c.query("select ogevia_api.note_my_sign_in()"); await c.query("commit"); } finally { c.release(); } identity.users.get([...identity.users.entries()].find(([, u]) => u.sub === sub)![0])!.confirmed = true; };
/** Active access to the agency (read from the database: GET /v1/me would itself count as the first sign-in). */
const memberships = async (sub: string) => (await db.admin.query("select m.id from ogevia.organization_memberships m join ogevia.app_users u on u.id = m.user_id where u.cognito_sub = $1 and m.organization_id = $2 and m.status = 'active'", [sub, w.orgA])).rows;

describe("pending invitation through the routes", () => {
  it("change: the new invitation is created for the same record, the old sign-in is withdrawn from the sign-in service and has no access, the old email is free again", async () => {
    const rec = await create(); const old = await invite(rec);
    expect((await memberships(old.sub)).length).toBe(1);
    const next = mail();
    const r = await admin("POST /v1/caregivers/{caregiverRecordId}/invitation/change", rec, { email: next });
    expect(r.status, r.raw).toBe(200); expect(r.body.oldInvitationWithdrawn).toBe(true);
    expect(identity.users.has(next)).toBe(true); expect(identity.users.has(old.email)).toBe(false);                    // old sign-in deleted, new created
    expect(identity.calls.filter((c) => c.action === "withdraw").map((c: any) => c.sub)).toContain(old.sub);
    expect((await summary(rec)).body.summary).toMatchObject({ signinEmail: next, signinState: "pending" });
    expect(await memberships(old.sub)).toEqual([]);                                                                      // the old invitation can no longer reach this agency
    expect((await memberships(identity.users.get(next)!.sub)).length).toBe(1);
    expect((await admin("POST /v1/caregivers/{caregiverRecordId}/invitation/change", rec, { email: next })).status).toBe(409);   // already the invitation address
  });
  it("a cleanup failure at the sign-in service is reported, never hidden, and the old sign-in already has no access", async () => {
    const rec = await create(); const old = await invite(rec);
    const spy = vi.spyOn(identity, "withdraw").mockRejectedValueOnce(new Error("down"));
    const r = await admin("POST /v1/caregivers/{caregiverRecordId}/invitation/change", rec, { email: mail() });
    spy.mockRestore();
    expect(r.status).toBe(200); expect(r.body.oldInvitationWithdrawn).toBe(false);
    expect(await memberships(old.sub)).toEqual([]);
  });
  it("cancel un-links and withdraws; the record can be invited again", async () => {
    const rec = await create(); const a = await invite(rec);
    const r = await admin("POST /v1/caregivers/{caregiverRecordId}/invitation/cancel", rec);
    expect(r.status, r.raw).toBe(200); expect(r.body).toMatchObject({ cancelled: true, invitationWithdrawn: true });
    expect(identity.users.has(a.email)).toBe(false); expect(await memberships(a.sub)).toEqual([]);
    expect((await summary(rec)).body.summary.signinState).toBe("none");
    const again = await invite(rec); expect((await summary(rec)).body.summary.signinEmail).toBe(again.email);
  });
});

describe("active sign-in through the routes", () => {
  it("verified email change: the link goes only to the NEW address and never to the Admin; nothing changes until the caregiver confirms signed in; then the same person signs in with the new address; the link is single-use", async () => {
    const rec = await create(); const cur = await invite(rec); await signIn(cur.sub);
    const next = mail(); sent.length = 0;
    const r = await admin("POST /v1/caregivers/{caregiverRecordId}/signin-email/request", rec, { email: next });
    expect(r.status, r.raw).toBe(201);
    expect(r.raw).not.toMatch(/[0-9a-f]{64}/); expect(sent).toHaveLength(1); expect(sent[0]!.to).toBe(next);
    const link = /\/verify-signin-email#([0-9a-f]{64})/.exec(sent[0]!.text)!; expect(link).not.toBeNull(); const token = link[1]!;
    expect(sent[0]!.text).not.toContain(cur.email);
    expect((await summary(rec)).body.summary).toMatchObject({ signinEmail: cur.email, pendingChangeEmail: next });
    expect(identity.calls.some((c) => c.action === "change_email")).toBe(false);                                         // nothing switched yet
    // another caregiver, or the Admin, cannot use the link
    const stranger = await invite(await create()); await signIn(stranger.sub);
    expect((await call("GET /v1/me/signin-email/{token}", stranger.sub, { path: { token } })).body).toEqual({ valid: false });
    expect((await call("POST /v1/me/signin-email/{token}/confirm", stranger.sub, { path: { token }, body: {} })).status).toBe(404);
    expect((await call("GET /v1/me/signin-email/{token}", cur.sub, { path: { token } })).body).toMatchObject({ valid: true, newEmail: next });
    const ok = await call("POST /v1/me/signin-email/{token}/confirm", cur.sub, { path: { token }, body: {} });
    expect(ok.status, ok.raw).toBe(200);
    expect(identity.calls.filter((c: any) => c.action === "change_email")).toEqual([{ action: "change_email", sub: cur.sub, email: next }]);
    expect(identity.users.has(next)).toBe(true); expect(identity.users.has(cur.email)).toBe(false);                       // the new address is the login, the old one is not
    expect((await summary(rec)).body.summary).toMatchObject({ signinEmail: next, signinState: "active", pendingChangeEmail: null });
    expect((await memberships(cur.sub)).length).toBe(1);                                                                 // same person, same access
    expect((await call("POST /v1/me/signin-email/{token}/confirm", cur.sub, { path: { token }, body: {} })).status).toBe(404);   // single use
  });
  it("an address that already belongs to another sign-in is refused at confirmation and nothing changes; an unsendable email leaves no pending change", async () => {
    const rec = await create(); const cur = await invite(rec); await signIn(cur.sub);
    const taken = mail(); identity.users.set(taken, { sub: randomUUID(), confirmed: true }); sent.length = 0;
    expect((await admin("POST /v1/caregivers/{caregiverRecordId}/signin-email/request", rec, { email: taken })).status).toBe(201);
    const token = /#([0-9a-f]{64})/.exec(sent[0]!.text)![1]!;
    const refused = await call("POST /v1/me/signin-email/{token}/confirm", cur.sub, { path: { token }, body: {} });
    expect(refused.status).toBe(409); expect((await summary(rec)).body.summary.signinEmail).toBe(cur.email);
    failSend = true;
    const failed = await admin("POST /v1/caregivers/{caregiverRecordId}/signin-email/request", rec, { email: mail() });
    failSend = false;
    expect(failed.status).toBe(502); expect((await summary(rec)).body.summary.pendingChangeEmail).toBeNull();
  });
  it("remove app access blocks at once, switches the sign-in off, keeps the record; a caregiver and another agency are refused", async () => {
    const rec = await create(); const cur = await invite(rec); await signIn(cur.sub);
    expect((await admin("POST /v1/caregivers/{caregiverRecordId}/app-access/remove", rec, { reason: "Left" }, cur.sub)).status).toBe(403);
    expect((await admin("POST /v1/caregivers/{caregiverRecordId}/app-access/remove", rec, { reason: "Left" }, w.managerB.sub)).status).toBe(404);
    const r = await admin("POST /v1/caregivers/{caregiverRecordId}/app-access/remove", rec, { reason: "Left the agency" });
    expect(r.status, r.raw).toBe(200); expect(r.body.appAccess).toEqual({ removed: true, signInSwitchedOff: true });
    expect(identity.disabled.has(cur.sub)).toBe(true);
    expect((await summary(rec)).body.summary.signinState).toBe("removed");
    expect(await memberships(cur.sub)).toEqual([]);
  });
});

describe("giving access back after inactivation or termination (two separate switches)", () => {
  const state = async (rec: string, sub: string) => ({ signin: (await summary(rec)).body.summary.signinState, member: (await memberships(sub)).length, signInOff: identity.disabled.has(sub), me: (await call("GET /v1/me", sub, {})).status });
  const setStatus = (rec: string, s: string) => call("POST /v1/caregivers/{caregiverRecordId}/status", w.ownerA.sub, { path: { caregiverRecordId: rec }, body: { organizationId: w.orgA, status: s, reason: "Synthetic reason" } });
  const approve = (rec: string) => call("POST /v1/caregivers/{caregiverRecordId}/approve", w.ownerA.sub, { path: { caregiverRecordId: rec }, body: { organizationId: w.orgA } });
  const userId = async (sub: string) => (await db.admin.query("select id from ogevia.app_users where cognito_sub = $1", [sub])).rows[0].id as string;
  const fresh = async () => { const rec = await create(); const cur = await invite(rec); identity.users.get(cur.email)!.confirmed = true; await signIn(cur.sub); return { rec, ...cur }; };

  it("inactive, then Approve for work: access is back with no other step", async () => {
    const c = await fresh();
    expect((await setStatus(c.rec, "inactive")).status).toBe(200);
    expect(await state(c.rec, c.sub)).toMatchObject({ signin: "removed", member: 0, signInOff: false });
    await satisfyHardRequirements(db, w.orgA, c.rec, w.ownerA.userId);
    expect((await approve(c.rec)).status).toBe(200);
    expect(await state(c.rec, c.sub)).toEqual({ signin: "active", member: 1, signInOff: false, me: 200 });
  });

  it("access removed and inactive, then Approve for work: the sign-in stays off until an Administrator enables the account; a sign-in link says so", async () => {
    const c = await fresh();
    expect((await admin("POST /v1/caregivers/{caregiverRecordId}/app-access/remove", c.rec, { reason: "Terminated" })).status).toBe(200);
    expect((await setStatus(c.rec, "inactive")).status).toBe(200);
    await satisfyHardRequirements(db, w.orgA, c.rec, w.ownerA.userId);
    expect((await approve(c.rec)).status).toBe(200);
    expect(await state(c.rec, c.sub)).toEqual({ signin: "removed", member: 1, signInOff: true, me: 401 });   // approved for work, still cannot sign in
    const link = await admin("POST /v1/caregivers/{caregiverRecordId}/signin-link", c.rec, {});
    expect(link.status).toBe(409);
    expect(link.body.error.message).toBe("This caregiver's app access is off, so a sign-in link will not work. An inactive caregiver is brought back with Approve for work; a removed sign-in is switched on again by an Administrator in Accounts.");
    expect((await call("POST /v1/accounts/{userId}/enable", w.managerA.sub, { path: { userId: await userId(c.sub) }, body: { organizationId: w.orgA, reason: "Rehired" } })).status).toBe(403);   // not a Manager's switch
    expect((await call("POST /v1/accounts/{userId}/enable", w.ownerA.sub, { path: { userId: await userId(c.sub) }, body: { organizationId: w.orgA, reason: "Rehired" } })).status).toBe(200);
    expect(await state(c.rec, c.sub)).toEqual({ signin: "active", member: 1, signInOff: false, me: 200 });
  });
});

describe("remove app access when the sign-in service fails", () => {
  it("nothing is changed on a failure (the caregiver keeps access, no audit row), and the retry finishes the job", async () => {
    const rec = await create(); const cur = await invite(rec); await signIn(cur.sub);
    const spy = vi.spyOn(identity, "setEnabled").mockRejectedValueOnce(new Error("down"));
    const failed = await admin("POST /v1/caregivers/{caregiverRecordId}/app-access/remove", rec, { reason: "Left the agency" });
    spy.mockRestore();
    expect(failed.status, failed.raw).toBe(502);
    expect((await memberships(cur.sub)).length).toBe(1);                                                                // still has access: the database change was rolled back
    expect(identity.disabled.has(cur.sub)).toBe(false);
    const audits = async () => Number((await db.admin.query("select count(*) c from ogevia.audit_events where organization_id = $1 and action = 'caregiver.app_access_removed' and entity_id = $2", [w.orgA, rec])).rows[0].c);
    expect(await audits()).toBe(0);
    const again = await admin("POST /v1/caregivers/{caregiverRecordId}/app-access/remove", rec, { reason: "Left the agency" });
    expect(again.status, again.raw).toBe(200); expect(again.body.appAccess).toEqual({ removed: true, signInSwitchedOff: true });
    expect(identity.disabled.has(cur.sub)).toBe(true); expect(await memberships(cur.sub)).toEqual([]); expect(await audits()).toBe(1);
    expect((await admin("POST /v1/caregivers/{caregiverRecordId}/app-access/remove", rec, { reason: "Again" })).status).toBe(409);   // genuinely already removed
  });
});

describe("contact email through the routes", () => {
  it("add, edit, clear: the summary is the saved truth for a Manager, and says where alerts go", async () => {
    const rec = await create(); const cur = await invite(rec);
    expect((await summary(rec)).body.summary).toMatchObject({ contactEmail: null, alertDestination: "signin" });
    await admin("POST /v1/caregivers/{caregiverRecordId}/contact", rec, { email: "Alerts.One@Example.test" });
    expect((await summary(rec)).body.summary).toMatchObject({ contactEmail: "alerts.one@example.test", alertDestination: "contact" });
    await admin("POST /v1/caregivers/{caregiverRecordId}/contact", rec, { email: "alerts.two@example.test" });
    expect((await summary(rec)).body.summary.contactEmail).toBe("alerts.two@example.test");
    expect((await admin("POST /v1/caregivers/{caregiverRecordId}/contact/clear", rec)).body.result).toEqual({ cleared: true });
    expect((await summary(rec)).body.summary).toMatchObject({ contactEmail: null, signinEmail: cur.email, alertDestination: "signin" });
  });
  it("another agency and a caregiver cannot read or change it", async () => {
    const rec = await create();
    expect((await summary(rec, w.managerB.sub, w.orgA)).status).toBe(404);
    expect((await summary(rec, w.caregiverA1.sub)).status).toBe(403);
    expect((await admin("POST /v1/caregivers/{caregiverRecordId}/contact/clear", rec, {}, w.managerB.sub)).status).toBe(404);
  });
});
