// REGRESSION: adding an agency (the operator procedure deploy/17_onboard_agency.sql, run with the real psql) on a database that already holds agencies with data.
// Covers: the procedure's refusals, zero-state onboarding, owner membership and permissions, tenant isolation at the DATABASE level (every one-argument read function, both directions,
// plus the application role's lack of table access), unchanged existing agencies, idempotency, and persistence across re-applying migrations. SYNTHETIC data only.
import { spawnSync } from "node:child_process";
import { readdirSync, readFileSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { migrate } from "../scripts/migrations.js";
import { ADMIN_URL, asActor, createTestDb, expectPgError, seedWorld, type Actor, type TestDb, type World } from "./harness.js";

vi.setConfig({ testTimeout: 180_000, hookTimeout: 180_000 });
const SQL = fileURLToPath(new URL("../deploy/17_onboard_agency.sql", import.meta.url));
let db: TestDb, w: World;
const q = (sql: string, p: unknown[] = []) => db.admin.query(sql, p).then((r) => r.rows as any[]);

function onboard(vars: Record<string, string>, database = () => db.name) {
  const u = new URL(ADMIN_URL); u.pathname = `/${database()}`;
  const all: Record<string, string> = { expected_db: database(), agency_slug: "synthetic-two", agency_name: "Synthetic Agency Two", agency_timezone: "America/Los_Angeles", owner_sub: "", owner_name: "Synthetic Owner Two", approval_ref: "owner-go-test-agency-1", ...vars };
  const args = Object.entries(all).filter(([, v]) => v !== undefined).flatMap(([k, v]) => ["-v", `${k}=${v}`]);
  const r = spawnSync("psql", [u.toString(), "-X", "-q", "-At", "-v", "ON_ERROR_STOP=1", ...args, "-f", SQL], { encoding: "utf8" });
  return { code: r.status, out: `${r.stdout}${r.stderr}` };
}
async function orgTables(): Promise<string[]> {
  return (await q(`select c.table_name from information_schema.columns c join information_schema.tables t on t.table_schema = c.table_schema and t.table_name = c.table_name
                    where c.table_schema = 'ogevia' and c.column_name = 'organization_id' and t.table_type = 'BASE TABLE' order by 1`)).map((r) => r.table_name);
}
/** per table: "count:md5" of whole rows of one agency (admin read, never printed) */
async function snapshot(orgId: string): Promise<Record<string, string>> {
  const out: Record<string, string> = {};
  for (const t of await orgTables()) {
    const [r] = await q(`select count(*)::int n, coalesce(md5(string_agg(x::text, '|' order by x::text)), '') h from ogevia.${t} x where organization_id = $1`, [orgId]);
    out[t] = `${r.n}:${r.h}`;
  }
  return out;
}
const counts = () => q("select (select count(*) from ogevia.organizations)::int o, (select count(*) from ogevia.app_users)::int u, (select count(*) from ogevia.organization_memberships)::int m, (select count(*) from ogevia.audit_events)::int a").then((r) => JSON.stringify(r[0]));
const OWNER_SUB = randomUUID();
let newOrg = "", beforeA: Record<string, string>, beforeB: Record<string, string>;

beforeAll(async () => { db = await createTestDb(); w = await seedWorld(db); beforeA = await snapshot(w.orgA); beforeB = await snapshot(w.orgB); });
afterAll(async () => db?.drop());

describe("the procedure refuses before it changes anything", () => {
  it("refuses production, a wrong database, missing or malformed values, reserved and taken slugs, and a reused owner identity", async () => {
    const before = await counts();
    const cases: [string, Record<string, string>, RegExp][] = [
      ["production", { expected_db: "ogevia_prd", owner_sub: OWNER_SUB }, /PRODUCTION is not approved/],
      ["wrong database", { expected_db: "ogevia_other", owner_sub: OWNER_SUB }, /Refusing: connected to/],
      ["bad owner sub", { owner_sub: "not-a-uuid" }, /Cognito sub/],
      ["uppercase slug", { owner_sub: OWNER_SUB, agency_slug: "Synthetic-Two" }, /agency_slug must be/],
      ["double hyphen", { owner_sub: OWNER_SUB, agency_slug: "syn--two" }, /agency_slug must be/],
      ["too short", { owner_sub: OWNER_SUB, agency_slug: "ab" }, /agency_slug must be/],
      ["reserved (platform host name)", { owner_sub: OWNER_SUB, agency_slug: "admin" }, /reserved/],
      ["reserved (the production tenant)", { owner_sub: OWNER_SUB, agency_slug: "socal-care-services" }, /reserved/],
      ["bad time zone", { owner_sub: OWNER_SUB, agency_timezone: "Mars/Base" }, /time zone/],
      ["short name", { owner_sub: OWNER_SUB, agency_name: "ab" }, /agency_name must be/],
      ["bad approval reference", { owner_sub: OWNER_SUB, approval_ref: "x" }, /approval_ref/],
      ["slug taken by an existing agency", { owner_sub: OWNER_SUB, agency_slug: "org-a" }, /already taken/],
      ["owner identity of another agency (no reuse)", { owner_sub: w.ownerA.sub }, /already belongs to 1 agency/],
      ["owner identity of another agency's manager", { owner_sub: w.managerB.sub }, /already belongs to/],
    ];
    for (const [name, vars, re] of cases) { const r = onboard(vars); expect(r.code, name).not.toBe(0); expect(r.out, name).toMatch(re); }
    const missing = spawnSync("psql", [`${ADMIN_URL.replace(/\/[^/]*$/, `/${db.name}`)}`, "-X", "-q", "-v", "ON_ERROR_STOP=1", "-v", `expected_db=${db.name}`, "-f", SQL], { encoding: "utf8" });
    expect(missing.status).not.toBe(0); expect(`${missing.stdout}${missing.stderr}`).toMatch(/Missing -v agency_slug/);
    expect(await counts()).toBe(before);
  });
});

describe("a new agency is onboarded EMPTY, with its own dedicated owner", () => {
  it("creates the agency and one dedicated owner; only counts are printed (no sign-in id)", async () => {
    const r = onboard({ owner_sub: OWNER_SUB });
    expect(r.code, r.out).toBe(0);
    expect(r.out).toContain("ONBOARDED agency \"synthetic-two\"");
    expect(r.out).not.toContain(OWNER_SUB);
    [{ id: newOrg }] = await q("select id from ogevia.organizations where slug = 'synthetic-two'");
  });

  it("ZERO clients, caregivers, schedules, visits, authorizations, reservations; the only rows are the owner membership, two audit events and the five default checklist rows", async () => {
    const nonzero: Record<string, number> = {};
    for (const t of await orgTables()) { const [r] = await q(`select count(*)::int n from ogevia.${t} where organization_id = $1`, [newOrg]); if (r.n > 0) nonzero[t] = r.n; }
    expect(nonzero).toEqual({ audit_events: 2, onboarding_requirements: 5, organization_memberships: 1 });
    for (const t of ["clients", "caregiver_records", "shifts", "service_visits", "client_authorizations", "authorization_reservations", "caregiver_assignments", "billing_approvals"]) {
      const [r] = await q(`select count(*)::int n from ogevia.${t} where organization_id = $1`, [newOrg]); expect(r.n, t).toBe(0);
    }
  });

  it("the owner is a dedicated person with the owner role in this agency only; the agency is active in the requested time zone", async () => {
    const m = await q("select m.role, m.status, m.organization_id, u.display_name from ogevia.organization_memberships m join ogevia.app_users u on u.id = m.user_id where u.cognito_sub = $1", [OWNER_SUB]);
    expect(m).toHaveLength(1); expect(m[0]).toMatchObject({ role: "organization_owner", status: "active", organization_id: newOrg, display_name: "Synthetic Owner Two" });
    const [o] = await q("select status, timezone, display_name from ogevia.organizations where id = $1", [newOrg]);
    expect(o).toMatchObject({ status: "active", timezone: "America/Los_Angeles", display_name: "Synthetic Agency Two" });
    for (const other of [w.ownerA, w.managerA, w.managerB]) expect((await q("select count(*)::int n from ogevia.organization_memberships where organization_id = $1 and user_id = $2", [newOrg, other.userId]))[0].n).toBe(0);
  });

  it("audits agency.created and agency.owner_assigned with the approval reference, without any sign-in id or email", async () => {
    const a = await q("select action, after_state, actor_user_id from ogevia.audit_events where organization_id = $1 order by action", [newOrg]);
    expect(a.map((x) => x.action)).toEqual(["agency.created", "agency.owner_assigned"]);
    for (const e of a) { expect(e.after_state.approval_reference).toBe("owner-go-test-agency-1"); expect(JSON.stringify(e.after_state)).not.toContain(OWNER_SUB); expect(JSON.stringify(e.after_state)).not.toMatch(/@/); }
  });

  it("the existing agencies are exactly as they were (every row of every organization-scoped table)", async () => {
    expect(await snapshot(w.orgA)).toEqual(beforeA); expect(await snapshot(w.orgB)).toEqual(beforeB);
  });

  it("re-running the same onboarding is a no-op; a different owner or name for the same slug is refused, never merged", async () => {
    const before = await counts();
    const again = onboard({ owner_sub: OWNER_SUB }); expect(again.code, again.out).toBe(0); expect(again.out).toContain("ALREADY ONBOARDED");
    expect(await counts()).toBe(before);
    const other = onboard({ owner_sub: randomUUID() }); expect(other.code).not.toBe(0); expect(other.out).toMatch(/already taken/);
    const renamed = onboard({ owner_sub: OWNER_SUB, agency_name: "Another Name Here" }); expect(renamed.code).not.toBe(0); expect(renamed.out).toMatch(/already taken/);
    expect(await counts()).toBe(before);
  });
});

describe("permissions and tenant isolation at the DATABASE level", () => {
  let owner2: Actor;
  beforeAll(async () => { const [u] = await q("select id from ogevia.app_users where cognito_sub = $1", [OWNER_SUB]); owner2 = { userId: u.id, sub: OWNER_SUB }; });

  it("the new owner's context lists ONLY the new agency, as organization_owner", async () => {
    const rows = await asActor(db, owner2.sub, (c) => c.query("select * from ogevia_api.get_my_context()").then((r) => r.rows));
    expect(rows.map((r: any) => r.organization_id ?? r.organizationId)).toEqual([newOrg]);
    expect(rows[0].role).toBe("organization_owner");
  });

  it("the new owner can work in the new agency and the work is invisible to the others (create a client; read it; the others see nothing)", async () => {
    const created = await asActor(db, owner2.sub, (c) => c.query("select * from ogevia_api.create_client($1,'Synthetic','Newclient',null,null,null,$2)", [newOrg, randomUUID()]).then((r) => r.rows));
    const clientId = created[0].client_id;
    const own = await asActor(db, owner2.sub, (c) => c.query("select * from ogevia_api.list_clients($1)", [newOrg]).then((r) => r.rows));
    expect(own).toHaveLength(1);
    expect(await asActor(db, w.ownerA.sub, (c) => c.query("select * from ogevia_api.list_clients($1)", [newOrg]).then((r) => r.rows))).toHaveLength(0);
    expect(await asActor(db, w.managerB.sub, (c) => c.query("select * from ogevia_api.list_clients($1)", [newOrg]).then((r) => r.rows))).toHaveLength(0);
    // and the new owner sees none of the existing agencies' clients
    expect(await asActor(db, owner2.sub, (c) => c.query("select * from ogevia_api.list_clients($1)", [w.orgA]).then((r) => r.rows))).toHaveLength(0);
    expect(await asActor(db, owner2.sub, (c) => c.query("select * from ogevia_api.list_clients($1)", [w.orgB]).then((r) => r.rows))).toHaveLength(0);
    // the existing agencies' managers cannot write into the new agency, and the new owner cannot write into theirs
    await expect(asActor(db, w.managerA.sub, (c) => c.query("select * from ogevia_api.create_client($1,'Synthetic','Intruder',null,null,null,$2)", [newOrg, randomUUID()]))).rejects.toMatchObject({ code: expect.stringMatching(/^OG/) });
    await expect(asActor(db, owner2.sub, (c) => c.query("select * from ogevia_api.create_client($1,'Synthetic','Intruder',null,null,null,$2)", [w.orgA, randomUUID()]))).rejects.toMatchObject({ code: expect.stringMatching(/^OG/) });
    expect((await q("select count(*)::int n from ogevia.clients where organization_id = $1", [newOrg]))[0].n).toBe(1);
    expect(clientId).toBeTruthy();
  });

  it("every one-argument read function refuses or returns nothing across agencies, in both directions, and really reads rows for the agency's own owner", async () => {
    const funcs = await q(`select p.proname from pg_proc p where p.pronamespace = 'ogevia_api'::regnamespace and p.prokind = 'f'
                           and p.proname ~ '^(list|get|search|count|summary|report)_' and pg_get_function_identity_arguments(p.oid) ~ '^p_(org|organization)(_id)? uuid$' order by 1`);
    expect(funcs.length).toBeGreaterThanOrEqual(40);
    const call = async (a: Actor, org: string, fn: string) => {
      try { return { rows: await asActor(db, a.sub, (c) => c.query(`select * from ogevia_api.${fn}($1)`, [org]).then((r) => r.rows)) }; } catch (e) { return { err: (e as { code?: string }).code ?? "ERR" }; }
    };
    const empty = (r: { rows?: any[]; err?: string }) => !!r.err || r.rows!.length === 0 || r.rows!.every((row) => Object.values(row).every((v) => v === null));
    const leaks: string[] = []; let own = 0;
    for (const f of funcs) {
      const hostile: [string, { rows?: any[]; err?: string }][] = [
        ["new owner -> existing agency A", await call(owner2, w.orgA, f.proname)], ["new owner -> existing agency B", await call(owner2, w.orgB, f.proname)],
        ["existing owner A -> new agency", await call(w.ownerA, newOrg, f.proname)], ["existing manager B -> new agency", await call(w.managerB, newOrg, f.proname)],
      ];
      for (const [label, r] of hostile) if (!empty(r)) leaks.push(`${f.proname} (${label})`);
      const mine = await call(owner2, newOrg, f.proname); if (mine.rows) own += mine.rows.length;
      const theirs = await call(w.ownerA, w.orgA, f.proname); if (theirs.rows) own += theirs.rows.length;
    }
    expect(leaks).toEqual([]);
    expect(own, "the sweep must read real rows for the right owners, or it proves nothing").toBeGreaterThan(30);
  });

  it("the application role has no table access: nothing can bypass the API functions", async () => {
    for (const t of ["clients", "caregiver_records", "service_visits", "organizations", "organization_memberships", "audit_events", "onboarding_requirements"]) {
      await expectPgError(asActor(db, owner2.sub, (c) => c.query(`select count(*) from ogevia.${t}`)), "42501");
    }
  });
});

describe("data persists", () => {
  const fp = async () => ({ a: await snapshot(w.orgA), b: await snapshot(w.orgB), n: await snapshot(newOrg) });
  it("re-applying the migrations is a no-op and changes no row of any agency", async () => {
    const before = await fp();
    const c = await db.admin.connect();
    try { expect((await migrate(c)).applied).toHaveLength(0); } finally { c.release(); }
    expect(await fp()).toEqual(before);
  });

  it("rolling the latest migrations back and applying them again (an upgrade) changes no row of any agency, the new one included", async () => {
    const UP = new URL("../migrations/", import.meta.url), DOWN = new URL("../rollback/", import.meta.url);
    const latest = readdirSync(UP).filter((f) => f.endsWith(".sql")).map((f) => f.replace(/\.sql$/, "")).sort().slice(-3).reverse();
    const before = await fp();
    for (const name of latest) {
      const c = await db.admin.connect();
      try {
        await c.query("begin"); await c.query("set local role ogevia_owner");
        await c.query(readFileSync(new URL(`${name}.down.sql`, DOWN), "utf8"));
        await c.query("reset role"); await c.query("delete from ogevia_meta.schema_migrations where version = $1", [name.slice(0, 4)]); await c.query("commit");
      } catch (e) { await c.query("rollback"); throw e; } finally { c.release(); }
    }
    const c2 = await db.admin.connect();
    try { expect((await migrate(c2)).applied).toHaveLength(latest.length); } finally { c2.release(); }
    expect(await fp()).toEqual(before);
    expect(await q("select count(*)::int n from ogevia.clients where organization_id = $1", [newOrg])).toEqual([{ n: 1 }]);
  });
});
