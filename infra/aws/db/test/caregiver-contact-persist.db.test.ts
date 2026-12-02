// Saving a caregiver's contact email must stick, and the Care Team screen's source (the staff roster) must show the NEW value. SYNTHETIC data only.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { asActor, createTestDb, seedWorld, type Actor, type TestDb, type World } from "./harness.js";

let db: TestDb; let w: World; let rec = "";
const q = (a: Actor, sql: string, params: unknown[] = []) => asActor(db, a.sub, async (c) => (await c.query(sql, params)).rows as any[]);
beforeAll(async () => {
  db = await createTestDb({ includeLiveTest: true });
  w = await seedWorld(db, 1000);
  rec = (await db.admin.query("select id from ogevia.caregiver_records where organization_id = $1 and linked_user_id = $2", [w.orgA, w.caregiverA1.userId])).rows[0].id;
}, 180_000);
afterAll(async () => db?.drop());
const roster = (a: Actor) => q(a, "select * from ogevia_api.list_staff($1)", [w.orgA]).then((r) => r.find((x: any) => x.caregiver_record_id === rec));

describe("caregiver contact email", () => {
  it("is saved by Administrator and Manager, replaces the old value each time, and the roster shows the latest", async () => {
    await q(w.ownerA, "select ogevia_api.set_caregiver_contact($1,$2,'first@example.invalid',null,null)", [w.orgA, rec]);
    expect((await roster(w.ownerA)).contact_email).toBe("first@example.invalid");
    await q(w.ownerA, "select ogevia_api.set_caregiver_contact($1,$2,'second@example.invalid',null,null)", [w.orgA, rec]);
    expect((await roster(w.ownerA)).contact_email).toBe("second@example.invalid");
    await q(w.managerA, "select ogevia_api.set_caregiver_contact($1,$2,'third@example.invalid',null,null)", [w.orgA, rec]);
    expect((await roster(w.ownerA)).contact_email).toBe("third@example.invalid");
    expect((await db.admin.query("select contact_email from ogevia.caregiver_contacts where caregiver_record_id = $1", [rec])).rows).toEqual([{ contact_email: "third@example.invalid" }]);
  });
  it("what the roster shows is what a notification email would use", async () => {
    const used = await db.admin.query("select coalesce(c.contact_email, i.email) e from ogevia.caregiver_records cr left join ogevia.caregiver_contacts c on c.caregiver_record_id = cr.id left join ogevia.caregiver_invitations i on i.caregiver_record_id = cr.id where cr.id = $1", [rec]);
    expect(used.rows[0].e).toBe((await roster(w.ownerA)).contact_email);
  });
});
