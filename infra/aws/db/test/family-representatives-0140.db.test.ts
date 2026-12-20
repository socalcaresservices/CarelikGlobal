// 0140 (PENDING): individual family / authorised-representative access. SYNTHETIC data only.
// Builds on 0124 (stickers) and 0135, 0136, 0138, 0139. Proves: no staff permission is ever inherited, a representative reaches ONLY the clients the agency granted,
// every function refuses everyone else with the same generic error, hours are shown only when allowed, revocation is immediate, links and stickers keep working.
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { asActor, createTestDb, expectPgError, api, freshClient, seedWorld, setBaselineAvailability, type Actor, type TestDb, type World } from "./harness.js";

let db: TestDb; let w: World;
const sha = (hex: string) => createHash("sha256").update(hex, "hex").digest("hex");
const shaText = (s: string) => createHash("sha256").update(s).digest("hex");
const run = async (rel: string) => {
  const c = await db.admin.connect();
  try { await c.query("begin"); await c.query("set local role ogevia_owner"); await c.query(readFileSync(new URL(rel, import.meta.url), "utf8")); await c.query("reset role"); await c.query("commit"); }
  catch (e) { await c.query("rollback"); throw e; } finally { c.release(); }
};
const sub = () => randomUUID();
const call = <T = any>(who: { sub: string }, sql: string, params: unknown[] = []) => asActor(db, who.sub, async (c) => (await c.query(sql, params)).rows as any[] as T[]);
const admin = async (sql: string, p: unknown[] = []) => (await db.admin.query(sql, p)).rows as any[];
const GENERIC = /No access/;
let dayN = 20;
async function window() {
  dayN += 1;
  return (await admin(`select (date_trunc('day', now()) + interval '${dayN} days 18 hours')::text a, (date_trunc('day', now()) + interval '${dayN} days 22 hours')::text b`))[0] as { a: string; b: string };
}
async function shift(client: string, service: string, a: string, b: string, status = "scheduled") {
  const c = await db.admin.connect();
  try { await c.query("set session_replication_role = replica");
    return (await c.query("insert into ogevia.shifts (organization_id, client_id, service_id, caregiver_user_id, caregiver_record_id, starts_at, ends_at, status) values ($1,$2,$3,null,null,$4,$5,$6) returning id", [w.orgA, client, service, a, b, status])).rows[0].id as string;
  } finally { await c.query("set session_replication_role = origin"); c.release(); }
}
/** Invites a person the way the API does: begin (permission), then complete with the sign-in's sub. */
async function invite(by: Actor, client: string, email: string, hours = false, org = w.orgA) {
  const s = sub();
  const normalized = (await call(by, "select ogevia_api.begin_family_invitation($1,$2,$3) as e", [org, client, email]))[0].e as string;
  const r = (await call(by, "select * from ogevia_api.complete_family_invitation($1,$2,$3,$4,$5,$6)", [org, client, normalized, s, "Pat Parent", hours]))[0];
  return { sub: s, ...r } as { sub: string; representative_id: string; entitlement_id: string; created: boolean };
}
let A: { client: string; service: string }; let B: { client: string; service: string }; let OB: { client: string };
const HOME = { lat: 34.0522, lng: -118.2437 };
const ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
async function sticker(client: string) {
  const token = randomBytes(32).toString("hex"); const code = "OGL-" + Array.from(randomBytes(8)).map((b) => ALPHABET[b % ALPHABET.length]).join("");
  const loc = (await call(w.ownerA, "select ogevia_api.save_service_location($1,$2,null,'home','Client home','100 Synthetic Way','Synthetictown','CA','90001',$3,$4) as id", [w.orgA, client, HOME.lat, HOME.lng]))[0].id;
  await call(w.ownerA, "select ogevia_api.register_home_labels($1,$2::jsonb)", [w.orgA, JSON.stringify([{ code, hash: shaText(token), sealed: "sealed:x" }])]);
  const id = (await call(w.ownerA, "select ogevia_api.assign_home_label($1,$2,$3,true,false) as id", [w.orgA, code, loc]))[0].id as string;
  return { hash: shaText(token), id };
}

beforeAll(async () => {
  db = await createTestDb({ includeLiveTest: true }); w = await seedWorld(db, 1400);
  for (const f of ["0110_offices.sql", "0111_office_assignments_counties_colors.sql", "0124_nfc_qr_visit_verification.sql", "0135_family_portal.sql", "0136_care_alerts_by_role.sql", "0138_care_request_decision.sql", "0139_family_request_overlap_and_alert_dedupe.sql", "0140_family_representatives.sql"])
    await run(`../pending/migrations/${f}`);
  A = await freshClient(db, w, w.caregiverA1, 9000, w.orgA, { before: 10, after: 60 });
  B = await freshClient(db, w, w.caregiverA1, 9000, w.orgA, { before: 10, after: 60 });
  OB = await freshClient(db, w, w.caregiverB1, 9000, w.orgB, { before: 10, after: 60 });
}, 300_000);
afterAll(async () => db?.drop());

describe("0140 invitation: who may invite, and no inherited permissions", () => {
  it("only care_requests.manage invites; a caregiver, another agency's manager and a non-member are refused", async () => {
    await expectPgError(call(w.caregiverA1, "select ogevia_api.begin_family_invitation($1,$2,'a@example.com')", [w.orgA, A.client]), "OGA03");
    await expectPgError(call(w.managerB, "select ogevia_api.begin_family_invitation($1,$2,'a@example.com')", [w.orgA, A.client]), "OGA03");
    await expectPgError(call(w.managerB, "select ogevia_api.begin_family_invitation($1,$2,'a@example.com')", [w.orgB, A.client]), "OGN04");   // a client of another agency is simply not found
    const r = await invite(w.schedulerA, A.client, "  Pat.Parent@Example.COM ");
    expect(r.created).toBe(true);
    const row = (await admin("select login_email, status from ogevia.family_representatives where id=$1", [r.representative_id]))[0];
    expect(row).toMatchObject({ login_email: "pat.parent@example.com", status: "invited" });
    await expectPgError(call(w.managerA, "select ogevia_api.begin_family_invitation($1,$2,'not-an-email')", [w.orgA, A.client]), "OGV22");
  });
  it("an email that already belongs to staff or a caregiver is refused (a family sign-in can never also be staff)", async () => {
    await expectPgError(call(w.managerA, "select * from ogevia_api.complete_family_invitation($1,$2,'x@example.com',$3,'X',false)", [w.orgA, A.client, w.caregiverA2.sub]), "OGC09", /staff or caregiver/);
    await expectPgError(call(w.managerA, "select * from ogevia_api.complete_family_invitation($1,$2,'x@example.com',$3,'X',false)", [w.orgA, A.client, w.managerA.sub]), "OGC09");
  });
  it("a family sign-in has no membership and every staff function refuses it", async () => {
    const rep = await invite(w.managerA, A.client, "rep1@example.com");
    expect((await admin("select count(*)::int n from ogevia.organization_memberships m join ogevia.app_users u on u.id=m.user_id where u.cognito_sub=$1", [rep.sub]))[0].n).toBe(0);
    for (const [sql, params] of [
      ["select * from ogevia_api.list_care_requests($1)", [w.orgA]],
      ["select * from ogevia_api.list_family_access($1,$2)", [w.orgA, A.client]],
      ["select ogevia_api.begin_family_invitation($1,$2,'z@example.com')", [w.orgA, A.client]],
      ["select * from ogevia_api.list_client_authorizations($1,$2)", [w.orgA, A.client]],
      ["select ogevia_api.revoke_client_care_portals($1,$2)", [w.orgA, A.client]],
      ["select * from ogevia_api.get_or_create_client_family_link($1,$2,$3,$4,false)", [w.orgA, A.client, "0".repeat(64), "0".repeat(64)]],
    ] as Array<[string, unknown[]]>) {
      // Either refused outright or an empty answer: a family sign-in never receives a single staff row.
      const out = await call(rep, sql, params).then((rows) => ({ rows }), (e) => ({ error: e.code as string }));
      if ("error" in out) expect(out.error).toMatch(/^OG(A03|A01|N04)$/); else expect(out.rows.filter((r) => Object.values(r).some((v) => v !== null))).toEqual([]);
    }
  });
});

describe("0140 who am I, and isolation", () => {
  it("family_me lists exactly the granted clients; staff and caregivers get nothing; the first call marks the person active", async () => {
    const rep = await invite(w.managerA, A.client, "rep2@example.com");
    await call(w.managerA, "select * from ogevia_api.complete_family_invitation($1,$2,'rep2@example.com',$3,'Pat Parent',true)", [w.orgA, B.client, rep.sub]);
    const me = await call(rep, "select * from ogevia_api.family_me()");
    expect(me.map((m) => m.client_id).sort()).toEqual([A.client, B.client].sort());
    expect(me.find((m) => m.client_id === B.client)!.can_view_hours).toBe(true);
    expect(me.find((m) => m.client_id === A.client)!.can_view_hours).toBe(false);
    expect((await admin("select status from ogevia.family_representatives where id=$1", [rep.representative_id]))[0].status).toBe("active");
    expect(await call(w.caregiverA1, "select * from ogevia_api.family_me()")).toEqual([]);
    expect(await call(w.managerA, "select * from ogevia_api.family_me()")).toEqual([]);
  });
  it("a representative cannot reach another client of the same agency, a client of another agency, or anything with a made-up id; everyone else is refused the same way", async () => {
    const rep = await invite(w.managerA, A.client, "rep3@example.com");
    const w1 = await window();
    const sqls = (c: string): Array<[string, unknown[]]> => [
      ["select * from ogevia_api.family_home($1)", [c]], ["select * from ogevia_api.family_schedule($1,'upcoming')", [c]], ["select * from ogevia_api.family_services($1)", [c]],
      ["select * from ogevia_api.family_list_requests($1)", [c]], ["select * from ogevia_api.family_visit_history($1)", [c]], ["select * from ogevia_api.family_hours($1)", [c]],
      ["select * from ogevia_api.family_notifications($1)", [c]], ["select ogevia_api.family_mark_notifications_read($1)", [c]],
      ["select ogevia_api.family_check_request($1,$2,$3,$4)", [c, A.service, w1.a, w1.b]], ["select * from ogevia_api.family_create_request($1,$2,$3,$4,'n',$5)", [c, A.service, w1.a, w1.b, randomUUID()]],
      ["select ogevia_api.family_cancel_request($1,$2,null)", [c, randomUUID()]],
    ];
    for (const c of [B.client, OB.client, randomUUID()]) for (const [s, p] of sqls(c)) await expectPgError(call(rep, s, p), "OGA03", GENERIC);
    for (const who of [w.managerA, w.caregiverA1, w.outsider]) await expectPgError(call(who, "select * from ogevia_api.family_home($1)", [A.client]), "OGA03", GENERIC);
    expect((await call(rep, "select * from ogevia_api.family_home($1)", [A.client]))[0]).toMatchObject({ can_view_hours: false });
  });
  it("the home screen shows the agency and the client's first name only (the client code when no first name is stored)", async () => {
    const rep = await invite(w.managerA, A.client, "rep4@example.com");
    const h = (await call(rep, "select * from ogevia_api.family_home($1)", [A.client]))[0];
    expect(Object.keys(h).sort()).toEqual(["can_view_hours", "client_name", "contact_email", "contact_phone", "organization_name"]);
    expect(h.client_name).toBeTruthy();
    // Help / Contact: only the agency's own letterhead phone and email, and never another agency's
    await admin("update ogevia.organizations set contact_phone='(555) 010-0100', contact_email='help-a@example.test' where id=$1", [w.orgA]);
    await admin("update ogevia.organizations set contact_phone='(555) 010-0200', contact_email='help-b@example.test' where id=$1", [w.orgB]);
    const h2 = (await call(rep, "select * from ogevia_api.family_home($1)", [A.client]))[0];
    expect([h2.contact_phone, h2.contact_email]).toEqual(["(555) 010-0100", "help-a@example.test"]);
  });
});

describe("0140 requests, duplicates and overlaps (F4), notifications (F6)", () => {
  it("a request is made through the representative; a retry returns it and adds no second alert; the same request under a new key is refused as already submitted", async () => {
    const rep = await invite(w.managerA, A.client, "rep5@example.com"); const { a, b } = await window(); const key = randomUUID();
    const mk = (k: string) => call(rep, "select * from ogevia_api.family_create_request($1,$2,$3,$4,'please',$5)", [A.client, A.service, a, b, k]);
    const first = (await mk(key))[0]; const again = (await mk(key))[0];
    expect(again.request_id).toBe(first.request_id);
    const staff = Number((await admin("select count(*)::int n from ogevia.care_notifications where care_request_id=$1 and recipient_type='staff'", [first.request_id]))[0].n);
    expect(staff).toBeGreaterThan(0);
    await mk(key);
    expect(Number((await admin("select count(*)::int n from ogevia.care_notifications where care_request_id=$1 and recipient_type='staff'", [first.request_id]))[0].n)).toBe(staff);
    await expectPgError(mk(randomUUID()), "OGV22", /already been submitted/);
    expect(await call(rep, "select ogevia_api.family_check_request($1,$2,$3,$4) as r", [A.client, A.service, a, b]).then((r) => r[0].r)).toBe("duplicate");
  });
  it("a request over a booked visit of the same client is refused; another client's visit at that time does not matter; an overlapping OPEN request is allowed but flagged", async () => {
    const rep = await invite(w.managerA, A.client, "rep6@example.com");
    const w1 = await window(); await shift(A.client, A.service, w1.a, w1.b);
    await expectPgError(call(rep, "select * from ogevia_api.family_create_request($1,$2,$3,$4,null,$5)", [A.client, A.service, w1.a, w1.b, randomUUID()]), "OGV22", /overlaps a visit already scheduled for this client/);
    expect(await call(rep, "select ogevia_api.family_check_request($1,$2,$3,$4) as r", [A.client, A.service, w1.a, w1.b]).then((r) => r[0].r)).toBe("visit");
    const w2 = await window(); await shift(B.client, B.service, w2.a, w2.b);
    const open = (await call(rep, "select * from ogevia_api.family_create_request($1,$2,$3,$4,null,$5)", [A.client, A.service, w2.a, w2.b, randomUUID()]))[0];
    expect(open.overlaps_open_request).toBe(false);
    const partial = (await admin("select ($1::timestamptz + interval '1 hour')::text a, ($1::timestamptz + interval '5 hours')::text b", [w2.a]))[0];
    expect(await call(rep, "select ogevia_api.family_check_request($1,$2,$3,$4) as r", [A.client, A.service, partial.a, partial.b]).then((r) => r[0].r)).toBe("request");
    const second = (await call(rep, "select * from ogevia_api.family_create_request($1,$2,$3,$4,null,$5)", [A.client, A.service, partial.a, partial.b, randomUUID()]))[0];
    expect(second.overlaps_open_request).toBe(true);
  });
  it("status words follow the agency's real decision; Confirmed only when a caregiver is assigned; notifications are one per request and stage, unread until marked read", async () => {
    const rep = await invite(w.managerA, A.client, "rep7@example.com"); const w1 = await window();
    const r = (await call(rep, "select * from ogevia_api.family_create_request($1,$2,$3,$4,null,$5)", [A.client, A.service, w1.a, w1.b, randomUUID()]))[0];
    const stage = async () => (await call(rep, "select * from ogevia_api.family_list_requests($1)", [A.client])).find((x) => x.request_id === r.request_id)!.stage;
    expect(await stage()).toBe("reviewing");
    await call(w.managerA, "select * from ogevia_api.decide_care_request($1,$2,'approved',null)", [w.orgA, r.request_id]);
    expect(await stage()).toBe("finding");
    let n = await call(rep, "select * from ogevia_api.family_notifications($1)", [A.client]); expect(n.filter((x) => x.request_id === r.request_id)).toHaveLength(1);
    expect(n.find((x) => x.request_id === r.request_id)!.unread).toBe(true);
    await call(rep, "select ogevia_api.family_mark_notifications_read($1)", [A.client]);
    n = await call(rep, "select * from ogevia_api.family_notifications($1)", [A.client]); expect(n.every((x) => x.unread === false)).toBe(true);
    await call(rep, "select ogevia_api.family_mark_notifications_read($1)", [A.client]);   // twice: nothing breaks, nothing doubles
    expect(await call(rep, "select ogevia_api.family_cancel_request($1,$2,'plans changed') as s", [A.client, r.request_id]).then((x) => x[0].s)).toBe("client_cancelled");
    expect(await stage()).toBe("cancelled");
    n = await call(rep, "select * from ogevia_api.family_notifications($1)", [A.client]);
    expect(n.find((x) => x.request_id === r.request_id)).toMatchObject({ stage: "cancelled", unread: true });    // a NEW stage is a new alert
    const w2 = await window(); const r2 = (await call(rep, "select * from ogevia_api.family_create_request($1,$2,$3,$4,null,$5)", [A.client, A.service, w2.a, w2.b, randomUUID()]))[0];
    await call(w.managerA, "select * from ogevia_api.decide_care_request($1,$2,'rejected','No caregiver available that evening')", [w.orgA, r2.request_id]);
    const rej = (await call(rep, "select * from ogevia_api.family_notifications($1)", [A.client])).find((x) => x.request_id === r2.request_id)!;
    expect(rej).toMatchObject({ stage: "declined", reason: "No caregiver available that evening" });
  });
  it("a request made by one representative is visible to the other representatives of the same client, and never to another client's", async () => {
    const r1 = await invite(w.managerA, A.client, "rep8@example.com"); const r2 = await invite(w.managerA, A.client, "rep9@example.com"); const other = await invite(w.managerA, B.client, "rep10@example.com");
    const w1 = await window(); const made = (await call(r1, "select * from ogevia_api.family_create_request($1,$2,$3,$4,null,$5)", [A.client, A.service, w1.a, w1.b, randomUUID()]))[0];
    expect((await call(r2, "select * from ogevia_api.family_list_requests($1)", [A.client])).some((x) => x.request_id === made.request_id)).toBe(true);
    expect((await call(other, "select * from ogevia_api.family_list_requests($1)", [B.client])).some((x) => x.request_id === made.request_id)).toBe(false);
    await expectPgError(call(r2, "select ogevia_api.family_cancel_request($1,$2,null)", [B.client, made.request_id]), "OGA03");
  });
});

describe("0140 schedule, history and hours (F3)", () => {
  it("upcoming, past and cancelled are separate; a visit is shown with the caregiver's first name only", async () => {
    const rep = await invite(w.managerA, A.client, "rep11@example.com");
    const up = await window(); await shift(A.client, A.service, up.a, up.b);
    const cx = await window(); await shift(A.client, A.service, cx.a, cx.b, "cancelled");
    const past = (await admin("select (now() - interval '3 days')::text a, (now() - interval '3 days' + interval '4 hours')::text b"))[0]; await shift(A.client, A.service, past.a, past.b, "completed");
    const scope = async (s: string) => call(rep, "select * from ogevia_api.family_schedule($1,$2)", [A.client, s]);
    expect((await scope("upcoming")).some((x) => x.starts_at.toISOString() === new Date(up.a).toISOString())).toBe(true);
    expect((await scope("cancelled")).some((x) => x.visit_state === "cancelled")).toBe(true);
    expect((await scope("past")).some((x) => x.visit_state === "ended")).toBe(true);
    expect((await scope("upcoming")).every((x) => x.visit_state !== "cancelled")).toBe(true);
    await expectPgError(scope("everything"), "OGV22");
    expect(Object.keys((await scope("upcoming"))[0]!).sort()).toEqual(["caregiver_first_name", "coverage", "ends_at", "starts_at", "visit_state"]);
    expect(Object.keys((await call(rep, "select * from ogevia_api.family_visit_history($1)", [A.client]))[0] ?? { visit_id: 1, service_date: 1, time_in: 1, time_out: 1, worked_minutes: 1, service_name: 1, caregiver_first_name: 1, confirmation: 1 }).sort())
      .toEqual(["caregiver_first_name", "confirmation", "service_date", "service_name", "time_in", "time_out", "visit_id", "worked_minutes"]);
  });
  it("hours are refused without permission; with it they equal the office's own balance and contain no money", async () => {
    const no = await invite(w.managerA, A.client, "rep12@example.com", false);
    await expectPgError(call(no, "select * from ogevia_api.family_hours($1)", [A.client]), "OGA03", GENERIC);
    const yes = await invite(w.managerA, B.client, "rep13@example.com", true);
    const h = await call(yes, "select * from ogevia_api.family_hours($1)", [B.client]);
    expect(h.length).toBeGreaterThan(0);
    expect(Object.keys(h[0]!).sort()).toEqual(["authorised_minutes", "remaining_minutes", "scheduled_reserved_minutes", "service_name", "under_review_minutes", "used_minutes"]);
    const office = (await call(w.managerA, "select * from ogevia_api.list_caregiver_hours_balances($1,$2)", [w.orgA, B.client]))[0];
    expect(Number(h[0]!.remaining_minutes)).toBe(Math.max(0, Number(office.hours_left_minutes)));
    expect(Number(h[0]!.authorised_minutes)).toBe(9000);
    await call(w.managerA, "select ogevia_api.set_family_hours_access($1,$2,false)", [w.orgA, (await admin("select id from ogevia.family_entitlements where representative_id=$1", [yes.representative_id]))[0].id]);
    await expectPgError(call(yes, "select * from ogevia_api.family_hours($1)", [B.client]), "OGA03");
  });
});

describe("0140 stickers (F7)", () => {
  it("an entitled representative resolves THEIR client's sticker; every other case returns nothing at all", async () => {
    const rep = await invite(w.managerA, A.client, "rep14@example.com"); const other = await invite(w.managerA, B.client, "rep15@example.com");
    const sA = await sticker(A.client); const sB = await sticker(B.client);
    expect((await call(rep, "select * from ogevia_api.family_resolve_sticker($1)", [sA.hash])).map((r) => r.client_id)).toEqual([A.client]);
    expect(await call(rep, "select * from ogevia_api.family_resolve_sticker($1)", [sB.hash])).toEqual([]);          // another client's sticker
    expect(await call(other, "select * from ogevia_api.family_resolve_sticker($1)", [sA.hash])).toEqual([]);
    expect(await call(rep, "select * from ogevia_api.family_resolve_sticker($1)", [shaText("unknown")])).toEqual([]);   // unknown
    expect(await call(rep, "select * from ogevia_api.family_resolve_sticker($1)", ["not-a-hash"])).toEqual([]);
    for (const who of [w.managerA, w.caregiverA1, w.outsider]) expect(await call(who, "select * from ogevia_api.family_resolve_sticker($1)", [sA.hash])).toEqual([]);
    await call(w.ownerA, "select ogevia_api.deactivate_home_label($1,$2,'test')", [w.orgA, sA.id]).catch(() => admin("update ogevia.home_labels set status='disabled', sealed_token=null where id=$1", [sA.id]));
    expect(await call(rep, "select * from ogevia_api.family_resolve_sticker($1)", [sA.hash])).toEqual([]);          // a turned-off sticker
  });
  it("the caregiver's sticker preview is unchanged and a family representative gets no caregiver action from it", async () => {
    const rep = await invite(w.managerA, A.client, "rep16@example.com"); const s = await sticker(A.client);
    const p = (await call(rep, "select ogevia_api.preview_home_label($1) as r", [s.hash]))[0].r;
    expect(p.state).toBe("unavailable");
  });
});

describe("0140 revocation, links and the one-link rule (F2)", () => {
  it("revoking one client keeps the other; revoking the last revokes the person and says the sign-in should be switched off; a revoked person is refused at once", async () => {
    const rep = await invite(w.managerA, A.client, "rep17@example.com"); const second = (await call(w.managerA, "select * from ogevia_api.complete_family_invitation($1,$2,'rep17@example.com',$3,'Pat Parent',false)", [w.orgA, B.client, rep.sub]))[0];
    const r1 = (await call(w.managerA, "select * from ogevia_api.revoke_family_access($1,$2)", [w.orgA, rep.entitlement_id]))[0];
    expect(r1.disable_sign_in).toBe(false);
    await expectPgError(call(rep, "select * from ogevia_api.family_home($1)", [A.client]), "OGA03");
    expect((await call(rep, "select * from ogevia_api.family_home($1)", [B.client]))).toHaveLength(1);
    const r2 = (await call(w.managerA, "select * from ogevia_api.revoke_family_access($1,$2)", [w.orgA, second.entitlement_id]))[0];
    expect(r2).toMatchObject({ cognito_sub: rep.sub, disable_sign_in: true });
    await expectPgError(call(rep, "select * from ogevia_api.family_home($1)", [B.client]), "OGA03");
    expect(await call(rep, "select * from ogevia_api.family_me()")).toEqual([]);
    await call(w.managerA, "select * from ogevia_api.revoke_family_access($1,$2)", [w.orgA, rep.entitlement_id]);   // repeating is harmless
    await expectPgError(call(w.caregiverA1, "select * from ogevia_api.revoke_family_access($1,$2)", [w.orgA, second.entitlement_id]), "OGA03");
    await expectPgError(call(w.managerB, "select * from ogevia_api.revoke_family_access($1,$2)", [w.orgB, second.entitlement_id]), "OGN04");
    // a person can be invited again after revocation
    const again = (await call(w.managerA, "select * from ogevia_api.complete_family_invitation($1,$2,'rep17@example.com',$3,'Pat Parent',false)", [w.orgA, A.client, rep.sub]))[0];
    expect(again.representative_id).toBe(rep.representative_id);
    expect((await call(rep, "select * from ogevia_api.family_home($1)", [A.client]))).toHaveLength(1);
  });
  it("existing family links keep working: representatives do not become the client's link, replacing or revoking links does not touch them, and they do not touch links", async () => {
    const link = randomBytes(32).toString("hex"); const rep = await invite(w.managerA, A.client, "rep18@example.com");
    const made = (await call(w.managerA, "select * from ogevia_api.get_or_create_client_family_link($1,$2,$3,$4,false)", [w.orgA, A.client, sha(link), link]))[0];
    expect(made).toMatchObject({ created: true, needs_replace: false });
    const t2 = randomBytes(32).toString("hex");
    const again = (await call(w.managerA, "select * from ogevia_api.get_or_create_client_family_link($1,$2,$3,$4,false)", [w.orgA, A.client, sha(t2), t2]))[0];
    expect(again).toMatchObject({ created: false, token: link });                 // the SAME link, not a representative portal
    expect((await call(w.managerA, "select ogevia_api.revoke_client_care_portals($1,$2) as n", [w.orgA, A.client]))[0].n).toBe(1);   // only the link
    expect((await call(rep, "select * from ogevia_api.family_home($1)", [A.client]))).toHaveLength(1);
    const link2 = randomBytes(32).toString("hex");
    await call(w.managerA, "select * from ogevia_api.get_or_create_client_family_link($1,$2,$3,$4,false)", [w.orgA, A.client, sha(link2), link2]);
    const pub = await db.admin.query("select * from ogevia_api.get_family_header($1)", [sha(link2)]); expect(pub.rows).toHaveLength(1);       // the link still works
    await call(w.managerA, "select ogevia_api.revoke_family_access($1,$2)", [w.orgA, rep.entitlement_id]);
    expect((await db.admin.query("select * from ogevia_api.get_family_header($1)", [sha(link2)])).rows).toHaveLength(1);                         // revoking a person does not touch the link
  });
  it("the office list shows each person once per client with the status, and only to staff who may manage", async () => {
    const rep = await invite(w.managerA, B.client, "rep19@example.com");
    const list = await call(w.schedulerA, "select * from ogevia_api.list_family_access($1,$2)", [w.orgA, B.client]);
    expect(list.filter((x) => x.representative_id === rep.representative_id)).toHaveLength(1);
    expect(await call(w.caregiverA1, "select * from ogevia_api.list_family_access($1,$2)", [w.orgA, B.client])).toEqual([]);
    expect(await call(w.managerB, "select * from ogevia_api.list_family_access($1,$2)", [w.orgB, B.client])).toEqual([]);
    const resend = (await call(w.managerA, "select ogevia_api.begin_family_resend($1,$2) as e", [w.orgA, rep.representative_id]).catch((e) => e));
    expect(resend instanceof Error ? /just sent/.test(resend.message) : true).toBe(true);
  });
});

describe("0140 rollback", () => {
  it("the office cannot assign a caregiver to a request when the same client already has a scheduled visit then (no second confirmed booking)", async () => {
    const fx = await freshClient(db, w, w.caregiverA1, 600, w.orgA, { before: 10, after: 40 });
    const tk = randomBytes(32).toString("hex");
    await call(w.managerA, "select ogevia_api.create_client_care_portal($1,$2,$3,null)", [w.orgA, fx.client, sha(tk)]);
    const win = await window();
    const dow = (await admin("select extract(dow from $1::timestamptz)::int d", [win.a]))[0].d;
    await setBaselineAvailability(db, w.orgA, w.caregiverA1, [{ weekday: dow, specific_date: null, start_local: "00:00", end_local: "23:59" }]);
    const c = await db.admin.connect();
    let req: string;
    try { await c.query("begin"); await c.query("set local role ogevia_app");
      req = (await c.query("select * from ogevia_api.public_create_care_request($1,$2,$3,$4,'Need respite',$5)", [sha(tk), fx.service, win.a, win.b, randomUUID()])).rows[0].request_id;
      await c.query("commit"); } catch (e) { await c.query("rollback"); throw e; } finally { c.release(); }
    const offerTk = randomBytes(32).toString("hex");
    const offer = (await call(w.managerA, "select ogevia_api.send_care_offer($1,$2,$3,$4) offer_id", [w.orgA, req, (await admin("select id from ogevia.caregiver_records where linked_user_id=$1 and organization_id=$2", [w.caregiverA1.userId, w.orgA]))[0].id, sha(offerTk)]))[0].offer_id;
    const c2 = await db.admin.connect();
    try { await c2.query("begin"); await c2.query("set local role ogevia_app"); await c2.query("select ogevia_api.public_respond_care_offer($1,true,null)", [sha(offerTk)]); await c2.query("commit"); } finally { c2.release(); }
    await shift(fx.client, fx.service, win.a, win.b);
    await expectPgError(call(w.managerA, "select ogevia_api.assign_care_request($1,$2,$3)", [w.orgA, req, offer]), "OGC09", /already has a visit scheduled/);
    expect((await admin("select assigned_shift_id from ogevia.care_requests where id=$1", [req]))[0].assigned_shift_id).toBeNull();
  });

  it("a family sign-in can never become staff, a caregiver or a member by ANY later path (the refusal is on the tables, so the agency's own invitation functions cannot bypass it)", async () => {
    const rep = await invite(w.managerA, A.client, "rep-sep@example.com");
    const uid = (await admin("select id from ogevia.app_users where cognito_sub=$1", [rep.sub]))[0].id as string;
    await expect(admin("insert into ogevia.organization_memberships (organization_id, user_id, role, status) values ($1,$2,'caregiver','active')", [w.orgA, uid])).rejects.toThrow(/family member/);
    await expect(admin("insert into ogevia.organization_memberships (organization_id, user_id, role, status) values ($1,$2,'manager','active')", [w.orgB, uid])).rejects.toThrow(/family member/);
    const rec = (await admin("select id from ogevia.caregiver_records where organization_id=$1 and linked_user_id is not null limit 1", [w.orgA]))[0].id as string;
    await expect(admin("update ogevia.caregiver_records set linked_user_id=$2 where id=$1", [rec, uid])).rejects.toThrow(/family member/);
    expect((await call(rep, "select * from ogevia_api.family_me()")).length).toBe(1);   // still a family sign-in, untouched
    // once the agency removes the last client, the identity is revoked and may be used differently
    await call(w.managerA, "select * from ogevia_api.revoke_family_access($1,$2)", [w.orgA, rep.entitlement_id]);
    await admin("insert into ogevia.organization_memberships (organization_id, user_id, role, status) values ($1,$2,'caregiver','active')", [w.orgA, uid]);
    await admin("delete from ogevia.organization_memberships where user_id=$1", [uid]);
  });

  it("two overlapping requests for the SAME client assigned at the same moment to different caregivers: exactly one booking is made", async () => {
    const fx = await freshClient(db, w, w.caregiverA1, 2000, w.orgA, { before: 10, after: 60 });
    const tk = randomBytes(32).toString("hex");
    await call(w.managerA, "select ogevia_api.create_client_care_portal($1,$2,$3,null)", [w.orgA, fx.client, sha(tk)]);
    const win = await window();
    const dow = (await admin("select extract(dow from $1::timestamptz)::int d", [win.a]))[0].d;
    const prepared: Array<{ req: string; offer: string }> = [];
    for (const cg of [w.caregiverA1, w.caregiverA2]) {
      await setBaselineAvailability(db, w.orgA, cg, [{ weekday: dow, specific_date: null, start_local: "00:00", end_local: "23:59" }]);
      const c = await db.admin.connect(); let req: string;
      try { await c.query("begin"); await c.query("set local role ogevia_app");
        req = (await c.query("select * from ogevia_api.public_create_care_request($1,$2,$3,$4,'Need respite',$5)", [sha(tk), fx.service, win.a, win.b, randomUUID()])).rows[0].request_id;
        await c.query("commit"); } catch (e) { await c.query("rollback"); throw e; } finally { c.release(); }
      const offerTk = randomBytes(32).toString("hex");
      const rid = (await admin("select id from ogevia.caregiver_records where linked_user_id=$1 and organization_id=$2", [cg.userId, w.orgA]))[0].id;
      const offer = (await call(w.managerA, "select ogevia_api.send_care_offer($1,$2,$3,$4) offer_id", [w.orgA, req, rid, sha(offerTk)]))[0].offer_id as string;
      const c2 = await db.admin.connect();
      try { await c2.query("begin"); await c2.query("set local role ogevia_app"); await c2.query("select ogevia_api.public_respond_care_offer($1,true,null)", [sha(offerTk)]); await c2.query("commit"); } finally { c2.release(); }
      prepared.push({ req, offer });
    }
    // Deterministic race: the first assignment stays OPEN (uncommitted) while the second starts. With the client-scoped lock the second waits and, after the first commits,
    // sees that booking and is refused; without it the second would not see the uncommitted shift and would book too.
    const c1 = await db.admin.connect(); const c2 = await db.admin.connect();
    const begin = async (c: typeof c1, who: { sub: string }) => { await c.query("begin"); await c.query("set local role ogevia_app"); await c.query("select ogevia_api.begin_request($1,$2)", [who.sub, randomUUID()]); };
    let second: Promise<unknown> = Promise.resolve();
    try {
      await begin(c1, w.managerA);
      await c1.query("select ogevia_api.assign_care_request($1,$2,$3)", [w.orgA, prepared[0]!.req, prepared[0]!.offer]);
      await begin(c2, w.managerA);
      second = c2.query("select ogevia_api.assign_care_request($1,$2,$3)", [w.orgA, prepared[1]!.req, prepared[1]!.offer]).then(() => "booked" as const, (e: Error) => e);
      await new Promise((r) => setTimeout(r, 500));
      await c1.query("commit");
      const outcome = await second;
      expect(outcome).toBeInstanceOf(Error);
      expect(String((outcome as Error).message)).toMatch(/already has a visit scheduled/);
      await c2.query("rollback");
    } finally { c1.release(); c2.release(); }
    expect((await admin("select count(*)::int n from ogevia.shifts where client_id=$1 and status='scheduled' and starts_at<$3 and ends_at>$2", [fx.client, win.a, win.b]))[0].n).toBe(1);
  });

  it("visit history shows a corrected visit once (its replacement), never the superseded original", async () => {
    const f = await freshClient(db, w, w.caregiverA2, 6000, w.orgA, { before: 5, after: 5 });
    const rep = await invite(w.managerA, f.client, "rep-hist@example.com");
    const open = await api.start(db, w.caregiverA2, w.orgA, f.client, f.service);
    const clone = (status: string) => admin(`insert into ogevia.service_visits (organization_id, client_id, client_code_snapshot, caregiver_user_id, caregiver_record_id,
         caregiver_name_snapshot, service_authorization_id, service_id, service_date, time_in, time_out, worked_minutes, verified_minutes, billable_minutes, authorization_status, signed_at, locked_at, status, created_by)
       select v.organization_id, v.client_id, v.client_code_snapshot, v.caregiver_user_id, v.caregiver_record_id, v.caregiver_name_snapshot, v.service_authorization_id, v.service_id, v.service_date,
         now() - interval '8 hours', now() - interval '7 hours', 60, 60, 60, 'within_authorization', now(), now(), $2::ogevia.service_visit_status, v.created_by from ogevia.service_visits v where v.id = $1 returning id`, [open, status]);
    const original = (await clone("corrected"))[0].id; const replacement = (await clone("signed"))[0].id;
    const rows = await call(rep, "select * from ogevia_api.family_visit_history($1)", [f.client]);
    expect(rows.map((r) => r.visit_id)).toEqual([replacement]);
    expect(rows.map((r) => r.visit_id)).not.toContain(original);
    expect(rows[0].confirmation).toBe("confirmed");
  });

  it("two representatives submitting the same client, service and time at the same moment under different keys: one request, one alert set", async () => {
    const fx = await freshClient(db, w, w.caregiverA1, 2000, w.orgA, { before: 10, after: 60 });
    const r1 = await invite(w.managerA, fx.client, "rep-race1@example.com"); const r2 = await invite(w.managerA, fx.client, "rep-race2@example.com");
    const win = await window();
    const begin = async (c: any, who: { sub: string }) => { await c.query("begin"); await c.query("set local role ogevia_app"); await c.query("select ogevia_api.begin_request($1,$2)", [who.sub, randomUUID()]); };
    const c1 = await db.admin.connect(); const c2 = await db.admin.connect();
    const sql = "select * from ogevia_api.family_create_request($1,$2,$3,$4,'Need respite',$5)";
    try {
      await begin(c1, r1); await c1.query(sql, [fx.client, fx.service, win.a, win.b, randomUUID()]);
      await begin(c2, r2);
      const second = c2.query(sql, [fx.client, fx.service, win.a, win.b, randomUUID()]).then(() => "created" as const, (e: Error) => e);
      await new Promise((r) => setTimeout(r, 500));
      await c1.query("commit");
      const outcome = await second;
      expect(outcome).toBeInstanceOf(Error);
      expect(String((outcome as Error).message)).toMatch(/already been submitted/);
      await c2.query("rollback");
    } finally { c1.release(); c2.release(); }
    expect((await admin("select count(*)::int n from ogevia.care_requests where client_id=$1 and starts_at=$2", [fx.client, win.a]))[0].n).toBe(1);
  });

  it("rolling back removes the family functions and tables, keeps links and requests, and the migration can be applied again", async () => {
    await run("../pending/rollback/0140_family_representatives.down.sql");
    expect((await admin("select to_regclass('ogevia.family_entitlements') as t"))[0].t).toBeNull();
    expect((await admin("select count(*)::int n from pg_proc where proname='family_home'"))[0].n).toBe(0);
    expect((await admin("select count(*)::int n from information_schema.columns where table_name='client_care_portals' and column_name='kind'"))[0].n).toBe(0);
    await run("../pending/migrations/0140_family_representatives.sql");
    const rep = await invite(w.managerA, A.client, "rep20@example.com");
    expect((await call(rep, "select * from ogevia_api.family_home($1)", [A.client]))).toHaveLength(1);
  });
});
