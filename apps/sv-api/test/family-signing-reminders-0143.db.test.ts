// 0143 (R65) through the real handler and the scheduled sweep: reminders for an authorised family signer, the in-app summary, the agency settings and list. SYNTHETIC data only.
import { randomUUID } from "node:crypto";
import { readFileSync, readdirSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { approveForService, asActor, createTestDb, endedVisit, freshClient, seedWorld, type TestDb, type World } from "../../../infra/aws/db/test/harness";
import { runNotifySweep, type EmailMessage } from "../src/notify";
import { createHandler } from "../src/handler";
import { MemoryEvidenceStore } from "../src/evidence";
import { MemoryIdentityAdmin } from "../src/identity";
import { CONFIG, event } from "./fixtures";

let db: TestDb; let w: World; let identity: MemoryIdentityAdmin; let store: MemoryEvidenceStore; let handler: ReturnType<typeof createHandler>;
async function run(route: string, sub: string | null, o: { body?: Record<string, unknown>; path?: Record<string, string>; query?: Record<string, string> } = {}) {
  const r = await handler(event(route, { sub, ...(o.body ? { body: o.body } : {}), ...(o.path ? { path: o.path } : {}), ...(o.query ? { query: o.query } : {}) }));
  return { status: r.statusCode, body: JSON.parse(r.body || "{}") as any };
}
const stroke = (cx: number, t0: number) => Array.from({ length: 40 }, (_, i) => [cx + 60 * Math.cos(i / 6), 100 + 40 * Math.sin(i / 4), t0 + i * 15]);
const STROKES = { width: 600, height: 200, strokes: [stroke(200, 0), stroke(330, 700)] };
async function deferred(minutes = 45) {
  const c = await freshClient(db, w, w.caregiverA1, 9000, w.orgA, { before: 10, after: 90 });
  const visit = await endedVisit(db, w.caregiverA1, w, minutes, w.orgA, c.client, c.service);
  await asActor(db, w.caregiverA1.sub, (cx) => cx.query("select ogevia_api.defer_visit_signature($1,'signing_later',null)", [visit]));
  return { client: c.client, visit };
}
async function inviteSigner(client: string, email: string, relationship: string, canSign: boolean) {
  const r = await run("POST /v1/clients/{clientId}/family-access", w.managerA.sub, { path: { clientId: client }, body: { organizationId: w.orgA, email, displayName: "Maria Rivera", canViewHours: false, relationship, canSign } });
  expect(r.status, JSON.stringify(r.body)).toBe(201);
  return identity.users.get(email.toLowerCase())!.sub;
}

beforeAll(async () => {
  db = await createTestDb({ includeLiveTest: true }); w = await seedWorld(db, 2100);
  await approveForService(db, w, w.caregiverA1, w.serviceA);
  for (const f of readdirSync(new URL("../../../infra/aws/db/pending/migrations/", import.meta.url)).filter((x) => x.endsWith(".sql")).sort()) {
    const c = await db.admin.connect();
    try { await c.query("begin"); await c.query("set local role ogevia_owner"); await c.query(readFileSync(new URL(`../../../infra/aws/db/pending/migrations/${f}`, import.meta.url), "utf8")); await c.query("reset role"); await c.query("commit"); }
    catch (e) { await c.query("rollback"); throw e; } finally { c.release(); }
  }
  identity = new MemoryIdentityAdmin(); store = new MemoryEvidenceStore();
  handler = createHandler({ config: CONFIG, db: { connect: () => db.admin.connect() }, evidence: store, identity, log: () => {} });
}, 300_000);
afterAll(async () => db?.drop());


const mails: EmailMessage[] = [];
const sweep = () => runNotifySweep({ db: { connect: () => db.admin.connect() }, dbSetRole: "ogevia_app", sendEmail: async (m) => { mails.push(m); return { ok: true, messageId: "m-" + mails.length }; }, appOrigin: "https://app.example.test", log: () => {} });

describe("family signing reminders through the handler and the sweep", () => {
  it("shows the summary, sends one email with no client detail, sends no duplicate, and stops once the visit is answered", async () => {
    const d = await deferred();
    const sub = await inviteSigner(d.client, "remind-handler@example.com", "mother", true);
    expect((await run("GET /v1/family/me", sub)).status).toBe(200);                                       // first sign-in makes the person a verified signer
    const sum = await run("GET /v1/family/clients/{clientId}/signature-summary", sub, { path: { clientId: d.client } });
    expect(sum.body).toMatchObject({ awaiting: 1, canSign: true });
    const r1 = await sweep();
    expect(r1.familySigningQueued).toBeGreaterThanOrEqual(1);
    const mine = mails.filter((m) => m.to === "remind-handler@example.com");
    expect(mine).toHaveLength(1);
    expect(mine[0]!.subject).toMatch(/waiting for your signature/); expect(mine[0]!.text).toContain("https://app.example.test/portal");
    expect(mine[0]!.text + mine[0]!.html + mine[0]!.subject).not.toMatch(/Synthetic|Rivera|Respite|minutes|\d{1,2}:\d{2}/);
    await sweep(); await sweep();
    expect(mails.filter((m) => m.to === "remind-handler@example.com")).toHaveLength(1);                   // no duplicate while nothing changed
    const open = await run("GET /v1/family/clients/{clientId}/visits/{visitId}/signing", sub, { path: { clientId: d.client, visitId: d.visit } });
    const done = await run("POST /v1/family/clients/{clientId}/visits/{visitId}/sign", sub, { path: { clientId: d.client, visitId: d.visit }, body: { outcome: "disputed", signerName: "Maria Rivera", disputeReason: "She left early", revisionHash: open.body.visit.revisionHash, responseKey: randomUUID() } });
    expect(done.status, JSON.stringify(done.body)).toBe(201);
    expect((await run("GET /v1/family/clients/{clientId}/signature-summary", sub, { path: { clientId: d.client } })).body.awaiting).toBe(0);
  });

  it("writes the reminder in the language each person chose (Spanish for one, English for another and for someone who never chose)", async () => {
    const d1 = await deferred(); const d2 = await deferred(); const d3 = await deferred();
    const es = await inviteSigner(d1.client, "remind-es@example.com", "mother", true);
    const en = await inviteSigner(d2.client, "remind-en@example.com", "father", true);
    const none = await inviteSigner(d3.client, "remind-none@example.com", "legal_guardian", true);
    for (const sub of [es, en, none]) expect((await run("GET /v1/family/me", sub)).status).toBe(200);
    expect((await run("POST /v1/me/language", es, { body: { language: "es" } })).status).toBe(200);
    expect((await run("POST /v1/me/language", en, { body: { language: "en" } })).status).toBe(200);
    await sweep();
    const to = (e: string) => mails.filter((m) => m.to === e);
    expect(to("remind-es@example.com")).toHaveLength(1);
    expect(to("remind-es@example.com")[0]!.subject).toBe("Una visita espera su firma");
    expect(to("remind-es@example.com")[0]!.html).toContain('lang="es-US"');
    expect(to("remind-es@example.com")[0]!.text).toContain("https://app.example.test/portal");
    expect(to("remind-es@example.com")[0]!.text + to("remind-es@example.com")[0]!.html).not.toMatch(/Synthetic|Rivera|Respite|\d{1,2}:\d{2}/);
    expect(to("remind-en@example.com")[0]!.subject).toBe("A visit is waiting for your signature");
    expect(to("remind-none@example.com")[0]!.subject).toBe("A visit is waiting for your signature");
  });

  it("a person who may not sign has no summary and no email", async () => {
    const d = await deferred();
    const sub = await inviteSigner(d.client, "viewer-handler@example.com", "father", false);
    await run("GET /v1/family/me", sub);
    expect((await run("GET /v1/family/clients/{clientId}/signature-summary", sub, { path: { clientId: d.client } })).body).toMatchObject({ awaiting: 0, canSign: false });
    await sweep();
    expect(mails.filter((m) => m.to === "viewer-handler@example.com")).toHaveLength(0);
  });

  it("the agency reads and changes the intervals and sees the list; a caregiver and another agency are refused", async () => {
    const q = { organizationId: w.orgA };
    expect((await run("GET /v1/family-signing/settings", w.managerA.sub, { query: q })).body.settings).toEqual({ firstReminderHours: 24, secondReminderHours: 48, emailEnabled: true });
    expect((await run("POST /v1/family-signing/settings", w.managerA.sub, { body: { organizationId: w.orgA, firstReminderHours: 12, secondReminderHours: 30, emailEnabled: false } })).status).toBe(200);
    expect((await run("GET /v1/family-signing/settings", w.managerA.sub, { query: q })).body.settings).toEqual({ firstReminderHours: 12, secondReminderHours: 30, emailEnabled: false });
    expect((await run("POST /v1/family-signing/settings", w.managerA.sub, { body: { organizationId: w.orgA, firstReminderHours: 30, secondReminderHours: 12, emailEnabled: true } })).status).toBe(422);
    expect((await run("POST /v1/family-signing/settings", w.caregiverA1.sub, { body: { organizationId: w.orgA, firstReminderHours: 12, secondReminderHours: 30, emailEnabled: true } })).status).toBe(403);
    expect((await run("POST /v1/family-signing/settings", w.managerB.sub, { body: { organizationId: w.orgA, firstReminderHours: 12, secondReminderHours: 30, emailEnabled: true } })).status).toBe(403);
    expect((await run("GET /v1/family-signing/unsigned", w.managerB.sub, { query: q })).status).toBe(403);
    const list = await run("GET /v1/family-signing/unsigned", w.managerA.sub, { query: q });
    expect(list.status).toBe(200); expect(list.body.visits.length).toBeGreaterThan(0);
    expect(list.body.visits[0]).toHaveProperty("clientCode"); expect(list.body.visits[0]).not.toHaveProperty("clientName");
    await run("POST /v1/family-signing/settings", w.managerA.sub, { body: { organizationId: w.orgA, firstReminderHours: 24, secondReminderHours: 48, emailEnabled: true } });
  });
});
