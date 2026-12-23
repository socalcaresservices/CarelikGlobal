// 0128 through the real handler and the real notify sweep: Coverage Readiness. SYNTHETIC data only.
import { readdirSync, readFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { createTestDb, freshClient, seedWorld, type Actor, type TestDb, type World } from "../../../infra/aws/db/test/harness";
import { createHandler } from "../src/handler";
import { MemoryEvidenceStore } from "../src/evidence";
import { MemoryIdentityAdmin } from "../src/identity";
import { composeCoverageDigest, runNotifySweep, type EmailMessage } from "../src/notify";
import { CONFIG, event } from "./fixtures";

let db: TestDb, w: World, handler: ReturnType<typeof createHandler>; let office = "";
beforeAll(async () => {
  vi.stubEnv("OGEVIA_QR_ENCRYPTION_KEY", "d".repeat(64));
  db = await createTestDb({ includeLiveTest: true });
  w = await seedWorld(db, 1800);
  const dir = new URL("../../../infra/aws/db/pending/migrations/", import.meta.url);
  const c = await db.admin.connect();
  try { for (const f of readdirSync(dir).filter((x) => x.endsWith(".sql")).sort()) { await c.query("begin"); await c.query("set local role ogevia_owner"); await c.query(readFileSync(new URL(f, dir), "utf8")); await c.query("reset role"); await c.query("commit"); } }
  finally { c.release(); }
  handler = createHandler({ config: CONFIG, db: { connect: () => db.admin.connect() }, evidence: new MemoryEvidenceStore(), identity: new MemoryIdentityAdmin(), log: () => {} });
  await db.admin.query("update ogevia.organizations set slug = 'socal-care-services' where id = $1", [w.orgA]);
  office = (await call("POST /v1/offices", w.ownerA, { body: { organizationId: w.orgA, name: "Temecula Office" } }).catch(() => null))?.body?.office?.officeId ?? "";
}, 240_000);
afterAll(async () => { vi.unstubAllEnvs(); await db?.drop(); });

const call = async (route: string, a: Actor, o: { query?: Record<string, string>; body?: Record<string, unknown> } = {}) => {
  const r = await handler(event(route, { sub: a.sub, ...(o.query ? { query: o.query } : {}), ...(o.body ? { body: o.body } : {}) }));
  return { status: r.statusCode, body: JSON.parse(r.body || "{}") as any };
};
const settings = (enabled: boolean) => db.admin.query("insert into ogevia.cover_notification_settings (organization_id, enabled, email_enabled, auto_notify, window_hours, max_recipients, audience, subject_template) values ($1,$2,true,true,48,25,'agency','Open shift in {city} | {date} | {time}') on conflict (organization_id) do update set enabled = excluded.enabled, auto_notify = true, window_hours = 48, audience = 'agency'", [w.orgA, enabled]);
async function brokenShift() {   // an open shift inside the window whose client has no service city or ZIP
  const f = await freshClient(db, w, w.caregiverA1, 20000, w.orgA, { before: 40, after: 40 });
  const shift = (await db.admin.query("insert into ogevia.shifts (organization_id, client_id, service_id, starts_at, ends_at, status) values ($1,$2,$3, now() + interval '20 hours', now() + interval '22 hours', 'scheduled') returning id", [w.orgA, f.client, f.service])).rows[0].id as string;
  return { ...f, shift };
}

describe("the routes", () => {
  it("a scheduler sees the problem, in words, with no address; Check now and the owner's settings work; a caregiver and another agency are refused", async () => {
    await settings(true);
    const s = await brokenShift();
    const scan = await call("POST /v1/coverage-readiness/scan", w.managerA, { body: { organizationId: w.orgA } });
    expect(scan.status, JSON.stringify(scan.body)).toBe(200); expect(scan.body.scan.blocking).toBeGreaterThan(0);
    const got = await call("GET /v1/coverage-readiness", w.schedulerA, { query: { organizationId: w.orgA } });
    expect(got.status, JSON.stringify(got.body)).toBe(200);
    const mine = got.body.issues.filter((i: any) => i.shiftId === s.shift);
    expect(mine.map((i: any) => i.code)).toContain("address_incomplete");
    expect(mine.find((i: any) => i.code === "address_incomplete")).toMatchObject({ severity: "blocking", target: "client", title: expect.stringMatching(/city or ZIP/) });
    expect(got.body.summary.blocking).toBeGreaterThan(0); expect(got.body.settings).toMatchObject({ windowHours: 48, digestEnabled: false });
    // C3.6: the client's name beside the code for a person who may see names; the code stays on the row.
    await db.admin.query("insert into ogevia.client_private_names (organization_id, client_id, legal_first_name, legal_last_name, updated_by) values ($1,$2,'Ada','Synthetic',$3) on conflict (client_id) do update set legal_first_name='Ada', legal_last_name='Synthetic'", [w.orgA, s.client, w.managerA.userId]);
    const named = await call("GET /v1/coverage-readiness", w.managerA, { query: { organizationId: w.orgA } });
    expect(named.body.issues.find((i: any) => i.shiftId === s.shift)).toMatchObject({ clientName: "Ada Synthetic" });
    expect(named.body.issues.find((i: any) => i.shiftId === s.shift).clientCode).toBeTruthy();
    expect((await call("GET /v1/coverage-readiness", w.caregiverA1, { query: { organizationId: w.orgA } })).status).toBe(403);
    expect((await call("GET /v1/coverage-readiness", w.managerB, { query: { organizationId: w.orgA } })).status).toBe(404);
    expect((await call("POST /v1/coverage-readiness/settings", w.managerA, { body: { organizationId: w.orgA, digestEnabled: true, digestHour: 7 } })).status).toBe(403);
    expect((await call("POST /v1/coverage-readiness/settings", w.ownerA, { body: { organizationId: w.orgA, digestEnabled: "yes", digestHour: 7 } })).status).toBe(400);
    expect((await call("POST /v1/coverage-readiness/settings", w.ownerA, { body: { organizationId: w.orgA, digestEnabled: true, digestHour: 30 } })).status).toBe(400);
    const ok = await call("POST /v1/coverage-readiness/settings", w.ownerA, { body: { organizationId: w.orgA, digestEnabled: true, digestHour: 0 } });
    expect(ok.body.settings).toEqual({ digestEnabled: true, digestHour: 0 });
  });
});

describe("the scheduled run", () => {
  it("records the problem even though the alert is skipped, writes the daily report once, emails the office ONLY the digest (no address, no name), and sends no alert", async () => {
    await settings(true);
    await db.admin.query("delete from ogevia.coverage_exception_reports where organization_id = $1", [w.orgA]);
    const type = (await db.admin.query("insert into ogevia.staff_types (organization_id, name) values ($1,'Digest type') on conflict do nothing returning id", [w.orgA])).rows[0]?.id ?? (await db.admin.query("select id from ogevia.staff_types where organization_id = $1 limit 1", [w.orgA])).rows[0].id;
    await db.admin.query("insert into ogevia.staff_profiles (organization_id, staff_type_id, display_name, contact_email, user_id, status) values ($1,$2,'Owner Synthetic','owner.digest@example.test',$3,'active') on conflict do nothing", [w.orgA, type, w.ownerA.userId]);
    await call("POST /v1/coverage-readiness/settings", w.ownerA, { body: { organizationId: w.orgA, digestEnabled: true, digestHour: 0 } });
    const s = await brokenShift();
    const mails: EmailMessage[] = [];
    const r = await runNotifySweep({ db: { connect: () => db.admin.connect() }, dbSetRole: "ogevia_app", sendEmail: async (m) => { mails.push(m); return { ok: true, messageId: "m" }; }, appOrigin: "https://app.example.test", log: () => {} });
    expect(r.readinessIssues).toBeGreaterThan(0);
    expect((await db.admin.query("select code from ogevia.coverage_readiness_issues where shift_id = $1 and resolved_at is null", [s.shift])).rows.map((x) => x.code)).toContain("address_incomplete");
    expect((await db.admin.query("select count(*)::int n from ogevia.user_notifications where shift_id = $1", [s.shift])).rows[0].n).toBe(0);   // the sweep still sends no alert for a broken shift: it only says so
    const digest = mails.filter((m) => /Coverage Readiness/.test(m.subject));
    expect(digest).toHaveLength(1); expect(digest[0]!.to).toBe("owner.digest@example.test");
    expect(digest[0]!.text).toMatch(/city or ZIP/); expect(digest[0]!.text).toContain("https://app.example.test/coverage-readiness");
    expect(digest[0]!.text + digest[0]!.html).not.toMatch(/Winchester|92596|Synthetic Caregiver/);
    const again = await runNotifySweep({ db: { connect: () => db.admin.connect() }, dbSetRole: "ogevia_app", sendEmail: async (m) => { mails.push(m); return { ok: true, messageId: "m" }; }, appOrigin: "https://app.example.test", log: () => {} });
    expect(again.digestSent).toBe(0);                                                                                                           // once per day
    expect((await db.admin.query("select count(*)::int n from ogevia.coverage_exception_reports where organization_id = $1", [w.orgA])).rows[0].n).toBe(1);
    // the report is the same list the screen shows
    const rep = await call("GET /v1/coverage-readiness/reports", w.managerA, { query: { organizationId: w.orgA } });
    expect(rep.body.reports).toHaveLength(1); expect(rep.body.reports[0].rows.some((x: any) => x.code === "address_incomplete")).toBe(true);
  });
  it("a database without 0128 does not break the alert run", async () => {
    const r = await runNotifySweep({ db: { connect: async () => { const c = await db.admin.connect(); const q = c.query.bind(c); (c as any).query = (sql: any, ...a: any[]) => (typeof sql === "string" && /coverage/.test(sql) ? Promise.reject(Object.assign(new Error("function does not exist"), { code: "42883" })) : (q as any)(sql, ...a)); return c; } }, dbSetRole: "ogevia_app", log: () => {} });
    expect(r.failedOrganizations).toBe(0);
  });
});

describe("the digest email", () => {
  it("states the counts, one line per problem with the client code and the fix, and one link; at most 25 lines", () => {
    const rows = Array.from({ length: 30 }, (_, i) => ({ startsAt: "2026-11-30T09:00", clientCode: `CL-${i}`, severity: "blocking", title: "The client's service address is missing a city or ZIP", fix: "Complete the address." }));
    const m = composeCoverageDigest({ to_email: "a@example.test", delivery_id: "d1", report_date: "2026-11-29", blocking_count: 30, warning_count: 0, shifts_affected: 30, rows, agency_name: "Synthetic Care" }, "https://app.example.test");
    expect(m.subject).toBe("Coverage Readiness: 30 problems stop open-shift alerts (2026-11-29)");
    expect(m.text.split("\n").filter((l) => l.startsWith("FIX")).length).toBe(25); expect(m.text).toContain("…and 5 more in the app.");
    expect(m.text).toContain("https://app.example.test/coverage-readiness");
  });
});
