// 0146 same-day arrival predicate at FIXED instants. SYNTHETIC data only.
// ogevia.shift_same_day_arrival_ok(shift, instant) takes the instant as a parameter, so these cases do not depend on the real clock: they hold at any time of day,
// on any date the CI starts. Expected values come from the rule in migration 0146 ("the agency-local calendar date of the arrival equals the agency-local calendar
// date of the shift's start, and it is the only open shift for that client, service and caregiver that day"), worked out by hand from the zone rules, not from running it.
// Covers: local midnight on both sides, month end, year end, leap day, UTC date different from local date, spring-forward and fall-back days (23 and 25 hours),
// and four other time zones (including a half-hour offset and a UTC+13 zone). Ambiguity, cancelled shifts and a shift on another day are checked at a fixed instant too.
import { readdirSync, readFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createTestDb, freshClient, seedWorld, type TestDb, type World } from "./harness.js";

const PENDING = new URL("../pending/migrations/", import.meta.url);
let db: TestDb; let w: World;
const runSql = async (sql: string) => { const c = await db.admin.connect(); try { await c.query("begin"); await c.query("set local role ogevia_owner"); await c.query(sql); await c.query("reset role"); await c.query("commit"); } catch (e) { await c.query("rollback"); throw e; } finally { c.release(); } };

beforeAll(async () => {
  db = await createTestDb({ includeLiveTest: true });
  w = await seedWorld(db, 1461);
  for (const f of readdirSync(PENDING).filter((x) => x.endsWith(".sql")).sort()) await runSql(readFileSync(new URL(f, PENDING), "utf8"));
}, 300_000);
afterAll(async () => db?.drop());

const setZone = (tz: string) => db.admin.query("update ogevia.organizations set timezone = $2 where id = $1", [w.orgA, tz]);
async function newClient() { return freshClient(db, w, w.caregiverA1, 600, w.orgA, { before: 5, after: 100 }); }
async function shift(c: { client: string; service: string }, startsAt: string, endsAt: string, status = "scheduled") {
  const k = await db.admin.connect();
  try {
    await k.query("set session_replication_role = replica");
    return (await k.query("insert into ogevia.shifts (organization_id, client_id, service_id, caregiver_user_id, starts_at, ends_at, status) values ($1,$2,$3,$4,$5::timestamptz,$6::timestamptz,$7) returning id",
      [w.orgA, c.client, c.service, w.caregiverA1.userId, startsAt, endsAt, status])).rows[0].id as string;
  } finally { await k.query("reset session_replication_role"); k.release(); }
}
const ok = async (shiftId: string, at: string) => (await db.admin.query("select ogevia.shift_same_day_arrival_ok($1, $2::timestamptz) as r", [shiftId, at])).rows[0].r as boolean;

// [name, zone, shift start (UTC), shift end (UTC), [instant (UTC), expected]]
type Probe = [string, boolean];
const CASES: [string, string, string, string, Probe[]][] = [
  ["local midnight, both sides (Los Angeles, winter, 15 Jan 2027, shift 09:00 PST)", "America/Los_Angeles", "2027-01-15T17:00:00Z", "2027-01-15T18:00:00Z", [
    ["2027-01-15T08:00:00Z", true],   // 00:00:00 on the 15th
    ["2027-01-16T07:59:59Z", true],   // 23:59:59 on the 15th
    ["2027-01-15T07:59:59Z", false],  // 23:59:59 on the 14th
    ["2027-01-16T08:00:00Z", false],  // 00:00:00 on the 16th
  ]],
  ["month end and year end: 31 Dec 2026 23:30 PST is already 1 Jan in UTC but still the same local day", "America/Los_Angeles", "2026-12-31T17:00:00Z", "2026-12-31T18:00:00Z", [
    ["2027-01-01T07:30:00Z", true],   // 23:30 on 31 Dec
    ["2027-01-01T08:10:00Z", false],  // 00:10 on 1 Jan
    ["2026-12-31T08:00:00Z", true],   // 00:00 on 31 Dec
    ["2026-12-31T07:59:59Z", false],  // 23:59:59 on 30 Dec
  ]],
  ["leap day 29 Feb 2028", "America/Los_Angeles", "2028-02-29T17:00:00Z", "2028-02-29T18:00:00Z", [
    ["2028-02-29T08:00:00Z", true],
    ["2028-03-01T07:59:59Z", true],
    ["2028-03-01T08:00:00Z", false],
    ["2028-02-29T07:59:59Z", false],
  ]],
  ["spring-forward day, 14 Mar 2027 (23 hours: 00:00 PST = 08:00Z to 00:00 PDT = 07:00Z)", "America/Los_Angeles", "2027-03-14T16:00:00Z", "2027-03-14T17:00:00Z", [
    ["2027-03-14T08:00:00Z", true],
    ["2027-03-14T10:30:00Z", true],   // 03:30 PDT, after the skipped hour
    ["2027-03-15T06:59:59Z", true],   // 23:59:59 PDT
    ["2027-03-15T07:00:00Z", false],  // 00:00 on the 15th
    ["2027-03-14T07:59:59Z", false],  // 23:59:59 on the 13th
  ]],
  ["fall-back day, 7 Nov 2027 (25 hours: 00:00 PDT = 07:00Z to 00:00 PST = 08:00Z next day)", "America/Los_Angeles", "2027-11-07T17:00:00Z", "2027-11-07T18:00:00Z", [
    ["2027-11-07T07:00:00Z", true],
    ["2027-11-07T08:30:00Z", true],   // 01:30 PDT, first time
    ["2027-11-07T09:30:00Z", true],   // 01:30 PST, second time
    ["2027-11-08T07:59:59Z", true],   // 23:59:59 PST
    ["2027-11-08T08:00:00Z", false],  // 00:00 on the 8th
    ["2027-11-07T06:59:59Z", false],  // 23:59:59 PDT on the 6th
  ]],
  ["New York, summer (UTC-4): the UTC date and the local date differ for the first four hours", "America/New_York", "2027-06-15T13:00:00Z", "2027-06-15T14:00:00Z", [
    ["2027-06-15T04:00:00Z", true],   // 00:00 EDT (this instant is still the 14th in Los Angeles)
    ["2027-06-15T03:59:59Z", false],
    ["2027-06-16T03:59:59Z", true],
    ["2027-06-16T04:00:00Z", false],
  ]],
  ["Honolulu (UTC-10, no daylight saving)", "Pacific/Honolulu", "2027-06-15T19:00:00Z", "2027-06-15T20:00:00Z", [
    ["2027-06-15T10:00:00Z", true],
    ["2027-06-15T09:59:59Z", false],
    ["2027-06-16T09:59:59Z", true],
    ["2027-06-16T10:00:00Z", false],
  ]],
  ["Kolkata (UTC+5:30)", "Asia/Kolkata", "2027-06-15T03:30:00Z", "2027-06-15T04:30:00Z", [
    ["2027-06-14T18:30:00Z", true],
    ["2027-06-14T18:29:59Z", false],
    ["2027-06-15T18:29:59Z", true],
    ["2027-06-15T18:30:00Z", false],
  ]],
  ["Auckland, summer (UTC+13)", "Pacific/Auckland", "2027-01-14T20:00:00Z", "2027-01-14T21:00:00Z", [
    ["2027-01-14T11:00:00Z", true],
    ["2027-01-14T10:59:59Z", false],
    ["2027-01-15T10:59:59Z", true],
    ["2027-01-15T11:00:00Z", false],
  ]],
];

describe("0146 same-day predicate at fixed instants", () => {
  for (const [name, zone, startsAt, endsAt, probes] of CASES) {
    it(name, async () => {
      await setZone(zone);
      const c = await newClient(); const s = await shift(c, startsAt, endsAt);
      for (const [at, expected] of probes) expect(await ok(s, at), `${zone} ${at}`).toBe(expected);
    });
  }

  describe("ambiguity, cancelled and other-day shifts (Los Angeles, 15 Jan 2027; probe at noon PST = 20:00Z)", () => {
    const NOON = "2027-01-15T20:00:00Z";
    it("two open shifts for the same client, service and caregiver that local day: neither is matched", async () => {
      await setZone("America/Los_Angeles");
      const c = await newClient(); const a = await shift(c, "2027-01-15T17:00:00Z", "2027-01-15T18:00:00Z"); const b = await shift(c, "2027-01-15T22:00:00Z", "2027-01-15T23:00:00Z");
      expect(await ok(a, NOON)).toBe(false); expect(await ok(b, NOON)).toBe(false);
    });
    it("a second shift on ANOTHER local day does not make the first ambiguous (23:59 PST on the 15th is the same day; the next shift starts 00:00 on the 16th)", async () => {
      await setZone("America/Los_Angeles");
      const c = await newClient(); const a = await shift(c, "2027-01-15T17:00:00Z", "2027-01-15T18:00:00Z"); const b = await shift(c, "2027-01-16T08:00:00Z", "2027-01-16T09:00:00Z");
      expect(await ok(a, NOON)).toBe(true); expect(await ok(b, NOON)).toBe(false);
    });
    it("a cancelled shift is never matched and does not make another shift ambiguous", async () => {
      await setZone("America/Los_Angeles");
      const c = await newClient(); const a = await shift(c, "2027-01-15T17:00:00Z", "2027-01-15T18:00:00Z"); const x = await shift(c, "2027-01-15T22:00:00Z", "2027-01-15T23:00:00Z", "cancelled");
      expect(await ok(x, NOON)).toBe(false); expect(await ok(a, NOON)).toBe(true);
    });
    it("the match is by the local date the shift STARTS: a shift starting 22:00 PST on the 15th is not matched from 01:00 PST on the 16th", async () => {
      await setZone("America/Los_Angeles");
      const c = await newClient(); const a = await shift(c, "2027-01-16T06:00:00Z", "2027-01-16T10:00:00Z");
      expect(await ok(a, "2027-01-16T09:00:00Z")).toBe(false);   // 01:00 PST on the 16th
      expect(await ok(a, "2027-01-16T07:00:00Z")).toBe(true);    // 23:00 PST on the 15th, the start's own day
    });
  });
});
