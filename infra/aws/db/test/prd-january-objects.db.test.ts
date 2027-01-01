// Production release preparation for the January migrations (0170-0185, 0187, 0188; 0186 held). Nothing here touches AWS or production. SYNTHETIC data only.
// 1. Production functions created before the releases are not owned by ogevia_owner, so a migration that replaces, renames, drops or re-grants one stops with
//    "must be owner of function" unless PRD_PENDING_LEDGER.sh hands it over first (OGEVIA_ALIGN_OWNER=functions). 0171, 0187 and 0188 change functions from inside
//    do-blocks, so the lists cannot be read off the SQL text: this test applies each migration to a copy, sees what changed, and requires the lists to cover it.
// 2. The same for tables: PRD_JANUARY_PREFLIGHT.sql must name every table the release changes, so a table ogevia_owner does not own is found before the night.
// 3. The four read-only files run, write nothing, and the two Owner lists never print a client's name.
import { readdirSync, readFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { asActor, createTestDb, seedWorld, type TestDb, type World } from "./harness.js";

const PENDING = new URL("../pending/migrations/", import.meta.url);
const TC = new URL("../../../../docs/releases/2026-11-20-test-plan/toolchain/", import.meta.url);
const tool = readFileSync(new URL("PRD_PENDING_LEDGER.sh", TC), "utf8");
const sqlFile = (n: string) => readFileSync(new URL(n, TC), "utf8");
const JANUARY = readdirSync(PENDING).filter((x) => x.endsWith(".sql") && x >= "0170_" && !x.startsWith("0186")).sort();
let db: TestDb; let w: World;
const touched: Record<string, { fn: string[]; rel: string[] }> = {};

const run = async (sql: string) => { const c = await db.admin.connect(); try { await c.query("begin"); await c.query("set local role ogevia_owner"); await c.query(sql); await c.query("commit"); } catch (e) { await c.query("rollback"); throw e; } finally { c.release(); } };
const rows = async (sql: string) => (await db.admin.query(sql)).rows as any[];
const fnSnap = async () => new Map((await rows(`select p.oid::text oid, n.nspname||'.'||p.proname nm, md5(pg_get_functiondef(p.oid)) d, coalesce(p.proacl::text,'') acl
  from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname in ('ogevia','ogevia_api','ogevia_meta') and p.prokind in ('f','p')`)).map((r) => [r.oid, r]));
const relSnap = async () => new Map((await rows(`select c.oid::text oid, n.nspname||'.'||c.relname nm,
    (select md5(string_agg(a.attname||a.atttypid::text||a.attnotnull::text, ',' order by a.attnum)) from pg_attribute a where a.attrelid=c.oid and a.attnum>0 and not a.attisdropped) cols,
    (select count(*) from pg_policy p where p.polrelid=c.oid)::text pol, (select count(*) from pg_trigger t where t.tgrelid=c.oid and not t.tgisinternal)::text trg,
    (select count(*) from pg_constraint k where k.conrelid=c.oid)::text con, (select count(*) from pg_index i where i.indrelid=c.oid)::text idx, coalesce(c.relacl::text,'') acl, c.relrowsecurity::text rls
  from pg_class c join pg_namespace n on n.oid=c.relnamespace where n.nspname in ('ogevia','ogevia_api','ogevia_meta') and c.relkind = 'r'`)).map((r) => [r.oid, r]));
/** Runs a reviewed read-only file the way PRD_READONLY_SQL.sh does (search_path pg_catalog), and returns each statement's rows. */
async function readOnly(name: string): Promise<any[][]> {
  const c = await db.admin.connect();
  try { await c.query("set search_path = pg_catalog"); const r = (await c.query(sqlFile(name))) as unknown as Array<{ rows: any[]; command: string }>; return r.filter((x) => x.command === "SELECT").map((x) => x.rows); }
  finally { await c.query("rollback").catch(() => undefined); await c.query("reset search_path").catch(() => undefined); c.release(); }
}

beforeAll(async () => {
  db = await createTestDb({ includeLiveTest: true });
  for (const f of readdirSync(PENDING).filter((x) => x.endsWith(".sql") && x < "0170_").sort()) await run(readFileSync(new URL(f, PENDING), "utf8"));
  for (const f of JANUARY) {
    const fb = await fnSnap(); const rb = await relSnap(); await run(readFileSync(new URL(f, PENDING), "utf8")); const fa = await fnSnap(); const ra = await relSnap();
    const fn = [...fb].filter(([oid, r]) => { const n = fa.get(oid); return !n || n.nm !== r.nm || n.d !== r.d || n.acl !== r.acl; }).map(([, r]) => r.nm as string);
    const rel = [...rb].filter(([oid, r]) => JSON.stringify(ra.get(oid)) !== JSON.stringify(r)).map(([, r]) => r.nm as string);
    touched[f.slice(0, 4)] = { fn: [...new Set(fn)].sort(), rel: [...new Set(rel)].sort() };
  }
  w = await seedWorld(db, 7890);
}, 900_000);
afterAll(async () => db?.drop());

describe("production preparation for the January migrations", () => {
  it("the release is the 18 January migrations, and the held 0186 is not among them", () => {
    expect(Object.keys(touched)).toEqual(["0170", "0171", "0172", "0173", "0174", "0175", "0176", "0177", "0178", "0179", "0180", "0181", "0182", "0183", "0184", "0185", "0187", "0188"]);
    expect(tool).toContain('0186) stop "0186 (shift swap) is held');
    expect(tool).toContain('HELD=" 0186 "');
  });
  it("PRD_PENDING_LEDGER.sh hands over every existing function a migration changes, and names none it does not change", () => {
    for (const [mig, t] of Object.entries(touched)) {
      const m = tool.match(new RegExp(`^\\s*${mig}\\) ALIGN_FN="([^"]*)";;`, "m"));
      expect(m ? m[1]!.split(" ").sort() : [], mig).toEqual(t.fn);
    }
    expect(touched["0171"]!.fn.length).toBeGreaterThan(50);   // the office wrappers rename the originals
    expect(touched["0188"]!.fn).toContain("ogevia_api.office_begin_read");
  });
  it("PRD_JANUARY_PREFLIGHT.sql names every table and function the release changes", () => {
    const pre = sqlFile("PRD_JANUARY_PREFLIGHT.sql");
    const [tables, functions] = pre.split("select 'function to be handed").map((part) => new Set([...part.matchAll(/'(ogevia(?:_api|_meta)?\.[a-z0-9_]+)'/g)].map((x) => x[1]!)));
    expect([...tables!].sort()).toEqual([...new Set(Object.values(touched).flatMap((t) => t.rel))].sort());
    expect([...functions!].sort()).toEqual([...new Set(Object.values(touched).flatMap((t) => t.fn))].sort());
  });
  it("the pre-flight finds a table or function that ogevia_owner does not own, and is silent when it owns them all", async () => {
    const clean = await readOnly("PRD_JANUARY_PREFLIGHT.sql");
    expect(clean[1]).toEqual([]); expect(clean[2]).toEqual([]); expect(clean[3]).toEqual([]); expect(clean[4]).toEqual([]);
    // A role that cannot act as ogevia_owner owns one of the two hand-over tables and a function that reads it: the pre-flight says the hand-over will stop, and names the function.
    const loner = `prd_pre_loner_${process.pid}`;
    await db.admin.query(`create role ${loner} nologin; grant usage on schema ogevia to ${loner}; alter table ogevia.client_qr_cards owner to ${loner}`);
    await db.admin.query(`create function ogevia.pre_loner_reads_cards() returns bigint language sql security definer as $f$ select count(*) from ogevia.client_qr_cards $f$; alter function ogevia.pre_loner_reads_cards() owner to ${loner}`);
    await db.admin.query("alter table ogevia.shifts owner to postgres"); await db.admin.query("alter table ogevia.missing_visit_reason_labels owner to postgres"); await db.admin.query("alter function ogevia_api.office_begin_read(uuid) owner to postgres");
    try {
      const found = await readOnly("PRD_JANUARY_PREFLIGHT.sql");
      expect(found[1]!.map((r) => r.object)).toEqual(["ogevia.client_qr_cards", "ogevia.missing_visit_reason_labels", "ogevia.shifts"]); expect(found[2]!.map((r) => r.object)).toEqual(["ogevia_api.office_begin_read"]);
      expect(found[3]!.map((r) => [r.table_to_hand_over, r.owner, r.verdict])).toEqual([
        ["ogevia.client_qr_cards", loner, "hand-over will STOP: the owner has functions that use the table and cannot act as ogevia_owner"],
        ["ogevia.missing_visit_reason_labels", "postgres", "hand-over will proceed"]]);
      expect(found[4]!.map((r) => [r.table_used, r.function_of_the_table_owner, r.runs_as_its_owner])).toEqual([["client_qr_cards", "ogevia.pre_loner_reads_cards", true]]);
    } finally {
      await db.admin.query("drop function ogevia.pre_loner_reads_cards(); alter table ogevia.client_qr_cards owner to ogevia_owner; alter table ogevia.missing_visit_reason_labels owner to ogevia_owner");
      await db.admin.query(`revoke usage on schema ogevia from ${loner}; drop role ${loner}`);
      await db.admin.query("alter table ogevia.shifts owner to ogevia_owner"); await db.admin.query("alter function ogevia_api.office_begin_read(uuid) owner to ogevia_owner"); }
  });
  it("the record counts are numbers only and count a client without an office", async () => {
    const [records, g10] = await readOnly("PRD_JANUARY_COUNTS.sql");
    expect(records!.map((r) => r.record)).toEqual(["clients", "caregiver records", "shifts", "visits", "punches", "visit confirmations", "authorizations", "billing approvals", "office assignments", "audit events (may only grow)", "authorized minutes", "worked minutes"]);
    for (const r of [...records!, ...g10!]) expect(String(r.total)).toMatch(/^\d+$/);
    const before = Number(g10![0].total);
    await db.admin.query("insert into ogevia.clients (organization_id) values ($1)", [w.orgA]);
    expect(Number((await readOnly("PRD_JANUARY_COUNTS.sql"))[1]![0].total)).toBe(before + 1);
  });
  it("the client office list shows the client code and never a client's name", async () => {
    const id = (await rows("select id from ogevia.clients order by created_at desc limit 1"))[0].id;
    await db.admin.query("insert into ogevia.client_private_names (organization_id, client_id, legal_first_name, legal_last_name) values ($1,$2,'Synthetic','Namecheck') on conflict do nothing", [w.orgA, id]).catch(() => undefined);
    const code = (await rows(`select client_code from ogevia.clients where id = '${id}'`))[0].client_code;
    const [clients, caregivers] = await readOnly("PRD_G10_CLIENT_OFFICES.sql");
    expect(clients!.some((r) => r.client_code === code && r.offices === "No office")).toBe(true);
    expect(JSON.stringify(clients)).not.toContain("Namecheck");
    expect(Object.keys(caregivers![0] ?? { agency: 1, caregiver_without_primary_office: 1, status: 1 })).toEqual(["agency", "caregiver_without_primary_office", "status"]);
    expect(sqlFile("PRD_G10_CLIENT_OFFICES.sql")).not.toMatch(/client_private_names|legal_first_name/);
  });
  it("the office list shows who keeps and who loses each office, limits still off, and holds no client information", async () => {
    const office = async (name: string) => (await asActor(db, w.ownerA.sub, async (c) => (await c.query("select ogevia_api.create_office($1,$2,null) as id", [w.orgA, name])).rows))[0].id as string;
    const north = await office("North"); await office("South");
    await asActor(db, w.ownerA.sub, (c) => c.query("select ogevia_api.set_office_access($1,$2,$3,'view')", [w.orgA, w.managerA.userId, north]));
    const [state, list, totals] = await readOnly("PRD_G1_OFFICE_GAIN_LOSS.sql");
    expect(state!.every((r) => r.state === "office limits are OFF")).toBe(true);
    const mine = list!.filter((r) => r.role !== "organization_owner" && r.person === list!.find((x) => x.with_limits_on === "sees")?.person);
    expect(mine.map((r) => `${r.office}:${r.with_limits_on}`).sort()).toEqual(["North:sees", "South:LOSES"]);
    expect(list!.filter((r) => r.role === "organization_owner").every((r) => r.with_limits_on === "sees and edits")).toBe(true);
    expect(Number(totals!.find((r) => Number(r.office_people) > 0)!.people_who_lose_at_least_one_office)).toBeGreaterThan(0);
    expect(sqlFile("PRD_G1_OFFICE_GAIN_LOSS.sql")).not.toMatch(/ogevia\.clients|client_code|client_private_names/);
  });
  it("every read-only file is framed read-only, passes the tool's write-word guard, is on its allow-list, and wrote nothing", async () => {
    const guard = readFileSync(new URL("PRD_READONLY_SQL.sh", TC), "utf8");
    const count = async () => (await rows("select (select count(*) from ogevia.audit_events)::int a, (select count(*) from ogevia.office_assignments)::int o, (select count(*) from ogevia.clients)::int c"))[0];
    const n = await count();
    for (const f of ["PRD_JANUARY_PREFLIGHT.sql", "PRD_JANUARY_COUNTS.sql", "PRD_G1_OFFICE_GAIN_LOSS.sql", "PRD_G10_CLIENT_OFFICES.sql"]) {
      const s = sqlFile(f); await readOnly(f);
      expect(s, f).toMatch(/^begin read only;$/m); expect(s.trimEnd().split("\n").at(-1), f).toBe("rollback;");
      expect(s.split("\n").filter((l) => !/^\s*--/.test(l)).join("\n"), f).not.toMatch(/\b(insert|update|delete|drop|alter|create|truncate|grant|revoke|copy)\b/i);
      expect(guard, f).toContain(`|${f}`);
    }
    expect(await count()).toEqual(n);
  });
});
