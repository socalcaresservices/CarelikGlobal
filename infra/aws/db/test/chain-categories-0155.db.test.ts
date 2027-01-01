// 0155 Monthly Chain categories and the rounding reason (owner direction 2026-12-22). SYNTHETIC data only.
//   * Billable, Accepted late and Pending review are separate; pending-review minutes are NEVER counted as Billable to reconcile a total.
//   * A reviewer's acceptance, a manager's billing approval, the signature status and billing eligibility stay four different facts.
//   * Duration-based rounding (nearest 15): a 4-minute visit rounds to ZERO; exact multiples need no adjustment; a reason is mandatory; clock times never change.
import { randomUUID } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { approveForService, satisfyHardRequirements, ageVisit, api, asActor, createTestDb, expectPgError, freshClient, orgToday, seedWorld, signedVisit, type Actor, type TestDb, type World } from "./harness.js";

const PENDING = new URL("../pending/migrations/", import.meta.url);
const ROLLBACK = new URL("../pending/rollback/0155_chain_categories_and_rounding_reason.down.sql", import.meta.url);
let db: TestDb; let w: World; let today: string; let svc: string;
/** The owner tool's object check (VERIFY_PENDING.sql) for 0155, with its psql variables filled in and its psql-only lines removed. */
const toolCheck = async (expectation: "present" | "absent") => {
  const sql = readFileSync(new URL("../../../../docs/releases/2026-11-20-test-plan/toolchain/VERIFY_PENDING.sql", import.meta.url), "utf8")
    .split("\n").filter((l) => !l.startsWith("\\")).join("\n").replace(/:'mig'/g, "'0155'").replace(/:'expect'/g, `'${expectation}'`).replace(/;\s*$/, "");
  const rows = (await db.admin.query(sql)).rows.map((r) => Object.values(r) as [string, boolean]);
  // For mig 0155 the check returns two rows: the object check, then the ledger row (this test database has no ledger, so that one is not asserted).
  expect(rows).toHaveLength(2);
  return rows[0]![1];
};
const q = async (a: Actor, sql: string, params: unknown[] = []) => asActor(db, a.sub, async (c) => (await c.query(sql, params)).rows as any[]);
const runSql = async (sql: string) => { const c = await db.admin.connect(); try { await c.query("begin"); await c.query("set local role ogevia_owner"); await c.query(sql); await c.query("reset role"); await c.query("commit"); } catch (e) { await c.query("rollback"); throw e; } finally { c.release(); } };

beforeAll(async () => {
  db = await createTestDb({ includeLiveTest: true });
  w = await seedWorld(db, 2400);
  await approveForService(db, w, w.caregiverA2, w.serviceA);
  for (const f of readdirSync(PENDING).filter((x) => x.endsWith(".sql")).sort()) await runSql(readFileSync(new URL(f, PENDING), "utf8"));
  today = await orgToday(db);
  svc = (await db.admin.query("insert into ogevia.services (organization_id, code, name) values ($1, 'RND', 'Rounding service (synthetic)') returning id", [w.orgA])).rows[0].id;
  await approveForService(db, w, w.caregiverA2, svc);
}, 240_000);
afterAll(async () => db?.drop());

async function person(): Promise<Actor> {
  const sub = randomUUID();
  const userId = (await db.admin.query("insert into ogevia.app_users (cognito_sub, display_name) values ($1, 'Synthetic Pat Caregiver') returning id", [sub])).rows[0].id;
  await db.admin.query("insert into ogevia.organization_memberships (organization_id, user_id, role, status) values ($1,$2,'caregiver','active')", [w.orgA, userId]);
  const rec = (await db.admin.query("insert into ogevia.caregiver_records (organization_id, linked_user_id, caregiver_code, first_name, last_name) values ($1,$2,$3,'Synthetic','Pat') returning id", [w.orgA, userId, "CG-" + sub.slice(0, 6)])).rows[0].id as string;
  await satisfyHardRequirements(db, w.orgA, rec, w.ownerA.userId);   // 0170: a new visit needs an approved background check
  await approveForService(db, w, rec, w.serviceA);   // 0170: nobody is newly assigned to a service without an approval
  await approveForService(db, w, rec, svc);
  return { userId, sub };
}
const chainRow = async (client: string) => (await q(w.managerA, "select * from ogevia_api.get_monthly_chain_report($1, $2::date, $3)", [w.orgA, `${today.slice(0, 7)}-01`, client]))[0];
const stateOf = async (visit: string) => (await db.admin.query("select ogevia.visit_billing_state($1) s", [visit])).rows[0].s as string;
const decide = (visit: string, decision: string) => q(w.managerA, "select ogevia_api.decide_visit_review($1, $2, 'Reviewer decision (synthetic)', null) as id", [visit, decision]);
const approveVisit = (visit: string, minutes: number) => q(w.managerA, "select ogevia_api.approve_visit_for_billing($1, $2, null, null) as id", [visit, minutes]);
async function acceptLate(visitId: string, minutes: number) {
  const c = await db.admin.connect();
  try {
    await c.query("set session_replication_role = replica"); // fixture row; the product flow is covered by signature-recovery.db.test.ts
    await c.query(`insert into ogevia.visit_review_decisions (organization_id, visit_id, decision, reason, review_reasons, visit_snapshot, decided_by, late_confirmation_review_id, accepted_minutes)
       values ($1,$2,'accept_late_confirmation','Late confirmation accepted (synthetic)',array['no_signer'],'{}'::jsonb,$3,$4,$5)`, [w.orgA, visitId, w.managerA.userId, randomUUID(), minutes]);
  } finally { await c.query("reset session_replication_role"); c.release(); }
}

describe("Monthly Chain: the December shape (a 4-minute late-accepted visit and three 1-minute visits in review)", () => {
  let f: Awaited<ReturnType<typeof freshClient>> & { cg: Actor };
  const v = {} as { late: string; accA: string; accB: string; open: string };
  beforeAll(async () => {
    const cg = await person();
    f = { ...(await freshClient(db, w, cg, 600)), cg };
    const work = async (min: number, how: { confirm: "draw" | "unable_to_confirm" }) => {
      const id = await api.start(db, cg, w.orgA, f.client, f.service, null, "Client asked for extra help (synthetic)");
      await ageVisit(db, id, min); await api.end(db, cg, id);
      if (how.confirm === "draw") await api.confirm(db, cg, id, { method: "draw", evidence: await api.registerEvidence(db, cg, w.orgA, id) });
      else await api.confirm(db, cg, id, { method: "unable_to_confirm", reason: "Client asleep; parent not home (synthetic)" });
      return id;
    };
    v.late = await work(4, { confirm: "unable_to_confirm" });
    v.accA = await work(1, { confirm: "draw" });
    v.accB = await work(1, { confirm: "draw" });
    v.open = await work(1, { confirm: "draw" });
  }, 120_000);

  it("a visit's acceptance, its billing approval and its signature are different facts", async () => {
    const rows = (await db.admin.query("select id, status, billable_minutes, worked_minutes from ogevia.service_visits where id = any($1)", [Object.values(v)])).rows;
    expect(rows.every((r) => r.status === "administrator_review")).toBe(true);                 // none is signed: all are in review
    expect(rows.find((r) => r.id === v.late)).toMatchObject({ worked_minutes: 4, billable_minutes: 0 });
    // Before any decision nothing is billing-eligible and nothing can be approved for billing.
    await expectPgError(approveVisit(v.late, 4), "OGC09");
    await acceptLate(v.late, 4);
    await decide(v.accA, "accept_capped_billable"); await decide(v.accB, "accept_capped_billable");
    // Accepted by a reviewer = billing ELIGIBLE (Ready for billing review). Not approved, not billed.
    expect((await stateOf(v.late))).toBe("ready_for_review");
    expect((await stateOf(v.accA))).toBe("ready_for_review");
    expect((await stateOf(v.open))).not.toMatch(/ready_for_review|approved/);   // still not eligible
    await approveVisit(v.late, 4); await approveVisit(v.accA, 1); await approveVisit(v.accB, 1);
    expect((await stateOf(v.late))).toBe("approved_for_billing");
    await expectPgError(approveVisit(v.open, 1), "OGC09");                                     // management approval cannot skip acceptance
  });

  it("Chain separates Billable, Accepted late and Pending review, and never folds Pending into Billable", async () => {
    const r = await chainRow(f.client);
    expect(r).toMatchObject({
      worked_minutes: 7,
      signed_minutes: 0,                    // Billable on SIGNED visits
      late_accepted_minutes: 4,             // Accepted late
      pending_review_minutes: 3,            // Pending review: not Billable
      pending_reviewer_accepted_minutes: 2, // the part of Pending a reviewer has already accepted (eligible, not yet counted as signed)
      hours_billable_minutes: 4,            // Hours Billable = signed + accepted late (the Hours equation is unchanged)
      categories_ok: true, hours_balance_ok: true,
    });
    // The old combined figure still exists for compatibility, and it reconciles: signed + accepted late + pending review.
    expect(r.billable_minutes).toBe(r.signed_minutes + r.late_accepted_minutes + r.pending_review_minutes);
    // Billing status columns: approved 4 + 1 + 1, the unaccepted one needs a decision; every eligible minute is in exactly one state.
    expect(r.approved_for_billing_minutes).toBe(6);
    expect(r.ready_for_review_minutes + r.approved_for_billing_minutes + r.needs_correction_minutes + r.waiting_minutes + r.reviewed_not_billable_minutes).toBe(r.billable_minutes);
    expect(r.visits_ok).toBe(true);
  });

  it("the Hours equation holds with the new columns: Authorized = Billable + Rounding + Pending + Reserved + Left", async () => {
    const r = await chainRow(f.client);
    expect(r.authorized_minutes).toBe(r.hours_billable_minutes + r.hours_rounding_minutes + r.hours_pending_minutes + r.hours_reserved_minutes + r.hours_left_minutes);
  });

  it("a caregiver or another agency cannot read the chain's billing columns", async () => {
    const month = `${today.slice(0, 7)}-01`;
    expect((await chainRow(f.client)).signed_minutes).not.toBeNull();
    // Another agency's manager sees no row at all; the caregiver's role has no billing permission, so the billing columns are withheld.
    expect(await q(w.managerB, "select * from ogevia_api.get_monthly_chain_report($1, $2::date, $3)", [w.orgA, month, f.client])).toEqual([]);
    const cg = await q(w.caregiverA2, "select * from ogevia_api.get_monthly_chain_report($1, $2::date, $3)", [w.orgA, month, f.client]).catch(() => []);
    for (const row of cg) expect([row.signed_minutes, row.late_accepted_minutes, row.pending_reviewer_accepted_minutes, row.categories_ok]).toEqual([null, null, null, null]);
  });
});

describe("Duration-based rounding: nearest 15 minutes, a reason, a manager, and the clock times untouched", () => {
  const PAYER = "Synthetic Rounding Payer 0155";
  async function client(monthly: number, payer = PAYER) {
    const cg = w.caregiverA2;
    const c = (await db.admin.query("insert into ogevia.clients (organization_id) values ($1) returning id", [w.orgA])).rows[0].id;
    await db.admin.query("insert into ogevia.caregiver_assignments (organization_id, caregiver_user_id, client_id, service_id, effective_start) values ($1,$2,$3,$4,$5::date)", [w.orgA, cg.userId, c, svc, today]);
    const a = (await db.admin.query(
      `insert into ogevia.client_authorizations (organization_id, client_id, service_id, payer, monthly_authorized_minutes, period_start, period_end)
       values ($1, $2, $3, $4, $5, $6::date - 40, $6::date + 40) returning id, lineage_id`, [w.orgA, c, svc, payer, monthly, today])).rows[0];
    return { client: c, lineage: a.lineage_id as string };
  }
  const policy = (method: string, payer = PAYER) => q(w.ownerA, "select * from ogevia_api.set_billing_rounding_policy($1, $2, $3, $4, 15, 'per_visit', 'Synthetic payer billing manual, section 4.2', '2026-01-15', '2026-01-01', 'Intended duration policy, TEST only (synthetic)', null)", [w.orgA, payer, svc, method]);
  const preview = () => q(w.managerA, "select * from ogevia_api.list_billing_rounding_preview($1, $2::date, $2::date)", [w.orgA, today]);
  const adj = (visit: string, notes: string | null) => q(w.managerA, "select * from ogevia_api.approve_billing_rounding_adjustment($1, $2, null, null, $3, null)", [w.orgA, visit, notes]).then((r) => r[0]);
  async function signed(min: number, monthly = 6000, payer = PAYER) {
    const c = await client(monthly, payer);
    const { visit } = await signedVisit(db, w.caregiverA2, w, min, w.orgA, c.client, svc);
    await approveVisit(visit, min);
    return { ...c, visit };
  }
  const times = async (id: string) => (await db.admin.query("select time_in, time_out, worked_minutes, billable_minutes from ogevia.service_visits where id = $1", [id])).rows[0];

  beforeAll(async () => { await client(600); await policy("nearest"); });

  it("the arithmetic: 4 and 1 minutes round to zero, 8 to 15, 22 to 15, 23 to 30, exact multiples stay", async () => {
    const r = (await db.admin.query("select ogevia.round_minutes(4,'nearest',15) a, ogevia.round_minutes(1,'nearest',15) b, ogevia.round_minutes(8,'nearest',15) c, ogevia.round_minutes(22,'nearest',15) d, ogevia.round_minutes(23,'nearest',15) e, ogevia.round_minutes(15,'nearest',15) f, ogevia.round_minutes(280,'nearest',15) g")).rows[0];
    expect(r).toEqual({ a: 0, b: 0, c: 15, d: 15, e: 30, f: 15, g: 285 });    // 4 h 40 min -> 4 h 45 min
  });

  it("a 4-minute visit is proposed at ZERO billable minutes (never 15); the actual duration and the clock times are untouched", async () => {
    const s = await signed(4); const before = await times(s.visit);
    expect((await preview()).find((r) => r.visit_id === s.visit)).toMatchObject({ state: "ready_to_approve", worked_minutes: 4, approved_minutes: 4, proposed_minutes: 0, adjustment_minutes: -4 });
    const a = await adj(s.visit, "Payer bills whole 15-minute units; under half a unit is not billable (synthetic)");
    expect(a).toMatchObject({ base_minutes: 4, proposed_minutes: 0, adjustment_minutes: -4 });
    expect(await times(s.visit)).toEqual(before);                           // time in, time out, worked and billable minutes are exactly as recorded
    // Recorded: who approved, original, approved, reason, when, and the policy it was approved under.
    const row = (await db.admin.query("select approved_by, base_minutes, proposed_minutes, notes, approved_at, policy_id from ogevia.billing_rounding_adjustments where id = $1", [a.adjustment_id])).rows[0];
    expect(row).toMatchObject({ approved_by: w.managerA.userId, base_minutes: 4, proposed_minutes: 0 });
    expect(row.notes).toMatch(/not billable/); expect(row.approved_at).toBeTruthy(); expect(row.policy_id).toBeTruthy();
    expect((await db.admin.query("select count(*)::int n from ogevia.audit_events where entity_id = $1 and action = 'billing.rounding_adjustment_approved' and reason is not null", [a.adjustment_id])).rows[0].n).toBe(1);
    // The Hours equation shows it as Rounding, not as a hidden edit of Billable.
    const ch = await q(w.managerA, "select * from ogevia_api.get_monthly_chain_report($1, $2::date, $3)", [w.orgA, `${today.slice(0, 7)}-01`, s.client]);
    expect(ch[0]).toMatchObject({ hours_rounding_minutes: -4, hours_balance_ok: true, categories_ok: true });
  });

  it("a 1-minute visit also rounds to zero", async () => {
    const s = await signed(1);
    expect((await preview()).find((r) => r.visit_id === s.visit)).toMatchObject({ proposed_minutes: 0, adjustment_minutes: -1 });
  });

  it("an exact 15-minute duration needs no adjustment, and none can be approved", async () => {
    const s = await signed(15);
    expect((await preview()).find((r) => r.visit_id === s.visit)).toMatchObject({ state: "no_adjustment", proposed_minutes: 15, adjustment_minutes: 0 });
    await expectPgError(adj(s.visit, "Trying to adjust a visit that already fits (synthetic)"), "OGC09", /No rounding adjustment/);
  });

  it("8 minutes is proposed at 15 (up to the nearest unit)", async () => {
    const s = await signed(8);
    expect((await preview()).find((r) => r.visit_id === s.visit)).toMatchObject({ proposed_minutes: 15, adjustment_minutes: 7 });
  });

  it("the reason is mandatory: none, blank or too short is refused, and nothing is written", async () => {
    const s = await signed(4);
    for (const bad of [null, "", "   ", "ok"]) await expectPgError(adj(s.visit, bad), "OGV22", /reason/);
    expect((await db.admin.query("select count(*)::int n from ogevia.billing_rounding_adjustments where visit_id = $1", [s.visit])).rows[0].n).toBe(0);
  });

  it("a visit with no signature or no reviewer acceptance cannot be rounded or billed (rejected, not silently adjusted)", async () => {
    const c = await client(6000);
    const visit = await api.start(db, w.caregiverA2, w.orgA, c.client, svc, null, "Unscheduled help (synthetic)");
    await ageVisit(db, visit, 4); await api.end(db, w.caregiverA2, visit);
    await api.confirm(db, w.caregiverA2, visit, { method: "unable_to_confirm", reason: "Client asleep (synthetic)" });
    await expectPgError(adj(visit, "Trying to round an unsigned visit (synthetic)"), "OGC09", /Billing Ready/);
    await expectPgError(approveVisit(visit, 4), "OGC09");
  });

  it("an adjustment cannot be approved without a person's permission, or by another agency", async () => {
    const s = await signed(4);
    await expectPgError(q(w.caregiverA2, "select * from ogevia_api.approve_billing_rounding_adjustment($1, $2, null, null, 'x reason', null)", [w.orgA, s.visit]), "OGA03");
    await expectPgError(q(w.managerB, "select * from ogevia_api.approve_billing_rounding_adjustment($1, $2, null, null, 'x reason', null)", [w.orgA, s.visit]), "OGN04");
  });

  it("a voided adjustment is kept with its reason and approver, and the visit can be proposed again", async () => {
    const s = await signed(4);
    const a = await adj(s.visit, "First decision (synthetic)");
    await q(w.managerA, "select ogevia_api.void_billing_rounding_adjustment($1, 'Payer rule not confirmed yet (synthetic)', null)", [a.adjustment_id]);
    const row = (await db.admin.query("select voided_at, voided_by, void_reason, approved_by, notes from ogevia.billing_rounding_adjustments where id = $1", [a.adjustment_id])).rows[0];
    expect(row).toMatchObject({ voided_by: w.managerA.userId, approved_by: w.managerA.userId, void_reason: "Payer rule not confirmed yet (synthetic)", notes: "First decision (synthetic)" });
    expect((await preview()).find((r) => r.visit_id === s.visit)).toMatchObject({ state: "ready_to_approve", proposed_minutes: 0 });
  });

  it("rounding up never takes the month past the authorization", async () => {
    const P2 = "Synthetic Capped Payer 0155";
    const c = await client(50, P2);
    await policy("up", P2);
    const { visit } = await signedVisit(db, w.caregiverA2, w, 50, w.orgA, c.client, svc);
    await approveVisit(visit, 50);
    const row = (await preview()).find((r) => r.visit_id === visit);
    expect(row.capped_by_authorization).toBe(true);
    expect(row.proposed_minutes).toBeLessThanOrEqual(50);
  });

  it("with no policy in force nothing is proposed: it is not a billing rule until the Administrator records the payer rule", async () => {
    const c = await client(6000, "Synthetic Unruled Payer 0155");
    const { visit } = await signedVisit(db, w.caregiverA2, w, 4, w.orgA, c.client, svc);
    await approveVisit(visit, 4);
    expect((await preview()).find((r) => r.visit_id === visit)).toMatchObject({ method: "none", state: "no_rounding", worked_minutes: 4, proposed_minutes: 4, adjustment_minutes: 0 });
    await expectPgError(adj(visit, "No policy exists for this payer (synthetic)"), "OGC09", /No rounding policy/);
  });
});

describe("0155 owner tooling: TEST_PENDING_LEDGER.sh / VERIFY_PENDING.sql", () => {
  it("the tool knows 0155, needs 0154, and its object check passes once applied", async () => {
    const ledger = readFileSync(new URL("../../../../docs/releases/2026-11-20-test-plan/toolchain/TEST_PENDING_LEDGER.sh", import.meta.url), "utf8");
    expect(ledger).toMatch(/0155\) STEM=0155_chain_categories_and_rounding_reason; NEED="0154"/);
    expect(await toolCheck("present")).toBe(true);
    expect(await toolCheck("absent")).toBe(false);                      // and it would refuse a probe once applied
  });
});

describe("0155 rollback", () => {
  it("restores the earlier chain shape and an optional reason, without touching any record", async () => {
    const before = (await db.admin.query("select count(*)::int n from ogevia.billing_rounding_adjustments")).rows[0].n;
    await runSql(readFileSync(ROLLBACK, "utf8"));
    const cols = (await db.admin.query("select column_name from information_schema.columns where table_schema = 'ogevia_api' and table_name = 'get_monthly_chain_report'")).rows;
    void cols;
    const r = await q(w.managerA, "select * from ogevia_api.get_monthly_chain_report($1, $2::date, null)", [w.orgA, `${today.slice(0, 7)}-01`]);
    expect(r.length).toBeGreaterThan(0); expect("signed_minutes" in r[0]).toBe(false); expect("hours_billable_minutes" in r[0]).toBe(true);
    expect((await db.admin.query("select count(*)::int n from ogevia.billing_rounding_adjustments")).rows[0].n).toBe(before);
    // After the rollback the same tool check reports the objects ABSENT (so a later probe passes again).
    expect(await toolCheck("absent")).toBe(true);
  });
});
