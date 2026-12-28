// LOCAL DEVELOPMENT HARNESS: synthetic data shaped like the January mockups (C1, C3, S4, S5). Never used by deployed code.
// Run after harness:setup and after the pending migrations above 0107 are applied to the same database (see run-january-db.sh).
import { randomUUID } from "node:crypto";
import pg from "pg";
import { ORG_SLUG, PERSONAS, assertLocalDatabase, databaseUrl } from "./common.js";

pg.types.setTypeParser(1082, (v: string) => v);

async function main() {
  assertLocalDatabase(databaseUrl());
  const c = new pg.Client({ connectionString: databaseUrl() });
  await c.connect();
  const q = async (sql: string, p: unknown[] = []) => (await c.query(sql, p)).rows as Record<string, unknown>[];
  const id = async (sql: string, p: unknown[] = []) => String((await q(sql, p))[0]!.id);
  const owner = PERSONAS.find((p) => p.key === "owner")!;
  async function asOwner(sql: string, p: unknown[] = []) {
    await c.query("begin");
    try {
      await c.query("set local role ogevia_app");
      await c.query("select ogevia_api.begin_request($1,$2)", [owner.sub, randomUUID()]);
      const rows = (await c.query(sql, p)).rows as Record<string, unknown>[];
      await c.query("commit");
      return rows;
    } catch (e) { await c.query("rollback"); throw e; }
  }
  const org = await id("select id from ogevia.organizations where slug = $1", [ORG_SLUG]);
  await q("update ogevia.organizations set display_name = 'Ogevia Test Agency' where id = $1", [org]);
  const service = async (code: string) => id("select id from ogevia.services where organization_id = $1 and code = $2", [org, code]);
  const respite = await service("RSP");
  const personal = await service("PCS");
  await q("update ogevia.services set name = 'Personal Assistance' where id = $1", [personal]);

  const office = async (name: string, address: string | null, city: string | null, zip: string | null, county: string) => {
    const officeId = String((await asOwner("select ogevia_api.create_office($1,$2,null) as id", [org, name]))[0]!.id);
    await asOwner("select ogevia_api.update_office($1,$2,$3,$4,$5,$6,$7)", [org, officeId, name, address, city, zip, county]);
    return officeId;
  };
  const temecula = await office("Temecula", "100 Sample Street, Suite 2", "Temecula", "92590", "Riverside");
  const sanDiego = await office("San Diego", null, null, null, "San Diego");

  const caregiver = async (code: string, first: string, last: string, status = "active") =>
    id("insert into ogevia.caregiver_records (organization_id, caregiver_code, first_name, last_name, status, hire_date, hire_type) values ($1,$2,$3,$4,$5,current_date - 35,'direct_hire') returning id", [org, code, first, last, status]);
  // The mockup caregiver: two offices, a county, a ZIP, CPR received, TB overdue, one approved service.
  const main = await caregiver("CG-TEMF", "Temecula", "Footietree");
  await asOwner("select ogevia_api.set_person_offices($1,'caregiver',$2,$3,$4::uuid[])", [org, main, sanDiego, []]);
  await asOwner("select ogevia_api.set_person_offices($1,'caregiver',$2,$3,$4::uuid[])", [org, main, temecula, [sanDiego]]);
  await asOwner("select ogevia_api.set_caregiver_service_counties($1,$2,$3::text[])", [org, main, ["Riverside"]]);
  await asOwner("select ogevia_api.set_caregiver_color($1,$2,'red')", [org, main]);
  await q("insert into ogevia.matching_locations (organization_id, caregiver_record_id, zip, city) values ($1,$2,'92596','Winchester') on conflict do nothing", [org, main]).catch(async () => {
    await asOwner("select ogevia_api.set_caregiver_zip($1,$2,'92596','Winchester')", [org, main]);
  });
  await asOwner("select ogevia_api.verify_background_check($1,$2,'approved','Synthetic clearance on file',null)", [org, main]);
  await asOwner("select ogevia_api.record_onboarding_item($1,$2,'training','complete',current_date,null,null,null)", [org, main]);
  await asOwner("select ogevia_api.mark_cpr_tb_received($1,$2,'cpr',null,null)", [org, main]);
  await asOwner("select ogevia_api.approve_caregiver_service($1,$2,$3,current_date - 10,null,'Synthetic approval',null)", [org, main, respite]);

  // Long names, several offices, and a record with nothing filled in (phone checks).
  const long = await caregiver("CG-LONG", "Alexandrina-Bartholomea", "Vandersteen-Oyelaran Castellanos");
  await asOwner("select ogevia_api.set_person_offices($1,'caregiver',$2,$3,$4::uuid[])", [org, long, sanDiego, [temecula]]);
  await asOwner("select ogevia_api.set_caregiver_service_counties($1,$2,$3::text[])", [org, long, ["Riverside", "San Bernardino", "San Diego", "San Luis Obispo", "Orange"]]);
  await caregiver("CG-NONE", "Empty", "Record", "onboarding");
  for (const key of ["CG-ALEX", "CG-BLAIR"]) {
    const rec = await id("select id from ogevia.caregiver_records where organization_id = $1 and caregiver_code = $2", [org, key]);
    await asOwner("select ogevia_api.set_person_offices($1,'caregiver',$2,$3,$4::uuid[])", [org, rec, temecula, []]);
    await asOwner("select ogevia_api.approve_caregiver_service($1,$2,$3,current_date - 10,null,'Synthetic approval',null)", [org, rec, respite]);
  }
  const clients = await q("select id from ogevia.clients where organization_id = $1 and deleted_at is null order by created_at, id", [org]);
  for (const [i, row] of clients.entries()) {
    await asOwner("select ogevia_api.set_person_offices($1,'client',$2,$3,$4::uuid[])", [org, row.id, i % 3 === 2 ? sanDiego : temecula, []]);
  }
  // 0172: the main office, one caregiver's own travel values, and where the services are offered.
  await asOwner("select ogevia_api.set_office_settings($1,null,$2,false)", [org, temecula]);
  await asOwner("select ogevia_api.set_caregiver_travel_preference($1,$2,25,'preferred_counties')", [org, long]);
  await asOwner("select ogevia_api.set_service_offices($1,$2,$3::uuid[])", [org, respite, [temecula]]);
  console.log(JSON.stringify({ org, main, long, temecula, sanDiego, respite, personal }));
  await c.end();
}
main().catch((e) => { console.error(e.message); process.exit(1); });
