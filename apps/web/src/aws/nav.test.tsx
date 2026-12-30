// Main menu (Owner, 2026-12-30): eight lines for the office; every other page is a tab above the page. Exactly one line and
// one tab are current (aria-current="page"). SYNTHETIC data only.
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { CognitoAuthProvider, type CognitoAuthClient } from "@carelik/auth";
import { MemoryRouter } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createAwsApiClient } from "@/lib/aws-api";
import { AwsRoutes } from "./aws-root";

const ORG = "aaaaaaaa-0000-4000-8000-000000000001";
type Role = "caregiver" | "manager";
const PERMS: Record<Role, string[]> = {
  manager: ["visits.read", "visits.manage", "billing.visits.read", "shifts.manage", "care_requests.read", "clients.names.read", "caregivers.manage",
    "authorizations.read", "documents.read", "continuity.export"],
  caregiver: ["availability.manage_own", "documents.manage_own"],
};

function renderAt(path: string, role: Role) {
  const json = (code: number, body: unknown) => new Response(JSON.stringify(body), { status: code, headers: { "content-type": "application/json" } });
  const fetchImpl = vi.fn(async (input: RequestInfo | URL) => {
    const url = new URL(String(input));
    if (url.pathname === "/v1/me") {
      return json(200, { memberships: [{ organizationId: ORG, organizationSlug: "org-a", organizationName: "Synthetic Care Co", organizationTimezone: "America/Los_Angeles", role, permissions: PERMS[role] }], profile: { displayName: "Synthetic Person" } });
    }
    if (url.pathname === "/v1/branding") return json(200, { branding: { organizationId: ORG, displayName: "Synthetic Care Co", accentColor: null, logoSha256: null } });
    if (url.pathname === "/v1/attention") return json(200, { summary: null });
    return json(404, { error: { code: "not_found", message: "No such endpoint." } });
  });
  const auth = {
    subscribe: vi.fn(() => () => {}),
    getSession: vi.fn(async () => ({ user: { id: "11111111-2222-4333-8444-555555555555", email: "person@example.test", emailVerified: true }, access_token: "t", expires_at: 4_000_000_000 })),
    getAccessToken: vi.fn(async () => "t"), signIn: vi.fn(), handleCallback: vi.fn(), startPasswordReset: vi.fn(), signOut: vi.fn(),
  };
  const client = createAwsApiClient({ baseUrl: "https://api.example.test", getAccessToken: () => auth.getAccessToken(), fetch: fetchImpl as never });
  render(
    <MemoryRouter initialEntries={[path]}>
      <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
        <CognitoAuthProvider client={auth as unknown as CognitoAuthClient}>
          <AwsRoutes api={client} publicApi={client} />
        </CognitoAuthProvider>
      </QueryClientProvider>
    </MemoryRouter>,
  );
}

async function currentItems() {
  const nav = await screen.findByRole("navigation", { name: "Main" });
  return within(nav).queryAllByRole("link").filter((a) => a.getAttribute("aria-current") === "page").map((a) => a.textContent);
}
const tabStrip = () => screen.queryByTestId("section-tabs");
const tabNames = () => within(tabStrip()!).getAllByRole("link").map((a) => a.textContent);
const currentTabs = () => (tabStrip() ? within(tabStrip()!).getAllByRole("link").filter((a) => a.getAttribute("aria-current") === "page").map((a) => a.textContent) : []);
const hrefsIn = (el: HTMLElement) => Array.from(el.querySelectorAll("a")).map((a) => a.getAttribute("href"));

afterEach(() => { cleanup(); vi.clearAllMocks(); });

describe("main menu: one current line and one current tab", () => {
  // [path, the menu line that is current, the tab that is current (null where the line has only one page and so no tabs)].
  it.each([
    ["/", "Dashboard", null],
    ["/action-needed", "Action needed", null],
    ["/clients", "Clients", "Clients"],
    ["/clients/cccccccc-0000-4000-8000-000000000001", "Clients", "Clients"],
    ["/authorization-impacts", "Clients", "Authorization changes"],
    ["/care-team", "Caregivers", "Caregivers"],
    ["/care-team/abababab-0000-4000-8000-000000000001", "Caregivers", "Caregivers"],
    ["/care-team/recruiting", "Caregivers", "Recruiting"],
    ["/documents", "Caregivers", "Documents"],
    ["/schedule", "Schedule", "Schedule"],
    ["/schedule/shift-requests", "Schedule", "Requests"],
    ["/care-requests", "Schedule", "Requests"],
    ["/service-verification/reports?view=calendar", "Schedule", "Calendar"],
    ["/service-verification/reports?view=overview", "Reports", "Overview"],
    ["/billing-review", "Approvals", "Billing"],
    ["/service-verification/reports", "Reports", "Visits"],
    ["/service-verification/reports?view=exceptions", "Approvals", "Visits"],
    ["/outage-visits", "Approvals", "Outage records"],
    ["/services", "Setup", "Services"],
    ["/settings/services", "Setup", "Services"],
    ["/outage-backup", "Setup", "Outage backup"],
    ["/settings/appearance", "Setup", "Services"],
  ])("manager on %s: %s is the one current menu line and %s the one current tab", async (path, line, tab) => {
    renderAt(path, "manager");
    await waitFor(async () => expect(await currentItems()).toEqual([line]));
    expect(currentTabs()).toEqual(tab ? [tab] : []);
    if (!tab) expect(tabStrip()).toBeNull();
  });

  it("Verify visit is the caregiver's task: it is not in the manager's menu", async () => {
    renderAt("/service-verification/reports", "manager");
    const nav = await screen.findByRole("navigation", { name: "Main" });
    expect(within(nav).queryByRole("link", { name: /^Verify visit$/i })).toBeNull();
  });

  it("a page outside the menu (Profile) marks nothing current and shows no tabs", async () => {
    renderAt("/profile", "manager");
    await screen.findByRole("navigation", { name: "Main" });
    expect(await currentItems()).toEqual([]);
    expect(tabStrip()).toBeNull();
  });

  it("the two Visits tabs are different pages: Visits under Reports is the list, Visits under Approvals is the review", async () => {
    renderAt("/service-verification/reports", "manager");
    await waitFor(async () => expect(await currentItems()).toEqual(["Reports"]));
    expect(currentTabs()).toEqual(["Visits"]);
    fireEvent.click(within(screen.getByRole("navigation", { name: "Main" })).getByRole("link", { name: "Approvals" }));
    await waitFor(async () => expect(await currentItems()).toEqual(["Approvals"]));
    fireEvent.click(within(tabStrip()!).getByRole("link", { name: "Visits" }));
    await waitFor(() => expect(currentTabs()).toEqual(["Visits"]));
    expect(await currentItems()).toEqual(["Approvals"]);
    expect(within(tabStrip()!).getByRole("link", { name: "Visits" })).toHaveAttribute("href", "/service-verification/reports?view=exceptions");
  });

  it("the caregiver menu is the caregiver's own day: My Schedule, Verify Visit, Availability and My documents, and no strip of tabs", async () => {
    renderAt("/service-verification", "caregiver");
    await waitFor(async () => expect(await currentItems()).toEqual(["Verify Visit"]));
    const nav = screen.getByRole("navigation", { name: "Main" });
    expect(within(nav).queryByRole("link", { name: "Reports" })).toBeNull();
    expect(within(nav).getAllByRole("link").map((a) => a.textContent)).toEqual(["My Schedule", "Verify Visit", "Availability", "My documents"]);
    expect(tabStrip()).toBeNull();
  });
});

describe("main menu structure", () => {
  it("is eight plain lines in the agreed order: no line expands, and none lists other pages under it", async () => {
    renderAt("/", "manager");
    const nav = await screen.findByRole("navigation", { name: "Main" });
    expect(within(nav).getAllByRole("link").map((a) => a.textContent?.replace(/[\d•]+$/, "").trim())).toEqual(["Dashboard", "Action needed", "Clients", "Caregivers", "Schedule", "Approvals", "Reports", "Setup"]);
    expect(within(nav).queryAllByRole("button")).toEqual([]);
    expect(nav.querySelectorAll('[data-nav-level="child"]').length).toBe(0);
    expect(nav.querySelectorAll("[aria-expanded]").length).toBe(0);
    expect(within(nav).queryByRole("link", { name: /Notifications/ })).toBeNull();   // Notifications is the bell in the top bar only
  });

  it("each line opens its first page, and the other pages are its tabs in the agreed order", async () => {
    const expected: Array<[string, string, string[]]> = [
      ["Clients", "/clients", ["Clients", "Authorization changes"]],
      ["Caregivers", "/care-team", ["Caregivers", "Recruiting", "Documents"]],
      ["Schedule", "/schedule", ["Schedule", "Calendar", "Requests"]],
      ["Approvals", "/billing-review", ["Billing", "Visits", "Outage records"]],
      ["Reports", "/reports", ["All reports", "Overview", "Visits", "Client schedule", "Records history"]],
      ["Setup", "/settings/services", ["Services", "Outage backup"]],
    ];
    for (const [line, first, tabs] of expected) {
      renderAt(first, "manager");
      const nav = await screen.findByRole("navigation", { name: "Main" });
      expect(within(nav).getByRole("link", { name: line }), line).toHaveAttribute("href", first);
      await waitFor(() => expect(tabStrip(), line).not.toBeNull());
      expect(tabNames(), line).toEqual(tabs);
      expect(screen.getByRole("navigation", { name: `${line} pages` })).toBe(tabStrip());
      cleanup();
    }
  });

  it("every destination the menu had stays reachable from a line or one of its tabs", async () => {
    const seen = new Set<string | null>();
    for (const start of ["/", "/clients", "/care-team", "/schedule", "/billing-review", "/service-verification/reports?view=overview", "/settings/services"]) {
      renderAt(start, "manager");
      const nav = await screen.findByRole("navigation", { name: "Main" });
      hrefsIn(nav).forEach((h) => seen.add(h));
      if (start !== "/") await waitFor(() => expect(tabStrip()).not.toBeNull());
      if (tabStrip()) hrefsIn(tabStrip()!).forEach((h) => seen.add(h));
      cleanup();
    }
    for (const h of ["/", "/action-needed", "/clients", "/authorization-impacts", "/care-team", "/care-team/recruiting", "/documents", "/schedule", "/schedule/shift-requests",
      "/service-verification/reports?view=calendar", "/service-verification/reports?view=overview", "/billing-review", "/service-verification/reports", "/service-verification/reports?view=exceptions",
      "/outage-visits", "/reports", "/reports/client-schedule", "/records-history", "/settings/services", "/outage-backup"]) expect(seen, h).toContain(h);
  });

  it("a tab opens its page and keeps the same menu line current", async () => {
    renderAt("/schedule", "manager");
    await waitFor(async () => expect(await currentItems()).toEqual(["Schedule"]));
    fireEvent.click(within(tabStrip()!).getByRole("link", { name: "Requests" }));
    await waitFor(() => expect(currentTabs()).toEqual(["Requests"]));
    expect(await currentItems()).toEqual(["Schedule"]);
    expect(within(tabStrip()!).getByRole("link", { name: "Schedule" })).not.toHaveAttribute("aria-current");
  });

  it("People is for the people allowed to use it: a tab this person may not open is not shown", async () => {
    renderAt("/settings/services", "manager");
    await screen.findByRole("navigation", { name: "Main" });
    await waitFor(() => expect(tabStrip()).not.toBeNull());
    expect(currentTabs()).toEqual(["Services"]);
    expect(within(tabStrip()!).getByRole("link", { name: "Outage backup" })).toBeInTheDocument();
    for (const name of ["People", "Agency and offices", "Business Compliance"]) expect(screen.queryByRole("link", { name })).toBeNull();
  });
});
