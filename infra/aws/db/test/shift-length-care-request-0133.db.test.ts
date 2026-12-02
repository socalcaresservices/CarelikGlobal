// 0133 (PENDING): a care request longer than 12 hours is covered by the same rule when staff assign it (the API passes confirmLongShift the same way as for a shift). SYNTHETIC data only.
// Base schema plus 0133 only, like care-requests.db.test.ts: the care-request flow is the same one, so the rule is shown on the real path.
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import type pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { asActor, createTestDb, expectPgError, freshClient, seedWorld, setBaselineAvailability, type TestDb, type World } from "./harness.js";

let db: TestDb; let w: World;
const sha = (v: string) => createHash("sha256").update(v, "hex").digest("hex");
const admin = async (sql: string, p: unknown[] = []) => (await db.admin.query(sql, p)).rows as any[];
async function asPublic<T>(fn: (c: pg.PoolClient) => Promise<T>) { const c = await db.admin.connect(); try { await c.query("begin"); await c.query("set local role ogevia_app"); const r = await fn(c); await c.query("commit"); return r; } catch (e) { await c.query("rollback"); throw e; } finally { c.release(); } }

beforeAll(async () => {
  db = await createTestDb(); w = await seedWorld(db, 600);
  const c = await db.admin.connect();
  try { await c.query("begin"); await c.query("set local role ogevia_owner"); await c.query(readFileSync(new URL("../pending/migrations/0133_shift_length_limit.sql", import.meta.url), "utf8")); await c.query("reset role"); await c.query("commit"); } catch (e) { await c.query("rollback"); throw e; } finally { c.release(); }
}, 240_000);
afterAll(async () => db?.drop());

describe("0133: a care request longer than 12 hours", () => {
  it("assigning a 14-hour request is refused without the confirmation (OGS12) and works with it, leaving one audit row", async () => {
    const fx = await freshClient(db, w, w.caregiverA1, 9000, w.orgA, { before: 10, after: 10 });
    const portal = randomBytes(32).toString("hex");
    await asActor(db, w.managerA.sub, async (c) => c.query("select ogevia_api.create_client_care_portal($1,$2,$3,null)", [w.orgA, fx.client, sha(portal)]));
    // the agency's local day (America/Los_Angeles): 6:30 AM to 8:30 PM two days ahead, 14 hours, inside the caregivers' 6:00 AM to 11:59 PM availability
    const slot = (await admin("select ((date_trunc('day', now() at time zone 'America/Los_Angeles') + interval '2 days 6 hours 30 minutes') at time zone 'America/Los_Angeles')::text a, ((date_trunc('day', now() at time zone 'America/Los_Angeles') + interval '2 days 20 hours 30 minutes') at time zone 'America/Los_Angeles')::text b, extract(dow from date_trunc('day', now() at time zone 'America/Los_Angeles') + interval '2 days')::int dow"))[0];
    for (const who of [w.caregiverA1, w.caregiverA2]) await setBaselineAvailability(db, w.orgA, who, [{ weekday: slot.dow, specific_date: null, start_local: "06:00", end_local: "23:59" }]);
    const created = await asPublic(async (c) => (await c.query("select * from ogevia_api.public_create_care_request($1,$2,$3,$4,'Long day',$5)", [sha(portal), fx.service, slot.a, slot.b, randomUUID()])).rows[0]);
    const cands = await asActor(db, w.managerA.sub, async (c) => (await c.query("select * from ogevia_api.list_available_caregivers($1,$2)", [w.orgA, created.request_id])).rows);
    expect(cands.length).toBeGreaterThan(0);
    const tok = randomBytes(32).toString("hex");
    const offer = await asActor(db, w.managerA.sub, async (c) => (await c.query("select ogevia_api.send_care_offer($1,$2,$3,$4) offer_id", [w.orgA, created.request_id, cands[0].caregiver_record_id, sha(tok)])).rows[0]);
    await asPublic((c) => c.query("select ogevia_api.public_respond_care_offer($1,true,null)", [sha(tok)]));
    const assign = (confirmed: boolean) => asActor(db, w.managerA.sub, async (c) => { if (confirmed) await c.query("select set_config('ogevia.allow_long_shift', 'on', true)"); return (await c.query("select ogevia_api.assign_care_request($1,$2,$3) id", [w.orgA, created.request_id, offer.offer_id])).rows[0]; });
    const count = async () => Number((await admin("select count(*)::int n from ogevia.audit_events where action = 'shift.long_confirmed'"))[0].n);
    const before = await count();
    await expectPgError(assign(false), "OGS12");
    expect(await count()).toBe(before);
    expect((await assign(true)).id).toBeTruthy();
    expect(await count()).toBe(before + 1);
  });
});
