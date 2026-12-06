// Production defect 2026-12-05: ogevia.start_service_visit was owned by the admin login, so Start visit failed for every caregiver with
// "permission denied for function start_service_visit" (42501, HTTP 500). This reproduces that state and proves the owner-alignment SQL
// (docs/releases/2026-11-20-test-plan/toolchain/START_VISIT_OWNER_*.sql) fixes it, is idempotent and can be undone. SYNTHETIC data only.
import { readFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createTestDb, freshClient, seedWorld, type TestDb, type World } from "../../../infra/aws/db/test/harness";
import { createHandler } from "../src/handler";
import { MemoryEvidenceStore } from "../src/evidence";
import { MemoryIdentityAdmin } from "../src/identity";
import { CONFIG, event } from "./fixtures";

const SQL = (f: string) => readFileSync(new URL(`../../../docs/releases/2026-11-20-test-plan/toolchain/${f}`, import.meta.url), "utf8");
const FN = "ogevia.start_service_visit(uuid,uuid,uuid,text[],text,uuid,text,uuid)";
let db: TestDb, w: World, handler: ReturnType<typeof createHandler>;
beforeAll(async () => {
  db = await createTestDb({ includeLiveTest: true });
  w = await seedWorld(db, 1600);
  await db.admin.query("do $$ begin if not exists (select 1 from pg_roles where rolname = 'ogevia_admin') then create role ogevia_admin nologin; end if; end $$");
  handler = createHandler({ config: CONFIG, db: { connect: () => db.admin.connect() }, evidence: new MemoryEvidenceStore(), identity: new MemoryIdentityAdmin(), log: () => {} });
}, 180_000);
afterAll(async () => { await db?.drop(); });

const owner = async () => (await db.admin.query(`select p.proowner::regrole::text o from pg_proc p where p.oid = '${FN}'::regprocedure`)).rows[0].o as string;
async function start() {
  const f = await freshClient(db, w, w.caregiverA1, 600);
  const c = await db.admin.connect();
  try {
    await c.query("set session_replication_role = replica");
    await c.query("delete from ogevia.service_visits where caregiver_user_id = $1 and status in ('draft','awaiting_signature')", [w.caregiverA1.userId]);
    await c.query("update ogevia.shifts set status = 'cancelled' where caregiver_user_id = $1 and status = 'scheduled'", [w.caregiverA1.userId]);
    await c.query("delete from ogevia.caregiver_assignments where client_id = $1", [f.client]);
    await c.query(`insert into ogevia.shifts (organization_id, client_id, service_id, caregiver_user_id, caregiver_record_id, starts_at, ends_at)
      select $1,$2,$3,$4,cr.id, now() - interval '1 minute', now() + interval '2 hours' from ogevia.caregiver_records cr where cr.organization_id=$1 and cr.linked_user_id=$4 limit 1`,
      [w.orgA, f.client, f.service, w.caregiverA1.userId]);
  } finally { await c.query("set session_replication_role = origin"); c.release(); }
  const r = await handler(event("POST /v1/visits", { sub: w.caregiverA1.sub, key: crypto.randomUUID(), body: { organizationId: w.orgA, clientId: f.client, serviceId: f.service } }));
  return { status: r.statusCode, body: JSON.parse(r.body || "{}") as any };
}

describe("start_service_visit owner alignment", () => {
  it("reproduces Production (function owned by the admin login): Start visit fails with a 500", async () => {
    expect((await start()).status).toBe(201);                                   // healthy baseline: owner is ogevia_owner
    expect(await owner()).toBe("ogevia_owner");
    await db.admin.query(`alter function ${FN} owner to ogevia_admin`);
    expect(await owner()).toBe("ogevia_admin");
    const r = await start();
    expect(r.status).toBe(500);
    expect(r.body.error?.code ?? r.body.code).toBe("internal_error");
  });
  it("the alignment SQL fixes it, is idempotent, and does not give the API user direct access", async () => {
    await db.admin.query(SQL("START_VISIT_OWNER_APPLY.sql"));
    expect(await owner()).toBe("ogevia_owner");
    await db.admin.query(SQL("START_VISIT_OWNER_APPLY.sql"));                   // second run: nothing to do
    expect((await start()).status).toBe(201);
    const direct = await db.admin.query(`select has_function_privilege('ogevia_app', '${FN}'::regprocedure, 'execute') as ok`);
    expect(direct.rows[0].ok).toBe(false);
  });
  it("refuses an unexpected owner instead of guessing, and the rollback SQL undoes the change", async () => {
    await db.admin.query("do $$ begin if not exists (select 1 from pg_roles where rolname = 'ogevia_stranger') then create role ogevia_stranger nologin; end if; end $$");
    await db.admin.query(`alter function ${FN} owner to ogevia_stranger`);
    await expect(db.admin.query(SQL("START_VISIT_OWNER_APPLY.sql"))).rejects.toThrow(/expected ogevia_admin or ogevia_owner/);
    await db.admin.query(`alter function ${FN} owner to ogevia_owner`);
    await db.admin.query(SQL("START_VISIT_OWNER_ROLLBACK.sql"));
    expect(await owner()).toBe("ogevia_admin");
    await db.admin.query(SQL("START_VISIT_OWNER_APPLY.sql"));
    expect(await owner()).toBe("ogevia_owner");
  });
});
