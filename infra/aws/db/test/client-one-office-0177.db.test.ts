// 0177 (G10, G12): a client has one office; totals count the client once. SYNTHETIC data only.
import { randomUUID } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { asActor, createTestDb, freshClient, seedWorld, type Actor, type TestDb, type World } from "./harness.js";

const PENDING = new URL("../pending/migrations/", import.meta.url);
const DOWN = new URL("../pending/rollback/0177_client_one_office.down.sql", import.meta.url);
const QUERY = new URL("../../../../docs/releases/2027-01-cleanup/step1/G10-client-offices.sql", import.meta.url);
let db: TestDb, w: World, north = "", south = "", foreign = "", legacy = "", single = "", month = "";
const run = async (sql: string) => { const c = await db.admin.connect(); try { await c.query("begin"); await c.query("set local role ogevia_owner"); await c.query(sql); await c.query("reset role"); await c.query("commit"); } catch (e) { await c.query("rollback"); throw e; } finally { c.release(); } };
const admin = async (sql: string, p: unknown[] = []) => (await db.admin.query(sql, p)).rows as any[];
const set = (a: Actor, client: string, primary: string | null, others: string[] = [], org = w.orgA) =>
  asActor(db, a.sub, async (c) => (await c.query("select ogevia_api.set_person_offices($1,'client',$2,$3,$4) r", [org, client, primary, others])).rows[0].r as string);
const offices = async (client: string) => (await admin("select office_id from ogevia.office_assignments where client_id = $1 order by is_primary desc", [client])).map((r) => r.office_id as string);
const minutes = async (office: string | null) => (await asActor(db, w.ownerA.sub, async (c) => (await c.query("select * from ogevia_api.get_utilisation_overview($1,$2::date,$3::uuid,false)", [w.orgA, month, office])).rows as any[])).reduce((t, r) => t + Number(r.authorized_minutes), 0);
const office = async (org: string, name: string, by: string) => (await admin("insert into ogevia.offices (organization_id, name, created_by) values ($1,$2,$3) returning id", [org, name, by]))[0].id as string;

beforeAll(async () => {
  db = await createTestDb({ includeLiveTest: true });
  w = await seedWorld(db, 7700);
  const files = readdirSync(PENDING).filter((x) => x.endsWith(".sql")).sort();
  for (const f of files) if (f < "0177") await run(readFileSync(new URL(f, PENDING), "utf8"));
  month = (await admin("select to_char((now() at time zone 'America/Los_Angeles')::date, 'YYYY-MM-01') d"))[0].d;
  legacy = (await freshClient(db, w, w.caregiverA1, 600)).client;
  single = (await freshClient(db, w, w.caregiverA1, 300)).client;
  north = await office(w.orgA, "North", w.ownerA.userId);
  south = await office(w.orgA, "South", w.ownerA.userId);
  foreign = await office(w.orgB, "Foreign", w.managerB.userId);
  await set(w.ownerA, legacy, north, [south]);   // made before 0177
  await set(w.ownerA, single, south);
  for (const f of files) if (f >= "0177") await run(readFileSync(new URL(f, PENDING), "utf8"));
}, 240_000);
afterAll(async () => db?.drop());

describe("0177: office totals", () => {
  it("counts a two-office client in the primary office only, so office totals add up to the agency", async () => {
    expect(await minutes(north)).toBe(600);
    expect(await minutes(south)).toBe(300);
    expect((await minutes(north)) + (await minutes(south))).toBeLessThanOrEqual(await minutes(null));
    const listed = await asActor(db, w.ownerA.sub, async (c) => (await c.query("select office_id, client_count from ogevia_api.list_offices($1)", [w.orgA])).rows as any[]);
    expect(Object.fromEntries(listed.map((r) => [r.office_id, r.client_count]))).toEqual({ [north]: 1, [south]: 1 });
  });
});

describe("0177: a client has one office", () => {
  it("existing rows are kept, and a primary swap on a legacy record still saves", async () => {
    expect(await offices(legacy)).toEqual([north, south]);
    await set(w.ownerA, legacy, south, [north]);
    expect(await offices(legacy)).toEqual([south, north]);
    await set(w.ownerA, legacy, north, [south]);
  });
  it("refuses a new second office and removing the only one; changing the office works", async () => {
    await expect(set(w.ownerA, single, south, [north])).rejects.toThrow(/one office/i);
    await expect(set(w.ownerA, single, null)).rejects.toThrow(/needs an office/i);
    expect(await offices(single)).toEqual([south]);
    await set(w.ownerA, single, north);
    expect(await offices(single)).toEqual([north]);
  });
  it("the earlier office stays in the client's assignment history after the change", async () => {
    const events = await asActor(db, w.ownerA.sub, async (c) => (await c.query("select * from ogevia_api.list_assignment_history($1,'client',$2,50)", [w.orgA, single])).rows as any[]);
    expect(events.length).toBeGreaterThan(1);
    expect(events[0]).toMatchObject({ action: "client.offices_set", before_state: { offices: [south], primary: south }, after_state: { offices: [north], primary: north } });   // Owner, 2026-12-31: one office at a time; a move replaces the current office and keeps the earlier one in history
  });
  it("two saves at once leave one office", async () => {
    const fresh = (await freshClient(db, w, w.caregiverA1, 60)).client;
    const results = await Promise.allSettled([set(w.ownerA, fresh, north), set(w.ownerA, fresh, south)]);
    expect(results.some((r) => r.status === "fulfilled")).toBe(true);
    expect((await offices(fresh)).length).toBe(1);
    const other = (await freshClient(db, w, w.caregiverA1, 60)).client;
    const a = await db.admin.connect(), b = await db.admin.connect();
    const insert = (c: typeof a, o: string, primary: boolean) => c.query("insert into ogevia.office_assignments (organization_id, client_id, office_id, is_primary, assigned_by) values ($1,$2,$3,$4,$5)", [w.orgA, other, o, primary, w.ownerA.userId]);
    try {
      await a.query("begin"); await b.query("begin");
      await insert(a, north, true);
      const second = insert(b, south, false).then(() => "saved", (e: Error) => e.message);
      await new Promise((r) => setTimeout(r, 200));
      await a.query("commit");
      expect(await second).toMatch(/one office/i);
      await b.query("rollback");
    } finally { a.release(); b.release(); }
    expect(await offices(other)).toEqual([north]);
  });
  it("cannot be used across agencies", async () => {
    await expect(set(w.ownerA, single, foreign)).rejects.toThrow(/Office not found/);
    await expect(set(w.managerB, single, foreign, [], w.orgB)).rejects.toThrow(/not found/i);
    await expect(set(w.managerB, single, foreign)).rejects.toThrow(/not found/i);
    expect(await offices(single)).toEqual([north]);
  });
  it("the Owner's list names only this agency's clients without exactly one office, and changes nothing", async () => {
    const before = await admin("select count(*)::int n from ogevia.office_assignments");
    const sql = readFileSync(QUERY, "utf8").replace(/^--.*$/gm, "").replace(":'org_id'", `'${w.orgA}'`);
    const result = await db.admin.query(sql) as unknown as Array<{ rows: any[] }>;
    const rows = result[1]!.rows;
    expect(rows.some((r) => Number(r.office_count) === 2)).toBe(true);
    expect(rows.every((r) => Number(r.office_count) !== 1 && typeof r.client === "string")).toBe(true);
    expect(await admin("select count(*)::int n from ogevia.office_assignments")).toEqual(before);
  });
  it("an agency with one active office gives it to a new client", async () => {
    const only = await office(w.orgB, "Only", w.managerB.userId);
    await admin("update ogevia.offices set is_active = false where id = $1", [foreign]);
    const made = await asActor(db, w.managerB.sub, async (c) => (await c.query("select * from ogevia_api.create_client($1,'Test','Person','Riverside',null,null,$2)", [w.orgB, randomUUID()])).rows[0] as any);
    expect(await offices(made.client_id)).toEqual([only]);
  });
});

describe("0177: several offices", () => {
  const create = (officeFirst: string | null) => asActor(db, w.ownerA.sub, async (c) => {
    if (officeFirst) await c.query("select ogevia_api.office_select($1)", [officeFirst]);
    return (await c.query("select * from ogevia_api.create_client($1,'Test','Person','Riverside',null,null,$2)", [w.orgA, randomUUID()])).rows[0] as any;
  });
  const clients = async () => (await admin("select count(*)::int n from ogevia.clients where organization_id = $1", [w.orgA]))[0].n as number;
  it("refuses a new client without an office and leaves nothing behind", async () => {
    const before = await clients();
    await expect(create(null)).rejects.toThrow(/Choose an office/);
    expect(await clients()).toBe(before);
  });
  it("saves it with the office given in the same save, or chosen in the header box", async () => {
    const both = await asActor(db, w.ownerA.sub, async (c) => {
      const made = (await c.query("select * from ogevia_api.create_client($1,'Test','Person','Riverside',null,null,$2)", [w.orgA, randomUUID()])).rows[0] as any;
      await c.query("select ogevia_api.set_client_office($1,$2,$3)", [w.orgA, made.client_id, south]);
      return made.client_id as string;
    });
    expect(await offices(both)).toEqual([south]);
    expect(await offices((await create(north)).client_id)).toEqual([north]);
  });
});

describe("0177 rollback", () => {
  it("restores any-office totals and applies again", async () => {
    await run(readFileSync(DOWN, "utf8"));
    expect(await minutes(south)).toBeGreaterThan(0);
    await set(w.ownerA, single, north, [south]);
    await set(w.ownerA, single, north);
    await run(readFileSync(new URL("0177_client_one_office.sql", PENDING), "utf8"));
    await expect(set(w.ownerA, single, north, [south])).rejects.toThrow(/one office/i);
  });
});
