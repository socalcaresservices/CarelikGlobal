// 0165 / 0166 through the real handler and a real database: exception bulk close and caregiver employment status. SYNTHETIC data only.
import { randomUUID } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createTestDb, freshClient, satisfyHardRequirements, seedWorld, type Actor, type TestDb, type World } from "../../../infra/aws/db/test/harness";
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

const call = async (route: string, a: Actor, o: { query?: Record<string, string>; body?: unknown; path?: Record<string, string> } = {}) => {
  const res = await h(event(route, { sub: a.sub, ...o, key: route.startsWith("POST") ? randomUUID() : null }));
  return { status: res.statusCode, body: JSON.parse(res.body || "{}") as any };
};


describe("exception management and employment over HTTP", () => {
  it("bulk-resolve and resolve (not applicable) work for the Owner, are refused for a caregiver, never cross agencies, and validate the request", async () => {
    const fx = await freshClient(db, w, w.caregiverA1, 100000, w.orgA, { before: 40, after: 60 });
    const rec = (await db.admin.query("select id from ogevia.caregiver_records where linked_user_id = $1", [w.caregiverA1.userId])).rows[0].id;
    const ids: string[] = [];
    for (const h of [5, 8]) {
      await db.admin.query(`insert into ogevia.shifts (organization_id, client_id, service_id, caregiver_record_id, caregiver_user_id, starts_at, ends_at, status)
        values ($1,$2,$3,$4,$5, now() - make_interval(hours => $6), now() - make_interval(hours => $6 - 2), 'scheduled')`, [w.orgA, fx.client, fx.service, rec, w.caregiverA1.userId, h]);
    }
    const open = await call("GET /v1/visit-exceptions", w.ownerA, { query: { organizationId: w.orgA, status: "open", kind: "missing_punch" } });
    expect(open.status).toBe(200);
    for (const e of open.body.exceptions) ids.push(e.exceptionId);
    expect(ids.length).toBeGreaterThanOrEqual(2);
    const [one = "", ...rest] = ids;
    expect((await call("POST /v1/visit-exceptions/{exceptionId}/resolve", w.ownerA, { path: { exceptionId: one }, body: { organizationId: w.orgA, action: "not_applicable", note: "Synthetic: never worked" } })).status).toBe(200);
    expect((await call("POST /v1/visit-exceptions/bulk-resolve", w.caregiverA1, { body: { organizationId: w.orgA, exceptionIds: rest, action: "resolved", note: "Synthetic" } })).status).toBeGreaterThanOrEqual(403);
    expect((await call("POST /v1/visit-exceptions/bulk-resolve", w.ownerA, { body: { organizationId: w.orgA, exceptionIds: [], action: "resolved", note: "Synthetic" } })).status).toBe(400);
    expect((await call("POST /v1/visit-exceptions/bulk-resolve", w.ownerA, { body: { organizationId: w.orgA, exceptionIds: ["not-a-uuid"], action: "resolved", note: "Synthetic" } })).status).toBe(400);
    expect((await call("POST /v1/visit-exceptions/bulk-resolve", w.ownerA, { body: { organizationId: w.orgA, exceptionIds: rest, action: "resolved", note: "" } })).status).toBe(400);
    const done = await call("POST /v1/visit-exceptions/bulk-resolve", w.ownerA, { body: { organizationId: w.orgA, exceptionIds: rest, action: "resolved", note: "Synthetic: obsolete" } });
    expect(done.status).toBe(200); expect(done.body.result).toEqual({ closed: rest.length, skipped: 0 });
    const again = await call("POST /v1/visit-exceptions/bulk-resolve", w.ownerA, { body: { organizationId: w.orgA, exceptionIds: rest, action: "resolved", note: "Synthetic: obsolete" } });
    expect(again.body.result).toEqual({ closed: 0, skipped: rest.length });
    const other = await call("POST /v1/visit-exceptions/bulk-resolve", w.managerB, { body: { organizationId: w.orgB, exceptionIds: rest, action: "resolved", note: "Synthetic: cross tenant" } });
    expect(other.body.result).toEqual({ closed: 0, skipped: rest.length });   // another agency's manager reaches nothing of agency A
  });

  it("B8: an employment status change made from the older status is refused", async () => {
    const rec = (await db.admin.query("select id from ogevia.caregiver_records where linked_user_id = $1", [w.caregiverA2.userId])).rows[0].id as string;
    const path = { caregiverRecordId: rec };
    const today = new Date().toISOString().slice(0, 10);
    const save = (employmentStatus: string) => call("POST /v1/caregivers/{caregiverRecordId}/employment-status", w.ownerA, { path,
      body: { organizationId: w.orgA, employmentStatus, reason: "Synthetic change", lastDayWorked: today, effectiveDate: today, expectedStatus: "active", expectedPending: null } });
    const one = await save("on_leave");
    expect(one.status, JSON.stringify(one.body)).toBe(200);
    expect((await save("inactive")).status).toBe(409);
  });

  it("employment status: the Owner records a termination, the list and detail show it, a caregiver cannot, another agency cannot, and the shape is validated", async () => {
    const rec = (await db.admin.query("select id from ogevia.caregiver_records where linked_user_id = $1", [w.caregiverA2.userId])).rows[0].id;
    const path = { caregiverRecordId: rec };
    expect((await call("POST /v1/caregivers/{caregiverRecordId}/employment-status", w.caregiverA1, { path, body: { organizationId: w.orgA, employmentStatus: "terminated", reason: "Synthetic", lastDayWorked: "2027-01-05", effectiveDate: "2027-01-05" } })).status).toBeGreaterThanOrEqual(403);
    expect((await call("POST /v1/caregivers/{caregiverRecordId}/employment-status", w.ownerA, { path, body: { organizationId: w.orgA, employmentStatus: "fired", reason: "Synthetic" } })).status).toBe(400);
    expect((await call("POST /v1/caregivers/{caregiverRecordId}/employment-status", w.ownerA, { path, body: { organizationId: w.orgA, employmentStatus: "terminated", reason: "Synthetic" } })).status).toBeGreaterThanOrEqual(400);   // last day required
    expect((await call("POST /v1/caregivers/{caregiverRecordId}/employment-status", w.managerB, { path, body: { organizationId: w.orgB, employmentStatus: "terminated", reason: "Synthetic: cross tenant", lastDayWorked: "2026-12-01", effectiveDate: "2026-12-01" } })).status).toBe(404);
    const ok = await call("POST /v1/caregivers/{caregiverRecordId}/employment-status", w.ownerA, { path, body: { organizationId: w.orgA, employmentStatus: "terminated", reason: "Synthetic: end of contract", lastDayWorked: "2026-12-20", effectiveDate: "2026-12-20" } });
    expect(ok.status).toBe(200); expect(ok.body.result).toMatchObject({ applied: true, employmentStatus: "terminated" });
    const detail = await call("GET /v1/caregivers/{caregiverRecordId}/employment-status", w.ownerA, { path, query: { organizationId: w.orgA } });
    expect(detail.body.employment).toMatchObject({ employmentStatus: "terminated", separated: true, lastDayWorked: "2026-12-20" });
    const list = await call("GET /v1/caregiver-employment", w.ownerA, { query: { organizationId: w.orgA } });
    expect(list.body.employment.some((e: any) => e.caregiverRecordId === rec && e.employmentStatus === "terminated")).toBe(true);
    expect((await call("GET /v1/caregiver-employment", w.caregiverA1, { query: { organizationId: w.orgA } })).status).toBeGreaterThanOrEqual(403);
    expect((await call("GET /v1/caregiver-employment", w.managerB, { query: { organizationId: w.orgB } })).body.employment.some((e: any) => e.caregiverRecordId === rec)).toBe(false);
  });

  it("0181 reinstatement over HTTP: a terminated caregiver waits for the signed return-to-work form; the detail says what is needed; with the form the same call reactivates", async () => {
    const rec = (await db.admin.query("select id from ogevia.caregiver_records where linked_user_id = $1", [w.caregiverA3.userId])).rows[0].id as string;
    const path = { caregiverRecordId: rec };
    await satisfyHardRequirements(db, w.orgA, rec, w.ownerA.userId);                                                    // nothing else is waiting: only the form stands in the way
    const day = (await db.admin.query("select (now() at time zone o.timezone)::date::text d from ogevia.organizations o where o.id = $1", [w.orgA])).rows[0].d as string;
    const post = (a: Actor, body: object) => call("POST /v1/caregivers/{caregiverRecordId}/employment-status", a, { path, body: { organizationId: w.orgA, ...body } });
    expect((await post(w.ownerA, { employmentStatus: "terminated", reason: "Synthetic: end of contract", lastDayWorked: day, effectiveDate: day })).status).toBe(200);
    const detail = async (a: Actor = w.ownerA, org = w.orgA) => call("GET /v1/caregivers/{caregiverRecordId}/employment-status", a, { path, query: { organizationId: org } });
    const d = (await detail()).body.employment.reinstatement;
    expect(d).toMatchObject({ kind: "return_to_work", daysSince: 0, formName: "Return to work form", formState: "missing", documentId: null });
    expect((await detail(w.managerB, w.orgB)).status).toBe(404);
    const refused = await post(w.ownerA, { employmentStatus: "active", reason: "Synthetic: rehired" });
    expect(refused.status).toBe(409);
    expect(refused.body.error.message).toBe("Upload the signed return-to-work form before reactivating this caregiver");
    const direct = await call("POST /v1/caregivers/{caregiverRecordId}/approve", w.ownerA, { path, body: { organizationId: w.orgA } });
    expect(direct.status).toBe(409);                                                                                    // the other way out of inactive obeys the same rule
    expect(direct.body.error.message).toMatch(/^This caregiver resigned or was terminated\. Use Reactivate \/ rehire under Employment status/);
    const requested = await call("POST /v1/documents/requests", w.ownerA, { body: { organizationId: w.orgA, caregiverRecordId: rec, documentTypeId: d.documentTypeId } });
    expect(requested.status, JSON.stringify(requested.body)).toBeLessThan(300);
    const doc = (await detail()).body.employment.reinstatement.documentId as string;
    expect(doc).toMatch(/^[0-9a-f-]{36}$/);
    await db.admin.query(`insert into ogevia.document_versions (organization_id, document_id, version_number, object_key, content_type, byte_size, sha256, uploaded_by)
      values ($1,$2,1,$3,'application/pdf',1234,$4,$5)`, [w.orgA, doc, `${w.orgA}/documents/${doc}/${randomUUID()}`, "b".repeat(64), w.ownerA.userId]);
    expect((await detail()).body.employment.reinstatement.formState).toBe("uploaded");
    const back = await post(w.ownerA, { employmentStatus: "active", reason: "Synthetic: rehired" });
    expect(back.status, JSON.stringify(back.body)).toBe(200);
    expect(back.body.result).toMatchObject({ applied: true, employmentStatus: "active" });
    expect((await detail()).body.employment).toMatchObject({ employmentStatus: "active", reinstatement: null });
    expect((await db.admin.query("select kind from ogevia.caregiver_reinstatements where caregiver_record_id = $1", [rec])).rows).toEqual([{ kind: "return_to_work" }]);
  });

  it("0167 data management over HTTP: bulk cancel and archive, restore, history, client closure; a caregiver and another agency are refused; bad shapes are 400", async () => {
    const fx = await freshClient(db, w, w.caregiverA1, 100000, w.orgA, { before: 40, after: 60 });
    const shift = async (days: number) => (await db.admin.query(`insert into ogevia.shifts (organization_id, client_id, service_id, starts_at, ends_at, status)
      values ($1,$2,$3,(now() + make_interval(days => $4))::date + interval '9 hours',(now() + make_interval(days => $4))::date + interval '11 hours','scheduled') returning id`, [w.orgA, fx.client, fx.service, days])).rows[0].id as string;
    const [a, b] = [await shift(40), await shift(41)];
    const body = (extra: object) => ({ organizationId: w.orgA, ...extra });
    expect((await call("POST /v1/shift-actions/bulk-cancel", w.caregiverA1, { body: body({ shiftIds: [a], reason: "Synthetic: no", archive: true }) })).status).toBeGreaterThanOrEqual(403);
    expect((await call("POST /v1/shift-actions/bulk-cancel", w.managerB, { body: body({ shiftIds: [a], reason: "Synthetic: cross", archive: true }) })).body.result).toBeUndefined();
    expect((await call("POST /v1/shift-actions/bulk-cancel", w.ownerA, { body: body({ shiftIds: [], reason: "Synthetic", archive: true }) })).status).toBe(400);
    expect((await call("POST /v1/shift-actions/bulk-cancel", w.ownerA, { body: body({ shiftIds: ["x"], reason: "Synthetic", archive: true }) })).status).toBe(400);
    expect((await call("POST /v1/shift-actions/bulk-cancel", w.ownerA, { body: body({ shiftIds: [a], reason: "", archive: true }) })).status).toBe(400);
    const done = await call("POST /v1/shift-actions/bulk-cancel", w.ownerA, { body: body({ shiftIds: [a, b], reason: "Synthetic: obsolete", archive: true }) });
    expect(done.status).toBe(200); expect(done.body.result).toMatchObject({ cancelled: 2, archived: 2, skipped: 0 });
    const from = new Date(Date.now() + 30 * 864e5).toISOString().slice(0, 10), to = new Date(Date.now() + 50 * 864e5).toISOString().slice(0, 10);
    const hist = await call("GET /v1/records-history", w.ownerA, { query: { organizationId: w.orgA, kind: "shifts", from, to } });
    expect(hist.body.records.filter((r: any) => [a, b].includes(r.id)).length).toBe(2);
    expect((await call("GET /v1/records-history", w.caregiverA1, { query: { organizationId: w.orgA, kind: "shifts", from, to } })).status).toBeGreaterThanOrEqual(403);
    expect((await call("GET /v1/records-history", w.ownerA, { query: { organizationId: w.orgA, kind: "nonsense", from, to } })).status).toBe(400);
    const back = await call("POST /v1/shift-actions/restore", w.ownerA, { body: body({ shiftIds: [a], reason: "Synthetic: needed" }) });
    expect(back.body.result).toMatchObject({ restored: 1, skipped: 0 });
    const imp = await call("GET /v1/clients/{clientId}/closure-impact", w.ownerA, { path: { clientId: fx.client }, query: { organizationId: w.orgA } });
    expect(imp.status).toBe(200); expect(imp.body.impact).toHaveProperty("futureShifts");
    expect((await call("GET /v1/clients/{clientId}/closure-impact", w.managerB, { path: { clientId: fx.client }, query: { organizationId: w.orgB } })).status).toBe(404);
    expect((await call("POST /v1/clients/{clientId}/close-service", w.ownerA, { path: { clientId: fx.client }, body: body({ status: "active", reason: "Synthetic" }) })).status).toBe(400);
    const closed = await call("POST /v1/clients/{clientId}/close-service", w.ownerA, { path: { clientId: fx.client }, body: body({ status: "inactive", reason: "Synthetic: service ended", endFutureWork: true }) });
    expect(closed.status).toBe(200); expect(closed.body.result).toHaveProperty("shiftsCancelled");
    const auth = (await db.admin.query("select id from ogevia.client_authorizations where client_id = $1 and deleted_at is null limit 1", [fx.client])).rows[0]?.id;
    if (auth) {
      expect((await call("POST /v1/authorizations/{authorizationId}/void", w.caregiverA1, { path: { authorizationId: auth }, body: body({ reason: "Synthetic: no" }) })).status).toBeGreaterThanOrEqual(403);
      expect((await call("POST /v1/authorizations/{authorizationId}/void", w.ownerA, { path: { authorizationId: auth }, body: body({ reason: "Synthetic: entered in error" }) })).status).toBe(200);
      expect((await call("POST /v1/authorizations/{authorizationId}/restore", w.ownerA, { path: { authorizationId: auth }, body: body({ reason: "Synthetic: it was right" }) })).status).toBe(200);
    }
  });

  it("0182: the sign-in profile tells a caregiver their own hire type, and nobody else's", async () => {
    const mine = async (a: Actor) => (await call("GET /v1/me", a)).body.memberships.find((m: any) => m.organizationId === (a === w.caregiverB1 ? w.orgB : w.orgA));
    const set = (a: Actor, v: string | null) => db.admin.query("update ogevia.caregiver_records set hire_type = $2 where linked_user_id = $1", [a.userId, v]);
    await set(w.caregiverA1, "eor"); await set(w.caregiverB1, "direct_hire");
    expect((await mine(w.caregiverA1)).hireType).toBe("eor");
    expect((await mine(w.caregiverB1)).hireType).toBe("direct_hire");                       // each caregiver gets their own, never another person's or another agency's
    await set(w.caregiverA1, null);
    expect((await mine(w.caregiverA1)).hireType).toBeNull();                                // not set: the screen keeps My clients
    expect("hireType" in (await mine(w.ownerA))).toBe(false);                               // office roles are not given one
  });
});
