// Production-only difference found on 2026-12-02: ogevia.action_issue_rows is owned by the admin login (created by hand), so migration 0123 fails with "must be owner of function".
// The production ledger tool can hand that ONE function to ogevia_owner inside the same transaction as 0123 (OGEVIA_ALIGN_OWNER=action_issue_rows). Synthetic data, local database.
import { spawnSync } from "node:child_process";
import { readdirSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createTestDb, type TestDb } from "../../../infra/aws/db/test/harness";

const DIR = new URL("../../../infra/aws/db/pending/migrations/", import.meta.url);
const TOOL = fileURLToPath(new URL("../../../docs/releases/2026-11-20-test-plan/toolchain/PRD_PENDING_LEDGER.sh", import.meta.url));
const FN = "ogevia.action_issue_rows(uuid,boolean,boolean,boolean,boolean,boolean,integer)";
let db: TestDb;

const url = () => { const u = new URL(process.env.OGEVIA_TEST_DATABASE_URL!); u.pathname = "/" + db.name; return u.toString(); };
const psql = (...a: string[]) => spawnSync("psql", ["-X", "-A", "-d", url(), ...a], { encoding: "utf8", env: { ...process.env, PGPASSWORD: process.env.PGPASSWORD ?? "postgres" } });
const owner = async () => (await db.admin.query(`select proowner::regrole::text o from pg_proc where oid = '${FN}'::regprocedure`)).rows[0].o as string;
// the same statement sequence the production tool runs for `apply`, with the optional owner-alignment step
const apply0123 = (align: boolean) => {
  const pre = align ? ["-c", `do $$ begin if (select p.proowner::regrole::text from pg_proc p where p.oid = '${FN}'::regprocedure) <> 'ogevia_owner' then alter function ${FN} owner to ogevia_owner; end if; end $$`] : [];
  const f = fileURLToPath(new URL("0123_readiness_override.sql", DIR));
  return psql("-v", "ON_ERROR_STOP=1", "-1", "-c", "select 1", ...pre, "-c", "set local role ogevia_owner", "-f", f, "-c", "reset role");
};

beforeAll(async () => {
  db = await createTestDb({ includeLiveTest: true });
  const c = await db.admin.connect();
  try {
    for (const f of readdirSync(DIR).filter((x) => x.slice(0, 4) <= "0122" && x.endsWith(".sql")).sort()) { await c.query("begin"); await c.query("set local role ogevia_owner"); await c.query(readFileSync(new URL(f, DIR), "utf8")); await c.query("commit"); }
  } finally { c.release(); }
  await db.admin.query("do $$ begin if not exists (select 1 from pg_roles where rolname = 'ogevia_admin') then create role ogevia_admin nologin; end if; end $$");   // stands in for the RDS master login that created the object by hand
  await db.admin.query(`alter function ${FN} owner to ogevia_admin`);
}, 300_000);
afterAll(async () => { await db?.drop(); });

describe("migration 0123 against a function owned by the admin login (as in production)", () => {
  it("reproduces the production failure without the alignment: must be owner of function, and nothing changes", async () => {
    expect(await owner()).toBe("ogevia_admin");
    const r = apply0123(false);
    expect(r.status).not.toBe(0); expect(r.stderr).toContain("must be owner of function action_issue_rows");
    expect(await owner()).toBe("ogevia_admin");
    expect(Number((await db.admin.query("select count(*) n from pg_class where relname = 'caregiver_readiness_overrides'")).rows[0].n)).toBe(0);   // the one-transaction apply left nothing behind
  });
  it("with the alignment step it applies, and the function is then owned by ogevia_owner", async () => {
    const r = apply0123(true);
    expect(r.status, r.stderr).toBe(0);
    expect(await owner()).toBe("ogevia_owner");
    expect(Number((await db.admin.query("select count(*) n from pg_class where relname = 'caregiver_readiness_overrides'")).rows[0].n)).toBe(1);
  });
  it("the tool wires the step only for 0123 and only when the owner decision is set", () => {
    const s = readFileSync(TOOL, "utf8");
    expect(s).toContain('"$MIG" == 0123 && "${OGEVIA_ALIGN_OWNER:-}" == action_issue_rows'); expect(s).toContain("same transaction as 0123");
    expect(s).toContain('${PRE[@]+"${PRE[@]}"}');
  });
});
