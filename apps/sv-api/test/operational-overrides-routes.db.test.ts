// 0162-0164 through the real handler and a real database: care reports, override decisions, delegation, and the stable reason a screen can act on. SYNTHETIC data only.
import { randomUUID } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { approveForService, createTestDb, freshClient, seedWorld, type Actor, type TestDb, type World } from "../../../infra/aws/db/test/harness";
import { createHandler } from "../src/handler";
import { MemoryEvidenceStore } from "../src/evidence";
import { MemoryIdentityAdmin } from "../src/identity";
import { CONFIG, event } from "./fixtures";

let db: TestDb, w: World, h: ReturnType<typeof createHandler>;
beforeAll(async () => {
  db = await createTestDb({ includeLiveTest: true });
  w = await seedWorld(db, 1800);
  const dir = "../../../infra/aws/db/pending/migrations/";
  const c = await db.admin.connect();
  try { for (const f of readdirSync(new URL(dir, import.meta.url)).filter((x) => x.endsWith(".sql")).sort()) { await c.query("begin"); await c.query("set local role ogevia_owner"); await c.query(readFileSync(new URL(`${dir}${f}`, import.meta.url), "utf8")); await c.query("commit"); } } finally { c.release(); }
  h = createHandler({ config: { ...CONFIG, serviceDeliveryAccess: "all" }, db: { connect: () => db.admin.connect() }, evidence: new MemoryEvidenceStore(), identity: new MemoryIdentityAdmin(), log: () => undefined });
}, 240_000);
afterAll(async () => { await db?.drop(); });

const call = async (route: string, a: Actor, o: { query?: Record<string, string>; body?: unknown } = {}) => {
  const res = await h(event(route, { sub: a.sub, ...o, key: route.startsWith("POST") ? randomUUID() : null }));
  return { status: res.statusCode, body: JSON.parse(res.body || "{}") as any };
};

describe("care reports over HTTP", () => {
  it("a caregiver with no active authorization cannot start a visit (stable reason), but can record the care; the office reviews it; nothing becomes billable", async () => {
    const fx = await freshClient(db, w, w.caregiverA1, 1000, w.orgA, { before: 100, after: -50 });
    const start = await call("POST /v1/visits", w.caregiverA1, { body: { organizationId: w.orgA, clientId: fx.client, serviceId: fx.service, unscheduledReason: "Synthetic" } });
    expect(start.status).toBe(409); expect(start.body.error.reason).toBe("authorization_missing");
    const rec = await call("POST /v1/care-reports/commands", w.caregiverA1, { body: { organizationId: w.orgA, action: "start", clientId: fx.client, serviceId: fx.service, reasonCode: "authorization_missing", reason: "Synthetic: no authorization on file", idempotencyKey: randomUUID() } });
    expect(rec.status).toBe(200);
    const end = await call("POST /v1/care-reports/commands", w.caregiverA1, { body: { organizationId: w.orgA, action: "end", reportId: rec.body.reportId, notes: "Synthetic notes" } });
    expect(end.status).toBe(200);
    const mine = await call("GET /v1/care-reports", w.caregiverA1, { query: { organizationId: w.orgA } });
    expect(mine.body.reports.some((r: any) => r.id === rec.body.reportId && r.status === "submitted")).toBe(true);
    expect((await call("GET /v1/operational-overrides", w.caregiverA1, { query: { organizationId: w.orgA } })).status).toBe(200);   // families only for a caregiver
    const ov = await call("GET /v1/operational-overrides", w.managerA, { query: { organizationId: w.orgA } });
    expect(ov.body.continuity.reports.some((r: any) => r.id === rec.body.reportId)).toBe(true);
    const rv = await call("POST /v1/operational-overrides/commands", w.managerA, { body: { organizationId: w.orgA, action: "review_care_report", reportId: rec.body.reportId, decision: "recorded_non_billable", note: "Synthetic review" } });
    expect(rv.status).toBe(200);
    expect((await db.admin.query("select count(*)::int n from ogevia.billing_approvals")).rows[0].n).toBe(0);
  });
  it("a caregiver cannot report care for someone else's client; tenant isolation holds", async () => {
    const fx = await freshClient(db, w, w.caregiverA1, 1000);
    const r = await call("POST /v1/care-reports/commands", w.caregiverA2, { body: { organizationId: w.orgA, action: "start", clientId: fx.client, serviceId: fx.service, reasonCode: "other", reason: "Synthetic", idempotencyKey: randomUUID() } });
    expect(r.status).toBe(403);
    expect((await call("GET /v1/care-reports", w.managerB, { query: { organizationId: w.orgA } })).status).toBe(404);
  });
});

describe("override decisions over HTTP", () => {
  it("only the Owner decides; a scheduling override cannot be delegated; the decision keeps the warning; an invalid family is a validation error, not a server error", async () => {
    // 0174: a decision names one existing shift; overlapping care is never overridable
    const fx = await freshClient(db, w, w.caregiverA1, 1000, w.orgA, { before: 40, after: 60 });
    const date = new Date(Date.now() + 5 * 864e5).toISOString().slice(0, 10);
    const shift = (await call("POST /v1/shifts", w.managerA, { body: { organizationId: w.orgA, clientId: fx.client, serviceId: fx.service, date, startTime: "09:00", endTime: "10:00", caregiverRecordId: null } })).body.shift.shiftId as string;
    const body = (extra: Record<string, unknown> = {}) => ({ organizationId: w.orgA, action: "record_override", family: "hours", issueKey: "hours_limit", subjectType: "shift", subjectId: shift, originalWarning: { code: "daily_hour_limit", message: "Synthetic" }, reason: "Synthetic: care must go ahead", idempotencyKey: randomUUID(), ...extra });
    expect((await call("POST /v1/operational-overrides/commands", w.managerA, { body: body() })).status).toBe(403);
    expect((await call("POST /v1/operational-overrides/commands", w.ownerA, { body: body() })).status).toBe(200);
    expect((await call("POST /v1/operational-overrides/commands", w.ownerA, { body: body({ family: "schedule", issueKey: "caregiver_overlap" }) })).status).not.toBe(200);
    expect((await call("POST /v1/operational-overrides/commands", w.ownerA, { body: body({ subjectType: "caregiver", subjectId: randomUUID() }) })).status).toBe(422);
    expect((await call("POST /v1/operational-overrides/commands", w.ownerA, { body: body({ originalWarning: "text" }) })).status).toBe(400);
    expect((await call("POST /v1/operational-overrides/commands", w.ownerA, { body: body({ family: "nonsense" }) })).status).toBe(400);
    // 0170 (owner requirements 2026-12-28): scheduling overrides are the Owner's alone.
    expect((await call("POST /v1/operational-overrides/commands", w.ownerA, { body: { organizationId: w.orgA, action: "set_delegation", family: "schedule", role: "manager", enabled: true, reason: "Synthetic" } })).status).toBe(422);
    expect((await call("POST /v1/operational-overrides/commands", w.managerA, { body: body() })).status).toBe(403);
    const g = await call("GET /v1/operational-overrides", w.managerA, { query: { organizationId: w.orgA } });
    if (g.status === 200) expect(g.body.families).toEqual([]); else expect(g.status).toBe(403);
  });
  it("a shift refused by the work-hour limit is assigned on retry after the Owner allows it, and only that shift", async () => {
    const fx = await freshClient(db, w, w.caregiverA2, 1000, w.orgA, { before: 40, after: 60 });
    await approveForService(db, w, w.caregiverA2, fx.service);
    const record = (await db.admin.query("select id from ogevia.caregiver_records where linked_user_id = $1", [w.caregiverA2.userId])).rows[0].id as string;
    expect((await call("POST /v1/operational-overrides/commands", w.ownerA, { body: { organizationId: w.orgA, action: "set_work_hour_policy", mode: "block", maxDailyMinutes: 60, maxWeeklyMinutes: 600, basis: "Synthetic: one hour a day" } })).status).toBe(200);
    const shiftOn = async (days: number) => (await call("POST /v1/shifts", w.managerA, { body: { organizationId: w.orgA, clientId: fx.client, serviceId: fx.service, date: new Date(Date.now() + days * 864e5).toISOString().slice(0, 10), startTime: "09:00", endTime: "11:00", caregiverRecordId: null } })).body.shift.shiftId as string;
    const [shift, other] = [await shiftOn(8), await shiftOn(9)];
    const assign = (id: string) => h(event("POST /v1/shifts/{shiftId}/caregiver", { sub: w.managerA.sub, path: { shiftId: id }, body: { organizationId: w.orgA, caregiverRecordId: record, reason: null }, key: randomUUID() }));
    const refused = await assign(shift);
    expect(refused.statusCode).toBe(422); expect(JSON.parse(refused.body!).error.code).toBe("not_ready");
    expect((await call("POST /v1/operational-overrides/commands", w.ownerA, { body: { organizationId: w.orgA, action: "record_override", family: "hours", issueKey: "hours_limit", subjectType: "shift", subjectId: shift, originalWarning: { code: "daily_hour_limit", message: "Synthetic" }, reason: "Synthetic: care must go ahead", idempotencyKey: randomUUID() } })).status).toBe(200);
    expect((await assign(shift)).statusCode).toBe(200);
    expect((await assign(other)).statusCode).toBe(422);
  });
  it("the Owner sets the work-hour policy and a requirement rule; others cannot", async () => {
    const policy = { organizationId: w.orgA, action: "set_work_hour_policy", mode: "block", maxDailyMinutes: 480, maxWeeklyMinutes: 2400, basis: "Synthetic: eight hours a day" };
    expect((await call("POST /v1/operational-overrides/commands", w.managerA, { body: policy })).status).toBe(403);
    expect((await call("POST /v1/operational-overrides/commands", w.ownerA, { body: policy })).status).toBe(200);
    const rule = { organizationId: w.orgA, action: "set_requirement_rule", requirement: "background", enforcement: "required_by_law", basis: "Synthetic: statute applies" };
    expect((await call("POST /v1/operational-overrides/commands", w.managerA, { body: rule })).status).toBe(403);
    expect((await call("POST /v1/operational-overrides/commands", w.ownerA, { body: rule })).status).toBe(200);
    const ov = await call("GET /v1/operational-overrides", w.ownerA, { query: { organizationId: w.orgA } });
    expect(ov.body.requirementRules.length).toBeGreaterThan(0);
  });
});

describe("Owner override inside the shift save over HTTP (0176)", () => {
  it("answers who may use it; previews; saves the new shift with the approval once; refuses everyone else", async () => {
    const fx = await freshClient(db, w, w.caregiverA2, 1000, w.orgA, { before: 40, after: 60 });
    await approveForService(db, w, w.caregiverA2, fx.service);
    const record = (await db.admin.query("select id from ogevia.caregiver_records where linked_user_id = $1", [w.caregiverA2.userId])).rows[0].id as string;
    await call("POST /v1/operational-overrides/commands", w.ownerA, { body: { organizationId: w.orgA, action: "set_work_hour_policy", mode: "block", maxDailyMinutes: 60, maxWeeklyMinutes: 6000, basis: "Synthetic: one hour a day" } });
    const can = async (a: Actor) => (await call("GET /v1/shift-override", a, { query: { organizationId: w.orgA } })).body.available;
    expect([await can(w.ownerA), await can(w.managerA), await can(w.managerB)]).toEqual([true, false, false]);
    const date = new Date(Date.now() + 20 * 864e5).toISOString().slice(0, 10);
    const target = { organizationId: w.orgA, action: "create", clientId: fx.client, serviceId: fx.service, date, startTime: "09:00", endTime: "11:00", caregiverRecordId: record };
    const preview = await call("POST /v1/shift-override/preview", w.ownerA, { body: target });
    expect(preview.status).toBe(200);
    const expected = preview.body.preview.blocks.map((b: any) => `${b.check}:${b.code}`);
    expect(expected).toEqual(["hours:daily_hour_limit"]);
    const body = { ...target, reason: "Synthetic: care must go ahead", expected };
    expect((await call("POST /v1/shift-override", w.managerA, { body })).status).toBe(403);
    expect((await call("POST /v1/shift-override", w.managerB, { body })).status).toBe(404);
    const key = randomUUID();
    const send = () => h(event("POST /v1/shift-override", { sub: w.ownerA.sub, body, key }));
    const [first, second] = [await send(), await send()];
    expect([first.statusCode, second.statusCode]).toEqual([200, 200]);
    expect(JSON.parse(second.body!).saved.shiftId).toBe(JSON.parse(first.body!).saved.shiftId);
    expect((await db.admin.query("select count(*)::int n from ogevia.shifts where client_id = $1 and caregiver_record_id = $2", [fx.client, record])).rows[0].n).toBe(1);
  });
});
