// Production rehearsal of the one thing that differs there: functions that existed before a release are NOT owned by ogevia_owner (the role migrations run as).
// Here every function is first given to another login, as in production. Then each January migration is applied the way PRD_PENDING_LEDGER.sh applies it with
// OGEVIA_ALIGN_OWNER=functions: hand the listed functions to ogevia_owner, then run the migration as ogevia_owner, in one transaction. A migration that touches a
// function missing from its list fails here with "must be owner of function" instead of on the release night. Local database, SYNTHETIC data only.
// ogevia_owner keeps the right to RUN the functions it does not own (new triggers use old trigger functions): production migrations 0113-0169 created such triggers, so that
// right exists there. What it lacks in production, and here, is the right to replace, rename, drop or re-grant them.
import { readdirSync, readFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createTestDb, type TestDb } from "./harness.js";

const PENDING = new URL("../pending/migrations/", import.meta.url);
const ROLLBACK = new URL("../pending/rollback/", import.meta.url);
const tool = readFileSync(new URL("../../../../docs/releases/2026-11-20-test-plan/toolchain/PRD_PENDING_LEDGER.sh", import.meta.url), "utf8");
const JANUARY = readdirSync(PENDING).filter((x) => x.endsWith(".sql") && x >= "0170_" && !x.startsWith("0186")).sort();
const OTHER = `prd_other_${process.pid}`;
let db: TestDb;

const asOwner = async (sql: string, pre = "") => { const c = await db.admin.connect(); try { await c.query("begin"); if (pre) await c.query(pre); await c.query("set local role ogevia_owner"); await c.query(sql); await c.query("reset role"); await c.query("commit"); } catch (e) { await c.query("rollback"); throw e; } finally { c.release(); } };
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
}, 600_000);
afterAll(async () => { await db?.admin.query(`reassign owned by ${OTHER} to ogevia_owner`).catch(() => undefined); await db?.drop(); await dropRole(); });
async function dropRole() { const { default: pg } = await import("pg"); const c = new pg.Client({ connectionString: process.env.OGEVIA_TEST_DATABASE_URL }); await c.connect(); try { await c.query(`drop role if exists ${OTHER}`); } catch { /* still owns something in another database: harmless leftover */ } finally { await c.end(); } }

describe("January migrations under production's function ownership", () => {
  it("the tool's hand-over statement has the shape rehearsed here", () => {
    expect(tool).toContain("n.nspname || '.' || p.proname = any (string_to_array('$ALIGN_FN', ' ')) and p.proowner::regrole::text <> 'ogevia_owner'");
    expect(tool).toContain('-c "set local role ogevia_owner" -f "$UP" -c "reset role"');
  });
  it("without the hand-over the first January migration is refused, and nothing changes", async () => {
    await giveAway();
    await expect(asOwner(readFileSync(new URL(JANUARY[0]!, PENDING), "utf8"))).rejects.toThrow(/must be owner of function/);
    expect((await db.admin.query("select to_regclass('ogevia.office_access_settings') t")).rows[0].t).toBeNull();
  });
  it("with the hand-over every January migration applies, in order, with every older function owned by another login", async () => {
    const applied: string[] = [];
    await giveAway();   // as in production: whatever existed before the release is not ogevia_owner's. What a migration hands over or creates stays ogevia_owner's.
    for (const f of JANUARY) {
      const mig = f.slice(0, 4);
      await asOwner(readFileSync(new URL(f, PENDING), "utf8"), list(mig) ? align(list(mig)) : "");
      applied.push(mig);
    }
    expect(applied).toEqual(JANUARY.map((f) => f.slice(0, 4)));
    expect((await db.admin.query("select to_regproc('ogevia.scope_remember') is not null ok")).rows[0].ok).toBe(true);
  }, 600_000);
  it("every January migration rolls back, newest first, under the same ownership (what the tool's rollback step runs)", async () => {
    for (const f of [...JANUARY].reverse()) await asOwner(readFileSync(new URL(f.replace(".sql", ".down.sql"), ROLLBACK), "utf8"));
    const left = (await db.admin.query("select to_regproc('ogevia.scope_remember') is null and to_regproc('ogevia.caregiver_busy') is null and to_regclass('ogevia.office_access_settings') is null ok")).rows[0].ok;
    expect(left).toBe(true);
  }, 600_000);
});
