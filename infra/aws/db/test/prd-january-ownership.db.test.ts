// Production rehearsal of the one thing that differs there: functions that existed before a release are NOT owned by ogevia_owner (the role migrations run as).
// Here every function is first given to another login, as in production. Then each January migration is applied the way PRD_PENDING_LEDGER.sh applies it with
// OGEVIA_ALIGN_OWNER=functions: hand the listed functions to ogevia_owner, then run the migration as ogevia_owner, in one transaction. A migration that touches a
// function missing from its list fails here with "must be owner of function" instead of on the release night. Local database, SYNTHETIC data only.
// ogevia_owner keeps the right to RUN the functions it does not own (new triggers use old trigger functions): production migrations 0113-0169 created such triggers, so that
// right exists there. What it lacks in production, and here, is the right to replace, rename, drop or re-grant them.
import { readdirSync, readFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createTestDb, seedWorld, type TestDb, type World } from "./harness.js";

const PENDING = new URL("../pending/migrations/", import.meta.url);
const ROLLBACK = new URL("../pending/rollback/", import.meta.url);
const tool = readFileSync(new URL("../../../../docs/releases/2026-11-20-test-plan/toolchain/PRD_PENDING_LEDGER.sh", import.meta.url), "utf8");
const JANUARY = readdirSync(PENDING).filter((x) => x.endsWith(".sql") && x >= "0170_" && !x.startsWith("0186")).sort();
const OTHER = `prd_other_${process.pid}`;
// Production also has two TABLES the release changes that were created by hand under the admin login (found by the read-only pre-flight on 01/01/2027).
const ADMIN = `prd_admin_${process.pid}`;   // stands for that login: it may act as ogevia_owner (a member), as the production admin login must to run migrations
const LONER = `prd_loner_${process.pid}`;   // a role that may NOT act as ogevia_owner: the guard must refuse to take a table from it while its functions use the table
const TABLES = "ogevia.client_qr_cards ogevia.missing_visit_reason_labels";
const block = (name: string) => { const m = tool.match(new RegExp(`# TBL-${name}-SQL-BEGIN\\n\\s*TBL_${name}_SQL='([\\s\\S]*?)'\\n\\s*# TBL-${name}-SQL-END`)); if (!m) throw new Error(`no ${name} block`); return m[1]!; };
const HANDOVER = block("HANDOVER").replaceAll("__TABLES__", TABLES); const GRANT = block("GRANT");
const RESTORE = block("RESTORE").replaceAll("__TABLES__", TABLES).replaceAll("__ROLE__", ADMIN);
const tableOwners = async () => Object.fromEntries((await db.admin.query("select c.relname, c.relowner::regrole::text o from pg_class c join pg_namespace n on n.oid = c.relnamespace where n.nspname = 'ogevia' and c.relname in ('client_qr_cards', 'missing_visit_reason_labels')")).rows.map((r: any) => [r.relname, r.o]));
const cards = async () => Number((await db.admin.query("select public.prd_admin_reads_cards() n")).rows[0].n);
let db: TestDb; let w: World;

const asOwner = async (sql: string, pre = "", postRole = "", after = "") => { const c = await db.admin.connect(); try { await c.query("begin"); if (pre) await c.query(pre); await c.query("set local role ogevia_owner"); if (postRole) await c.query(postRole); await c.query(sql); if (after) { await c.query("reset role"); await c.query(after); } await c.query("reset role"); await c.query("commit"); } catch (e) { await c.query("rollback"); throw e; } finally { c.release(); } };
const list = (mig: string) => tool.match(new RegExp(`^\\s*${mig}\\) ALIGN_FN="([^"]*)";;`, "m"))?.[1] ?? "";
/** The statement the production tool runs before the migration, copied in shape: only listed functions not owned by ogevia_owner change owner. */
const align = (names: string) => `do $$ declare r record; begin for r in select p.oid::regprocedure as sig from pg_proc p join pg_namespace n on n.oid = p.pronamespace
  where n.nspname || '.' || p.proname = any (string_to_array('${names}', ' ')) and p.proowner::regrole::text <> 'ogevia_owner' loop execute format('alter function %s owner to ogevia_owner', r.sig); end loop; end $$`;
const giveAway = () => db.admin.query(`do $$ declare r record; begin for r in select p.oid::regprocedure as sig from pg_proc p join pg_namespace n on n.oid = p.pronamespace
  where n.nspname in ('ogevia', 'ogevia_api', 'ogevia_meta') and p.prokind in ('f', 'p') and p.proowner = 'ogevia_owner'::regrole loop execute format('alter function %s owner to ${OTHER}', r.sig); execute format('grant execute on function %s to ogevia_owner', r.sig); end loop; end $$`);

beforeAll(async () => {
  db = await createTestDb({ includeLiveTest: true });
  for (const f of readdirSync(PENDING).filter((x) => x.endsWith(".sql") && x < "0170_").sort()) await asOwner(readFileSync(new URL(f, PENDING), "utf8"));
  await db.admin.query(`create role ${OTHER} superuser`);
  w = await seedWorld(db, 7891);
  const client = (await db.admin.query("insert into ogevia.clients (organization_id) values ($1) returning id", [w.orgA])).rows[0].id;
  await db.admin.query("insert into ogevia.client_qr_cards (client_id, organization_id, token_hash, encrypted_token) values ($1,$2,$3,'synthetic')", [client, w.orgA, "a".repeat(64)]);
  // The two tables as production has them: owned by the admin login, which also owns a definer function that reads one of them.
  await db.admin.query(`create role ${ADMIN} nologin; grant ogevia_owner to ${ADMIN}; create role ${LONER} nologin; grant usage on schema ogevia to ${LONER}`);
  await db.admin.query(`alter table ogevia.client_qr_cards owner to ${ADMIN}; alter table ogevia.missing_visit_reason_labels owner to ${ADMIN}`);
  await db.admin.query(`create function public.prd_admin_reads_cards() returns bigint language sql security definer set search_path = ogevia, pg_temp as $f$ select count(*) from ogevia.client_qr_cards $f$; alter function public.prd_admin_reads_cards() owner to ${ADMIN}`);
}, 600_000);
afterAll(async () => { await db?.drop(); await dropRoles(); });
async function dropRoles() { const { default: pg } = await import("pg"); const c = new pg.Client({ connectionString: process.env.OGEVIA_TEST_DATABASE_URL }); await c.connect(); try { for (const r of [OTHER, ADMIN, LONER]) await c.query(`drop role if exists ${r}`); } catch { /* harmless leftover */ } finally { await c.end(); } }

describe("January migrations under production's function ownership", () => {
  it("the tool hands tables over only for 0171, only when told to, before the migration and inside its transaction", () => {
    expect(tool).toContain(`0171) ALIGN_TBL="${TABLES}";;`);
    expect(tool).toContain('"${OGEVIA_ALIGN_TABLE_OWNER:-}" == tables');
    expect(tool).toContain('-c "set local role ogevia_owner" ${POSTROLE[@]+"${POSTROLE[@]}"} -f "$UP" -c "reset role"');
    expect(tool).toContain('-f "$DOWN" -c "reset role" ${RESTORE[@]+"${RESTORE[@]}"} -c "delete from ogevia_meta.schema_migrations');
    expect([...tool.matchAll(/^\s*(\d{4})\) ALIGN_TBL="[^"]+";;/gm)].map((m) => m[1])).toEqual(["0171"]);
  });
  it("the tool's hand-over statement has the shape rehearsed here", () => {
    expect(tool).toContain("n.nspname || '.' || p.proname = any (string_to_array('$ALIGN_FN', ' ')) and p.proowner::regrole::text <> 'ogevia_owner'");
  });
  it("without the hand-over the first January migration is refused, and nothing changes", async () => {
    await giveAway();
    await expect(asOwner(readFileSync(new URL(JANUARY[0]!, PENDING), "utf8"))).rejects.toThrow(/must be owner of function/);
    expect((await db.admin.query("select to_regclass('ogevia.office_access_settings') t")).rows[0].t).toBeNull();
  });
  it("with the hand-over every January migration applies, in order, with every older function owned by another login", async () => {
    const applied: string[] = [];
    await giveAway();   // as in production: whatever existed before the release is not ogevia_owner's. What a migration hands over or creates stays ogevia_owner's.
    expect(await cards()).toBe(1);
    for (const f of JANUARY) {
      const mig = f.slice(0, 4); const sql = readFileSync(new URL(f, PENDING), "utf8"); const fns = list(mig) ? align(list(mig)) : "";
      if (mig === "0171") {
        // 1. As found on production: without the table hand-over 0171 is refused, and nothing of it stays.
        await expect(asOwner(sql, fns)).rejects.toThrow(/must be owner of (table|relation) (client_qr_cards|missing_visit_reason_labels)/);
        expect((await db.admin.query("select to_regclass('ogevia.office_access_settings') t")).rows[0].t).toBeNull();
        // 2. The guard: a table is not taken from an owner that cannot act as ogevia_owner while a function of that owner uses the table.
        await db.admin.query(`alter table ogevia.client_qr_cards owner to ${LONER}; alter function public.prd_admin_reads_cards() owner to ${LONER}`);
        await db.admin.query(`create function ogevia.loner_reads_cards() returns bigint language sql security definer as $f$ select count(*) from ogevia.client_qr_cards $f$; alter function ogevia.loner_reads_cards() owner to ${LONER}`);
        await expect(asOwner(sql, `${fns}; ${HANDOVER}`, GRANT)).rejects.toThrow(/is NOT handed over: its owner .* cannot act as ogevia_owner and owns functions that use the table \(ogevia\.loner_reads_cards\(\)\)/);
        expect((await tableOwners()).client_qr_cards).toBe(LONER);   // unchanged: the whole transaction rolled back
        await db.admin.query(`drop function ogevia.loner_reads_cards(); alter table ogevia.client_qr_cards owner to ${ADMIN}; alter function public.prd_admin_reads_cards() owner to ${ADMIN}`);
        // 3. The release path: hand the two tables over, give the previous owner every right back, then the migration, in one transaction.
        await asOwner(sql, `${fns}; ${HANDOVER}`, GRANT);
        expect(await tableOwners()).toEqual({ client_qr_cards: "ogevia_owner", missing_visit_reason_labels: "ogevia_owner" });
        for (const t of TABLES.split(" ")) expect((await db.admin.query("select has_table_privilege($1, $2, 'select, insert, update, delete') ok", [ADMIN, t])).rows[0].ok, t).toBe(true);
        expect(await cards()).toBe(1);   // the admin login's own function still sees the card, with 0171's forced row rules in place
      } else await asOwner(sql, fns);
      applied.push(mig);
    }
    expect(await cards()).toBe(1);
    expect(applied).toEqual(JANUARY.map((f) => f.slice(0, 4)));
    expect((await db.admin.query("select to_regproc('ogevia.scope_remember') is not null ok")).rows[0].ok).toBe(true);
  }, 600_000);
  it("every January migration rolls back, newest first, under the same ownership (what the tool's rollback step runs)", async () => {
    for (const f of [...JANUARY].reverse()) await asOwner(readFileSync(new URL(f.replace(".sql", ".down.sql"), ROLLBACK), "utf8"), "", "", f.startsWith("0171") ? RESTORE : "");
    expect(await tableOwners()).toEqual({ client_qr_cards: ADMIN, missing_visit_reason_labels: ADMIN });   // OGEVIA_RESTORE_TABLE_OWNER: the earlier ownership is back
    expect(await cards()).toBe(1);
    const left = (await db.admin.query("select to_regproc('ogevia.scope_remember') is null and to_regproc('ogevia.caregiver_busy') is null and to_regclass('ogevia.office_access_settings') is null ok")).rows[0].ok;
    expect(left).toBe(true);
  }, 600_000);
});
