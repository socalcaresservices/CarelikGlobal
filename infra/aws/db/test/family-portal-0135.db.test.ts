// 0135 (PENDING): the permanent Family Portal. One link per client, history that follows the client, schedule and coverage for the family,
// the 8-hour request maximum, and review flags on requests that were already over it. SYNTHETIC data only.
// Base schema, then a pre-0135 request longer than 8 hours (the real pre-state), then 0135.
import { spawnSync } from "node:child_process";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import type pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { ADMIN_URL, asActor, createTestDb, expectPgError, freshClient, seedWorld, type TestDb, type World } from "./harness.js";

let db: TestDb; let w: World;
const sha = (v: string) => createHash("sha256").update(v, "hex").digest("hex");
const tok = () => randomBytes(32).toString("hex");
const admin = async (sql: string, p: unknown[] = []) => (await db.admin.query(sql, p)).rows as any[];
async function asPublic<T>(fn: (c: pg.PoolClient) => Promise<T>) { const c = await db.admin.connect(); try { await c.query("begin"); await c.query("set local role ogevia_app"); const r = await fn(c); await c.query("commit"); return r; } catch (e) { await c.query("rollback"); throw e; } finally { c.release(); } }
const link = (actor: { sub: string }, org: string, client: string, replace = false) => { const t = tok(); return asActor(db, actor.sub, async (c) => ({ asked: t, row: (await c.query("select * from ogevia_api.get_or_create_client_family_link($1,$2,$3,$4,$5)", [org, client, sha(t), t, replace])).rows[0] as { portal_id: string; token: string | null; created: boolean; needs_replace: boolean } })); };
const VERIFY = new URL("../../../../docs/releases/2026-11-20-test-plan/toolchain/VERIFY_PENDING.sql", import.meta.url).pathname;
/** The TEST toolchain's read-only post-state check for 0135 (the same file the operator runs after applying). */
function verify(expectState: "present" | "absent") {
  const u = new URL(ADMIN_URL); u.pathname = `/${db.name}`;
  const r = spawnSync("psql", ["-X", "-At", "-F", "|", "-v", "mig=0135", "-v", `expect=${expectState}`, "-f", VERIFY, u.toString()], { encoding: "utf8" });
  const lines = r.stdout.split("\n").filter((l) => l.includes("|"));
  return { stderr: r.stderr, rows: lines.length, failing: lines.filter((l) => l.includes("|f|")) };
}
const NOT_VALID = /not valid or is no longer active/;
const hoursFromNow = (h: number) => `now() + interval '${h} hours'`;

let pre: { client: string; service: string; portal: string; longRequestId: string };

beforeAll(async () => {
  db = await createTestDb(); w = await seedWorld(db, 600);
  const fx = await freshClient(db, w, w.caregiverA1, 9000, w.orgA, { before: 10, after: 40 });
  const portal = tok();
  await asActor(db, w.managerA.sub, (c) => c.query("select ogevia_api.create_client_care_portal($1,$2,$3,null)", [w.orgA, fx.client, sha(portal)]));
  const s = (await admin("select (date_trunc('day', now()) + interval '5 days 18 hours')::text a, (date_trunc('day', now()) + interval '5 days 28 hours')::text b"))[0];
  const created = await asPublic(async (c) => (await c.query("select * from ogevia_api.public_create_care_request($1,$2,$3,$4,'long',$5)", [sha(portal), fx.service, s.a, s.b, randomUUID()])).rows[0]);
  pre = { client: fx.client, service: fx.service, portal, longRequestId: created.request_id };
  const absent = verify("absent"); expect(absent.stderr).toBe(""); expect(absent.failing).toEqual([]); expect(absent.rows).toBeGreaterThan(5);
  const c = await db.admin.connect();
  try { await c.query("begin"); await c.query("set local role ogevia_owner"); await c.query(readFileSync(new URL("../pending/migrations/0135_family_portal.sql", import.meta.url), "utf8")); await c.query("reset role"); await c.query("commit"); } catch (e) { await c.query("rollback"); throw e; } finally { c.release(); }
}, 240_000);
afterAll(async () => db?.drop());

describe("0135: the TEST toolchain's verification", () => {
  it("after applying, every check is true except the ledger row (a test database has no ledger row)", () => {
    const present = verify("present");
    expect(present.stderr).toBe("");
    expect(present.failing).toEqual(["ledger row 0135 present|f|"]);
    expect(present.rows).toBeGreaterThan(8);
  });
});

describe("0135: one permanent link per client", () => {
  it("a legacy link stays valid and is reported as needing replacement (its token cannot be shown again)", async () => {
    const { row } = await link(w.managerA, w.orgA, pre.client);
    expect(row.created).toBe(false); expect(row.token).toBeNull(); expect(row.needs_replace).toBe(true);
    await asPublic(async (c) => expect((await c.query("select * from ogevia_api.get_family_header($1)", [sha(pre.portal)])).rows).toHaveLength(1));
  });
  it("replace creates the one link; asking again returns the same link and token; five simultaneous asks create nothing new", async () => {
    const first = await link(w.managerA, w.orgA, pre.client, true);
    expect(first.row.created).toBe(true); expect(first.row.token).toBe(first.asked);
    await asPublic((c) => expect(c.query("select * from ogevia_api.get_family_header($1)", [sha(pre.portal)])).rejects.toThrow(NOT_VALID));
    const results = await Promise.all([1, 2, 3, 4, 5].map(() => link(w.managerA, w.orgA, pre.client)));
    for (const r of results) { expect(r.row.created).toBe(false); expect(r.row.token).toBe(first.asked); expect(r.row.portal_id).toBe(first.row.portal_id); }
    expect(Number((await admin("select count(*)::int n from ogevia.client_care_portals where client_id=$1 and is_active and revoked_at is null", [pre.client]))[0].n)).toBe(1);
  });
  it("a brand-new client's first ask creates, concurrent first asks still create exactly one", async () => {
    const fx = await freshClient(db, w, w.caregiverA1, 600, w.orgA);
    const results = await Promise.all([1, 2, 3].map(() => link(w.managerA, w.orgA, fx.client)));
    expect(results.filter((r) => r.row.created)).toHaveLength(1);
    expect(new Set(results.map((r) => r.row.token ?? "")).size).toBeLessThanOrEqual(2);
    expect(Number((await admin("select count(*)::int n from ogevia.client_care_portals where client_id=$1 and is_active", [fx.client]))[0].n)).toBe(1);
  });
  it("needs care_requests.manage in the client's own agency, and rejects a token that does not match its hash", async () => {
    await expectPgError(link(w.caregiverA1, w.orgA, pre.client), "OGA03");
    await expectPgError(link(w.managerB, w.orgA, pre.client), "OGA03");
    await expectPgError(link(w.managerB, w.orgB, pre.client), "OGN04");
    await expectPgError(asActor(db, w.managerA.sub, (c) => c.query("select * from ogevia_api.get_or_create_client_family_link($1,$2,$3,$4,false)", [w.orgA, pre.client, sha(tok()), tok()])), "OGV22");
  });
  it("the stored token is unreadable to the application and read-only roles", async () => {
    await expect(asPublic((c) => c.query("select link_token from ogevia.client_family_links"))).rejects.toThrow(/permission denied/);
    const c = await db.admin.connect();
    try { await c.query("begin"); await c.query("set local role ogevia_readonly"); await expect(c.query("select link_token from ogevia.client_family_links")).rejects.toThrow(/permission denied/); } finally { await c.query("rollback"); c.release(); }
  });
});

describe("0135: history follows the client, and the 8-hour maximum", () => {
  it("a request made through an older link is listed, readable and cancellable through the current link", async () => {
    const cur = (await link(w.managerA, w.orgA, pre.client)).row.token!;
    const list = await asPublic(async (c) => (await c.query("select * from ogevia_api.public_list_care_requests($1)", [sha(cur)])).rows);
    expect(list.map((r) => r.request_id)).toContain(pre.longRequestId);
    expect((await asPublic(async (c) => (await c.query("select * from ogevia_api.public_get_care_request($1,$2)", [sha(cur), pre.longRequestId])).rows)).length).toBe(1);
    await asPublic((c) => c.query("select ogevia_api.public_cancel_care_request($1,$2,'test')", [sha(cur), pre.longRequestId]));
    expect((await admin("select status from ogevia.care_requests where id=$1", [pre.longRequestId]))[0].status).toBe("client_cancelled");
  });
  it("another client's link never lists this client's requests", async () => {
    const other = await freshClient(db, w, w.caregiverA1, 600, w.orgA);
    const t = (await link(w.managerA, w.orgA, other.client)).row.token!;
    expect(await asPublic(async (c) => (await c.query("select * from ogevia_api.public_list_care_requests($1)", [sha(t)])).rows)).toHaveLength(0);
  });
  it("refuses a request over 8 hours (9 hours, 147 hours) with the policy message and accepts exactly 8 hours and 3 hours", async () => {
    const t = (await link(w.managerA, w.orgA, pre.client)).row.token!;
    const make = (hours: number, startHour = 18, days = 6) => asPublic(async (c) => {
      const s = (await c.query("select (date_trunc('day', now()) + make_interval(days => $1, hours => $2))::text a, (date_trunc('day', now()) + make_interval(days => $1, hours => $2 + $3))::text b", [days, startHour, hours])).rows[0];
      return (await c.query("select * from ogevia_api.public_create_care_request($1,$2,$3,$4,null,$5)", [sha(t), pre.service, s.a, s.b, randomUUID()])).rows[0];
    });
    await expect(make(9)).rejects.toThrow(/Maximum request length is 8 hours\./);
    await expect(make(147)).rejects.toThrow(/Maximum request length is 8 hours\./);
    expect((await make(8, 6, 7)).status).toBe("requested");
    expect((await make(3, 6, 8)).status).toBe("requested");
  });
  it("the table itself refuses an unflagged request over 8 hours", async () => {
    await expect(admin("update ogevia.care_requests set requested_minutes=481, office_review_flag=null where id=(select id from ogevia.care_requests where client_id=$1 and requested_minutes<=480 limit 1)", [pre.client])).rejects.toThrow(/care_requests_max_length_check/);
  });
  it("the request that was over 8 hours before 0135 is kept and flagged for staff only", async () => {
    const row = (await admin("select requested_minutes, office_review_flag from ogevia.care_requests where id=$1", [pre.longRequestId]))[0];
    expect(row.requested_minutes).toBe(600); expect(row.office_review_flag).toBe("Duration exceeds 8-hour policy");
    const staff = await asActor(db, w.managerA.sub, async (c) => (await c.query("select * from ogevia_api.list_care_requests($1,null)", [w.orgA])).rows);
    expect(staff.find((r) => r.request_id === pre.longRequestId)?.office_review_flag).toBe("Duration exceeds 8-hour policy");
    expect(staff.filter((r) => r.request_id !== pre.longRequestId).every((r) => r.office_review_flag === null)).toBe(true);
    const t = (await link(w.managerA, w.orgA, pre.client)).row.token!;
    const pub = await asPublic(async (c) => (await c.query("select * from ogevia_api.public_list_care_requests($1)", [sha(t)])).rows);
    expect(JSON.stringify(pub)).not.toMatch(/policy|office_review/i);
  });
});

describe("0135: the family's schedule and coverage", () => {
  it("shows date, time, coverage and the caregiver FIRST name only, never another client's or agency's visits", async () => {
    const fx = await freshClient(db, w, w.caregiverA1, 9000, w.orgA, { before: 10, after: 40 });
    const other = await freshClient(db, w, w.caregiverA1, 9000, w.orgA, { before: 10, after: 40 });
    const cg = (await admin("select id from ogevia.caregiver_records where linked_user_id=$1 and organization_id=$2", [w.caregiverA1.userId, w.orgA]))[0].id as string;
    await admin("update ogevia.caregiver_records set first_name='Maria', last_name='Lastname-Secret', preferred_name=null where id=$1", [cg]);
    const shift = async (client: string, start: string, end: string, caregiver: string | null, status = "scheduled", org = w.orgA) =>
      (await admin(`insert into ogevia.shifts(organization_id,client_id,service_id,caregiver_record_id,starts_at,ends_at,status) values($1,$2,$3,$4,${start},${end},$5) returning id`, [org, client, fx.service, caregiver, status]))[0].id as string;
    const covered = await shift(fx.client, hoursFromNow(30), hoursFromNow(34), cg);
    await shift(fx.client, hoursFromNow(10), hoursFromNow(14), null);                 // not covered (open)
    const calledOut = await shift(fx.client, hoursFromNow(50), hoursFromNow(54), cg);
    await admin("insert into ogevia.shift_coverage_events(organization_id,shift_id,event_type) values($1,$2,'called_out')", [w.orgA, calledOut]);
    await shift(fx.client, hoursFromNow(70), hoursFromNow(74), cg, "cancelled");       // cancelled
    await shift(fx.client, hoursFromNow(-30), hoursFromNow(-26), cg);                  // past: not shown
    await shift(fx.client, hoursFromNow(24 * 20), hoursFromNow(24 * 20 + 4), cg);     // beyond 14 days: not shown
    await shift(other.client, hoursFromNow(12), hoursFromNow(16), cg);                 // another client: not shown
    const t = (await link(w.managerA, w.orgA, fx.client)).row.token!;
    const rows = await asPublic(async (c) => (await c.query("select * from ogevia_api.get_family_schedule($1)", [sha(t)])).rows);
    expect(rows.map((r) => r.coverage)).toEqual(["not_covered", "covered", "not_covered", "cancelled"]);
    expect(rows.map((r) => r.caregiver_first_name)).toEqual([null, "Maria", null, null]);
    expect(Object.keys(rows[0]).sort()).toEqual(["caregiver_first_name", "coverage", "ends_at", "starts_at"]);
    expect(JSON.stringify(rows)).not.toMatch(/Lastname-Secret/);
    expect(covered).toBeTruthy();
  });
  it("an invalid token reads nothing; the header gives the agency and the client's FIRST name only (code when no name is stored)", async () => {
    await asPublic((c) => expect(c.query("select * from ogevia_api.get_family_schedule($1)", [sha(tok())])).rejects.toThrow(NOT_VALID));
    await asPublic((c) => expect(c.query("select * from ogevia_api.get_family_header($1)", [sha(tok())])).rejects.toThrow(NOT_VALID));
    const fx = await freshClient(db, w, w.caregiverA1, 600, w.orgA);
    const t = (await link(w.managerA, w.orgA, fx.client)).row.token!;
    const code = (await admin("select client_code from ogevia.clients where id=$1", [fx.client]))[0].client_code;
    expect((await asPublic(async (c) => (await c.query("select * from ogevia_api.get_family_header($1)", [sha(t)])).rows))[0].client_name).toBe(code);
    await admin("insert into ogevia.client_private_names(client_id,organization_id,legal_first_name,legal_last_name,updated_by) values($1,$2,'William','Zohlmann',$3)", [fx.client, w.orgA, w.managerA.userId]);
    expect((await asPublic(async (c) => (await c.query("select * from ogevia_api.get_family_header($1)", [sha(t)])).rows))[0].client_name).toBe("William");
    expect(JSON.stringify(await asPublic(async (c) => (await c.query("select * from ogevia_api.get_family_header($1)", [sha(t)])).rows))).not.toMatch(/Zohlmann/);
  });
});

describe("0135 rollback", () => {
  it("restores request history by link and no maximum, drops the new objects, and keeps every request and link", async () => {
    const before = Number((await admin("select count(*)::int n from ogevia.care_requests"))[0].n);
    const links = Number((await admin("select count(*)::int n from ogevia.client_care_portals"))[0].n);
    const c = await db.admin.connect();
    try { await c.query("begin"); await c.query("set local role ogevia_owner"); await c.query(readFileSync(new URL("../pending/rollback/0135_family_portal.down.sql", import.meta.url), "utf8")); await c.query("reset role"); await c.query("commit"); } catch (e) { await c.query("rollback"); throw e; } finally { c.release(); }
    expect(Number((await admin("select count(*)::int n from ogevia.care_requests"))[0].n)).toBe(before);
    expect(Number((await admin("select count(*)::int n from ogevia.client_care_portals"))[0].n)).toBe(links);
    expect(await admin("select 1 from pg_proc where proname in ('get_or_create_client_family_link','get_family_header','get_family_schedule')")).toHaveLength(0);
    expect(await admin("select 1 from information_schema.columns where table_name='care_requests' and column_name='office_review_flag'")).toHaveLength(0);
    const staff = await asActor(db, w.managerA.sub, async (c) => (await c.query("select * from ogevia_api.list_care_requests($1,null)", [w.orgA])).rows);
    expect(staff.length).toBe(before); expect("office_review_flag" in staff[0]).toBe(false);
    expect(verify("absent").failing).toEqual([]);
    expect(verify("present").failing.length).toBeGreaterThan(1);
  });
});
