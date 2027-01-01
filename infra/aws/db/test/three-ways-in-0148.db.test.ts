// 0148 (PENDING): NFC, QR and MANUAL sign-in are three ways into ONE visit workflow. SYNTHETIC data only. Applies every pending migration, then runs the method-switching matrix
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
  w = await seedWorld(db, 1480);
  await approveForService(db, w, w.caregiverA1, w.serviceA);
  await approveForService(db, w, w.caregiverA2, w.serviceA);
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

describe("0148 start with one way, end with another: same visit, no duplicates", () => {
  const cases: [string, Ch, Ch][] = [["NFC then QR", "nfc", "qr"], ["QR then manual", "qr", "manual"], ["manual then QR", "manual", "qr"], ["NFC then manual", "nfc", "manual"], ["QR then NFC", "qr", "nfc"], ["manual then NFC", "manual", "nfc"]];
  for (const [name, a, b] of cases) {
    it(name, async () => {
      const x = await world(); const arr = await go(w.caregiverA1, { ch: a, label: x.nfc, card: x.card, intent: "arrival", shift: a === "manual" ? x.shift : null });
      expect(arr, JSON.stringify(arr)).toMatchObject({ outcome: "saved", locationResult: "within_range" });
      await ageVisit(db, arr.visitId, 10);
      // a repeat from any way is a refusal, not a second visit
      expect(await go(w.caregiverA1, { ch: b, label: x.nfc, card: x.card, intent: "arrival", shift: b === "manual" ? x.shift : null })).toMatchObject({ outcome: "not_saved", reason: "already_clocked_in" });
      const dep = await go(w.caregiverA1, { ch: b, label: x.nfc, card: x.card, intent: "departure", visit: b === "manual" ? arr.visitId : null });
      expect(dep, JSON.stringify(dep)).toMatchObject({ outcome: "saved", visitId: arr.visitId });
      const v = await visitsOf(x.client);
      expect(v).toHaveLength(1); expect(v[0].time_out).not.toBeNull(); expect(v[0].scheduled_shift_id).toBe(x.shift);
      const p = await punchRows(x.client);
      expect(p.filter((r) => r.outcome === "saved").map((r) => [r.intent, r.channel])).toEqual([["arrival", a], ["departure", b]]);
    });
  }
  it("a retry with the same key from another way replays the first answer and writes nothing new", async () => {
    const x = await world(); const key = randomUUID();
    const first = await go(w.caregiverA1, { ch: "nfc", label: x.nfc, intent: "arrival", key });
    const again = await go(w.caregiverA1, { ch: "qr", card: x.card, intent: "arrival", key });
    expect(again).toMatchObject({ outcome: "saved", visitId: first.visitId, replayed: true });
    expect(await visitsOf(x.client)).toHaveLength(1);
  });
  it("the client QR preview is read-only and the QR page start and end go through the same workflow (and keep working)", async () => {
    const x = await world(); const before = await punchRows(x.client);
    const pre = (await call(w.caregiverA1, "select ogevia_api.client_qr_checkin($1) as r", [x.card]))[0].r;
    expect(pre).toMatchObject({ state: "scheduled" }); expect(await punchRows(x.client)).toEqual(before); expect(await visitsOf(x.client)).toHaveLength(0);
    const start = (await call(w.caregiverA1, "select ogevia_api.client_qr_checkin($1,$2,$3,null,34.0522,-118.2437,20) as r", [x.card, x.shift, randomUUID()]))[0].r;
    expect(start).toMatchObject({ state: "active" });
    await ageVisit(db, start.visitId, 10);
    expect((await call(w.caregiverA1, "select ogevia_api.client_qr_checkin($1) as r", [x.card]))[0].r).toMatchObject({ state: "active", visitId: start.visitId });
    const end = (await call(w.caregiverA1, "select ogevia_api.client_qr_checkin($1,null,$2,$3,34.0522,-118.2437,20,true) as r", [x.card, randomUUID(), start.visitId]))[0].r;
    expect(end).toMatchObject({ state: "confirmation", visitId: start.visitId });
    expect((await punchRows(x.client)).every((r) => r.channel === "qr")).toBe(true);
  });
});

describe("0148 the same safeguards for every way", () => {
  for (const ch of ["nfc", "qr", "manual"] as Ch[]) {
    it(`${ch}: unavailable GPS does not block service; it is saved as "unavailable" with a location exception`, async () => {
      const x = await world(); const r = await go(w.caregiverA1, { ch, label: x.nfc, card: x.card, intent: "arrival", shift: ch === "manual" ? x.shift : null, at: null });
      expect(r).toMatchObject({ outcome: "saved", locationResult: "unavailable" });
      expect(await exceptions(x.client, "location_issue")).toBe(1);
    });
    it(`${ch}: a punch far from home is saved, flagged, and never counted as on-site`, async () => {
      const x = await world(); const r = await go(w.caregiverA1, { ch, label: x.nfc, card: x.card, intent: "arrival", shift: ch === "manual" ? x.shift : null, at: FARAWAY });
      expect(r).toMatchObject({ outcome: "saved", locationResult: "outside_range" }); expect(await exceptions(x.client, "location_issue")).toBe(1);
    });
    it(`${ch}: an unassigned caregiver gets the uniform refusal and nothing is created`, async () => {
      const x = await world(); const before = await visitsOf(x.client);
      const r = await go(w.caregiverA2, { ch, label: x.nfc, card: x.card, intent: "arrival", shift: ch === "manual" ? x.shift : null });
      expect(r.outcome).toBe("not_saved"); expect(JSON.stringify(r)).not.toContain(x.client);
      expect(await visitsOf(x.client)).toEqual(before);
    });
    it(`${ch}: a caregiver of another agency cannot use it`, async () => {
      const x = await world();
      if (ch === "manual") await expectPgError(go(w.caregiverB1, { ch, intent: "arrival", shift: x.shift, org: w.orgA }), "OGN04");
      else expect((await go(w.caregiverB1, { ch, label: x.nfc, card: x.card, intent: "arrival" })).outcome).toBe("not_saved");
      expect(await visitsOf(x.client)).toHaveLength(0);
    });
    it(`${ch}: no signed-in person, no punch (an expired or missing session is refused)`, async () => {
      const x = await world(); const hash = ch === "nfc" ? x.nfc : ch === "qr" ? x.card : null;
      await expect(db.admin.query("select ogevia_api.record_punch($1,$2,'arrival',$3,null,34.0522,-118.2437,20,$4,false,$5)", [hash, ch === "manual" ? w.orgA : null, x.shift, randomUUID(), ch])).rejects.toBeTruthy();
      expect(await visitsOf(x.client)).toHaveLength(0);
    });
  }
  it("a scan alone never starts or ends a visit: every preview leaves visits and punches unchanged", async () => {
    const x = await world(); const before = [await visitsOf(x.client), await punchRows(x.client)];
    await call(w.caregiverA1, "select ogevia_api.preview_home_label($1)", [x.nfc]); await call(w.caregiverA1, "select ogevia_api.preview_home_label($1)", [x.card]); await call(w.caregiverA1, "select ogevia_api.client_qr_checkin($1)", [x.card]);
    expect([await visitsOf(x.client), await punchRows(x.client)]).toEqual(before);
  });
  it("an unknown or revoked QR card gets the same refusal as any other", async () => {
    const x = await world(); const bogus = sha(cardToken());
    expect((await go(w.caregiverA1, { ch: "qr", card: bogus, intent: "arrival" })).outcome).toBe("not_saved");
    await call(w.ownerA, "select ogevia_api.manage_client_qr($1,$2,'revoke',null,null)", [w.orgA, x.client]);
    expect((await go(w.caregiverA1, { ch: "qr", card: x.card, intent: "arrival" })).outcome).toBe("not_saved");
    expect((await call(w.caregiverA1, "select ogevia_api.client_qr_checkin($1) as r", [x.card]))[0].r).toEqual({ state: "unavailable" });
  });
});

describe("0148 authorised community care", () => {
  it("starting and ending at a community place with no fixed place configured is NOT flagged, from QR, NFC or manual, and no return to the home sticker is needed", async () => {
    for (const [a, b] of [["qr", "manual"], ["manual", "qr"], ["nfc", "nfc"]] as [Ch, Ch][]) {
      await beforeEachReset();
      const x = await world(); await setExpected(x.shift, "community", "community");
      const arr = await go(w.caregiverA1, { ch: a, label: x.nfc, card: x.card, intent: "arrival", shift: a === "manual" ? x.shift : null, at: FARAWAY });
      expect(arr, JSON.stringify(arr)).toMatchObject({ outcome: "saved" });
      await ageVisit(db, arr.visitId, 10);
      expect(await go(w.caregiverA1, { ch: b, label: x.nfc, card: x.card, intent: "departure", visit: b === "manual" ? arr.visitId : null, at: FARAWAY })).toMatchObject({ outcome: "saved" });
      expect(await exceptions(x.client, "location_issue")).toBe(0);
      expect((await punchRows(x.client)).every((r) => r.expected_kind === "community")).toBe(true);
      expect((await visitsOf(x.client))[0].time_out).not.toBeNull();   // no home-sticker return, no off-site direct-signature detour
    }
  });
  it("an approved community place IS checked: far away is flagged, at the place is not", async () => {
    const x = await world(); await setExpected(x.shift, "community", "community"); await addCommunityPlace(x.client, 34.1, -118.3);
    const arr = await go(w.caregiverA1, { ch: "qr", card: x.card, intent: "arrival", at: { lat: 34.1, lng: -118.3 } });
    expect(arr).toMatchObject({ outcome: "saved", locationResult: "within_range" }); expect(await exceptions(x.client, "location_issue")).toBe(0);
    await ageVisit(db, arr.visitId, 10);
    expect(await go(w.caregiverA1, { ch: "manual", intent: "departure", visit: arr.visitId, at: FARAWAY })).toMatchObject({ outcome: "saved", locationResult: "outside_range" });
    expect(await exceptions(x.client, "location_issue")).toBe(1);
  });
  it("a home-expected shift started manually, and a community shift started from the home sticker, both work (the method never decides eligibility)", async () => {
    const h = await world(); expect(await go(w.caregiverA1, { ch: "manual", intent: "arrival", shift: h.shift })).toMatchObject({ outcome: "saved" });
    await beforeEachReset();
    const c = await world(); await setExpected(c.shift, "community", "community");
    expect(await go(w.caregiverA1, { ch: "nfc", label: c.nfc, intent: "arrival", at: FARAWAY })).toMatchObject({ outcome: "saved" });
  });
});

describe("0148 rollback", () => {
  it("refuses while punches carry a channel, then restores the earlier behaviour (a method decides eligibility again) and re-applies cleanly", async () => {
    await expectPgError(runSql(readFileSync(DOWN, "utf8")), "OGC09");
    const c = await db.admin.connect(); try { await c.query("set session_replication_role = replica"); await c.query("update ogevia.visit_punches set channel = null"); await c.query("reset session_replication_role"); } finally { c.release(); }
    await runSql(readFileSync(DOWN, "utf8"));
    expect((await db.admin.query("select (select count(*) from information_schema.columns where table_schema='ogevia' and table_name='visit_punches' and column_name='channel')::int c, to_regprocedure('ogevia_api.record_punch(text,uuid,text,uuid,uuid,numeric,numeric,integer,uuid,boolean)') is not null p")).rows[0]).toEqual({ c: 0, p: true });
    const h = await world();
    expect(await punchOld(w.caregiverA1, { intent: "arrival", org: w.orgA, shift: h.shift })).toMatchObject({ outcome: "not_saved", reason: "wrong_clock_in_method" });
    await runSql(readFileSync(new URL("0148_three_ways_in.sql", PENDING), "utf8"));
    await beforeEachReset();
    const h2 = await world(); expect(await go(w.caregiverA1, { ch: "manual", intent: "arrival", shift: h2.shift })).toMatchObject({ outcome: "saved" });
  });
});
