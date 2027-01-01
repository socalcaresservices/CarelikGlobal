// 0186 through the real handler and a real database: the office swaps caregivers between scheduled shifts in one action. SYNTHETIC data only.
import { randomUUID } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { approveForService, asActor, createTestDb, freshClient, orgToday, seedWorld, type Actor, type TestDb, type World } from "../../../infra/aws/db/test/harness";
import { createHandler } from "../src/handler";
import { MemoryEvidenceStore } from "../src/evidence";
import { MemoryIdentityAdmin } from "../src/identity";
import { CONFIG, event } from "./fixtures";

let db: TestDb, w: World, h: ReturnType<typeof createHandler>;
let s1: string, s2: string; const rec: Record<string, string> = {};   // two shifts at the same time: caregiver A1's and caregiver A2's
beforeAll(async () => {
  db = await createTestDb({ includeLiveTest: true });
  w = await seedWorld(db, 1860);
  const dir = "../../../infra/aws/db/pending/migrations/";
  const c = await db.admin.connect();
  try { for (const f of readdirSync(new URL(dir, import.meta.url)).filter((x) => x.endsWith(".sql")).sort()) { await c.query("begin"); await c.query("set local role ogevia_owner"); await c.query(readFileSync(new URL(`${dir}${f}`, import.meta.url), "utf8")); await c.query("reset role"); await c.query("commit"); } } finally { c.release(); }
  h = createHandler({ config: { ...CONFIG, serviceDeliveryAccess: "all" }, db: { connect: () => db.admin.connect() }, evidence: new MemoryEvidenceStore(), identity: new MemoryIdentityAdmin(), log: () => undefined });
  for (const a of [w.caregiverA1, w.caregiverA2]) await approveForService(db, w, a, w.serviceA);
  for (const r of (await db.admin.query("select id, caregiver_code from ogevia.caregiver_records where organization_id = $1", [w.orgA])).rows) rec[r.caregiver_code] = r.id;
  const today = await orgToday(db); const d = new Date(Date.parse(`${today}T12:00:00Z`) + 3 * 864e5).toISOString().slice(0, 10);
  const make = async (a: Actor, code: string) => {
    const f = await freshClient(db, w, a, 6000, w.orgA, { before: 10, after: 60 });
    return asActor(db, w.managerA.sub, async (c) => (await c.query("select * from ogevia_api.create_shift($1,$2,$3,$4::date,'09:00'::time,'11:00'::time,$5,null)", [w.orgA, f.client, f.service, d, rec[code]])).rows[0].shift_id as string);
  };
  s1 = await make(w.caregiverA1, "CG-A1"); s2 = await make(w.caregiverA2, "CG-A2");
}, 240_000);
afterAll(async () => { await db?.drop(); });

const call = async (route: string, a: Actor, o: { query?: Record<string, string>; body?: unknown; path?: Record<string, string> } = {}) => {
  const res = await h(event(route, { sub: a.sub, ...o, key: route.startsWith("POST") ? randomUUID() : null }));
  return { status: res.statusCode, body: JSON.parse(res.body || "{}") as any };
};
const swap = (a: Actor, moves: unknown, reason: unknown = "Synthetic: better use of hours", org = w.orgA) => call("POST /v1/shift-swaps", a, { body: { organizationId: org, moves, reason } });
const on = async (id: string) => (await db.admin.query("select caregiver_record_id from ogevia.shifts where id = $1", [id])).rows[0].caregiver_record_id as string;

describe("shift swap over HTTP (0186)", () => {
  it("refuses a caregiver, another agency, a single shift, a missing reason and a bad id; nothing changes", async () => {
    const trade = [{ shiftId: s1, caregiverRecordId: rec["CG-A2"] }, { shiftId: s2, caregiverRecordId: rec["CG-A1"] }];
    expect((await swap(w.caregiverA1, trade)).status).toBe(403);
    expect((await swap(w.caregiverB1, trade)).status).toBeGreaterThanOrEqual(400);
    expect((await swap(w.managerA, trade, "Synthetic", w.orgB)).status).toBeGreaterThanOrEqual(400);   // a manager of this agency acting in another
    expect((await swap(w.managerA, trade.slice(0, 1))).status).toBe(400);
    expect((await swap(w.managerA, trade, "")).status).toBeGreaterThanOrEqual(400);
    expect((await swap(w.managerA, [{ shiftId: "not-an-id", caregiverRecordId: rec["CG-A2"] }, trade[1]])).status).toBe(400);
    expect((await swap(w.managerA, [{ shiftId: randomUUID(), caregiverRecordId: rec["CG-A2"] }, trade[1]])).status).toBe(404);
    expect([await on(s1), await on(s2)]).toEqual([rec["CG-A1"], rec["CG-A2"]]);
  });
  it("the office trades two caregivers on shifts at the same time in one call", async () => {
    const r = await swap(w.managerA, [{ shiftId: s1, caregiverRecordId: rec["CG-A2"] }, { shiftId: s2, caregiverRecordId: rec["CG-A1"] }]);
    expect(r.status).toBe(200);
    expect(r.body.swap).toEqual({ state: "swapped", shifts: 2 });
    expect([await on(s1), await on(s2)]).toEqual([rec["CG-A2"], rec["CG-A1"]]);
  });
});
