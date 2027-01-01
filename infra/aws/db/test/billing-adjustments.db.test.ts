// 0168 Billing review adjustments (owner direction 2026-12-26). SYNTHETIC data only.
import { readdirSync, readFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { approveForService, asActor, createTestDb, expectPgError, freshClient, seedWorld, signedVisit, type Actor, type TestDb, type World } from "./harness.js";

let db: TestDb;
let w: World;
const PENDING = new URL("../pending/migrations/", import.meta.url);
const runSql = async (sql: string) => { const c = await db.admin.connect(); try { await c.query("begin"); await c.query("set local role ogevia_owner"); await c.query(sql); await c.query("commit"); } catch (e) { await c.query("rollback"); throw e; } finally { c.release(); } };
beforeAll(async () => {
  db = await createTestDb({ includeLiveTest: true });
  w = await seedWorld(db, 800);
  await approveForService(db, w, w.caregiverA3, w.serviceA);
  for (const f of readdirSync(PENDING).filter((x) => x.endsWith(".sql")).sort()) await runSql(readFileSync(new URL(f, PENDING), "utf8"));
}, 240_000);
afterAll(async () => db?.drop());

const q = async (a: Actor, sql: string, params: unknown[] = []) => asActor(db, a.sub, async (c) => (await c.query(sql, params)).rows as any[]);
const admin = (sql: string, params: unknown[] = []) => db.admin.query(sql, params);
const approveAdj = (a: Actor, visit: string, o: { minutes?: number | null; inAt?: string | null; outAt?: string | null; basis?: string; reason?: string | null }) =>
  q(a, "select ogevia_api.approve_visit_billing_adjusted($1,$2,$3::timestamptz,$4::timestamptz,$5,$6,null) as id",
    [visit, o.minutes ?? null, o.inAt ?? null, o.outAt ?? null, o.basis ?? "manual", o.reason === undefined ? null : o.reason]).then((r) => r[0].id as string);
const saveProposal = (a: Actor, visit: string, minutes: number, reason: string | null, basis = "manual") =>
  q(a, "select ogevia_api.save_visit_billing_proposal($1,$2,null,null,$3,$4,null) as id", [visit, minutes, basis, reason]).then((r) => r[0].id as string);
const context = async (visit: string, a: Actor = w.managerA) => (await q(a, "select * from ogevia_api.list_billing_adjustment_context($1, '2000-01-01', '2100-01-01')", [w.orgA])).find((r) => r.visit_id === visit);
const approval = async (visit: string) => (await admin("select * from ogevia.billing_approvals where visit_id = $1 and voided_at is null", [visit])).rows[0];
const adjustment = async (visit: string) => (await admin("select * from ogevia.billing_rounding_adjustments where visit_id = $1 and voided_at is null", [visit])).rows[0];
/** A scheduled shift of `minutes` linked to the visit (fixture; not a product path). */
async function schedule(visit: string, minutes: number) {
  const v = (await admin("select organization_id, client_id, service_id, time_in from ogevia.service_visits where id = $1", [visit])).rows[0];
  const c = await db.admin.connect();
  try {
    await c.query("set session_replication_role = replica");
    const s = (await c.query("insert into ogevia.shifts (organization_id, client_id, service_id, starts_at, ends_at) values ($1,$2,$3,$4::timestamptz, $4::timestamptz + make_interval(mins => $5)) returning id", [v.organization_id, v.client_id, v.service_id, v.time_in, minutes])).rows[0].id;
    await c.query("update ogevia.service_visits set scheduled_shift_id = $2 where id = $1", [visit, s]);
  } finally { await c.query("set session_replication_role = origin"); c.release(); }
}
async function visitOf(minutes: number, auth = 6000) {
  const own = await freshClient(db, w, w.caregiverA3, auth);
  return (await signedVisit(db, w.caregiverA3, w, minutes, w.orgA, own.client, own.service)).visit;
}

describe("billing review: scheduled, EVV and billing time stay separate", () => {
  it("approving the eligible time as is needs no reason and changes nothing about the visit", async () => {
    const visit = await visitOf(30);
    const before = (await admin("select time_in, time_out, worked_minutes, billable_minutes from ogevia.service_visits where id = $1", [visit])).rows[0];
    await approveAdj(w.managerA, visit, { minutes: 30 });
    expect((await approval(visit)).approved_minutes).toBe(30);
    expect(await adjustment(visit)).toBeUndefined();
    expect((await admin("select time_in, time_out, worked_minutes, billable_minutes from ogevia.service_visits where id = $1", [visit])).rows[0]).toEqual(before);
  });
  it("billing less than the eligible time needs a reason; it is approved as given and the worked time is untouched", async () => {
    const visit = await visitOf(40);
    await expectPgError(approveAdj(w.managerA, visit, { minutes: 30 }), "OGV22", /reason/i);
    await approveAdj(w.managerA, visit, { minutes: 30, reason: "Synthetic: the last ten minutes were waiting time" });
    expect((await approval(visit)).approved_minutes).toBe(30);
    expect((await admin("select worked_minutes from ogevia.service_visits where id = $1", [visit])).rows[0].worked_minutes).toBe(40);
  });
  it("the scheduled duration can be used when it is more than the worked time: the difference is a manual adjustment, with the reason, and the audit holds original and adjusted values", async () => {
    const visit = await visitOf(29);
    await schedule(visit, 30);
    const ctx = await context(visit);
    expect(ctx).toMatchObject({ scheduled_minutes: 30, short_visit: false, exceeds_scheduled: false });
    await expectPgError(approveAdj(w.managerA, visit, { basis: "scheduled_duration" }), "OGV22", /reason/i);
    const id = await approveAdj(w.managerA, visit, { basis: "scheduled_duration", reason: "Synthetic: arrived 2:46 for a 2:45 start; care delivered for the full visit" });
    expect(await approval(visit)).toMatchObject({ approved_minutes: 29 });
    expect(await adjustment(visit)).toMatchObject({ adjustment_kind: "manual", adjustment_minutes: 1, proposed_minutes: 30, base_minutes: 29, policy_id: null, basis: "scheduled_duration" });
    const audit = (await admin("select before_state, after_state, reason from ogevia.audit_events where action = 'billing.approved' and entity_id = $1", [id])).rows[0];
    expect(audit.before_state).toMatchObject({ scheduledMinutes: 30, workedMinutes: 29, eligibleMinutes: 29 });
    expect(audit.after_state).toMatchObject({ approved_minutes: 29, adjustment_minutes: 1, billed_minutes: 30, basis: "scheduled_duration" });
    expect(audit.reason).toMatch(/2:46/);
  });
  it("billing cannot go above both the worked time and the scheduled duration", async () => {
    const visit = await visitOf(30);
    await schedule(visit, 30);
    await expectPgError(approveAdj(w.managerA, visit, { minutes: 45, reason: "Synthetic" }), "OGV22", /more than the worked time or the scheduled duration/i);
  });
  it("a billing start and end set the minutes (from the total elapsed time, not each punch) and are recorded with the adjustment", async () => {
    const visit = await visitOf(29);
    const t = (await admin("select time_in from ogevia.service_visits where id = $1", [visit])).rows[0].time_in as Date;
    await schedule(visit, 30);
    await approveAdj(w.managerA, visit, { inAt: t.toISOString(), outAt: new Date(t.getTime() + 30 * 60000).toISOString(), reason: "Synthetic: billing window equals the scheduled visit" });
    expect(await adjustment(visit)).toMatchObject({ proposed_minutes: 30, adjustment_minutes: 1, basis: "manual" });
    expect(new Date((await adjustment(visit)).proposed_time_in).getTime()).toBe(t.getTime());
    const bad = await visitOf(29);
    await expectPgError(approveAdj(w.managerA, bad, { inAt: t.toISOString(), outAt: t.toISOString(), reason: "Synthetic" }), "OGV22", /end must be after/i);
  });
});

describe("short and long visits are reviewed, never approved silently", () => {
  it.each([1, 4, 7])("a %i-minute visit cannot be approved without a documented review reason", async (m) => {
    const visit = await visitOf(m);
    expect((await context(visit))?.short_visit).toBe(true);
    await expectPgError(approveAdj(w.managerA, visit, { minutes: m }), "OGV22", /reason/i);
    await approveAdj(w.managerA, visit, { minutes: m, reason: "Synthetic: client declined further care; reviewed with the caregiver" });
    expect((await approval(visit)).approved_minutes).toBe(m);
  });
  it("a visit longer than scheduled is flagged and a reason is required; management decides the eligible time and the worked time is kept", async () => {
    const visit = await visitOf(45);
    await schedule(visit, 30);
    expect((await context(visit))?.exceeds_scheduled).toBe(true);
    await expectPgError(approveAdj(w.managerA, visit, { minutes: 45 }), "OGA03", /management override/i);
    await approveAdj(w.managerA, visit, { minutes: 30, reason: "Synthetic: only the scheduled 30 minutes are authorized for billing" });
    expect((await approval(visit)).approved_minutes).toBe(30);
    expect((await admin("select worked_minutes from ogevia.service_visits where id = $1", [visit])).rows[0].worked_minutes).toBe(45);
  });
});

describe("the shift duration is the normal limit; more needs the management override", () => {
  it("a manager cannot bill above the scheduled duration, the Owner can with a reason, and neither can bill care that was not delivered", async () => {
    const visit = await visitOf(45);
    await schedule(visit, 30);
    await expectPgError(approveAdj(w.managerA, visit, { minutes: 40, reason: "Synthetic: extra care" }), "OGA03", /management override/i);
    await expectPgError(saveProposal(w.managerA, visit, 40, "Synthetic: extra care"), "OGA03", /management override/i);
    await expectPgError(approveAdj(w.ownerA, visit, { minutes: 50, reason: "Synthetic: more than worked" }), "OGV22", /more than the worked time/i);
    await expectPgError(approveAdj(w.ownerA, visit, { minutes: 40 }), "OGV22", /reason/i);
    await approveAdj(w.ownerA, visit, { minutes: 40, reason: "Synthetic: the client needed extra help; documented with the family" });
    expect((await approval(visit)).approved_minutes).toBe(40);
    expect((await admin("select after_state from ogevia.audit_events where action = 'billing.approved' order by occurred_at desc limit 1")).rows[0].after_state).toMatchObject({ override: true });
  });
});

describe("limits", () => {
  it("an increase cannot take the month past the authorization", async () => {
    const own = await freshClient(db, w, w.caregiverA3, 30);
    const visit = (await signedVisit(db, w.caregiverA3, w, 29, w.orgA, own.client, own.service)).visit;
    await schedule(visit, 30);
    // 29 used of 30: one minute of room, so the scheduled 30 fits
    await approveAdj(w.managerA, visit, { basis: "scheduled_duration", reason: "Synthetic: within the authorization" });
    expect((await adjustment(visit)).adjustment_minutes).toBe(1);
    const own2 = await freshClient(db, w, w.caregiverA3, 29);
    const v2 = (await signedVisit(db, w.caregiverA3, w, 29, w.orgA, own2.client, own2.service)).visit;
    await schedule(v2, 30);
    await expectPgError(approveAdj(w.managerA, v2, { basis: "scheduled_duration", reason: "Synthetic: no room" }), "OGC09", /authorization has only 0 minutes left/i);
    expect(await approval(v2)).toBeUndefined();
  });
  it("permission: a caregiver cannot approve or save a billing time; no rounding policy is needed for a manual adjustment", async () => {
    const visit = await visitOf(29);
    await schedule(visit, 30);
    await expectPgError(approveAdj(w.caregiverA3, visit, { minutes: 29 }), "OGA03", /permission/i);
    await expectPgError(saveProposal(w.caregiverA3, visit, 29, "Synthetic"), "OGA03", /permission/i);
    expect((await admin("select count(*)::int n from ogevia.billing_rounding_policies where organization_id = $1", [w.orgA])).rows[0].n).toBe(0);
    await approveAdj(w.managerA, visit, { basis: "scheduled_duration", reason: "Synthetic: no payer policy configured" });
    expect((await adjustment(visit)).adjustment_kind).toBe("manual");
  });
  it("another agency's manager cannot see or approve the visit", async () => {
    const visit = await visitOf(29);
    await expectPgError(approveAdj(w.managerB, visit, { minutes: 29 }), "OGN04", /not found/i);
    expect(await context(visit, w.managerB)).toBeUndefined();
  });
});

describe("Save changes, approve, void", () => {
  it("a proposal is saved without approving, replaced by a newer one, and used up by the approval", async () => {
    const visit = await visitOf(29);
    await schedule(visit, 30);
    await saveProposal(w.managerA, visit, 28, "Synthetic first idea");
    await saveProposal(w.managerA, visit, 30, "Synthetic second idea", "manual");
    expect(await context(visit)).toMatchObject({ proposal_minutes: 30, proposal_reason: "Synthetic second idea" });
    expect(await approval(visit)).toBeUndefined();
    expect((await admin("select count(*)::int n from ogevia.visit_billing_proposals where visit_id = $1", [visit])).rows[0].n).toBe(2);
    await expectPgError(saveProposal(w.managerA, visit, 30, null), "OGV22", /reason/i);
    await approveAdj(w.managerA, visit, { minutes: 30, reason: "Synthetic: approved" });
    expect((await context(visit))?.proposal_minutes).toBeNull();
    await expectPgError(admin("update ogevia.visit_billing_proposals set reason = 'x' where visit_id = $1", [visit]), "OGC09", /append-only/i);
  });
  it("voiding the approval voids its manual adjustment, keeps both as history, and the visit can be approved again", async () => {
    const visit = await visitOf(29);
    await schedule(visit, 30);
    const id = await approveAdj(w.managerA, visit, { basis: "scheduled_duration", reason: "Synthetic: scheduled time" });
    await q(w.managerA, "select ogevia_api.void_billing_approval($1, 'Synthetic: wrong visit', null)", [id]);
    expect(await adjustment(visit)).toBeUndefined();
    expect((await admin("select count(*)::int n from ogevia.billing_rounding_adjustments where visit_id = $1 and voided_at is not null", [visit])).rows[0].n).toBe(1);
    await approveAdj(w.managerA, visit, { minutes: 29 });
    expect((await approval(visit)).approved_minutes).toBe(29);
  });
});

describe("an active approval cannot stay valid when the billable minutes go to zero or below what was approved", () => {
  it("the visit's billable minutes cannot be lowered under an active approval until it is voided", async () => {
    const visit = await visitOf(30);
    const id = await approveAdj(w.managerA, visit, { minutes: 30 });
    // The submitted-visit lock (0005) already refuses this; with that one trigger off, the new guard still refuses it.
    await runSql("alter table ogevia.service_visits disable trigger service_visits_guard_update");
    try {
      await expectPgError(admin("update ogevia.service_visits set billable_minutes = 0 where id = $1", [visit]), "OGC09", /void the billing approval/i);
      await q(w.managerA, "select ogevia_api.void_billing_approval($1, 'Synthetic: correction', null)", [id]);
      await admin("update ogevia.service_visits set billable_minutes = 0 where id = $1", [visit]);
    } finally { await runSql("alter table ogevia.service_visits enable trigger service_visits_guard_update"); }
  });
  it("an approval that already has more minutes than the visit now allows is flagged, and zero-minute visits cannot be approved", async () => {
    const visit = await visitOf(30);
    await approveAdj(w.managerA, visit, { minutes: 30 });
    const c = await db.admin.connect();
    try { await c.query("set session_replication_role = replica"); await c.query("update ogevia.service_visits set billable_minutes = 0 where id = $1", [visit]); } finally { await c.query("set session_replication_role = origin"); c.release(); }
    expect((await context(visit))?.approval_invalid).toBe(true);
    const zero = await visitOf(30);
    const c2 = await db.admin.connect();
    try { await c2.query("set session_replication_role = replica"); await c2.query("update ogevia.service_visits set billable_minutes = 0 where id = $1", [zero]); } finally { await c2.query("set session_replication_role = origin"); c2.release(); }
    await expectPgError(approveAdj(w.managerA, zero, { minutes: 1, reason: "Synthetic" }), "OGC09", /no billable minutes/i);
  });
});

describe("authorization reconciliation (Monthly hours & billing) matches the billed time", () => {
  /** One fresh client/service/authorization so the month summary holds only this visit. */
  const monthRow = async (visit: string) => {
    const v = (await admin("select client_id, service_id, to_char(time_in at time zone 'America/Los_Angeles', 'YYYY-MM-01') as m from ogevia.service_visits where id = $1", [visit])).rows[0];
    return (await q(w.managerA, "select * from ogevia_api.list_monthly_service_summary($1, $2::date, $3)", [w.orgA, v.m, v.client_id])).find((r) => r.service_id === v.service_id);
  };
  const used = (r: any) => r.hours_billable_minutes + r.hours_rounding_minutes;
  it("billing less than worked: the approval holds the billed minutes, the authorization still counts the delivered (worked) minutes, nothing is double counted, and voiding changes nothing in the month", async () => {
    const visit = await visitOf(40);
    const before = await monthRow(visit);
    expect(used(before)).toBe(40);
    const id = await approveAdj(w.managerA, visit, { minutes: 30, reason: "Synthetic: waiting time not billed" });
    expect((await approval(visit)).approved_minutes).toBe(30);
    expect(await adjustment(visit)).toBeUndefined();         // billing less creates no authorization adjustment
    const after = await monthRow(visit);
    expect(after.worked_minutes).toBe(40);
    expect(used(after)).toBe(40);                            // delivered time stays counted: never frees authorization by billing less
    await q(w.managerA, "select ogevia_api.void_billing_approval($1, 'Synthetic: correction', null)", [id]);
    expect(used(await monthRow(visit))).toBe(40);
  });
  it("billing more than worked (scheduled duration): the authorization uses the billed minutes, the extra is its own line, and worked time is untouched", async () => {
    const visit = await visitOf(20);
    await schedule(visit, 30);
    await approveAdj(w.managerA, visit, { minutes: 30, basis: "scheduled_duration", reason: "Synthetic: scheduled duration" });
    const after = await monthRow(visit);
    expect(after.worked_minutes).toBe(20);
    expect(after.hours_rounding_minutes).toBe(10);
    expect(used(after)).toBe(30);
    const vid = (await adjustment(visit)).id;
    const apr = (await approval(visit)).id;
    await q(w.managerA, "select ogevia_api.void_billing_approval($1, 'Synthetic: correction', null)", [apr]);
    const voided = await monthRow(visit);
    expect(voided.hours_rounding_minutes).toBe(0);           // voiding the approval voids its adjustment: the month returns to worked time
    expect(used(voided)).toBe(20);
    expect(vid).toBeTruthy();
  });
});
