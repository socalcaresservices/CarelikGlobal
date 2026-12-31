// 0170: background and CPR/TB blocks without the enforcement switch; Mark received; who can extend. SYNTHETIC data only.
import { randomUUID } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { asActor, createTestDb, expectPgError, freshClient, orgToday, seedWorld, type Actor, type TestDb, type World } from "./harness.js";

const PENDING = new URL("../pending/migrations/", import.meta.url);
let db: TestDb; let w: World; let today: string; let fx: { client: string; service: string; auth: string }; let cpr: string; let tb: string;
const runSql = async (sql: string) => { const c = await db.admin.connect(); try { await c.query("begin"); await c.query("set local role ogevia_owner"); await c.query(sql); await c.query("commit"); } catch (e) { await c.query("rollback"); throw e; } finally { c.release(); } };
const call = <T = any>(a: Actor, sql: string, params: unknown[] = []) => asActor(db, a.sub, async (c) => (await c.query(sql, params)).rows as any[] as T[]);
const q = async (sql: string, p: unknown[] = []) => (await db.admin.query(sql, p)).rows as any[];
const add = async (n: number) => (await db.admin.query<{ d: string }>("select to_char($1::date + $2::int, 'YYYY-MM-DD') d", [today, n])).rows[0]!.d;
let seq = 0; let dayN = 3;
const create = async (last: string) => (await call(w.managerA, "select * from ogevia_api.create_caregiver($1,'Synthetic',$2,null,'onboarding',null)", [w.orgA, `${last} ${++seq}`]))[0].caregiver_record_id as string;
async function invited(rec: string) {
  const sub = randomUUID(); const email = `synthetic.${randomUUID().slice(0, 8)}@example.test`;
  await call(w.managerA, "select ogevia_api.begin_caregiver_invitation($1,$2,$3)", [w.orgA, rec, email]);
  await call(w.managerA, "select * from ogevia_api.complete_caregiver_invitation($1,$2,$3,$4,false)", [w.orgA, rec, email, sub]);
  await asActor(db, sub, (c) => c.query("select ogevia_api.note_my_sign_in()"));
}
/** Everything the hard rules need EXCEPT the work approval: background clear, training done, signed in, available every day. */
async function readyForApproval(last: string, hireDaysAgo = 5) {
  const rec = await create(last);
  await invited(rec);
  await call(w.ownerA, "select ogevia_api.verify_background_check($1,$2,'approved','Synthetic clearance on file',null)", [w.orgA, rec]);
  await call(w.managerA, "select ogevia_api.record_onboarding_item($1,$2,'training','complete',$3::date,null,null,null)", [w.orgA, rec, today]);
  await q("update ogevia.caregiver_records set hire_date = $2::date - $3::int where id = $1", [rec, today, hireDaysAgo]);
  for (const d of [0, 1, 2, 3, 4, 5, 6]) await q("insert into ogevia.caregiver_availability_windows(organization_id, caregiver_record_id, weekday, start_local, end_local) values ($1,$2,$3,'00:00','23:59')", [w.orgA, rec, d]);
  return rec;
}
const workApprove = (rec: string) => call(w.ownerA, "select ogevia_api.approve_caregiver_for_work($1,$2,$3)", [w.orgA, rec, randomUUID()]);
const schedule = async (rec: string, start = "09:00", end = "10:00", day?: string) => { const d = day ?? (await add(dayN++)); return call(w.managerA, "select * from ogevia_api.create_shift($1,$2,$3,$4::date,$5::time,$6::time,$7,null)", [w.orgA, fx.client, fx.service, d, start, end, rec]); };
const readiness = (rec: string) => call(w.ownerA, "select ogevia_api.get_caregiver_readiness($1,$2) as r", [w.orgA, rec]).then((r) => r[0].r);
const item = (r: any, k: string) => r.items.find((i: any) => i.requirement === k);
const evaluate = (rec: string) => q("select ogevia.compliance_evaluate($1,$2,null,now()) as r", [w.orgA, rec]);
const openHold = async (rec: string) => (await q("select count(*)::int n from ogevia.caregiver_compliance_holds where caregiver_record_id = $1 and released_at is null", [rec]))[0].n as number;
/** Simulates time passing: moves a document version's dates (the append-only guard is bypassed for this one statement; the application cannot do this). */
async function setDates(version: string, f: { expires?: number | null; issued?: number }) {
  const c = await db.admin.connect();
  try {
    await c.query("begin"); await c.query("set local session_replication_role = replica");
    if (f.expires !== undefined) await c.query("update ogevia.document_versions set expires_on = $2::date where id = $1", [version, f.expires === null ? null : await add(f.expires)]);
    if (f.issued !== undefined) await c.query("update ogevia.document_versions set issued_on = $2::date where id = $1", [version, await add(f.issued)]);
    await c.query("commit");
  } catch (e) { await c.query("rollback"); throw e; } finally { c.release(); }
}
const sha = "c".repeat(64);
async function documentFor(rec: string, type: string, verdict: "verified" | "rejected", issued: number, expires: number | null) {
  let doc = (await q("select id from ogevia.staff_documents where caregiver_record_id=$1 and document_type_id=$2 and closed_at is null", [rec, type]))[0]?.id as string | undefined;
  if (!doc) doc = (await call(w.managerA, "select ogevia_api.request_staff_document($1,$2,$3,null,null) as id", [w.orgA, rec, type]))[0].id;
  const version = randomUUID();
  const row = (await call(w.ownerA, "select * from ogevia_api.register_document_version($1,$2,$3,'v1','application/pdf',1234,$4,$5::date,$6::date,null)", [doc, version, `${w.orgA}/documents/${doc}/${version}`, sha, await add(issued), expires === null ? null : await add(expires)]))[0];
  await call(w.ownerA, "select ogevia_api.review_document_version($1,$2,$3,$4)", [row.document_version_id, verdict, verdict === "rejected" ? "Synthetic: not legible" : null, null]);
  return row.document_version_id as string;
}
const outcome = (p: Promise<unknown>) => p.then(() => "allowed", (e: any) => `refused:${e.code}`);
const received = (rec: string, req: string, a: Actor = w.managerA) => call(a, "select ogevia_api.mark_cpr_tb_received($1,$2,$3,null,$4)", [w.orgA, rec, req, randomUUID()]);
const extend = async (rec: string, req: string, days: number, a: Actor = w.managerA) => call(a, "select ogevia_api.extend_cpr_tb_due_date($1,$2,$3,$4::date,'Class booked',$5)", [w.orgA, rec, req, await add(days), randomUUID()]);
const upload = async (rec: string, type: string) => {
  let doc = (await q("select id from ogevia.staff_documents where caregiver_record_id=$1 and document_type_id=$2 and closed_at is null", [rec, type]))[0]?.id as string | undefined;
  if (!doc) doc = (await call(w.managerA, "select ogevia_api.request_staff_document($1,$2,$3,null,null) as id", [w.orgA, rec, type]))[0].id;
  const version = randomUUID();
  await call(w.ownerA, "select * from ogevia_api.register_document_version($1,$2,$3,'v1','application/pdf',1234,$4,$5::date,$6::date,null)", [doc, version, `${w.orgA}/documents/${doc}/${version}`, sha, await add(-1), await add(300)]);
};
const visitGuard = (rec: string) => q("select ogevia.assert_legal_ready_for_visit($1,$2,$3,now(),now()+interval '1 hour',$4)", [w.orgA, rec, fx.service, fx.client]);
/** A caregiver with a clear background check and no CPR or TB document at all. Hired today, so the old 30-day grace would have let them work.
 *  Approved for the service (0170, E1), so these scenarios are decided by CPR, TB and the background check alone. */
const newHire = async (name: string) => {
  const rec = await readyForApproval(name, 0); await workApprove(rec);
  await call(w.ownerA, "select ogevia_api.approve_caregiver_service($1,$2,$3,$4::date,null,'Synthetic approval')", [w.orgA, rec, fx.service, today]);
  return rec;
};

beforeAll(async () => {
  db = await createTestDb({ includeLiveTest: true });
  w = await seedWorld(db, 1500);
  for (const f of readdirSync(PENDING).filter((x) => x.endsWith(".sql")).sort()) await runSql(readFileSync(new URL(f, PENDING), "utf8"));
  today = await orgToday(db);
  fx = await freshClient(db, w, w.caregiverA1, 100000, w.orgA, { before: 5, after: 300 });
  cpr = (await call(w.managerA, "select ogevia_api.create_document_type($1,'CPR card',true,null) as id", [w.orgA]))[0].id;
  tb = (await call(w.managerA, "select ogevia_api.create_document_type($1,'TB result',true,null) as id", [w.orgA]))[0].id;
  await call(w.ownerA, "select ogevia_api.set_document_work_requirement($1,'cpr',$2,'Agency policy')", [w.orgA, cpr]);
  await call(w.ownerA, "select ogevia_api.set_document_work_requirement($1,'tb',$2,'Agency policy')", [w.orgA, tb]);
  await call(w.ownerA, "select ogevia_api.set_requirement_policy($1,'cpr','document_expiry',null,'Per agency policy')", [w.orgA]);
  await call(w.ownerA, "select ogevia_api.set_requirement_policy($1,'tb','document_expiry',null,'Per agency policy')", [w.orgA]);
}, 240_000);
afterAll(async () => db?.drop());

describe("CPR and TB (D2), with the enforcement switch off", () => {
  it("missing on the first day blocks a new shift; Mark received does not lift it, because nothing is verified", async () => {
    expect((await q("select ogevia.readiness_enforced($1,'cpr','shift') as on", [w.orgA]))[0].on).toBe(false);
    const rec = await newHire("Received");
    await expectPgError(schedule(rec), "OGR30", /CPR/);
    await received(rec, "cpr"); await received(rec, "tb");
    await expectPgError(schedule(rec), "OGR30", /received, upload needed/);
  });
  it("uploaded and waiting for review still blocks; verified does not; expired does", async () => {
    const rec = await newHire("Waiting");
    await upload(rec, cpr); await upload(rec, tb);
    await expectPgError(schedule(rec), "OGR30", /needs verification/);
    const ok = await newHire("Verified");
    await documentFor(ok, cpr, "verified", -1, 300); await documentFor(ok, tb, "verified", -1, 300);
    expect(await outcome(schedule(ok))).toBe("allowed");
    const other = await newHire("Expired");
    await documentFor(other, cpr, "verified", -400, -2);
    await documentFor(other, tb, "verified", -1, 300);
    await expectPgError(schedule(other), "OGR30", /CPR/);
  });
  it("a Manager needs the Owner's authorization to record an extension", async () => {
    const rec = await newHire("Unauthorized");
    expect(await outcome(extend(rec, "cpr", 40))).toBe("refused:OGA03");
    await call(w.ownerA, "select ogevia_api.set_override_delegation($1,'cpr_tb_extension','manager',true,'Synthetic: managers extend')", [w.orgA]);
    expect(await outcome(extend(rec, "cpr", 40))).toBe("allowed");
    const canExtend = async (a: Actor) => item((await call(a, "select ogevia_api.get_caregiver_readiness($1,$2) as r", [w.orgA, rec]))[0].r, "cpr").extra.canExtend;
    expect([await canExtend(w.managerA), await canExtend(w.ownerA)]).toEqual([true, true]);
    await call(w.ownerA, "select ogevia_api.set_override_delegation($1,'cpr_tb_extension','manager',false,'Synthetic: withdrawn')", [w.orgA]);
    expect(await outcome(extend(rec, "cpr", 45))).toBe("refused:OGA03");
    expect([await canExtend(w.managerA), await canExtend(w.ownerA)]).toEqual([false, true]);
    await call(w.ownerA, "select ogevia_api.set_override_delegation($1,'cpr_tb_extension','manager',true,'Synthetic: managers extend')", [w.orgA]);
  });
  // Owner, 2026-12-31 (0180) replaces the 2026-12-28 rule: an extension in force allows work until its date.
  it("an extension allows work until its date, not past it; verification allows any date; a Scheduler cannot extend", async () => {
    const rec = await newHire("Extended");
    expect(await outcome(extend(rec, "cpr", 40, w.schedulerA))).toBe("refused:OGA03");
    expect(await outcome(received(rec, "cpr", w.schedulerA))).toBe("refused:OGA03");
    await expectPgError(schedule(rec, "09:00", "10:00", await add(10)), "OGR30", /CPR/);
    await extend(rec, "cpr", 40); await extend(rec, "tb", 40);
    expect(await outcome(schedule(rec, "09:00", "10:00", await add(10)))).toBe("allowed");
    await expectPgError(schedule(rec, "09:00", "10:00", await add(45)), "OGR30", /CPR/);
    await extend(rec, "cpr", 50, w.ownerA); await extend(rec, "tb", 50, w.ownerA);
    expect((await q("select count(*)::int n from ogevia.caregiver_cpr_tb_extensions where caregiver_record_id=$1", [rec]))[0].n).toBe(4);
    await evaluate(rec);
    expect(await openHold(rec)).toBe(0);
    await documentFor(rec, cpr, "verified", -1, 300); await documentFor(rec, tb, "verified", -1, 300);
    expect(await outcome(schedule(rec, "09:00", "10:00", await add(60)))).toBe("allowed");
  });
  it("a caregiver-and-document override cannot be recorded: it is not a one-shift exception", async () => {
    const rec = await newHire("Override");
    const key = item(await readiness(rec), "cpr").extra.issueKey;
    expect(await outcome(call(w.ownerA, "select ogevia_api.approve_readiness_override($1,$2,'cpr',$3,'Synthetic reason',null)", [w.orgA, rec, key]))).toBe("refused:OGC09");
  });
  it("received history cannot be changed or deleted, and another agency cannot mark it", async () => {
    const rec = await newHire("History");
    await received(rec, "cpr");
    expect(await outcome(q("delete from ogevia.caregiver_document_receipts where caregiver_record_id=$1", [rec]))).toBe("refused:OGC09");
    expect(await outcome(call(w.managerB, "select ogevia_api.mark_cpr_tb_received($1,$2,'tb',null,null)", [w.orgB, rec]))).toBe("refused:OGN04");
  });
  it("a shift written without the readiness gate is still refused", async () => {
    const rec = await newHire("Backstop");
    const ok = await newHire("BackstopOk"); await documentFor(ok, cpr, "verified", -1, 300); await documentFor(ok, tb, "verified", -1, 300);
    const shift = (await schedule(ok))[0].shift_id as string;
    expect(await outcome(q("update ogevia.shifts set caregiver_record_id=$2, caregiver_user_id=(select linked_user_id from ogevia.caregiver_records where id=$2) where id=$1", [shift, rec]))).toBe("refused:OGR30");
  });
  it("visit start (D7): missing CPR/TB does not stop it; a background check that is not approved does, with the switch off", async () => {
    const rec = await newHire("Visit");
    expect(await outcome(visitGuard(rec))).toBe("allowed");
    await call(w.ownerA, "select ogevia_api.verify_background_check($1,$2,'not_approved','Synthetic result',null)", [w.orgA, rec]);
    expect(await outcome(visitGuard(rec))).toBe("refused:OGR30");
  });
});

describe("background check (D3, D8)", () => {
  it("not approved blocks a shift with the switch off, even with verified documents", async () => {
    const rec = await newHire("Background"); await documentFor(rec, cpr, "verified", -1, 300); await documentFor(rec, tb, "verified", -1, 300);
    await call(w.ownerA, "select ogevia_api.verify_background_check($1,$2,'not_approved','Synthetic result',null)", [w.orgA, rec]);
    await expectPgError(schedule(rec), "OGR30", /[Bb]ackground/);
  });
  it("Owner, or a Manager the Owner has authorized, can record it; a Scheduler cannot be authorized", async () => {
    const rec = await newHire("Delegated");
    const delegate = (role: string, on: boolean) => call(w.ownerA, "select ogevia_api.set_override_delegation($1,'background_check',$2,$3,'Synthetic delegation')", [w.orgA, role, on]);
    const verify = (a: Actor) => outcome(call(a, "select ogevia_api.verify_background_check($1,$2,'approved','Synthetic evidence',null)", [w.orgA, rec]));
    expect(await verify(w.managerA)).toBe("refused:OGA03");
    expect(await outcome(delegate("scheduler", true))).toBe("refused:OGV22");
    expect(await verify(w.schedulerA)).toBe("refused:OGA03");
    await delegate("manager", true);
    expect(await verify(w.managerA)).toBe("allowed");
    await delegate("manager", false);
    expect(await verify(w.managerA)).toBe("refused:OGA03");
    expect(await verify(w.ownerA)).toBe("allowed");
  });
  it("the checklist's blocks-shifts answer matches the scheduling rules for every CPR/TB state", async () => {
    const rec = await newHire("Checklist");
    const item = async (req: string) => ((await call(w.ownerA, "select ogevia_api.get_caregiver_readiness($1,$2) r", [w.orgA, rec]))[0].r.items as any[]).find((i) => i.requirement === req);
    const agrees = async (req: "cpr" | "tb", blocks: boolean, waiver: string | null) => {
      const i = await item(req);
      expect([i.blocksShifts, i.extra.waiver ?? null]).toEqual([blocks, waiver]);
      const server = await q("select status from ogevia.readiness_checks($1,$2,null,now(),now()+interval '1 hour','shift') where check_name = $3 and enforced", [w.orgA, rec, req]);
      expect(server.some((c) => c.status === "blocked")).toBe(blocks);
    };
    await agrees("cpr", true, null);                       // missing
    await call(w.managerA, "select ogevia_api.mark_cpr_tb_received($1,$2,'cpr')", [w.orgA, rec]);
    await agrees("cpr", true, "received");                 // received is not verified
    await call(w.ownerA, "select ogevia_api.extend_cpr_tb_due_date($1,$2,'tb',$3::date,'Synthetic Owner extension')", [w.orgA, rec, await add(40)]);
    await agrees("tb", false, null);                       // 0180: an extension in force allows work
    expect((await item("background")).blocksShifts).toBe(false);   // approved
  });
  it("the list's on-hold answer is the checklist's answer, and says nothing to a role that may not see it", async () => {
    const held = await newHire("ListHeld");
    const clear = await newHire("ListClear");
    await documentFor(clear, cpr, "verified", -1, 300); await documentFor(clear, tb, "verified", -1, 300);
    const list = async (a: Actor) => ((await call(a, "select ogevia_api.list_caregivers_on_hold($1) as ids", [w.orgA]))[0].ids) as string[] | null;
    const ids = (await list(w.ownerA))!;
    expect([ids.includes(held), ids.includes(clear)]).toEqual([true, false]);
    for (const [rec, onHold] of [[held, true], [clear, false]] as const) {
      expect((await readiness(rec)).items.some((i: any) => i.blocksShifts)).toBe(onHold);
    }
    expect(await list(w.outsider)).toBeNull();
    expect(await list(w.caregiverA1)).toBeNull();
  });
  it("cannot be set to not required", async () => {
    expect(await outcome(call(w.ownerA, "select ogevia_api.set_worker_requirement_rule($1,'background',null,null,null,'not_required','Synthetic basis')", [w.orgA]))).toBe("refused:OGV22");
  });
  it("opens a compliance hold without the switch (D1)", async () => {
    const rec = await newHire("Hold");
    await evaluate(rec);
    expect(await openHold(rec)).toBe(1);
    await received(rec, "cpr"); await received(rec, "tb");
    expect(await openHold(rec)).toBe(1);
    // D10: a received document stays on the list Action Needed opens until it is verified.
    const listed = async () => ((await call(w.ownerA, "select ogevia_api.list_compliance_holds($1) as h", [w.orgA]))[0].h.holds as { caregiverRecordId: string }[]).some((h) => h.caregiverRecordId === rec);
    expect(await listed()).toBe(true);
    await documentFor(rec, cpr, "verified", -1, 300); await documentFor(rec, tb, "verified", -1, 300);
    await evaluate(rec);
    expect(await openHold(rec)).toBe(0);
    expect(await listed()).toBe(false);
  });
});

describe("D9 impact list", () => {
  it("a future shift of a caregiver who becomes blocked is shown as needing review and is not cancelled or changed", async () => {
    const rec = await newHire("D9Review"); await documentFor(rec, cpr, "verified", -10, 300); await documentFor(rec, tb, "verified", -10, 300);
    await schedule(rec, "09:00", "10:00", await add(20));
    const shift = async () => (await q("select id, status, caregiver_record_id, starts_at, ends_at from ogevia.shifts where organization_id = $1 and caregiver_record_id = $2", [w.orgA, rec]))[0];
    const before = await shift();
    await setDates((await q("select v.id from ogevia.document_versions v join ogevia.staff_documents d on d.id = v.document_id where d.caregiver_record_id=$1 and d.document_type_id=$2", [rec, cpr]))[0].id, { expires: -1 });
    await evaluate(rec);
    const holds = (await call(w.ownerA, "select ogevia_api.list_compliance_holds($1) as h", [w.orgA]))[0].h.holds as { caregiverRecordId: string; affectedShifts: { shiftId: string }[] }[];
    expect(holds.find((h) => h.caregiverRecordId === rec)?.affectedShifts.map((x) => x.shiftId)).toEqual([before.id]);
    expect(await shift()).toEqual(before);
  });
  it("lists what the server blocks: an extended or unverified caregiver is listed, a verified one is not", async () => {
    const extended = await newHire("D9Extended"); await extend(extended, "cpr", 40, w.ownerA);
    const clear = await newHire("D9Clear"); await documentFor(clear, cpr, "verified", -1, 300); await documentFor(clear, tb, "verified", -1, 300);
    const short = await newHire("D9Short"); await documentFor(short, cpr, "verified", -1, 300); await documentFor(short, tb, "verified", -1, 300);
    await schedule(short, "09:00", "10:00", await add(250));
    await setDates((await q("select v.id from ogevia.document_versions v join ogevia.staff_documents d on d.id = v.document_id where d.caregiver_record_id=$1 and d.document_type_id=$2", [short, cpr]))[0].id, { expires: 100 });
    const sql = readFileSync(new URL("../../../../docs/releases/2027-01-cleanup/step1/D9-cpr-tb-blocked.sql", import.meta.url), "utf8").replaceAll(":'org_id'", `'${w.orgA}'`);
    const rows = await q(sql);
    const name = async (rec: string) => (await q("select concat_ws(' ', first_name, last_name) as n from ogevia.caregiver_records where id=$1", [rec]))[0].n;
    const of = async (rec: string) => { const n = await name(rec); return rows.filter((r) => r.caregiver === n).map((r) => `${r.requirement}:${r.status}`).sort(); };
    expect(await of(extended)).toEqual(["cpr:missing", "tb:missing"]);
    expect(await of(clear)).toEqual([]);
    expect(await of(short)).toEqual(["cpr:expires_during"]);
  });
});

describe("rollback", () => {
  it("restores the earlier rules, and 0170 applies again", async () => {
    await runSql(readFileSync(new URL("../pending/rollback/0170_cpr_tb_background_blocks.down.sql", import.meta.url), "utf8"));
    const rec = await newHire("Rollback");
    expect(await outcome(schedule(rec, "09:00", "10:00", await add(200)))).toBe("allowed");
    // An override recorded before 0170 is kept on file and releases nothing afterwards.
    const key = item(await readiness(rec), "cpr").extra.issueKey;
    await call(w.ownerA, "select ogevia_api.approve_readiness_override($1,$2,'cpr',$3,'Synthetic earlier override',null)", [w.orgA, rec, key]);
    await runSql(readFileSync(new URL("0170_cpr_tb_background_blocks.sql", PENDING), "utf8"));
    await expectPgError(schedule(rec, "09:00", "10:00", await add(201)), "OGR30", /CPR/);
    expect((await q("select count(*)::int n from ogevia.caregiver_readiness_overrides where caregiver_record_id=$1", [rec]))[0].n).toBe(1);
  });
});
