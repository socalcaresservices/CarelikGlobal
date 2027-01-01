// The Settings hub lists the settings pages a person may open, grouped, under the permission each page already requires. SYNTHETIC; no server calls.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { cleanup, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { MemoryRouter } from "react-router-dom";
import { SettingsHubPage } from "./settings-hub-page";

let perms: string[] = [];
let offices = false;
vi.mock("@/providers/organization-provider", () => ({ useOrganization: () => ({ activeOrganizationId: "aaaaaaaa-0000-4000-8000-000000000001", hasPermission: (p: string) => perms.includes(p) }) }));
vi.mock("./offices-data", () => ({ useOffices: () => ({ available: offices }) }));
const mount = () => render(<MemoryRouter><SettingsHubPage /></MemoryRouter>);
const hrefs = () => screen.queryAllByRole("link").map((a) => a.getAttribute("href"));
afterEach(() => { cleanup(); perms = []; offices = false; });

describe("Settings hub", () => {
  it("an administrator sees every group and each link goes to its settings page", () => {
    perms = ["organization.update", "authorizations.read", "continuity.export", "staff.read", "shifts.manage", "visits.manage", "billing.rounding.manage"]; offices = true;
    mount();
    for (const g of ["Agency", "People and access", "Scheduling and visits", "Billing"]) expect(screen.getByRole("region", { name: g })).toBeTruthy();
    expect(hrefs()).toEqual(expect.arrayContaining(["/settings/branding", "/settings/services", "/settings/offices", "/outage-backup", "/settings/appearance", "/settings/staff-types", "/settings/roles",
      "/settings/visit-rules", "/settings/action-needed", "/settings/coverage-report", "/settings/family-signing", "/settings/billing-rounding"]));
    expect(within(screen.getByRole("region", { name: "Billing" })).getByText(/Manual adjustments are made in Billing review/)).toBeTruthy();
  });
  it("shows only what the person may open; Offices only where the offices feature is on", () => {
    perms = ["shifts.manage"];
    mount();
    expect(hrefs().sort()).toEqual(["/settings/action-needed", "/settings/appearance", "/settings/coverage-report"].sort());
    cleanup(); perms = ["organization.update"]; offices = false; mount();
    expect(hrefs()).not.toContain("/settings/offices"); expect(hrefs()).toContain("/settings/branding");
    cleanup(); offices = true; mount(); expect(hrefs()).toContain("/settings/offices");
  });
});

describe("no settings page is hidden (audit 2027-01, U1)", () => {
  it("the All settings page lists every /settings/ route of the app, and sign-in accounts", () => {
    const routes = [...readFileSync(join(__dirname, "aws-root.tsx"), "utf8").matchAll(/path="(\/settings\/[^"*:]+)"/g)].map((m) => m[1]!).filter((p) => p !== "/settings/services");
    expect(routes.length).toBeGreaterThan(8);
    perms = ["organization.update", "authorizations.read", "continuity.export", "staff.read", "shifts.manage", "visits.manage", "billing.rounding.manage", "accounts.manage"]; offices = true;
    mount();
    expect([...routes, "/settings/services", "/accounts"].filter((p) => !hrefs().includes(p))).toEqual([]);
  });
});
