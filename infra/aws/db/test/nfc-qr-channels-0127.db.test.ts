// 0127 (PENDING): NFC and QR are different verification channels. SYNTHETIC data only.
//   NFC = the operational check-in (preview says autoClockIn; the punch is saved with channel 'nfc'); QR = login/fallback (never autoClockIn; a punch needs the explicit button and is saved with channel 'qr').
//   The channel comes from WHICH opaque token was presented. Both require an active, assigned, eligible caregiver; every refusal is uniform, client-free, logged and creates no visit.
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createHelperShift, createTestDb, expectPgError, freshClient, seedWorld, asActor, type Actor, type TestDb, type World } from "./harness.js";

const P = (f: string) => new URL(`../pending/migrations/${f}`, import.meta.url);
const DOWN = new URL("../pending/rollback/0127_nfc_qr_channels.down.sql", import.meta.url);
const DENIED = "Access denied. You are not authorized to use this visit verification label.";
let db: TestDb; let w: World;
const run = async (url: URL) => { const c = await db.admin.connect(); try { await c.query("begin"); await c.query("set local role ogevia_owner"); await c.query(readFileSync(url, "utf8")); await c.query("reset role"); await c.query("commit"); } catch (e) { await c.query("rollback"); throw e; } finally { c.release(); } };
const call = <T = any>(a: Actor, sql: string, params: unknown[] = []) => asActor(db, a.sub, async (c) => (await c.query(sql, params)).rows as any[] as T[]);
const sha = (s: string) => createHash("sha256").update(s).digest("hex");
const ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
const newCode = () => "OGL-" + Array.from(randomBytes(8)).map((b) => ALPHABET[b % ALPHABET.length]).join("");
const HOME = { lat: 34.0522, lng: -118.2437 };
interface Lab { code: string; nfc: string; qr: string; nfcHash: string; qrHash: string }

async function register(n = 1): Promise<Lab[]> {
  const items = Array.from({ length: n }, () => { const nfc = randomBytes(32).toString("hex"), qr = randomBytes(32).toString("hex"); return { code: newCode(), nfc, qr, nfcHash: sha(nfc), qrHash: sha(qr) }; });
  await call(w.ownerA, "select ogevia_api.register_home_labels($1,$2::jsonb)", [w.orgA, JSON.stringify(items.map((i) => ({ code: i.code, hash: i.nfcHash, sealed: "sealed-nfc:" + randomUUID(), qrHash: i.qrHash, qrSealed: "sealed-qr:" + randomUUID() })))]);
  return items;
}
const addHome = (client: string) => call(w.ownerA, "select ogevia_api.save_service_location($1,$2,null,'home','Client home','10 Synthetic Way','Synthetictown','CA','90001',$3,$4) as id", [w.orgA, client, HOME.lat, HOME.lng]).then((r) => r[0].id as string);
const assign = (code: string, loc: string) => call(w.ownerA, "select ogevia_api.assign_home_label($1,$2,$3,true,false) as id", [w.orgA, code, loc]).then((r) => r[0].id as string);
const punch = (a: Actor, hash: string, intent: "arrival" | "departure", key = randomUUID()) =>
  call(a, "select ogevia_api.record_punch($1,null,$2,null,null,$3,$4,10,$5,false) as r", [hash, intent, HOME.lat, HOME.lng, key]).then((r) => r[0].r as any);
const preview = (a: Actor, hash: string) => call(a, "select ogevia_api.preview_home_label($1) as r", [hash]).then((r) => r[0].r as any);
const visitsFor = async (client: string) => (await db.admin.query("select count(*)::int n from ogevia.service_visits where client_id = $1", [client])).rows[0].n as number;
const punchesFor = async (client: string) => (await db.admin.query("select channel, outcome, intent, label_id, location_result from ogevia.visit_punches where client_id = $1 order by recorded_at", [client])).rows as any[];
const exceptions = async (actor: string, reason: string) => (await db.admin.query("select count(*)::int n from ogevia.visit_exceptions where organization_id = $1 and caregiver_user_id = $2 and kind = 'failed_punch' and detail->>'reason' = $3", [w.orgA, actor, reason])).rows[0].n as number;
const audits = async (actor: string, action: string) => (await db.admin.query("select count(*)::int n from ogevia.audit_events where organization_id = $1 and actor_user_id = $2 and action = $3", [w.orgA, actor, action])).rows[0].n as number;
async function closeOpen(cg: Actor) {
  const c = await db.admin.connect();
  try { await c.query("set session_replication_role = replica"); await c.query("update ogevia.service_visits set status = 'voided', voided_at = now(), voided_by = $1, void_reason = 'test cleanup' where caregiver_user_id = $1 and status in ('draft','awaiting_signature')", [cg.userId]); }
  finally { await c.query("reset session_replication_role"); c.release(); }
}
async function stickerFor(cg: Actor) {
  await db.admin.query("update ogevia.shifts set status = 'cancelled' where caregiver_user_id = $1 and status = 'scheduled'", [cg.userId]);
  await closeOpen(cg);
  const f = await freshClient(db, w, cg, 600);
  const loc = await addHome(f.client);
  const [lab] = await register(); await assign(lab!.code, loc);
  await createHelperShift(db, w.orgA, cg.userId, f.client, f.service);
  return { ...f, loc, lab: lab! };
}
const noClientInfo = (r: any) => { expect(r.clientCode ?? null).toBeNull(); expect(r.city ?? null).toBeNull(); expect(r.shifts ?? null).toBeNull(); expect(JSON.stringify(r)).not.toMatch(/Synthetictown|Synthetic Way|client_id/); };

beforeAll(async () => {
  db = await createTestDb({ includeLiveTest: true });
  w = await seedWorld(db, 1500);
  for (const f of ["0110_offices.sql", "0111_office_assignments_counties_colors.sql", "0124_nfc_qr_visit_verification.sql", "0126_service_address_history.sql"]) await run(P(f));
  await run(P("0127_nfc_qr_channels.sql"));
}, 240_000);
afterAll(async () => db?.drop());

describe("0127 every label has two different links", () => {
  it("registering needs a QR link that differs from the NFC link; both are stored, sealed, and readable by a manager only", async () => {
    const a = randomBytes(32).toString("hex");
    const bad = (extra: Record<string, unknown>) => call(w.ownerA, "select ogevia_api.register_home_labels($1,$2::jsonb)", [w.orgA, JSON.stringify([{ code: newCode(), hash: sha(a), sealed: "s", ...extra }])]);
    await expectPgError(bad({}), "OGV22");                                             // no QR link
    await expectPgError(bad({ qrHash: sha(a), qrSealed: "q" }), "OGV22");              // the same as the NFC link
    await expectPgError(bad({ qrHash: "xyz", qrSealed: "q" }), "OGV22");              // not a hash
    const [lab] = await register();
    const [row] = (await db.admin.query("select h.id, h.token_hash, q.token_hash qr_hash, q.sealed_token from ogevia.home_labels h join ogevia.home_label_qr_links q on q.label_id = h.id where h.label_code = $1", [lab!.code])).rows;
    expect(row.token_hash).toBe(lab!.nfcHash); expect(row.qr_hash).toBe(lab!.qrHash); expect(row.token_hash).not.toBe(row.qr_hash);
    expect((await call(w.ownerA, "select ogevia_api.get_home_label_qr_link($1,$2) as t", [w.orgA, row.id]))[0].t).toMatch(/^sealed-qr:/);
    await expectPgError(call(w.caregiverA1, "select ogevia_api.get_home_label_qr_link($1,$2)", [w.orgA, row.id]), "OGA03");
    expect((await call(w.managerB, "select ogevia_api.get_home_label_qr_link($1,$2) as t", [w.orgB, row.id]))[0]?.t ?? null).toBeNull();   // another agency reads nothing
  });
});

describe("0127 capturing a sticker by either link", () => {
  it("resolve_home_label_code accepts the NFC link and the QR link of the same sticker, inside the agency only", async () => {
    const [lab] = await register();
    for (const h of [lab!.nfcHash, lab!.qrHash]) expect((await call(w.ownerA, "select * from ogevia_api.resolve_home_label_code($1,$2)", [w.orgA, h]))[0]).toMatchObject({ label_code: lab!.code });
    await expectPgError(call(w.managerB, "select * from ogevia_api.resolve_home_label_code($1,$2)", [w.orgB, lab!.qrHash]), "OGN04");
    await expectPgError(call(w.ownerA, "select * from ogevia_api.resolve_home_label_code($1,$2)", [w.orgA, sha("nothing")]), "OGN04");
  });
});

describe("0127 NFC is the operational check-in", () => {
  it("an NFC tap by an eligible, assigned caregiver: the preview asks for an automatic clock-in, and the punch records the channel, label, location result and time", async () => {
    const s = await stickerFor(w.caregiverA1);
    const pre = await preview(w.caregiverA1, s.lab.nfcHash);
    expect(pre).toMatchObject({ state: "ready", action: "arrival", channel: "nfc", autoClockIn: true, clientCode: expect.any(String), city: "Synthetictown" });
    expect(await visitsFor(s.client)).toBe(0);                                          // previewing saves nothing
    const r = await punch(w.caregiverA1, s.lab.nfcHash, "arrival");
    expect(r).toMatchObject({ outcome: "saved", channel: "nfc", intent: "arrival", locationResult: "within_range" }); expect(r.savedAt).toBeTruthy();
    const [p] = await punchesFor(s.client);
    expect(p).toMatchObject({ channel: "nfc", outcome: "saved", intent: "arrival", location_result: "within_range" }); expect(p.label_id).toBeTruthy();
    expect(await visitsFor(s.client)).toBe(1);
    // a repeated tap with the same key, or a second tap, never makes a second visit or a checkout
    const key = randomUUID(); const again = await punch(w.caregiverA1, s.lab.nfcHash, "arrival", key); const replay = await punch(w.caregiverA1, s.lab.nfcHash, "arrival", key);
    expect(again).toMatchObject({ outcome: "not_saved", reason: "already_clocked_in" }); expect(replay.replayed).toBe(true);
    expect(await visitsFor(s.client)).toBe(1);
    // with a visit running, the NFC preview offers the CLOCK OUT (a button on the page), never an automatic one
    const out = await preview(w.caregiverA1, s.lab.nfcHash);
    expect(out).toMatchObject({ state: "ready", action: "departure", channel: "nfc", autoClockIn: false });
  });
});

describe("0127 QR is login and fallback access", () => {
  it("a QR token opens the same verification page but NEVER asks for an automatic clock-in; opening saves nothing; the explicit button saves with channel 'qr'", async () => {
    const s = await stickerFor(w.caregiverA2);
    const pre = await preview(w.caregiverA2, s.lab.qrHash);
    expect(pre).toMatchObject({ state: "ready", action: "arrival", channel: "qr", autoClockIn: false, clientCode: expect.any(String) });
    await preview(w.caregiverA2, s.lab.qrHash); await preview(w.caregiverA2, s.lab.qrHash);
    expect(await visitsFor(s.client)).toBe(0); expect(await punchesFor(s.client)).toHaveLength(0);
    const r = await punch(w.caregiverA2, s.lab.qrHash, "arrival");
    expect(r).toMatchObject({ outcome: "saved", channel: "qr" });
    expect((await punchesFor(s.client))[0]).toMatchObject({ channel: "qr", outcome: "saved" });
  });

  it("the channel cannot be chosen by the caller: the QR token never behaves like NFC, and the two tokens are different values for the same label", async () => {
    const s = await stickerFor(w.caregiverA1);
    expect(s.lab.nfcHash).not.toBe(s.lab.qrHash);
    expect((await preview(w.caregiverA1, s.lab.qrHash)).autoClockIn).toBe(false);
    expect((await preview(w.caregiverA1, s.lab.nfcHash)).autoClockIn).toBe(true);
    expect((await preview(w.caregiverA1, s.lab.qrHash)).clientCode).toBe((await preview(w.caregiverA1, s.lab.nfcHash)).clientCode);   // the same label
  });
});

describe("0127 both channels need an active Ogevia account: refused users get one uniform, client-free message, nothing is created, and it is logged", () => {
  for (const channel of ["nfc", "qr"] as const) {
    it(`${channel}: another agency's caregiver and an office role (no caregiver account) are refused`, async () => {
      const s = await stickerFor(w.caregiverA1);
      const hash = channel === "nfc" ? s.lab.nfcHash : s.lab.qrHash;
      for (const who of [w.caregiverB1, w.managerA]) {
        const pre = await preview(who, hash);
        expect(pre).toMatchObject({ state: "unavailable", reason: "not_authorized", denied: true, message: DENIED, channel, autoClockIn: false }); noClientInfo(pre);
        const r = await punch(who, hash, "arrival");
        expect(r).toMatchObject({ outcome: "not_saved", denied: true, message: DENIED }); noClientInfo(r);
        expect(await exceptions(who.userId, "not_authorized")).toBe(1);
        expect(await audits(who.userId, "visit_label.denied")).toBe(1);
      }
      expect(await visitsFor(s.client)).toBe(0);
    });

    it(`${channel}: an unassigned caregiver, a suspended account and a caregiver on a compliance hold are refused with the same message and no visit`, async () => {
      const s = await stickerFor(w.caregiverA1);
      const hash = channel === "nfc" ? s.lab.nfcHash : s.lab.qrHash;
      await closeOpen(w.caregiverA3);
      // unassigned
      const pre = await preview(w.caregiverA3, hash);
      expect(pre).toMatchObject({ state: "ready", action: "none", denied: true, message: DENIED, autoClockIn: false }); noClientInfo(pre);
      expect(await punch(w.caregiverA3, hash, "arrival")).toMatchObject({ outcome: "not_saved", reason: "not_assigned", denied: true, message: DENIED });
      expect(await exceptions(w.caregiverA3.userId, "not_assigned")).toBeGreaterThanOrEqual(1);
      // suspended
      await db.admin.query("update ogevia.organization_memberships set status = 'suspended' where user_id = $1 and organization_id = $2", [w.caregiverA3.userId, w.orgA]);
      expect(await punch(w.caregiverA3, hash, "arrival")).toMatchObject({ outcome: "not_saved", denied: true, message: DENIED });
      await db.admin.query("update ogevia.organization_memberships set status = 'active' where user_id = $1 and organization_id = $2", [w.caregiverA3.userId, w.orgA]);
      // compliance hold on the assigned caregiver (a hold blocks starting a visit once the agency has switched readiness enforcement on, as every agency does when it goes live)
      await db.admin.query("insert into ogevia.organization_readiness_settings (organization_id, enforcement_active_from) values ($1, now() - interval '1 day') on conflict (organization_id) do update set enforcement_active_from = excluded.enforcement_active_from", [w.orgA]);
      await db.admin.query("update ogevia.caregiver_compliance_holds set released_at = now(), release_note = 'test' where caregiver_record_id in (select id from ogevia.caregiver_records where linked_user_id = $1) and released_at is null", [w.caregiverA1.userId]);
      const [rec] = (await db.admin.query("select id from ogevia.caregiver_records where linked_user_id = $1", [w.caregiverA1.userId])).rows;
      await db.admin.query("insert into ogevia.caregiver_compliance_holds (organization_id, caregiver_record_id, reasons, grace_closed) values ($1,$2,'[{\"requirement\":\"cpr\",\"code\":\"missing_after_deadline\",\"message\":\"CPR missing.\",\"dueDate\":null}]'::jsonb, true)", [w.orgA, rec.id]);
      try {
        const held = await punch(w.caregiverA1, hash, "arrival");
        expect(held, JSON.stringify(held)).toMatchObject({ outcome: "not_saved", reason: "start_refused", denied: true, message: DENIED }); expect(String(held.detail)).toMatch(/CPR|TB|compliance hold/i);
        expect(await exceptions(w.caregiverA1.userId, "start_refused")).toBeGreaterThanOrEqual(1);
        expect(await audits(w.caregiverA1.userId, "visit_punch.denied")).toBeGreaterThanOrEqual(1);
        expect(await visitsFor(s.client)).toBe(0);
      } finally {
      await db.admin.query("update ogevia.caregiver_compliance_holds set released_at = now(), release_note = 'test' where caregiver_record_id = $1 and released_at is null", [rec.id]);
      await db.admin.query("update ogevia.organization_readiness_settings set enforcement_active_from = null where organization_id = $1", [w.orgA]);
      }
    });
  }

  it("an authorization that is exhausted or expired is NOT reported as an access problem: the caregiver gets the real reason", async () => {
    const f = await freshClient(db, w, w.caregiverA2, 600, w.orgA, { before: 60, after: -5 });
    const loc = await addHome(f.client); const [lab] = await register(); await assign(lab!.code, loc);
    await closeOpen(w.caregiverA2); await createHelperShift(db, w.orgA, w.caregiverA2.userId, f.client, f.service);
    const r = await punch(w.caregiverA2, lab!.nfcHash, "arrival");
    expect(r).toMatchObject({ outcome: "not_saved", reason: "start_refused" }); expect(r.denied ?? false).toBe(false); expect(r.message).toMatch(/authorization/i);
  });
});

describe("0127 a turned-off or replaced label stops BOTH links; the grants are narrow; rollback", () => {
  it("turning a label off revokes its QR link (and the NFC link); both tokens read as 'turned off'", async () => {
    const s = await stickerFor(w.caregiverA1);
    const [row] = (await db.admin.query("select id from ogevia.home_labels where label_code = $1", [s.lab.code])).rows;
    await call(w.ownerA, "select ogevia_api.deactivate_home_label($1,$2,$3)", [w.orgA, row.id, "Test reason"]);
    expect((await db.admin.query("select sealed_token from ogevia.home_label_qr_links where label_id = $1", [row.id])).rows[0].sealed_token).toBeNull();
    expect((await call(w.ownerA, "select ogevia_api.get_home_label_qr_link($1,$2) as t", [w.orgA, row.id]))[0].t).toBeNull();
    for (const h of [s.lab.nfcHash, s.lab.qrHash]) expect(await preview(w.caregiverA1, h)).toMatchObject({ state: "unavailable", reason: "label_unavailable" });
    expect(await visitsFor(s.client)).toBe(0);
  });

  it("the application role can call the public functions but not the internal cores or the helper; no PUBLIC execute; definer with a pinned search_path", async () => {
    const can = async (fn: string) => (await db.admin.query("select has_function_privilege('ogevia_app', $1, 'execute') a, has_function_privilege('public', $1, 'execute') p", [fn])).rows[0];
    for (const fn of ["ogevia_api.preview_home_label(text)", "ogevia_api.record_punch(text,uuid,text,uuid,uuid,numeric,numeric,integer,uuid,boolean)", "ogevia_api.get_home_label_qr_link(uuid,uuid)"]) expect(await can(fn)).toEqual({ a: true, p: false });
    for (const fn of ["ogevia_api.preview_home_label_core(text)", "ogevia_api.record_punch_core(text,uuid,text,uuid,uuid,numeric,numeric,integer,uuid,boolean)", "ogevia.label_channel(text)"]) expect(await can(fn)).toEqual({ a: false, p: false });
    const defs = (await db.admin.query("select p.proname, p.prosecdef, p.proconfig::text cfg from pg_proc p where p.pronamespace in ('ogevia_api'::regnamespace, 'ogevia'::regnamespace) and p.proname in ('preview_home_label','record_punch','get_home_label_qr_link','label_channel','hl_revoke_qr')")).rows;
    expect(defs).toHaveLength(5); for (const d of defs) { expect(d.prosecdef, d.proname).toBe(true); expect(d.cfg, d.proname).toMatch(/search_path=ogevia, pg_temp/); }
  });

  it("rollback restores the 0126 functions and the 0124 register function, drops the QR links and the channel column; punches stay", async () => {
    const before = (await db.admin.query("select count(*)::int n from ogevia.visit_punches")).rows[0].n;
    await run(DOWN);
    expect((await db.admin.query("select to_regclass('ogevia.home_label_qr_links') a, to_regprocedure('ogevia_api.preview_home_label_core(text)') b, to_regprocedure('ogevia_api.get_home_label_qr_link(uuid,uuid)') c")).rows[0]).toEqual({ a: null, b: null, c: null });
    expect((await db.admin.query("select count(*)::int n from information_schema.columns where table_schema = 'ogevia' and table_name = 'visit_punches' and column_name = 'channel'")).rows[0].n).toBe(0);
    expect((await db.admin.query("select count(*)::int n from ogevia.visit_punches")).rows[0].n).toBe(before);
    // the NFC-era behaviour is back: the 0126 preview answers directly (no channel fields)
    const s = await (async () => { const f = await freshClient(db, w, w.caregiverA2, 600); const loc = await addHome(f.client); const nfc = randomBytes(32).toString("hex"); const code = newCode();
      await call(w.ownerA, "select ogevia_api.register_home_labels($1,$2::jsonb)", [w.orgA, JSON.stringify([{ code, hash: sha(nfc), sealed: "s" }])]); await assign(code, loc); await closeOpen(w.caregiverA2); await createHelperShift(db, w.orgA, w.caregiverA2.userId, f.client, f.service); return { nfc }; })();
    const pre = await preview(w.caregiverA2, sha(s.nfc)); expect(pre).toMatchObject({ state: "ready", action: "arrival" }); expect(pre.channel).toBeUndefined();
    await run(P("0127_nfc_qr_channels.sql"));     // and it applies again
    expect((await db.admin.query("select to_regclass('ogevia.home_label_qr_links') a")).rows[0].a).not.toBeNull();
  });
});
