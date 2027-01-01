// 0132 (PENDING): Dashboard hours by location. SYNTHETIC data only.
import { readdirSync, readFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { asActor, createTestDb, freshClient, seedWorld, type Actor, type TestDb, type World } from "./harness.js";

const PENDING = new URL("../pending/migrations/", import.meta.url);
const DOWN = new URL("../pending/rollback/0132_dashboard_hours_by_office.down.sql", import.meta.url);
let db: TestDb; let w: World; let n1 = ""; let n2 = ""; let south = ""; let other = "";
let cA = "", cB = "", cC = "";   // client A: North (primary) + South (secondary); B: South; C: no office
const run = async (sql: string) => { const c = await db.admin.connect(); try { await c.query("begin"); await c.query("set local role ogevia_owner"); await c.query(sql); await c.query("reset role"); await c.query("commit"); } catch (e) { await c.query("rollback"); throw e; } finally { c.release(); } };
const admin = async (sql: string, p: unknown[] = []) => (await db.admin.query(sql, p)).rows as any[];
const overview = (a: Actor, args: [string | null, boolean?] = [null], org = w.orgA, month?: string) =>
  asActor(db, a.sub, async (c) => (await c.query("select * from ogevia_api.get_utilisation_overview($1, $2::date, $3::uuid, $4::boolean)", [org, month ?? monthStart, args[0], args[1] ?? false])).rows as any[]);
const total = (rows: any[], k: string) => rows.reduce((t, r) => t + Number(r[k] ?? 0), 0);
let monthStart = "";

beforeAll(async () => {
  db = await createTestDb({ includeLiveTest: true });
  w = await seedWorld(db, 2200);
  const pendingFiles = readdirSync(PENDING).filter((x) => x.endsWith(".sql")).sort();
  for (const f of pendingFiles) { if (f >= "0132") continue; await run(readFileSync(new URL(f, PENDING), "utf8")); }   // everything BEFORE 0132 first; later migrations (which may redefine 0132 objects) are applied after it
  monthStart = (await admin("select to_char((now() at time zone 'America/Los_Angeles')::date, 'YYYY-MM-01') d"))[0].d;
  // the same month and service for three clients with different hours, so a filter is visible in the totals
  const a = await freshClient(db, w, w.caregiverA1, 600); const b = await freshClient(db, w, w.caregiverA1, 300); const c = await freshClient(db, w, w.caregiverA1, 120);
  cA = a.client; cB = b.client; cC = c.client;
  n1 = (await admin("insert into ogevia.offices (organization_id, name, created_by) values ($1,'North',$2) returning id", [w.orgA, w.ownerA.userId]))[0].id;
  south = (await admin("insert into ogevia.offices (organization_id, name, created_by) values ($1,'South',$2) returning id", [w.orgA, w.ownerA.userId]))[0].id;
  n2 = south;
  other = (await admin("insert into ogevia.offices (organization_id, name, created_by) values ($1,'Other agency office',$2) returning id", [w.orgB, w.managerB.userId]))[0].id;
  const assign = (client: string, office: string, primary: boolean) => admin("insert into ogevia.office_assignments (organization_id, client_id, office_id, is_primary, assigned_by) values ($1,$2,$3,$4,$5)", [w.orgA, client, office, primary, w.ownerA.userId]);
  await assign(cA, n1, true); await assign(cA, south, false); await assign(cB, south, true);
  await run(readFileSync(new URL("0132_dashboard_hours_by_office.sql", PENDING), "utf8"));
  for (const f of pendingFiles) { if (f <= "0132_zzz" || f.startsWith("0177")) continue;   /* 0177 changes the rule to the primary office; it has its own test (client-one-office-0177) */ await run(readFileSync(new URL(f, PENDING), "utf8")); }
}, 240_000);
afterAll(async () => db?.drop());

describe("0132: the location choice on the Dashboard hours", () => {
  it("no location is the whole agency, and the two-argument function returns exactly the same rows", async () => {
    const all = await overview(w.ownerA, [null]);
    const wrapper = await asActor(db, w.ownerA.sub, async (c) => (await c.query("select * from ogevia_api.get_utilisation_overview($1, $2::date)", [w.orgA, monthStart])).rows as any[]);
    expect(wrapper).toEqual(all);
    expect(total(all, "authorized_minutes")).toBeGreaterThanOrEqual(600 + 300 + 120);
  });

  it("a location keeps ANY of the client's offices (primary or secondary); the others are left out of every total", async () => {
    const all = total(await overview(w.ownerA, [null]), "authorized_minutes");
    const north = total(await overview(w.ownerA, [n1]), "authorized_minutes");
    const sth = total(await overview(w.ownerA, [south]), "authorized_minutes");
    const none = total(await overview(w.ownerA, [null, true]), "authorized_minutes");
    expect(north).toBe(600);                 // client A only
    expect(sth).toBe(600 + 300);             // A (secondary office) and B
    expect(none).toBeGreaterThanOrEqual(120);   // client C and any other client without an office
    expect(north + none).toBeLessThanOrEqual(all);
    // the three groups account for everything: with and without an office
    const withOffice = total(await overview(w.ownerA, [n1]), "authorized_minutes") + 300;   // North + B (B is South only)
    expect(withOffice + none).toBe(all);
  });

  it("choosing an office and 'no office' together returns nothing, never the whole agency", async () => {
    expect(await overview(w.ownerA, [n1, true])).toEqual([]);
  });

  it("another agency's office never reveals anything: it matches no client of this agency", async () => {
    expect(await overview(w.ownerA, [other])).toEqual([]);
  });

  it("the gates are unchanged: no visits.read gets nothing; money is shown only with billing.read, and is valued from the filtered clients only", async () => {
    expect(await overview(w.caregiverA1, [null])).toEqual([]);
    // give client B's authorization a rate (a test fixture; real authorizations are amended, never edited)
    const c = await db.admin.connect();
    try { await c.query("set session_replication_role = replica"); await c.query("update ogevia.client_authorizations set hourly_rate_cents = 3000 where client_id = $1", [cB]); await c.query("set session_replication_role = origin"); } finally { c.release(); }
    const ownerRows = await overview(w.ownerA, [south]);
    const unused = ownerRows.reduce((t, r) => t + Number(r.unused_value_cents ?? 0), 0);
    expect(unused).toBeGreaterThan(0);                                  // B's unused hours x 30.00
    const northUnused = (await overview(w.ownerA, [n1])).reduce((t, r) => t + Number(r.unused_value_cents ?? 0), 0);
    expect(northUnused).toBeLessThan(unused);                           // North has only client A (no rate set), so B's value is not in it
    for (const who of [w.managerA, w.schedulerA]) {
      const canSeeMoney = await (async () => {   // internal helpers are not executable by the app role, so ask as the administrator inside that person's request context
        const cl = await db.admin.connect();
        try { await cl.query("begin"); await cl.query("select ogevia_api.begin_request($1, gen_random_uuid())", [who.sub]); const r = (await cl.query("select ogevia.has_permission($1, 'billing.read') as ok", [w.orgA])).rows[0].ok as boolean; await cl.query("rollback"); return r; } finally { cl.release(); }
      })();
      const rows = await overview(who, [south]);
      if (!canSeeMoney) for (const r of rows) expect(r.unused_value_cents).toBeNull();
    }
  });

  it("another agency cannot be read by passing its id", async () => {
    await expect(overview(w.ownerA, [null], w.orgB)).resolves.toEqual([]);
  });

  it("is executable by the app role only", async () => {
    const r = await admin(`select has_function_privilege('ogevia_app', 'ogevia_api.get_utilisation_overview(uuid,date,uuid,boolean)', 'execute') app,
                                  has_function_privilege('public', 'ogevia_api.get_utilisation_overview(uuid,date,uuid,boolean)', 'execute') pub,
                                  has_function_privilege('public', 'ogevia_api.get_utilisation_overview(uuid,date)', 'execute') pub2`);
    expect(r[0]).toEqual({ app: true, pub: false, pub2: false });
  });
});

describe("0132 rollback", () => {
  it("restores the two-argument function with the same results, and drops the location function", async () => {
    const before = await asActor(db, w.ownerA.sub, async (c) => (await c.query("select * from ogevia_api.get_utilisation_overview($1, $2::date)", [w.orgA, monthStart])).rows as any[]);
    await run(readFileSync(DOWN, "utf8"));
    const after = await asActor(db, w.ownerA.sub, async (c) => (await c.query("select * from ogevia_api.get_utilisation_overview($1, $2::date)", [w.orgA, monthStart])).rows as any[]);
    expect(after).toEqual(before);
    expect((await admin("select to_regprocedure('ogevia_api.get_utilisation_overview(uuid,date,uuid,boolean)') is null as gone"))[0].gone).toBe(true);
    await run(readFileSync(new URL("0132_dashboard_hours_by_office.sql", PENDING), "utf8"));   // and it applies again cleanly
    expect(total(await overview(w.ownerA, [n1]), "authorized_minutes")).toBe(600);
  });
});
