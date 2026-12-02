// 0126 (PENDING): service address history. SYNTHETIC data only. One current home address per client; alternate and historical addresses are kept;
// a one-step switch; stickers of an address that is not current are refused at arrival; a wrong, never-used address can be deleted and its text is scrubbed.
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { ageVisit, asActor, createHelperShift, createTestDb, expectPgError, freshClient, seedWorld, type Actor, type TestDb, type World } from "./harness.js";

const P = (f: string) => new URL(`../pending/migrations/${f}`, import.meta.url);
const DOWN = new URL("../pending/rollback/0126_service_address_history.down.sql", import.meta.url);
let db: TestDb; let w: World;
const run = async (url: URL) => { const c = await db.admin.connect(); try { await c.query("begin"); await c.query("set local role ogevia_owner"); await c.query(readFileSync(url, "utf8")); await c.query("reset role"); await c.query("commit"); } catch (e) { await c.query("rollback"); throw e; } finally { c.release(); } };
const call = <T = any>(a: Actor, sql: string, params: unknown[] = []) => asActor(db, a.sub, async (c) => (await c.query(sql, params)).rows as any[] as T[]);
const sha = (s: string) => createHash("sha256").update(s).digest("hex");
const ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
const newCode = () => "OGL-" + Array.from(randomBytes(8)).map((b) => ALPHABET[b % ALPHABET.length]).join("");
const HOME = { lat: 34.0522, lng: -118.2437 };

async function register(n = 1) {
  const items = Array.from({ length: n }, () => { const token = randomBytes(32).toString("hex"); return { code: newCode(), token, hash: sha(token), sealed: "sealed:" + randomUUID() }; });
  await call(w.ownerA, "select ogevia_api.register_home_labels($1,$2::jsonb)", [w.orgA, JSON.stringify(items.map(({ code, hash, sealed }) => ({ code, hash, sealed })))]);
  return items;
}
const addHome = (client: string, street = "100 Synthetic Way", a: Actor = w.ownerA, org = w.orgA) =>
  call(a, "select ogevia_api.save_service_location($1,$2,null,'home','Client home',$3,'Synthetictown','CA','90001',$4,$5) as id", [org, client, street, HOME.lat, HOME.lng]).then((r) => r[0].id as string);
const addresses = (client: string, a: Actor = w.ownerA, org = w.orgA) => call(a, "select * from ogevia_api.list_client_service_addresses($1,$2)", [org, client]);
const setState = (loc: string, state: string, reason: string | null = "Test", a: Actor = w.ownerA, org = w.orgA) => call(a, "select ogevia_api.set_service_location_state($1,$2,$3,$4)", [org, loc, state, reason]);
const del = (loc: string, reason: string | null = "Entered by mistake", a: Actor = w.ownerA, org = w.orgA) => call(a, "select ogevia_api.delete_service_location($1,$2,$3)", [org, loc, reason]);
const history = (client: string, a: Actor = w.ownerA, org = w.orgA) => call(a, "select * from ogevia_api.list_service_location_history($1,$2)", [org, client]);
const assign = (code: string, loc: string) => call(w.ownerA, "select ogevia_api.assign_home_label($1,$2,$3,true,false) as id", [w.orgA, code, loc]).then((r) => r[0].id as string);
const punch = (a: Actor, hash: string, intent: "arrival" | "departure") =>
  call(a, "select ogevia_api.record_punch($1,null,$2,null,null,$3,$4,10,$5,false) as r", [hash, intent, HOME.lat, HOME.lng, randomUUID()]).then((r) => r[0].r as any);
const preview = (a: Actor, hash: string) => call(a, "select ogevia_api.preview_home_label($1) as r", [hash]).then((r) => r[0].r as any);
async function closeAll(cg: Actor) { const c = await db.admin.connect(); try { await c.query("set session_replication_role = replica"); await c.query("update ogevia.service_visits set status = 'voided', voided_at = now(), voided_by = $1, void_reason = 'test cleanup' where caregiver_user_id = $1 and status in ('draft', 'awaiting_signature')", [cg.userId]); } finally { await c.query("reset session_replication_role"); c.release(); } }
const UNI = "We couldn't verify this visit. If you're scheduled for it, contact your office.";
const current = (rows: any[]) => rows.filter((r) => r.is_current && r.kind === "home");
let dupClient = ""; let dupFirst = ""; let dupSecond = "";

beforeAll(async () => {
  db = await createTestDb({ includeLiveTest: true });
  w = await seedWorld(db, 1500);
  for (const f of ["0110_offices.sql", "0111_office_assignments_counties_colors.sql", "0124_nfc_qr_visit_verification.sql"]) await run(P(f));
  // BEFORE 0126: a client that already has two current home addresses (0124 allowed it)
  dupClient = (await freshClient(db, w, w.caregiverA1, 600)).client;
  dupFirst = await addHome(dupClient, "1 First St");
  dupSecond = await addHome(dupClient, "2 Second St");
  expect((await db.admin.query("select count(*)::int n from ogevia.client_service_locations where client_id = $1 and is_active", [dupClient])).rows[0].n).toBe(2);
  await run(P("0126_service_address_history.sql"));
}, 240_000);
afterAll(async () => db?.drop());

describe("0126 one current home address", () => {
  it("the migration kept the oldest address current and made the other an alternate, each recorded", async () => {
    const rows = await addresses(dupClient);
    expect(current(rows).map((r) => r.location_id)).toEqual([dupFirst]);
    expect(rows.find((r) => r.location_id === dupSecond)).toMatchObject({ address_state: "alternate", is_current: false });
    const h = await history(dupClient);
    expect(h.filter((e: any) => e.action === "made_alternate" && e.location_id === dupSecond)).toHaveLength(1);
    expect(h.filter((e: any) => e.action === "created")).toHaveLength(2);
  });

  it("a second home address added later is an alternate: it never becomes current by being typed in", async () => {
    const f = await freshClient(db, w, w.caregiverA1, 300);
    const a = await addHome(f.client, "10 Parent One Rd"); const b = await addHome(f.client, "20 Parent Two Ave");
    const rows = await addresses(f.client);
    expect(current(rows).map((r) => r.location_id)).toEqual([a]);
    expect(rows.find((r) => r.location_id === b)).toMatchObject({ address_state: "alternate", is_current: false, can_delete: true });
    // the database itself refuses two current home addresses, whatever the caller does
    await expect(db.admin.query("update ogevia.client_service_locations set is_active = true, inactive_kind = null where id = $1", [b])).rejects.toThrow(/one_current_home|duplicate key/);
  });

  it("a community place is not limited to one", async () => {
    const f = await freshClient(db, w, w.caregiverA1, 300);
    for (const n of ["Library", "Park"]) await call(w.ownerA, "select ogevia_api.save_service_location($1,$2,null,'community',$3,'1 Main St','Synthetictown','CA','90001',null,null)", [w.orgA, f.client, n]);
    expect((await addresses(f.client)).filter((r) => r.kind === "community" && r.is_current)).toHaveLength(2);
  });
});

describe("0126 switching and states", () => {
  it("one step switches the current address; the old one becomes an alternate; there is never a moment with two or none through the switch", async () => {
    const f = await freshClient(db, w, w.caregiverA1, 300);
    const a = await addHome(f.client, "10 Parent One Rd"); const b = await addHome(f.client, "20 Parent Two Ave");
    await setState(b, "active", "Week with parent two");
    const rows = await addresses(f.client);
    expect(current(rows).map((r) => r.location_id)).toEqual([b]);
    expect(rows.find((r) => r.location_id === a)).toMatchObject({ address_state: "alternate" });
    await setState(a, "active", null);
    expect(current(await addresses(f.client)).map((r) => r.location_id)).toEqual([a]);
    const acts = (await history(f.client)).map((e: any) => e.action);
    expect(acts).toEqual(expect.arrayContaining(["activated", "made_alternate", "created"]));
    // asking for what is already true changes nothing and records nothing new
    const before = (await history(f.client)).length; await setState(a, "active", null); expect((await history(f.client)).length).toBe(before);
  });

  it("marking inactive needs a reason; historical turns the address sticker off; the record stays and can be made current again", async () => {
    const f = await freshClient(db, w, w.caregiverA1, 300);
    const a = await addHome(f.client, "10 Old Place"); const b = await addHome(f.client, "20 New Place");
    const [lab] = await register(); await assign(lab!.code, a);
    await expectPgError(setState(a, "historical", null), "OGV22", /reason/i);
    await setState(b, "active", "Moved");
    await setState(a, "historical", "Moved out");
    expect(await addresses(f.client).then((r) => r.find((x) => x.location_id === a))).toMatchObject({ address_state: "historical", label_id: null, can_delete: false });
    expect((await db.admin.query("select status, sealed_token from ogevia.home_labels where label_code = $1", [lab!.code])).rows[0]).toEqual({ status: "disabled", sealed_token: null });
    // a historical address cannot take a new sticker, but an alternate can
    const [lab2] = await register();
    await expectPgError(assign(lab2!.code, a), "OGN04");
    const c = await addHome(f.client, "30 Other Place"); await assign(lab2!.code, c);
    await setState(a, "active", "Back again");
    expect(current(await addresses(f.client)).map((r) => r.location_id)).toEqual([a]);
  });

  it("only staff who manage clients can change states; another agency cannot see or change them", async () => {
    const f = await freshClient(db, w, w.caregiverA1, 300);
    const a = await addHome(f.client); const b = await addHome(f.client, "20 Second Ave");
    await expectPgError(setState(b, "active", "x", w.caregiverA1), "OGA03");
    await expectPgError(del(b, "x", w.caregiverA1), "OGA03");
    await expectPgError(setState(b, "active", "x", w.managerB, w.orgA), "OGA03");
    await expectPgError(addresses(f.client, w.managerB, w.orgA), "OGN04");
    await expectPgError(history(f.client, w.caregiverA1), "OGN04");
    await expectPgError(setState(a, "bogus", "x"), "OGV22");
    expect(current(await addresses(f.client)).map((r) => r.location_id)).toEqual([a]);
  });
});

describe("0126 stickers on addresses that are not current", () => {
  async function pair(cg: Actor = w.caregiverA1) {
    await db.admin.query("update ogevia.shifts set status = 'cancelled' where caregiver_user_id = $1 and status = 'scheduled'", [cg.userId]);
    const f = await freshClient(db, w, cg, 600);
    const a = await addHome(f.client, "10 Parent One Rd"); const b = await addHome(f.client, "20 Parent Two Ave");
    const [la, lb] = await register(2);
    await assign(la!.code, a); await assign(lb!.code, b);              // the alternate's sticker is assigned IN ADVANCE
    await createHelperShift(db, w.orgA, cg.userId, f.client, f.service);
    return { ...f, a, b, la: la!, lb: lb!, cg };
  }

  it("an arrival at the sticker of the alternate is refused with a plain reason and shows in Visit exceptions; the current address works; after a switch they swap", async () => {
    const s = await pair();
    expect(await preview(w.caregiverA1, sha(s.lb.token))).toEqual({ state: "unavailable" });
    const refused = await punch(w.caregiverA1, sha(s.lb.token), "arrival");
    expect(refused).toMatchObject({ outcome: "not_saved", reason: "unverified", message: UNI });
    expect((await db.admin.query("select count(*)::int n from ogevia.visit_exceptions where kind = 'failed_punch' and detail->>'reason' = 'address_not_current' and organization_id = $1 and client_id = $2", [w.orgA, s.client])).rows[0].n).toBeGreaterThan(0);
    expect((await db.admin.query("select count(*)::int n from ogevia.service_visits where client_id = $1", [s.client])).rows[0].n).toBe(0);
    // switch: parent two's home becomes current, parent one's sticker is now the refused one
    await setState(s.b, "active", "Switched");
    expect(await punch(w.caregiverA1, sha(s.la.token), "arrival")).toMatchObject({ outcome: "not_saved", reason: "unverified", message: UNI });
    expect(await punch(w.caregiverA1, sha(s.lb.token), "arrival")).toMatchObject({ outcome: "saved" });
  });

  it("a departure is never blocked: a visit that began before a switch can still be ended at its sticker", async () => {
    const s = await pair(w.caregiverA2);
    const arr = await punch(w.caregiverA2, sha(s.la.token), "arrival");
    expect(arr).toMatchObject({ outcome: "saved" });
    await ageVisit(db, arr.visitId, 10);
    await setState(s.b, "active", "Switched during the visit");
    const dep = await punch(w.caregiverA2, sha(s.la.token), "departure");
    expect(dep, JSON.stringify(dep)).toMatchObject({ outcome: "saved" });
  });
});

describe("0126 delete an address entered by mistake, history and scrubbing", () => {
  it("a never-used home address is deleted; its text is scrubbed from the history, which still shows that it was deleted and why", async () => {
    const f = await freshClient(db, w, w.caregiverA1, 300);
    const a = await addHome(f.client, "10 Right Place"); const wrong = await addHome(f.client, "999 Wrong Street");
    await call(w.ownerA, "select ogevia_api.save_service_location($1,$2,$3,'home','Client home','998 Wrong Street','Synthetictown','CA','90001',null,null)", [w.orgA, f.client, wrong]);
    await expectPgError(del(wrong, null), "OGV22", /reason/i);
    await del(wrong, "Typed the wrong street");
    expect((await addresses(f.client)).map((r) => r.location_id)).toEqual([a]);
    const h = await history(f.client);
    expect(JSON.stringify(h)).not.toMatch(/Wrong Street/);
    const ev = h.filter((e: any) => e.location_id === wrong);
    expect(ev.map((e: any) => e.action).sort()).toEqual(["created", "deleted", "updated"]);
    expect(ev.find((e: any) => e.action === "deleted")).toMatchObject({ reason: "Typed the wrong street" });
    expect(ev.filter((e: any) => e.action !== "deleted").every((e: any) => e.details.scrubbed === true)).toBe(true);
    // the surviving address history is untouched
    expect(JSON.stringify(h.filter((e: any) => e.location_id === a))).toContain("Synthetictown");
  });

  it("an address that has had a sticker cannot be deleted (history is kept); a community place cannot be deleted either", async () => {
    const f = await freshClient(db, w, w.caregiverA1, 300);
    const a = await addHome(f.client); const [lab] = await register(); await assign(lab!.code, a);
    await expectPgError(del(a), "OGC09", /had a sticker/);
    const com = (await call(w.ownerA, "select ogevia_api.save_service_location($1,$2,null,'community','Park','1 Main St','Synthetictown','CA','90001',null,null) as id", [w.orgA, f.client]))[0].id as string;
    await expectPgError(del(com), "OGC09", /home address/);
    expect((await addresses(f.client)).map((r) => r.location_id).sort()).toEqual([a, com].sort());
  });

  it("an edit keeps the previous address in the history; the history cannot be edited or deleted by anyone", async () => {
    const f = await freshClient(db, w, w.caregiverA1, 300);
    const a = await addHome(f.client, "10 Old Street");
    await call(w.ownerA, "select ogevia_api.save_service_location($1,$2,$3,'home','Client home','12 New Street','Synthetictown','CA','90001',null,null)", [w.orgA, f.client, a]);
    const upd = (await history(f.client)).find((e: any) => e.action === "updated")!;
    expect(upd.details.before).toMatchObject({ street: "10 Old Street" });
    await expect(db.admin.query("update ogevia.service_location_events set reason = 'x' where location_id = $1", [a])).rejects.toThrow(/append-only/);
    await expect(db.admin.query("delete from ogevia.service_location_events where location_id = $1", [a])).rejects.toThrow(/append-only/);
    await expect(db.admin.query("update ogevia.service_location_events set details = '{\"scrubbed\":true}' where location_id = $1", [a])).rejects.toThrow(/append-only/);
  });
});

describe("0126 a sticker is never anonymous: only an active, assigned, ready caregiver with an authorization may clock in, and every refusal is logged", () => {
  /** Earlier tests in this file leave a caregiver's own visit open: close it (test setup only) so each case starts clean. */
  async function closeOpen(cg: Actor) {
    const c = await db.admin.connect();
    try { await c.query("set session_replication_role = replica"); await c.query("update ogevia.service_visits set status = 'voided', voided_at = now(), voided_by = $1, void_reason = 'test cleanup' where caregiver_user_id = $1 and status in ('draft', 'awaiting_signature')", [cg.userId]); }
    finally { await c.query("reset session_replication_role"); c.release(); }
  }
  async function stickerFor(cg: Actor, o: { periodDays?: { before: number; after: number } } = {}) {
    await db.admin.query("update ogevia.shifts set status = 'cancelled' where caregiver_user_id = $1 and status = 'scheduled'", [cg.userId]);
    await closeOpen(cg);
    const f = await freshClient(db, w, cg, 600, w.orgA, o.periodDays);
    const loc = await addHome(f.client, "10 Synthetic Way");
    const [lab] = await register(); await assign(lab!.code, loc);
    await createHelperShift(db, w.orgA, cg.userId, f.client, f.service);
    return { ...f, loc, lab: lab!, hash: sha(lab!.token) };
  }
  const visitsFor = async (client: string) => (await db.admin.query("select count(*)::int n from ogevia.service_visits where client_id = $1", [client])).rows[0].n as number;
  const exceptions = async (actor: string, reason: string) => (await db.admin.query("select count(*)::int n from ogevia.visit_exceptions where organization_id = $1 and caregiver_user_id = $2 and kind = 'failed_punch' and detail->>'reason' = $3", [w.orgA, actor, reason])).rows[0].n as number;
  const audits = async (actor: string, action: string) => (await db.admin.query("select count(*)::int n from ogevia.audit_events where organization_id = $1 and actor_user_id = $2 and action = $3", [w.orgA, actor, action])).rows[0].n as number;
  /** No client code, place, street or visit list: a field may exist but must be empty. */
  const noClientInfo = (r: any) => {
    expect(r.clientCode ?? null).toBeNull(); expect(r.city ?? null).toBeNull(); expect(r.shifts ?? null).toBeNull(); expect(r.visit ?? null).toBeNull();
    expect(JSON.stringify(r)).not.toMatch(/Synthetictown|Synthetic Way|client_id/);
  };

  it("a signed-in person who is not an active caregiver of the agency (another agency, an office role) is refused: nothing created, no client information, logged once per hour in Visit Exceptions and Audit History", async () => {
    const s = await stickerFor(w.caregiverA1);
    for (const who of [w.caregiverB1, w.managerA]) {
      const pre = await preview(who, s.hash);
      expect(pre).toEqual({ state: "unavailable" }); noClientInfo(pre);
      const r = await punch(who, s.hash, "arrival");
      expect(r).toMatchObject({ outcome: "not_saved", reason: "unverified", message: UNI }); noClientInfo(r);
      await punch(who, s.hash, "arrival"); await preview(who, s.hash);                        // a repeat tap or reload adds nothing
      expect(await exceptions(who.userId, "not_authorized")).toBe(1);
      expect(await audits(who.userId, "visit_label.denied")).toBe(1);
    }
    expect(await visitsFor(s.client)).toBe(0);
    expect((await db.admin.query("select count(*)::int n from ogevia.visit_punches where client_id = $1", [s.client])).rows[0].n).toBe(0);
  });

  it("a suspended account and an inactive Care Team profile are refused; the reason is shown and the attempt is logged; no visit exists", async () => {
    const s = await stickerFor(w.caregiverA3);
    await db.admin.query("update ogevia.organization_memberships set status = 'suspended' where user_id = $1 and organization_id = $2", [w.caregiverA3.userId, w.orgA]);
    expect(await punch(w.caregiverA3, s.hash, "arrival")).toMatchObject({ outcome: "not_saved", reason: "unverified", message: UNI });
    expect(await preview(w.caregiverA3, s.hash)).toEqual({ state: "unavailable" });
    expect(await exceptions(w.caregiverA3.userId, "not_authorized")).toBe(1);
    await db.admin.query("update ogevia.organization_memberships set status = 'active' where user_id = $1 and organization_id = $2", [w.caregiverA3.userId, w.orgA]);
    await db.admin.query("update ogevia.caregiver_records set status = 'inactive' where linked_user_id = $1", [w.caregiverA3.userId]);
    const r = await punch(w.caregiverA3, s.hash, "arrival");
    expect(r).toMatchObject({ outcome: "not_saved", reason: "start_refused" }); expect(r.message).toMatch(/Care Team profile is not active/);
    expect(await exceptions(w.caregiverA3.userId, "start_refused")).toBe(1);
    expect(await audits(w.caregiverA3.userId, "visit_punch.denied")).toBe(1);
    expect(await visitsFor(s.client)).toBe(0);
    await db.admin.query("update ogevia.caregiver_records set status = 'active' where linked_user_id = $1", [w.caregiverA3.userId]);
  });

  it("an active caregiver who is not assigned to the client sees no client code or place, is refused, and it is logged", async () => {
    const s = await stickerFor(w.caregiverA1);
    await closeOpen(w.caregiverA2);
    const pre = await preview(w.caregiverA2, s.hash);
    expect(pre).toEqual({ state: "unavailable" }); noClientInfo(pre);
    const r = await punch(w.caregiverA2, s.hash, "arrival");
    expect(r).toMatchObject({ outcome: "not_saved", reason: "unverified", message: UNI }); noClientInfo(r);
    expect(await exceptions(w.caregiverA2.userId, "not_assigned")).toBe(1);
    expect(await audits(w.caregiverA2.userId, "visit_punch.denied")).toBeGreaterThanOrEqual(1);
    expect(await visitsFor(s.client)).toBe(0);
    // the assigned caregiver DOES see the client code and place
    expect(await preview(w.caregiverA1, s.hash)).toMatchObject({ state: "ready", clientCode: expect.any(String), city: "Synthetictown" });
  });

  it("an assigned caregiver with no current authorization is refused with the reason, logged, and no visit is created", async () => {
    await db.admin.query("update ogevia.service_visits set status = 'voided' where false");
    const s = await stickerFor(w.caregiverA2, { periodDays: { before: 60, after: -5 } });
    const r = await punch(w.caregiverA2, s.hash, "arrival");
    expect(r).toMatchObject({ outcome: "not_saved", reason: "start_refused" }); expect(r.message).toMatch(/authorization/i);
    expect(await exceptions(w.caregiverA2.userId, "start_refused")).toBeGreaterThanOrEqual(1);
    expect(await audits(w.caregiverA2.userId, "visit_punch.denied")).toBeGreaterThanOrEqual(1);
    expect(await visitsFor(s.client)).toBe(0);
  });

  it("an eligible, assigned, authorized caregiver clocks in; and an unknown link attaches to nothing and shows nothing", async () => {
    const s = await stickerFor(w.caregiverA1);
    expect(await punch(w.caregiverA1, s.hash, "arrival")).toMatchObject({ outcome: "saved" });
    const unknown = await punch(w.caregiverA2, sha("not-a-real-token"), "arrival");
    expect(unknown).toMatchObject({ outcome: "not_saved", reason: "unverified", message: UNI }); noClientInfo(unknown);
    expect(await preview(w.caregiverA2, sha("not-a-real-token"))).toMatchObject({ state: "unavailable" });
  });
});

describe("0126 caregiver messages: timing warnings keep Clock out, one public answer for every refusal", () => {
  async function shiftAt(cg: Actor, fromMin: number, toMin: number) {
    await db.admin.query("update ogevia.shifts set status = 'cancelled' where caregiver_user_id = $1 and status = 'scheduled'", [cg.userId]);
    const c0 = await db.admin.connect();
    try { await c0.query("set session_replication_role = replica"); await c0.query("update ogevia.service_visits set status = 'voided', voided_at = now(), voided_by = $1, void_reason = 'test cleanup' where caregiver_user_id = $1 and status in ('draft', 'awaiting_signature')", [cg.userId]); }
    finally { await c0.query("reset session_replication_role"); c0.release(); }
    const f = await freshClient(db, w, cg, 600);
    const loc = await addHome(f.client, "10 Synthetic Way");
    const [lab] = await register(); await assign(lab!.code, loc);
    await createHelperShift(db, w.orgA, cg.userId, f.client, f.service);
    const shift = (await db.admin.query("select id from ogevia.shifts where client_id = $1 and status = 'scheduled'", [f.client])).rows[0].id as string;
    const set = async (a: number, b: number) => { const c = await db.admin.connect(); try { await c.query("set session_replication_role = replica"); await c.query("update ogevia.shifts set starts_at = now() + make_interval(mins => $2), ends_at = now() + make_interval(mins => $3) where id = $1", [shift, a, b]); } finally { await c.query("reset session_replication_role"); c.release(); } };
    await set(fromMin, toMin);
    return { ...f, shift, hash: sha(lab!.token), set, cg };
  }
  const visitsOf = async (client: string) => (await db.admin.query("select count(*)::int n from ogevia.service_visits where client_id = $1", [client])).rows[0].n as number;
  const localTime = async (shift: string) => (await db.admin.query("select to_char(starts_at at time zone (select timezone from ogevia.organizations where id = $2), 'FMHH12:MI AM') t from ogevia.shifts where id = $1", [shift, w.orgA])).rows[0].t as string;

  it("before the clock-in window: the warning with the shift start time, no punch and no visit; the preview says the same", async () => {
    const s = await shiftAt(w.caregiverA1, 180, 300);
    const t = await localTime(s.shift);
    const pre = await preview(w.caregiverA1, s.hash);
    expect(pre).toMatchObject({ state: "ready", action: "none", reason: "too_early", message: `You're early. Your shift starts at ${t}.` });
    const r = await punch(w.caregiverA1, s.hash, "arrival");
    expect(r).toMatchObject({ outcome: "not_saved", reason: "too_early", message: `You're early. Your shift starts at ${t}.` });
    expect(await visitsOf(s.client)).toBe(0);
    expect((await db.admin.query("select count(*)::int n from ogevia.visit_punches where client_id = $1 and outcome = 'saved'", [s.client])).rows[0].n).toBe(0);
  });

  it("after the clock-in window: the closed message, no visit, and the office sees it in Visit Exceptions", async () => {
    const s = await shiftAt(w.caregiverA2, -180, -60);
    const pre = await preview(w.caregiverA2, s.hash);
    expect(pre).toMatchObject({ state: "ready", action: "none", reason: "window_closed", message: "Your clock-in window has closed. Contact your office." });
    const r = await punch(w.caregiverA2, s.hash, "arrival");
    expect(r).toMatchObject({ outcome: "not_saved", reason: "window_closed", message: "Your clock-in window has closed. Contact your office." });
    expect(await visitsOf(s.client)).toBe(0);
    expect((await db.admin.query("select count(*)::int n from ogevia.visit_exceptions where organization_id = $1 and caregiver_user_id = $2 and detail->>'reason' = 'window_closed'", [w.orgA, w.caregiverA2.userId])).rows[0].n).toBe(1);
  });

  it("an active visit keeps Clock out when the window has passed: after the scheduled end it warns, never blocks, and saves through the normal signature flow", async () => {
    const s = await shiftAt(w.caregiverA3, -5, 115);
    const arr = await punch(w.caregiverA3, s.hash, "arrival");
    expect(arr).toMatchObject({ outcome: "saved" });
    await ageVisit(db, arr.visitId, 10);
    await s.set(-130, -10);                                                                     // the scheduled end is now 10 minutes ago
    const pre = await preview(w.caregiverA3, s.hash);
    expect(pre).toMatchObject({ state: "ready", action: "departure", warning: "after_scheduled_end", message: "You're clocking out after the scheduled end." });
    const dep = await punch(w.caregiverA3, s.hash, "departure");
    expect(dep).toMatchObject({ outcome: "saved", warning: "You're clocking out after the scheduled end.", signing: "sign_now" });
    expect((await db.admin.query("select status from ogevia.service_visits where id = $1", [arr.visitId])).rows[0].status).toBe("awaiting_signature");
  });

  it("already clocked in: an info message, the same single visit, no duplicate punch; clock-out with no active visit: the block message", async () => {
    const s = await shiftAt(w.caregiverA1, -5, 115);
    const first = await punch(w.caregiverA1, s.hash, "arrival");
    expect(first).toMatchObject({ outcome: "saved" });
    const again = await punch(w.caregiverA1, s.hash, "arrival");
    expect(again).toMatchObject({ outcome: "not_saved", reason: "already_clocked_in", message: "You're already clocked in." });
    expect(await visitsOf(s.client)).toBe(1);
    expect(await preview(w.caregiverA1, s.hash)).toMatchObject({ state: "ready", action: "departure" });          // the active visit opens
    const idle = await shiftAt(w.caregiverA2, -5, 115);
    const none = await punch(w.caregiverA2, idle.hash, "departure");
    expect(none).toMatchObject({ outcome: "not_saved", reason: "no_active_visit", message: "There's no active visit to clock out of." });
  });

  it("every access refusal gives the SAME public answer, whatever the cause; the cause is kept only for the office; no raw sticker link is stored in a log", async () => {
    const s = await shiftAt(w.caregiverA1, -5, 115);
    await closeAll(w.caregiverA1);
    const alt = await addHome(s.client, "99 Alternate Rd"); const [l2] = await register(); await assign(l2!.code, alt);       // an alternate address: its sticker is not current
    const { token: revokedToken, hash: revokedHash } = await (async () => { const [l3] = await register(); const rev = await addHome(s.client, "77 Revoked Rd"); const id = await assign(l3!.code, rev); await call(w.ownerA, "select ogevia_api.deactivate_home_label($1,$2,'Test revoke')", [w.orgA, id]); return { token: l3!.token, hash: sha(l3!.token) }; })();
    const asked: Array<[string, any]> = [];
    const norm = (r: any) => JSON.stringify({ ...r, savedAt: null });
    asked.push(["unknown sticker", await punch(w.caregiverA1, sha("unknown-" + randomUUID()), "arrival")]);
    asked.push(["revoked sticker", await punch(w.caregiverA1, revokedHash, "arrival")]);
    asked.push(["other agency", await punch(w.caregiverB1, s.hash, "arrival")]);
    asked.push(["office role", await punch(w.managerA, s.hash, "arrival")]);
    asked.push(["not assigned", await punch(w.caregiverA3, s.hash, "arrival")]);
    asked.push(["address not current", await punch(w.caregiverA1, sha(l2!.token), "arrival")]);
    for (const [why, r] of asked) { expect(norm(r), why).toBe(norm(asked[0]![1])); expect(r, why).toMatchObject({ outcome: "not_saved", reason: "unverified", message: UNI }); }
    for (const who of [w.caregiverB1, w.managerA, w.caregiverA3]) expect(await preview(who, s.hash), "preview").toEqual({ state: "unavailable" });
    // the office still gets each real cause
    const causes = (await db.admin.query("select distinct detail->>'reason' r from ogevia.visit_exceptions where organization_id = $1 and kind = 'failed_punch'", [w.orgA])).rows.map((r) => r.r);
    expect(causes).toEqual(expect.arrayContaining(["not_authorized", "not_assigned", "address_not_current"]));
    // no raw sticker link (token) or its hash in any exception, punch response or audit text
    const blob = JSON.stringify([(await db.admin.query("select detail from ogevia.visit_exceptions")).rows, (await db.admin.query("select response from ogevia.visit_punches")).rows, (await db.admin.query("select after_state, before_state, reason from ogevia.audit_events where action like 'visit_%'")).rows]);
    for (const t of [s.hash, revokedHash, revokedToken]) expect(blob.includes(t)).toBe(false);
  });
});

describe("0126 rollback", () => {
  it("restores the 0124 functions exactly and removes what 0126 added; the addresses stay", async () => {
    const before = (await db.admin.query("select count(*)::int n from ogevia.client_service_locations")).rows[0].n;
    await run(DOWN);
    expect((await db.admin.query("select to_regclass('ogevia.service_location_events') a, to_regprocedure('ogevia_api.set_service_location_state(uuid,uuid,text,text)') b")).rows[0]).toEqual({ a: null, b: null });
    expect((await db.admin.query("select count(*)::int n from information_schema.columns where table_name = 'client_service_locations' and column_name like 'inactive%'")).rows[0].n).toBe(0);
    expect((await db.admin.query("select count(*)::int n from ogevia.client_service_locations")).rows[0].n).toBe(before);
    const def = (await db.admin.query("select pg_get_functiondef('ogevia_api.record_punch(text,uuid,text,uuid,uuid,numeric,numeric,integer,uuid,boolean)'::regprocedure) d")).rows[0].d as string;
    expect(def).not.toContain("address_not_current");
    await run(P("0126_service_address_history.sql"));                      // and it applies again
    expect((await db.admin.query("select pg_get_functiondef('ogevia_api.record_punch(text,uuid,text,uuid,uuid,numeric,numeric,integer,uuid,boolean)'::regprocedure) d")).rows[0].d).toContain("address_not_current");
  });
});
