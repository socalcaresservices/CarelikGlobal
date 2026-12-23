// A visit's minutes belong to the month of the agency-LOCAL date the visit STARTED on (service_date = organization_local_date(org, started_at)), never the UTC date or the
// database server's time zone. SYNTHETIC data only. Regression evidence for the test-time determinism correction: the test calendar is pinned by changing only the test
// organization's timezone row, so this proves the application still follows that row.
//
// The two zones are 26 hours apart (UTC+14 and UTC-12), so at ANY real time the two local dates differ; the checks therefore hold on any day CI runs.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { ageVisit, api, asActor, createTestDb, freshClient, seedWorld, type Actor, type TestDb, type World } from "./harness.js";

let db: TestDb; let w: World;
beforeAll(async () => { db = await createTestDb(); w = await seedWorld(db, 1462); }, 300_000);
afterAll(async () => db?.drop());

const setZone = (tz: string) => db.admin.query("update ogevia.organizations set timezone = $2 where id = $1", [w.orgA, tz]);
const summary = async (client: string, month: string) =>
  (await asActor(db, w.managerA.sub, async (c) => (await c.query("select * from ogevia_api.list_monthly_service_summary($1, $2::date, $3)", [w.orgA, month, client])).rows as any[]))[0];
const monthOf = (d: string) => `${d.slice(0, 7)}-01`;
const addMonths = async (month: string, n: number) => (await db.admin.query("select to_char($1::date + make_interval(months => $2), 'YYYY-MM-DD') d", [month, n])).rows[0].d as string;

async function startAndEnd(cg: Actor, zone: string) {
  await setZone(zone);
  // a period wide enough that the fixture authorization covers the local date in either zone
  const f = await freshClient(db, w, cg, 600, w.orgA, { before: 45, after: 100 });
  // freshClient starts the assignment on the Los Angeles date; in a zone west of it the local date can still be the day before.
  await db.admin.query("update ogevia.caregiver_assignments set effective_start = effective_start - 3 where client_id = $1", [f.client]);
  const visit = await api.start(db, cg, w.orgA, f.client, f.service, null, "Client asked for extra help (synthetic)");
  const row = (await db.admin.query("select service_date::text sd, time_in, (time_in at time zone $2)::date::text local_date, (time_in at time zone 'UTC')::date::text utc_date from ogevia.service_visits where id = $1", [visit, zone])).rows[0];
  await ageVisit(db, visit, 45);
  await api.end(db, cg, visit);
  return { f, visit, ...row } as { f: Awaited<ReturnType<typeof freshClient>>; visit: string; sd: string; local_date: string; utc_date: string };
}

describe("visit minutes follow the service-start date in the agency time zone", () => {
  it("service_date is the agency-local date of the start (UTC+14 and UTC-12 give different dates), and the 45 pending minutes are in that date's month only", async () => {
    const east = await startAndEnd(w.caregiverA1, "Etc/GMT-14");   // UTC+14
    const west = await startAndEnd(w.caregiverA2, "Etc/GMT+12");   // UTC-12
    expect(east.sd).toBe(east.local_date);
    expect(west.sd).toBe(west.local_date);
    expect(east.sd).not.toBe(west.sd);   // 26 hours apart: always different dates
    for (const v of [east, west]) {
      const m = monthOf(v.sd);
      expect(await summary(v.f.client, m), `month of ${v.sd}`).toMatchObject({ hours_pending_minutes: 45 });
      expect(await summary(v.f.client, await addMonths(m, -1)), "previous month").toMatchObject({ hours_pending_minutes: 0 });
      expect(await summary(v.f.client, await addMonths(m, 1)), "next month").toMatchObject({ hours_pending_minutes: 0 });
    }
  });
});
