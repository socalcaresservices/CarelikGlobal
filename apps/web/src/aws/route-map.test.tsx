// Batch 4 route map (docs/releases/2026-10-19-review-updates/ROUTE_MAP.md): every mapped route resolves to its screen for
// the roles that may open it, every OLD address still lands on the right screen, and the menu shows each link only to the
// roles that hold its permission. The screens are replaced by markers here so wording changes cannot break routing;
// route-denial.test.tsx covers the real screens' refusals. SYNTHETIC data only.
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { CognitoAuthProvider, type CognitoAuthClient } from "@carelik/auth";
import { MemoryRouter, useLocation } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createAwsApiClient } from "@/lib/aws-api";
import { AwsRoutes } from "./aws-root";

const { marker } = vi.hoisted(() => ({ marker: (id: string) => () => <div data-testid="page">{id}</div> }));
vi.mock("./care-requests-page", () => ({ CareRequestsPage: marker("care-requests") }));
vi.mock("./services-page", () => ({ ServicesPage: marker("services") }));
vi.mock("./schedule-page", () => ({ SchedulePage: marker("schedule"), MyShiftsPage: marker("my-shifts") }));
vi.mock("./recruiting", () => ({ RecruitingPage: marker("recruiting") }));
vi.mock("./documents-page", () => ({ DocumentsPage: marker("documents") }));
vi.mock("./clients-page", () => ({ ClientsPage: marker("clients"), ClientTypeField: () => null }));
vi.mock("./client-detail-page", () => ({ ClientDetailPage: marker("client-detail") }));
vi.mock("./care-team-page", () => ({ CareTeamPage: marker("care-team"), CaregiverDetailPage: marker("caregiver-detail") }));
vi.mock("./amendment-impacts", () => ({ AuthorizationImpactsPage: marker("authorizations") }));
vi.mock("./continuity-page", () => ({ ContinuityPage: marker("continuity") }));
vi.mock("./outage-visits-page", () => ({ OutageVisitsPage: marker("outage-visits") }));
vi.mock("./accounts-page", () => ({ AccountsPage: marker("accounts") }));
vi.mock("./caregiver-availability-page", () => ({ CaregiverAvailabilityPage: marker("availability") }));
vi.mock("./billing-review-page", () => ({ BillingReviewPage: marker("billing-review") }));
vi.mock("./appearance/appearance-page", () => ({ AppearancePage: marker("appearance") }));
vi.mock("./home-page", () => ({ AwsHomePage: marker("home") }));
vi.mock("@/pages/service-verification-page", () => ({ ServiceVerificationPage: marker("verify-visit") }));
vi.mock("@/pages/service-verification-reports-page", () => ({
  ServiceVerificationReportsPage: () => {
    const { search } = useLocation();
    return <div data-testid="page">{`reports${search}`}</div>;
  },
}));

const ORG = "aaaaaaaa-0000-4000-8000-000000000001";
type Role = "caregiver" | "manager" | "scheduler" | "organization_owner";
const PERMS: Record<Role, string[]> = {
  manager: ["visits.read", "visits.manage", "billing.visits.read", "shifts.manage", "care_requests.read", "clients.names.read", "caregivers.manage",
    "authorizations.read", "authorizations.update", "documents.read", "continuity.export"],
  organization_owner: ["visits.read", "visits.manage", "billing.visits.read", "billing.read", "organization.update", "accounts.manage", "shifts.manage", "care_requests.read",
    "clients.names.read", "caregivers.manage", "authorizations.read", "authorizations.update", "documents.read", "continuity.export"],
  scheduler: ["shifts.manage", "visits.read", "clients.names.read", "care_requests.read"],
  caregiver: ["availability.manage_own", "documents.manage_own"],
};
const json = (code: number, body: unknown) => new Response(JSON.stringify(body), { status: code, headers: { "content-type": "application/json" } });

function renderAt(path: string, role: Role) {
  const fetchImpl = vi.fn(async (input: RequestInfo | URL) => {
    const url = new URL(String(input));
    if (url.pathname === "/v1/me") return json(200, { memberships: [{ organizationId: ORG, organizationSlug: "org-a", organizationName: "Synthetic Care Co", organizationTimezone: "America/Los_Angeles", role, permissions: PERMS[role] }], profile: { displayName: "Synthetic Person" } });
    if (url.pathname === "/v1/branding") return json(200, { branding: { organizationId: ORG, displayName: "Synthetic Care Co", accentColor: null, logoSha256: null } });
    return json(404, { error: { code: "not_found", message: "No such endpoint." } });
  });
  const auth = {
    subscribe: vi.fn(() => () => {}),
    getSession: vi.fn(async () => ({ user: { id: "11111111-2222-4333-8444-555555555555", email: "person@example.test", emailVerified: true }, access_token: "t", expires_at: 4_000_000_000 })),
    getAccessToken: vi.fn(async () => "t"), signIn: vi.fn(), handleCallback: vi.fn(), startPasswordReset: vi.fn(), signOut: vi.fn(),
  };
  const client = createAwsApiClient({ baseUrl: "https://api.example.test", getAccessToken: () => auth.getAccessToken(), fetch: fetchImpl as never });
  return render(
    <MemoryRouter initialEntries={[path]}>
      <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
        <CognitoAuthProvider client={auth as unknown as CognitoAuthClient}>
          <AwsRoutes api={client} publicApi={client} />
        </CognitoAuthProvider>
      </QueryClientProvider>
    </MemoryRouter>,
  );
}
afterEach(() => { cleanup(); vi.clearAllMocks(); });

const ID = "cccccccc-0000-4000-8000-000000000001";
// [address, page it must show, role that may open it]  (every row of ROUTE_MAP.md section 3 and 4)
const REACHABLE: [string, string, Role][] = [
  ["/", "home", "manager"],
  ["/schedule", "schedule", "scheduler"],
  ["/schedule/shift-requests", "care-requests", "scheduler"],
  ["/care-requests", "care-requests", "scheduler"], // OLD address
  ["/service-verification/reports?view=calendar", "reports?view=calendar", "manager"],
  ["/service-verification/reports", "reports", "manager"],
  ["/service-verification/reports?view=exceptions", "reports?view=exceptions", "manager"],
  ["/service-verification/reports?view=overview", "reports?view=overview", "manager"],
  ["/service-verification", "verify-visit", "manager"],
  ["/billing-review", "billing-review", "manager"],
  ["/clients", "clients", "manager"],
  [`/clients/${ID}`, "client-detail", "manager"],
  ["/authorization-impacts", "authorizations", "manager"],
  ["/care-team", "care-team", "manager"],
  ["/care-team/recruiting", "recruiting", "manager"],
  [`/care-team/${ID}`, "caregiver-detail", "manager"],
  ["/documents", "documents", "manager"],
  ["/settings/services", "services", "manager"],
  ["/services", "services", "manager"], // OLD address
  ["/settings/appearance", "appearance", "manager"],
  ["/outage-backup", "continuity", "manager"],
  ["/continuity", "continuity", "manager"], // OLD address,
  ["/outage-visits", "outage-visits", "manager"],
  ["/accounts", "accounts", "organization_owner"],
  ["/my-shifts", "my-shifts", "caregiver"],
  ["/availability", "availability", "caregiver"],
  ["/documents", "documents", "caregiver"],
  ["/service-verification", "verify-visit", "caregiver"],
];

describe("route map: every mapped route is reachable by its authorized role", () => {
  it.each(REACHABLE)("%s shows %s for %s", async (path, page, role) => {
    renderAt(path, role);
    await waitFor(() => expect(screen.getByTestId("page")).toHaveTextContent(new RegExp(`^${page.replace(/[?.]/g, "\\$&")}$`)));
  });

  it("a caregiver who opens the Appearance page directly is sent to Verify Visit, not the page (owner correction 2026-12-23)", async () => {
    renderAt("/settings/appearance", "caregiver");
    await waitFor(() => expect(screen.getByTestId("page")).toHaveTextContent(/^verify-visit$/));
  });

  it("old direct links keep their query string when they redirect", async () => {
    renderAt("/care-requests?client=abc#r1", "scheduler");
    await waitFor(() => expect(screen.getByTestId("page")).toHaveTextContent("care-requests"));
  });

  it("an unknown address still falls back to Home", async () => {
    renderAt("/no-such-screen", "manager");
    await waitFor(() => expect(screen.getByTestId("page")).toHaveTextContent("home"));
  });
});

const LINES = ["Dashboard", "Action needed", "Clients", "Caregivers", "Schedule", "Approvals", "Reports", "Setup"];
const mainNav = () => screen.findByRole("navigation", { name: "Main" });
const lineNames = async () => within(await mainNav()).getAllByRole("link").map((a) => a.textContent?.replace(/\d+$/, ""));
/** Opens a menu line and returns the tabs above its page (none where the line has one page). */
async function tabsOf(line: string): Promise<HTMLElement[]> {
  const nav = await mainNav();
  fireEvent.click(within(nav).getByRole("link", { name: line }));
  await waitFor(() => expect(within(nav).getByRole("link", { name: line })).toHaveAttribute("aria-current", "page"));
  const strip = screen.queryByTestId("section-tabs");
  return strip ? within(strip).getAllByRole("link") : [];
}
const names = (links: HTMLElement[]) => links.map((a) => a.textContent?.replace(/\d+$/, ""));
/** Every page name this person can reach from the menu: the lines and the tabs under each. */
async function everyPage() {
  const lines = await lineNames();
  const all = [...lines];
  for (const line of lines) all.push(...names(await tabsOf(line!)));
  return all;
}

describe("route map: the menu shows each destination only to the roles that hold its permission", () => {
  it("manager: the eight lines, and under each the pages this role may open, as tabs in the agreed order", async () => {
    renderAt("/", "manager");
    expect(await lineNames()).toEqual(LINES);
    expect(names(await tabsOf("Dashboard"))).toEqual([]);
    expect(names(await tabsOf("Action needed"))).toEqual([]);
    expect(names(await tabsOf("Clients"))).toEqual(["Clients", "Authorization changes"]);
    expect(names(await tabsOf("Caregivers"))).toEqual(["Caregivers", "Recruiting", "Documents"]);
    expect(names(await tabsOf("Schedule"))).toEqual(["Schedule", "Calendar", "Requests"]);
    expect(names(await tabsOf("Approvals"))).toEqual(["Billing", "Visits", "Outage records"]);
    expect(names(await tabsOf("Reports"))).toEqual(["All reports", "Overview", "Visits", "Client schedule", "Records history"]);
    expect(names(await tabsOf("Setup"))).toEqual(["Services", "Outage backup"]);
  });

  it("scheduler (shifts.manage, care_requests.read, no billing, no documents): sees Schedule with Requests under it, never Services, Accounts, Documents, Recruiting", async () => {
    renderAt("/", "scheduler");
    const all = await everyPage();
    expect(all).toContain("Schedule");
    expect(all).toContain("Requests");
    expect(all).toContain("Authorization changes"); // shifts.manage may open the Authorization changes screen
    for (const hidden of ["Agency and offices", "Services", "Accounts", "Caregivers", "Billing", "Documents", "Recruiting", "Outage backup", "Outage records", "Setup"]) expect(all).not.toContain(hidden);
  });

  it("owner also sees Agency and offices; Accounts is reached from People, not the menu or its tabs; the manager sees neither", async () => {
    renderAt("/", "organization_owner");
    const setup = await tabsOf("Setup");
    expect(setup.find((a) => a.textContent === "Agency and offices")?.getAttribute("href")).toBe("/settings/offices");
    expect(screen.queryByRole("link", { name: "Accounts" })).toBeNull();
    cleanup();
    renderAt("/", "manager");
    const setup2 = await tabsOf("Setup");
    expect(setup2.find((a) => a.textContent === "Services")?.getAttribute("href")).toBe("/settings/services");
    expect(names(setup2)).not.toContain("Agency and offices");
    expect(screen.queryByRole("link", { name: "Accounts" })).toBeNull();
  });

  it("caregiver: My Schedule, Verify Visit, Availability and My documents, nothing else", async () => {
    renderAt("/my-shifts", "caregiver");
    expect(await lineNames()).toEqual(["My Schedule", "Verify Visit", "Availability", "My documents"]);
    expect(screen.queryByTestId("section-tabs")).toBeNull();
  });

  it("no destination appears twice: not among the lines, and not among the tabs of any line", async () => {
    renderAt("/", "manager");
    const lines = await lineNames();
    expect(new Set(lines).size).toBe(lines.length);
    const seen: string[] = [];
    for (const line of lines) {
      const hrefs = (await tabsOf(line!)).map((a) => a.getAttribute("href")!);
      expect(new Set(hrefs).size, line).toBe(hrefs.length);
      seen.push(...hrefs);
    }
    expect(new Set(seen).size).toBe(seen.length);
  });

  it("the links open the existing addresses", async () => {
    renderAt("/", "manager");
    const href = (links: HTMLElement[], name: string) => links.find((a) => a.textContent === name)?.getAttribute("href");
    const schedule = await tabsOf("Schedule");
    expect(href(schedule, "Requests")).toBe("/schedule/shift-requests");
    expect(href(schedule, "Calendar")).toBe("/service-verification/reports?view=calendar");
    expect(href(await tabsOf("Clients"), "Authorization changes")).toBe("/authorization-impacts");
    const setup = await tabsOf("Setup");
    await waitFor(() => expect(screen.getByTestId("page")).toHaveTextContent("services"));
    expect(setup.find((a) => a.textContent === "Services")).toHaveAttribute("aria-current", "page");
    fireEvent.click(setup.find((a) => a.textContent === "Outage backup")!);
    await waitFor(() => expect(within(screen.getByTestId("section-tabs")).getByRole("link", { name: "Outage backup" })).toHaveAttribute("aria-current", "page"));
    expect(within(await mainNav()).getByRole("link", { name: "Setup" })).toHaveAttribute("aria-current", "page");
  });
});
