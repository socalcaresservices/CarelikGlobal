// PRD_SCHED_RESET.sh / SCHED_RESET.sql: one organization, production only, backup gate, typed words, dry run first, nothing destructive outside scheduling. Static checks (nothing touches AWS).
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import { describe, expect, it } from "vitest";

const dir = join(__dirname, "../../../docs/releases/2026-12-25-scheduling-reset");
const sh = readFileSync(join(dir, "PRD_SCHED_RESET.sh"), "utf8");
const sql = readFileSync(join(dir, "SCHED_RESET.sql"), "utf8");

describe("scheduling reset tooling", () => {
  it("the script keeps every production guard and needs both typed words, the snapshot and the exact approval reference", () => {
    for (const g of ["300094796789", "ogevia-prod-postgres", "OWNER-GO-PRD-SCHED-RESET-2026-12-25", "OGEVIA_PRD_SNAPSHOT", "PRODUCTION-DRYRUN-SCHED-RESET", "PRODUCTION-RESET-SCHEDULE", "ogevia_prd", "DRY RUN: everything above was rolled back", "ADMIN HOST RESTORED"]) expect(sh, g).toContain(g);
    expect(sh).toContain("-le 7200");                                         // snapshot younger than 2 hours
    expect(sh.indexOf("DRY RUN OF THE RESET")).toBeLessThan(sh.indexOf("THE RESET (committing)"));
    const r = spawnSync("bash", [join(dir, "PRD_SCHED_RESET.sh"), "run"], { encoding: "utf8", env: { PATH: process.env.PATH ?? "" } });
    expect(r.status).not.toBe(0);
  });
  it("the SQL runs only on ogevia_prd, resolves exactly one organization, and deletes only through scheduling roots", () => {
    expect(sql).toContain("current_database() <> 'ogevia_prd'");
    expect(sql).toContain("expected exactly one organization");
    expect(sql).toContain("organization_id = ");
    expect(sql).not.toMatch(/\b(truncate|drop table|alter table|disable trigger|session_replication_role)\b/i);
    expect(sql).not.toMatch(/delete from ogevia\.(clients|caregiver_records|client_authorizations|organization_memberships|app_users|documents|audit_events)\b/i);
    expect(sql).toContain("service_visits"); expect(sql).toContain("care_delivery_reports"); expect(sql).toContain("shift_reconciliations");   // the keep rule
  });
});
