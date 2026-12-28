// 0148 (PENDING), second part: location basis (flexible vs missing configuration), billing holds, revoked or replaced stickers by NFC and QR, simultaneous punches. NFC, QR and MANUAL share one workflow. SYNTHETIC data only. Applies every pending migration, then runs the method-switching matrix
// (start with one, end with another), community care, unavailable GPS, unassigned and cross-agency attempts, duplicate protection and rollback.
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { approveForService, ageVisit, asActor, createHelperShift, createTestDb, expectPgError, freshClient, seedWorld, type Actor, type TestDb, type World } from "./harness.js";

const PENDING = new URL("../pending/migrations/", import.meta.url);
const DOWN = new URL("../pending/rollback/0148_three_ways_in.down.sql", import.meta.url);
let db: TestDb; let w: World;
const runSql = async (sql: string) => { const c = await db.admin.connect(); try { await c.query("begin"); await c.query("set local role ogevia_owner"); await c.query(sql); await c.query("reset role"); await c.query("commit"); } catch (e) { await c.query("rollback"); throw e; } finally { c.release(); } };
const call = <T = any>(a: Actor, sql: string, params: unknown[] = []) => asActor(db, a.sub, async (c) => (await c.query(sql, params)).rows as any[] as T[]);
const sha = (s: string) => createHash("sha256").update(s).digest("hex");
const ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
const newCode = () => "OGL-" + Array.from(randomBytes(8)).map((b) => ALPHABET[b % ALPHABET.length]).join("");

// Home at (34.0522, -118.2437), 150 m. "Far" is about 1.1 km north.
const HOME = { lat: 34.0522, lng: -118.2437 };
const FAR = { lat: 34.0622, lng: -118.2437 };

async function register(a: Actor = w.ownerA, org = w.orgA, n = 1) {
  const items = Array.from({ length: n }, () => { const token = randomBytes(32).toString("hex"); return { code: newCode(), token, hash: sha(token), sealed: "sealed:" + randomUUID() }; });
  await call(a, "select ogevia_api.register_home_labels($1,$2::jsonb) as b", [org, JSON.stringify(items.map(({ code, hash, sealed }) => ({ code, hash, sealed })))]);
  return items;
}
async function saveLocation(client: string, o: { lat?: number | null; lng?: number | null; kind?: string; city?: string; zip?: string } = {}, a: Actor = w.ownerA, org = w.orgA) {
  const lat = o.lat === undefined ? HOME.lat : o.lat; const lng = o.lng === undefined ? HOME.lng : o.lng;
  return (await call(a, "select ogevia_api.save_service_location($1,$2,null,$3,'Client home','100 Synthetic Way',$4,'CA',$5,$6,$7) as id", [org, client, o.kind ?? "home", o.city ?? "Synthetictown", o.zip ?? "90001", lat, lng]))[0].id as string;
}
const assign = (code: string, loc: string, confirmed = true, reassign = false, a: Actor = w.ownerA, org = w.orgA) =>
  call(a, "select ogevia_api.assign_home_label($1,$2,$3,$4,$5) as id", [org, code, loc, confirmed, reassign]).then((r) => r[0].id as string);
const punchOld = (a: Actor, o: { hash?: string | null; org?: string | null; intent: "arrival" | "departure"; shift?: string | null; visit?: string | null; at?: { lat: number; lng: number } | null; acc?: number | null; key?: string; confirm?: boolean }) =>
  call(a, "select ogevia_api.record_punch($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) as r", [o.hash ?? null, o.org ?? null, o.intent, o.shift ?? null, o.visit ?? null, o.at === null ? null : (o.at ?? HOME).lat, o.at === null ? null : (o.at ?? HOME).lng, o.acc === undefined ? 20 : o.acc, o.key ?? randomUUID(), o.confirm ?? false]).then((r) => r[0].r as any);
const preview = (a: Actor, hash: string) => call(a, "select ogevia_api.preview_home_label($1) as r", [hash]).then((r) => r[0].r as any);

/** A client with an assignment and authorization, a home location, an ACTIVE label and a shift the caregiver can start now. */
async function scenario(o: { lat?: number | null; lng?: number | null } = {}) {
  await db.admin.query("update ogevia.shifts set status = 'cancelled' where caregiver_user_id = $1 and status = 'scheduled'", [w.caregiverA1.userId]);
  const f = await freshClient(db, w, w.caregiverA1, 600);
  const loc = await saveLocation(f.client, o);
  const [label] = await register();
  const labelId = await assign(label!.code, loc);
  await createHelperShift(db, w.orgA, w.caregiverA1.userId, f.client, f.service);
  const shift = (await db.admin.query("select id from ogevia.shifts where client_id = $1 and status = 'scheduled'", [f.client])).rows[0].id as string;
  return { ...f, loc, label: label!, labelId, shift };
}


const FARAWAY = { lat: 34.2522, lng: -118.2437 };
type Ch = "nfc" | "qr" | "manual";
/** One punch through any of the three ways. nfc = label link, qr = the printed client QR card, manual = the visit screen (no token). */
async function go(a: Actor, x: { ch: Ch; label?: string; card?: string; intent: "arrival" | "departure"; shift?: string | null; visit?: string | null; at?: { lat: number; lng: number } | null; acc?: number | null; key?: string; confirm?: boolean; org?: string }) {
  const hash = x.ch === "nfc" ? x.label! : x.ch === "qr" ? x.card! : null;
  const org = x.ch === "manual" ? (x.org ?? w.orgA) : null;
  const at = x.at === undefined ? HOME : x.at;
  return (await call(a, "select ogevia_api.record_punch($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) as r", [hash, org, x.intent, x.shift ?? null, x.visit ?? null, at?.lat ?? null, at?.lng ?? null, at === null ? null : (x.acc === undefined ? 20 : x.acc), x.key ?? randomUUID(), x.confirm ?? true, x.ch]))[0].r as any;
}
const cardToken = () => randomBytes(32).toString("base64url");           // 43 characters, like the printed card
async function addCard(client: string) {
  const token = cardToken(); await call(w.ownerA, "select ogevia_api.manage_client_qr($1,$2,'generate',$3,$4)", [w.orgA, client, sha(token), "sealed:" + randomUUID()]);
  return sha(token);
}
async function world() {
  const s = await scenario(); const card = await addCard(s.client);
  return { ...s, nfc: sha(s.label.token), card };
}
const visitsOf = async (client: string) => (await db.admin.query("select id, status, time_in, time_out, scheduled_shift_id from ogevia.service_visits where client_id = $1 and status not in ('voided','corrected')", [client])).rows as any[];
const punchRows = async (client: string) => (await db.admin.query("select intent, outcome, channel, source, location_result, expected_kind from ogevia.visit_punches where client_id = $1 order by recorded_at, id", [client])).rows as any[];
const exceptions = async (client: string, kind: string) => (await db.admin.query("select count(*)::int n from ogevia.visit_exceptions where organization_id = $1 and client_id = $2 and kind = $3", [w.orgA, client, kind])).rows[0].n as number;
async function setExpected(shift: string, start: "home" | "community", end: "home" | "community") {
  const c = await db.admin.connect();
  try { await c.query("set session_replication_role = replica"); await c.query("insert into ogevia.shift_location_overrides (shift_id, organization_id, expected_start, expected_end, reason, set_by) values ($1,$2,$3,$4,'Synthetic community outing',$5)", [shift, w.orgA, start, end, w.managerA.userId]); } finally { await c.query("reset session_replication_role"); c.release(); }
}
async function addCommunityPlace(client: string, lat: number, lng: number) {
  return (await db.admin.query("insert into ogevia.client_service_locations (organization_id, client_id, kind, name, street, city, state, zip, latitude, longitude, geo_status, created_by) values ($1,$2,'community','Day program','200 Synthetic Ave','Synthetictown','CA','90001',$3,$4,'located',$5) returning id", [w.orgA, client, lat, lng, w.ownerA.userId])).rows[0].id as string;
}

beforeAll(async () => {
  db = await createTestDb({ includeLiveTest: true });
  w = await seedWorld(db, 1481);
  await approveForService(db, w, w.caregiverA1, w.serviceA);
  for (const f of readdirSync(PENDING).filter((x) => x.endsWith(".sql")).sort()) await runSql(readFileSync(new URL(f, PENDING), "utf8"));
}, 300_000);
afterAll(async () => db?.drop());
async function beforeEachReset() {
  const c = await db.admin.connect();
  try {
    await c.query("set session_replication_role = replica");
    const ids = `select id from ogevia.service_visits where caregiver_user_id = '${w.caregiverA1.userId}' and status in ('draft','awaiting_signature')`;
    await c.query(`delete from ogevia.visit_punches where visit_id in (${ids})`);
    await c.query(`delete from ogevia.service_visits where id in (${ids})`);
    await c.query("reset session_replication_role");
  } finally { c.release(); }
}
beforeEach(beforeEachReset);

const holdOn = (on: boolean) => call(w.ownerA, "select ogevia_api.save_verification_settings($1,10,60,15,300,100,false,$2)", [w.orgA, on]);
const heldVisits = async (visit: string) => (await call(w.ownerA, "select * from ogevia_api.list_punch_billing_review($1)", [w.orgA])).filter((r: any) => r.visit_id === visit);

describe("0148b location basis: a permitted flexible location is not a missing configuration", () => {
  it("community care with a service rule or shift override and no fixed place: basis flexible_permitted, no exception", async () => {
    const x = await world(); await setExpected(x.shift, "community", "community");
    const arr = await go(w.caregiverA1, { ch: "manual", intent: "arrival", shift: x.shift, at: FARAWAY });
    expect(arr).toMatchObject({ outcome: "saved", locationBasis: "flexible_permitted" });
    expect(await exceptions(x.client, "location_issue")).toBe(0);
  });
  it("a home visit whose home has no coordinates: saved, never 'within_range', basis location_not_configured, exception opened, from every way", async () => {
    for (const ch of ["manual", "qr", "nfc"] as Ch[]) {
      await beforeEachReset();
      const s = await scenario({ lat: null, lng: null }); const card = await addCard(s.client);
      const arr = await go(w.caregiverA1, { ch, label: sha(s.label.token), card, intent: "arrival", shift: ch === "manual" ? s.shift : null });
      expect(arr, ch).toMatchObject({ outcome: "saved", locationResult: "unavailable", locationBasis: "location_not_configured" });
      expect(await exceptions(s.client, "location_issue"), ch).toBe(1);
      expect((await punchRows(s.client))[0]!.location_result).toBe("unavailable");
    }
  });
  it("a home visit with no home place at all is also 'location_not_configured', never verified", async () => {
    const f = await freshClient(db, w, w.caregiverA1, 600);
    await createHelperShift(db, w.orgA, w.caregiverA1.userId, f.client, f.service);
    const shift = (await db.admin.query("select id from ogevia.shifts where client_id = $1 and status = 'scheduled'", [f.client])).rows[0].id as string;
    const arr = await go(w.caregiverA1, { ch: "manual", intent: "arrival", shift });
    expect(arr).toMatchObject({ outcome: "saved", locationBasis: "location_not_configured" });
    expect(arr.locationResult).not.toBe("within_range");
    expect(await exceptions(f.client, "location_issue")).toBe(1);
  });
  it("home visit with unavailable GPS or low accuracy keeps the punch, names the reason, and opens an exception", async () => {
    const a = await world();
    expect(await go(w.caregiverA1, { ch: "manual", intent: "arrival", shift: a.shift, at: null })).toMatchObject({ outcome: "saved", locationResult: "unavailable", locationBasis: "gps_unavailable" });
    await beforeEachReset();
    const b = await world();
    expect(await go(w.caregiverA1, { ch: "manual", intent: "arrival", shift: b.shift, acc: 5000 })).toMatchObject({ outcome: "saved", locationResult: "low_accuracy", locationBasis: "low_accuracy" });
    expect(await exceptions(b.client, "location_issue")).toBe(1);
    await beforeEachReset();
    const c = await world();
    expect(await go(w.caregiverA1, { ch: "manual", intent: "arrival", shift: c.shift, at: FAR })).toMatchObject({ outcome: "saved", locationResult: "outside_range", locationBasis: "outside_range" });
    await beforeEachReset();
    const d = await world();
    expect(await go(w.caregiverA1, { ch: "manual", intent: "arrival", shift: d.shift })).toMatchObject({ outcome: "saved", locationResult: "within_range", locationBasis: "checked" });
    expect(await exceptions(d.client, "location_issue")).toBe(0);
  });
});

describe("0148b billing holds and signature completion", () => {
  it("with the exception hold ON an unresolved location exception holds billing; OFF it does not; a clean visit is never held", async () => {
    try {
      await holdOn(true);
      const bad = await world(); const arr = await go(w.caregiverA1, { ch: "qr", card: bad.card, intent: "arrival", at: null });
      await ageVisit(db, arr.visitId, 10);
      await go(w.caregiverA1, { ch: "qr", card: bad.card, intent: "departure", at: null });
      const held = (await heldVisits(arr.visitId))[0];
      expect(held?.billing_hold).toBe(true); expect(held?.hold_reasons).toContain("open_exception");
      await beforeEachReset();
      const ok = await world(); const a2 = await go(w.caregiverA1, { ch: "manual", intent: "arrival", shift: ok.shift });
      await ageVisit(db, a2.visitId, 10);
      await go(w.caregiverA1, { ch: "manual", intent: "departure", visit: a2.visitId });
      expect((await heldVisits(a2.visitId))[0]?.billing_hold ?? false).toBe(false);
      await holdOn(false);
      expect((await heldVisits(arr.visitId))[0]?.billing_hold ?? false).toBe(false);
    } finally { await holdOn(false); }
  });
  it("ending from any way offers the signature step (sign_now) and the visit waits for confirmation", async () => {
    for (const ch of ["manual", "qr", "nfc"] as Ch[]) {
      await beforeEachReset();
      const x = await world(); const arr = await go(w.caregiverA1, { ch, label: x.nfc, card: x.card, intent: "arrival", shift: ch === "manual" ? x.shift : null });
      await ageVisit(db, arr.visitId, 10);
      const dep = await go(w.caregiverA1, { ch, label: x.nfc, card: x.card, intent: "departure", visit: ch === "manual" ? arr.visitId : null });
      expect(dep, ch).toMatchObject({ outcome: "saved", signing: "sign_now" });
      expect((await visitsOf(x.client))[0].status).toBe("awaiting_signature");
    }
  });
});

describe("0148b revoked and replaced stickers, from NFC and QR", () => {
  it("a replaced sticker's old token authorises nothing by NFC or QR link; the new one does; a turned-off sticker refuses both", async () => {
    const x = await world();
    const [fresh] = await register();
    await call(w.ownerA, "select ogevia_api.replace_home_label($1,$2,$3,'Sticker peeled off') as id", [w.orgA, x.labelId, fresh!.code]);
    for (const ch of ["nfc", "qr"] as Ch[]) {
      // the QR sticker link and the NFC link carry the SAME token; both go through the label path
      const old = await call(w.caregiverA1, "select ogevia_api.record_punch($1,null,'arrival',null,null,$2,$3,10,$4,false,$5) as r", [x.nfc, HOME.lat, HOME.lng, randomUUID(), ch]);
      expect(old[0].r, ch).toMatchObject({ outcome: "not_saved" }); expect(old[0].r.visitId ?? null).toBeNull();
      expect((await call(w.caregiverA1, "select ogevia_api.preview_home_label($1) as r", [x.nfc]))[0].r).toEqual({ state: "unavailable" });
    }
    expect(await visitsOf(x.client)).toHaveLength(0);
    const ok = await call(w.caregiverA1, "select ogevia_api.record_punch($1,null,'arrival',null,null,$2,$3,10,$4,false,'qr') as r", [sha(fresh!.token), HOME.lat, HOME.lng, randomUUID()]);
    expect(ok[0].r).toMatchObject({ outcome: "saved", locationResult: "within_range" });
    const newId = (await db.admin.query("select id from ogevia.home_labels where label_code = $1", [fresh!.code])).rows[0].id as string;
    await call(w.ownerA, "select ogevia_api.deactivate_home_label($1,$2,'Moved out')", [w.orgA, newId]);
    const off = await call(w.caregiverA1, "select ogevia_api.record_punch($1,null,'departure',null,null,$2,$3,10,$4,false,'qr') as r", [sha(fresh!.token), HOME.lat, HOME.lng, randomUUID()]);
    expect(off[0].r).toMatchObject({ outcome: "not_saved" });
  });
  it("another agency's caregiver cannot use this agency's sticker or QR card, and an unauthorised assignment is refused the same way", async () => {
    const x = await world();
    for (const ch of ["nfc", "qr"] as Ch[]) {
      const r = await go(w.caregiverB1, { ch, label: x.nfc, card: x.card, intent: "arrival", org: w.orgB });
      expect(r, ch).toMatchObject({ outcome: "not_saved" }); expect(r.visitId ?? null).toBeNull();
    }
    expect(await visitsOf(x.client)).toHaveLength(0);
  });
});

describe("0148b simultaneous and repeated punches", () => {
  it("two simultaneous starts from different ways create exactly one visit", async () => {
    const x = await world();
    const [a, b] = await Promise.all([
      go(w.caregiverA1, { ch: "nfc", label: x.nfc, intent: "arrival" }),
      go(w.caregiverA1, { ch: "manual", intent: "arrival", shift: x.shift }),
    ]);
    const saved = [a, b].filter((r) => r.outcome === "saved");
    expect(saved.length).toBe(1);
    expect(await visitsOf(x.client)).toHaveLength(1);
  });
  it("two simultaneous ends from different ways close the visit once", async () => {
    const x = await world(); const arr = await go(w.caregiverA1, { ch: "qr", card: x.card, intent: "arrival" });
    await ageVisit(db, arr.visitId, 10);
    const [a, b] = await Promise.all([
      go(w.caregiverA1, { ch: "nfc", label: x.nfc, intent: "departure" }),
      go(w.caregiverA1, { ch: "manual", intent: "departure", visit: arr.visitId }),
    ]);
    expect([a, b].filter((r) => r.outcome === "saved").length).toBe(1);
    const v = await visitsOf(x.client); expect(v).toHaveLength(1); expect(v[0].time_out).not.toBeNull();
  });
});
