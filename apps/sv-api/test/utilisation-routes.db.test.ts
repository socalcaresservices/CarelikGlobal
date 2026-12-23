// Utilisation routes (0147) through the real handler: permissions, agency isolation, validation, planned-target round trip. SYNTHETIC data only.
import { readdirSync, readFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createTestDb, freshClient, orgToday, seedWorld, type TestDb, type World } from "../../../infra/aws/db/test/harness";
import { createHandler } from "../src/handler";
import { MemoryEvidenceStore } from "../src/evidence";
import { MemoryIdentityAdmin } from "../src/identity";
import { CONFIG, event } from "./fixtures";

let db: TestDb, w: World, handler: ReturnType<typeof createHandler>;

beforeAll(async () => {
  db = await createTestDb({ includeLiveTest: true });
  w = await seedWorld(db, 1500);
  localMonthStart = `${(await orgToday(db)).slice(0, 7)}-01`;
  const c = await db.admin.connect();
  try { for (const f of readdirSync(new URL("../../../infra/aws/db/pending/migrations/", import.meta.url)).filter((x) => x.endsWith(".sql")).sort()) { await c.query("begin"); await c.query("set local role ogevia_owner"); await c.query(readFileSync(new URL(`../../../infra/aws/db/pending/migrations/${f}`, import.meta.url), "utf8")); await c.query("reset role"); await c.query("commit"); } } finally { c.release(); }
  handler = createHandler({ config: CONFIG, db: { connect: () => db.admin.connect() }, evidence: new MemoryEvidenceStore(), identity: new MemoryIdentityAdmin(), log: () => undefined });
}, 180_000);
afterAll(async () => { await db?.drop(); });

const call = async (route: string, options: Parameters<typeof event>[1]) => { const r = await handler(event(route, options)); return { status: r.statusCode, body: JSON.parse(r.body || "{}") as any }; };
// The agency-local month (harness: America/Los_Angeles), not the UTC month: they differ for hours around every month end.
let localMonthStart = "";
const monthStart = () => localMonthStart;

describe("utilisation routes", () => {
  it("settings: anyone who can read visits sees the defaults; only organization.update saves; values are validated; another agency is refused", async () => {
    const g = await call("GET /v1/utilisation", { sub: w.ownerA.sub, query: { organizationId: w.orgA, monthStart: monthStart() } });
    expect(g.status, JSON.stringify(g.body)).toBe(200);
    expect(g.body.settings).toMatchObject({ checkpointDays: [10, 15, 20, 25], atRiskPercent: 85, behindPacePercent: 15, isDefault: true });
    const bad = (b: Record<string, unknown>) => call("POST /v1/utilisation/settings", { sub: w.ownerA.sub, body: { organizationId: w.orgA, ...b } });
    expect((await bad({ checkpointDays: [], atRiskPercent: 85, behindPacePercent: 15 })).status).toBe(400);
    expect((await bad({ checkpointDays: [10, 40], atRiskPercent: 85, behindPacePercent: 15 })).status).toBe(400);
    expect((await bad({ checkpointDays: [10], atRiskPercent: 0, behindPacePercent: 15 })).status).toBe(400);
    expect((await bad({ checkpointDays: [10], atRiskPercent: 85, behindPacePercent: "x" })).status).toBe(400);
    expect((await call("POST /v1/utilisation/settings", { sub: w.caregiverA1.sub, body: { organizationId: w.orgA, checkpointDays: [5, 12], atRiskPercent: 80, behindPacePercent: 20 } })).status).toBe(403);
    expect((await call("POST /v1/utilisation/settings", { sub: w.managerB.sub, body: { organizationId: w.orgA, checkpointDays: [5, 12], atRiskPercent: 80, behindPacePercent: 20 } })).status).toBeGreaterThanOrEqual(403);
    const ok = await bad({ checkpointDays: [5, 12], atRiskPercent: 80, behindPacePercent: 20 });
    expect(ok.status, JSON.stringify(ok.body)).toBe(200);
    const after = await call("GET /v1/utilisation", { sub: w.ownerA.sub, query: { organizationId: w.orgA, monthStart: monthStart() } });
    expect(after.body.settings).toMatchObject({ checkpointDays: [5, 12], atRiskPercent: 80, behindPacePercent: 20, isDefault: false });
  });

  it("planned target: saved by clients.manage, read back as a separate measure from the authorization, cleared with null; advisory only (no shifts, authorization or billing change)", async () => {
    const f = await freshClient(db, w, w.caregiverA1, 3000);
    const before = (await db.admin.query("select (select count(*) from ogevia.shifts) s, (select monthly_authorized_minutes from ogevia.client_authorizations where id = $1) a", [f.auth])).rows[0];
    const rowFor = async () => (await call("GET /v1/utilisation", { sub: w.ownerA.sub, query: { organizationId: w.orgA, monthStart: monthStart(), clientId: f.client, serviceId: f.service } })).body.rows[0];
    const none = await rowFor();
    expect(none).toMatchObject({ authorizedMinutes: 3000, hasPlannedTarget: false, status: "no_planned_target" });
    expect(none.plannedMinutes ?? null).toBeNull();
    const plan = (sub: string, b: Record<string, unknown>) => call("POST /v1/utilisation/plans", { sub, body: { organizationId: w.orgA, clientId: f.client, serviceId: f.service, ...b } });
    expect((await plan(w.caregiverA1.sub, { plannedMinutes: 1200 })).status).toBe(403);
    expect((await plan(w.ownerA.sub, { plannedMinutes: -5 })).status).toBe(400);
    expect((await plan(w.ownerA.sub, { plannedMinutes: 1200, pattern: "weekly" })).status).toBe(400);
    expect((await plan(w.ownerA.sub, { plannedMinutes: 1200.5 })).status).toBe(400);
    const saved = await plan(w.ownerA.sub, { plannedMinutes: 1200, pattern: "even" });
    expect(saved.status, JSON.stringify(saved.body)).toBe(200);
    const withPlan = await rowFor();
    expect(withPlan).toMatchObject({ authorizedMinutes: 3000, plannedMinutes: 1200, hasPlannedTarget: true, planPattern: "even" });
    expect((await plan(w.ownerA.sub, { plannedMinutes: null })).status).toBe(200);
    expect((await rowFor()).hasPlannedTarget).toBe(false);
    const after = (await db.admin.query("select (select count(*) from ogevia.shifts) s, (select monthly_authorized_minutes from ogevia.client_authorizations where id = $1) a", [f.auth])).rows[0];
    expect(after).toEqual(before);
  });

  it("agency isolation: another agency cannot read or change this agency's utilisation or plans", async () => {
    const f = await freshClient(db, w, w.caregiverA1, 600);
    expect((await call("GET /v1/utilisation", { sub: w.managerB.sub, query: { organizationId: w.orgA, monthStart: monthStart() } })).status).toBeGreaterThanOrEqual(403);
    expect((await call("POST /v1/utilisation/plans", { sub: w.managerB.sub, body: { organizationId: w.orgA, clientId: f.client, serviceId: f.service, plannedMinutes: 100 } })).status).toBeGreaterThanOrEqual(403);
    expect((await call("GET /v1/utilisation", { sub: w.ownerA.sub, query: { organizationId: w.orgA, monthStart: "not-a-date" } })).status).toBe(400);
  });
});
