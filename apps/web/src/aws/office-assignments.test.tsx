// Caregiver offices, service counties and Caregiver Color (0111). SYNTHETIC data only. A caregiver with two offices and two counties appears under both
// office filters and once in All Offices; the filters combine with search and status; red/yellow/blue save and show as a swatch next to the name.
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { CognitoAuthProvider, type CognitoAuthClient } from "@carelik/auth";
import { MemoryRouter } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createAwsApiClient } from "@/lib/aws-api";
import { AwsRoutes } from "./aws-root";
import { CA_COUNTIES } from "./ca-counties";
import { CAREGIVER_COLORS } from "./caregiver-colors";

const ORG = "aaaaaaaa-0000-4000-8000-000000000001";
const TEM = "dddddddd-0000-4000-8000-000000000001";
const MOV = "dddddddd-0000-4000-8000-000000000002";
const OLD = "dddddddd-0000-4000-8000-000000000003";
const CG1 = "abababab-0000-4000-8000-000000000001";   // Temecula primary + Moreno Valley secondary, Riverside + San Bernardino, yellow
const CG2 = "abababab-0000-4000-8000-000000000002";   // no office, no county, no color
const CG3 = "abababab-0000-4000-8000-000000000003";   // Moreno Valley only, Riverside, red, inactive
const json = (code: number, body: unknown) => new Response(JSON.stringify(body), { status: code, headers: { "content-type": "application/json" } });
const OFFICES = [
  { officeId: TEM, name: "Temecula Office", isActive: true, clientCount: 0, caregiverCount: 1, county: "Riverside", city: "Temecula" },
  { officeId: MOV, name: "Moreno Valley Office", isActive: true, clientCount: 0, caregiverCount: 2, county: "Riverside", city: "Moreno Valley" },
  { officeId: OLD, name: "Old Office", isActive: false, clientCount: 0, caregiverCount: 0 },
];
const person = (id: string, first: string, workStatus: string) => ({ caregiverRecordId: id, caregiverCode: `CG-${id.slice(-4)}`, firstName: first, lastName: "Tester", preferredName: null, status: workStatus === "inactive" ? "inactive" : "active", workStatus, readinessMet: 5, readinessTotal: 5, signedIn: true, hasContact: true, hasSignIn: true, signInStatus: "active", activeAssignments: 0, openVisits: 0 });

function renderAt(path: string, perms: string[], travel?: { radiusMiles: number | null; coverage: string | null; agencyDefaultRadiusMiles: number }) {
  const posts: Array<{ path: string; body: Record<string, unknown> }> = [];
  const facets = {
    clientOffices: [], clientCounties: [],
    caregiverOffices: [
      { caregiverRecordId: CG1, caregiverCode: "CG-0001", officeId: TEM, isPrimary: true }, { caregiverRecordId: CG1, caregiverCode: "CG-0001", officeId: MOV, isPrimary: false },
      { caregiverRecordId: CG3, caregiverCode: "CG-0003", officeId: MOV, isPrimary: true },
    ],
    caregiverCounties: [{ caregiverRecordId: CG1, county: "Riverside" }, { caregiverRecordId: CG1, county: "San Bernardino" }, { caregiverRecordId: CG3, county: "Riverside" }],
    caregiverColors: [{ caregiverRecordId: CG1, userId: null, color: "yellow" }, { caregiverRecordId: CG3, userId: null, color: "red" }],
  };
  const fetchImpl = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(String(input));
    if (init?.method === "POST") {
      const body = JSON.parse(String(init.body)) as Record<string, unknown>; posts.push({ path: url.pathname, body });
      if (url.pathname === "/v1/caregivers") return json(200, { caregiver: { caregiverRecordId: CG2 } });
      if (url.pathname === "/v1/clients") return json(200, { client: { clientId: "cccccccc-0000-4000-8000-000000000001", clientCode: "CL-TEST000001" } });
      return json(200, { status: "ok" });
    }
    if (travel && url.pathname.endsWith("/travel-preference")) return json(200, { preference: travel });
    switch (url.pathname) {
      case "/v1/assignment-history": return json(200, { events: url.searchParams.get("subjectId") === CG1 ? [
        { occurredAt: "2026-11-22T20:15:00Z", actorName: "Olivia Owner", action: "caregiver.color_set", beforeState: { color: null }, afterState: { color: "yellow" } },
        { occurredAt: "2026-11-22T20:10:00Z", actorName: "Olivia Owner", action: "caregiver.offices_set", beforeState: { primary: MOV, offices: [MOV] }, afterState: { primary: TEM, offices: [TEM, MOV] } },
      ] : [] });
      case "/v1/me": return json(200, { memberships: [{ organizationId: ORG, organizationSlug: "a", organizationName: "Synthetic Care Co", organizationTimezone: "America/Los_Angeles", role: "owner", permissions: perms }], profile: { displayName: "Synthetic Person" } });
      case "/v1/branding": return json(200, { branding: { organizationId: ORG, displayName: "Synthetic Care Co", accentColor: null, logoSha256: null } });
      case "/v1/offices": return json(200, { offices: OFFICES });
      case "/v1/people-facets": return json(200, { facets });
      case "/v1/caregivers": return json(200, { caregivers: [person(CG1, "Alpha", "active"), person(CG2, "Bravo", "active"), person(CG3, "Charlie", "inactive")] });
      case "/v1/action-issues": return json(200, { asOf: new Date().toISOString(), matching: 0, limit: 50, offset: 0, counts: { total: 0, critical: 0, urgent: 0, routine: 0, actionNeeded: 0 }, issues: [] });
      default: return json(404, { error: { code: "not_found", message: "No such endpoint." } });
    }
  });
  const auth = { subscribe: vi.fn(() => () => {}), getSession: vi.fn(async () => ({ user: { id: "11111111-2222-4333-8444-555555555555", email: "p@example.test", emailVerified: true }, access_token: "t", expires_at: 4_000_000_000 })),
    getAccessToken: vi.fn(async () => "t"), signIn: vi.fn(), handleCallback: vi.fn(), startPasswordReset: vi.fn(), signOut: vi.fn() };
  const client = createAwsApiClient({ baseUrl: "https://api.example.test", getAccessToken: () => auth.getAccessToken(), fetch: fetchImpl as never });
  render(
    <MemoryRouter initialEntries={[path]}>
      <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
        <CognitoAuthProvider client={auth as unknown as CognitoAuthClient}><AwsRoutes api={client} publicApi={client} /></CognitoAuthProvider>
      </QueryClientProvider>
    </MemoryRouter>,
  );
  return { posts };
}
afterEach(() => { cleanup(); vi.clearAllMocks(); });
const MANAGER = ["caregivers.manage", "visits.manage", "visits.read", "organization.update"];
const rows = () => screen.getAllByRole("row").slice(1).map((r) => r.textContent ?? "");

describe("Care Team list: offices, counties, colour", () => {
  it("shows primary and additional offices, counties and a swatch beside the name; Unassigned for a caregiver with none", async () => {
    renderAt("/care-team", MANAGER);
    await screen.findByText(/Alpha Tester/, {}, { timeout: 15000 });
    await waitFor(() => expect(screen.getAllByTestId("office-names").length).toBe(1));
    const alpha = rows().find((t) => t.includes("Alpha"))!;
    expect(alpha).toContain("Temecula Office (primary), Moreno Valley Office");
    expect(alpha).toContain("Riverside, San Bernardino");
    expect(rows().find((t) => t.includes("Bravo"))).toContain("Unassigned");
    const swatches = screen.getAllByTestId("caregiver-swatch");
    expect(swatches.map((s) => s.getAttribute("data-color"))).toEqual(["yellow"]);   // Charlie (red) is Inactive and hidden under the default Current status
  });
  it("a caregiver with two offices is found by either office and appears once in All Offices; filters combine with status and search", async () => {
    renderAt("/care-team", MANAGER);
    await screen.findByText(/Alpha Tester/, {}, { timeout: 15000 });
    const office = await screen.findByLabelText("Office");
    expect(rows().filter((t) => t.includes("Alpha"))).toHaveLength(1);
    fireEvent.change(office, { target: { value: TEM } });
    expect(rows().filter((t) => t.includes("Alpha"))).toHaveLength(1);
    expect(rows().some((t) => t.includes("Bravo"))).toBe(false);
    fireEvent.change(office, { target: { value: MOV } });
    expect(rows().filter((t) => t.includes("Alpha"))).toHaveLength(1);              // secondary office matches too
    fireEvent.change(office, { target: { value: "none" } });
    expect(rows().map((t) => t.includes("Bravo"))).toEqual([true]);                  // Unassigned: only Bravo
    fireEvent.change(office, { target: { value: "" } });
    fireEvent.change(screen.getByLabelText("County"), { target: { value: "San Bernardino" } });
    expect(rows().map((t) => t.includes("Alpha"))).toEqual([true]);                  // matches any county covered
    fireEvent.change(screen.getByLabelText("County"), { target: { value: "Riverside" } });
    fireEvent.change(screen.getByLabelText("Status"), { target: { value: "all" } });
    expect(rows()).toHaveLength(2);                                                  // Alpha and Charlie, each once
    fireEvent.change(screen.getByLabelText("Search"), { target: { value: "Charlie" } });
    expect(rows()).toHaveLength(1);
  });
});

describe("Caregiver profile", () => {
  it("manages offices (primary change, add, remove) and service counties from the Overview rows; each editor opens only on Manage or Edit", async () => {
    const { posts } = renderAt(`/care-team/${CG1}`, MANAGER);
    const officesRow = await screen.findByTestId("row-offices", undefined, { timeout: 15000 });
    await waitFor(() => expect(officesRow).toHaveTextContent("Temecula Office"));
    expect(within(officesRow).queryByRole("list", { name: "Assigned Offices" })).not.toBeInTheDocument();   // saved value first, editor closed
    fireEvent.click(within(officesRow).getByRole("button", { name: "Change office" }));
    const list = await within(officesRow).findByRole("list", { name: "Assigned Offices" });
    expect(list).toHaveTextContent("Temecula Office");
    expect(within(list).getAllByText("Primary")).toHaveLength(1);
    fireEvent.click(within(list).getByRole("button", { name: "Make primary" }));
    await waitFor(() => expect(posts).toContainEqual({ path: `/v1/caregivers/${CG1}/offices`, body: { organizationId: ORG, primaryOfficeId: MOV, secondaryOfficeIds: [TEM], expectedOfficeIds: expect.any(Array) } }));
    expect(await within(officesRow).findByText("Changes saved.")).toBeInTheDocument();
    fireEvent.click(within(list).getByRole("button", { name: "Remove Moreno Valley Office" }));
    await waitFor(() => expect(posts).toContainEqual({ path: `/v1/caregivers/${CG1}/offices`, body: { organizationId: ORG, primaryOfficeId: TEM, secondaryOfficeIds: [], expectedOfficeIds: expect.any(Array) } }));
    expect(screen.queryByLabelText("Add an office")).not.toBeInTheDocument();   // both active offices are already assigned and the retired one cannot take new assignments
    const countiesRow = screen.getByTestId("row-counties");
    fireEvent.click(screen.getByRole("button", { name: "Edit profile" }));
    const counties = await within(countiesRow).findByRole("list", { name: "Service Counties" });
    fireEvent.click(within(counties).getByRole("button", { name: "Remove San Bernardino County" }));
    fireEvent.change(screen.getByLabelText("Search counties to add"), { target: { value: "Orange" } });
    expect(posts.filter((p) => p.path.endsWith("/service-counties"))).toEqual([]);   // nothing is sent before Save changes
    fireEvent.click(screen.getByRole("button", { name: "Save changes" }));
    await waitFor(() => expect(posts).toContainEqual({ path: `/v1/caregivers/${CG1}/service-counties`, body: { organizationId: ORG, counties: ["Riverside", "Orange"], expectedCounties: ["Riverside", "San Bernardino"] } }));
    expect(screen.queryByRole("radiogroup", { name: "Caregiver Color" })).not.toBeInTheDocument();   // the palette is no longer on the main profile
  });
  it("the optional Schedule color is one row under Assignments & availability; the colour saves red, yellow or blue and the swatch beside the name stays", async () => {
    const { posts } = renderAt(`/care-team/${CG1}?tab=assignments`, MANAGER);
    const row = await screen.findByTestId("row-schedule-color", undefined, { timeout: 15000 });
    fireEvent.click(within(row).getByRole("button", { name: "Edit schedule color" }));
    const group = await screen.findByRole("radiogroup", { name: "Caregiver Color" });
    for (const c of ["Red", "Yellow", "Blue"]) expect(within(group).getByRole("radio", { name: new RegExp(c) })).toBeInTheDocument();
    const save = screen.getByRole("button", { name: "Save changes: Caregiver Color" });
    expect(save).toBeDisabled();   // nothing chosen yet
    fireEvent.click(within(group).getByRole("radio", { name: /Blue/ }));
    expect(screen.getByText("Unsaved changes")).toBeInTheDocument();
    expect(posts.some((p) => p.path === `/v1/caregivers/${CG1}/color`)).toBe(false);   // choosing does not save
    fireEvent.click(save);
    await waitFor(() => expect(posts).toContainEqual({ path: `/v1/caregivers/${CG1}/color`, body: { organizationId: ORG, color: "blue" } }));
    expect(await screen.findByText("Changes saved.")).toBeInTheDocument();   // shown only after the server answered
    fireEvent.click(within(group).getByRole("radio", { name: "No color" }));
    fireEvent.click(screen.getByRole("button", { name: "Save changes: Caregiver Color" }));
    await waitFor(() => expect(posts).toContainEqual({ path: `/v1/caregivers/${CG1}/color`, body: { organizationId: ORG, color: null } }));
    expect(screen.getAllByTestId("caregiver-swatch").length).toBeGreaterThan(0);   // the saved colour shows beside the name in the heading
  });
  it("a user who may only view (visits.manage) sees the assigned offices and counties but no editing controls", async () => {
    renderAt(`/care-team/${CG1}`, ["visits.manage", "visits.read"]);
    const row = await screen.findByTestId("row-offices", undefined, { timeout: 15000 });
    await waitFor(() => expect(row).toHaveTextContent("Temecula Office"));
    expect(within(row).queryByRole("button")).not.toBeInTheDocument();
    expect(screen.queryByRole("radiogroup", { name: "Caregiver Color" })).not.toBeInTheDocument();
    expect(screen.queryByLabelText("Add a county")).not.toBeInTheDocument();
  });
});

describe("travel preference (mockup C1)", () => {
  const profile = async (travel?: { radiusMiles: number | null; coverage: string | null; agencyDefaultRadiusMiles: number }, caregiver = CG1, perms = MANAGER) => {
    const r = renderAt(`/care-team/${caregiver}`, perms, travel);
    const row = await screen.findByTestId("row-travel-radius", undefined, { timeout: 15000 });
    return { ...r, row };
  };
  it("shows the agency starting value when the caregiver has none of their own, and says so", async () => {
    const { row } = await profile({ radiusMiles: null, coverage: null, agencyDefaultRadiusMiles: 40 });
    await waitFor(() => expect(row).toHaveTextContent("40 miles Agency starting value"));
    expect(screen.getByTestId("row-travel-coverage")).toHaveTextContent("Within approved areas");
  });
  it("shows the caregiver's own values, and warns when counties only has no county chosen", async () => {
    const { row } = await profile({ radiusMiles: 25, coverage: "preferred_counties", agencyDefaultRadiusMiles: 40 }, CG2);
    await waitFor(() => expect(row).toHaveTextContent("25 miles"));
    expect(row).not.toHaveTextContent("Agency starting value");
    const coverage = screen.getByTestId("row-travel-coverage");
    await waitFor(() => expect(coverage).toHaveTextContent("Preferred counties onlyNo county chosen yet"));
  });
  it("saves from Edit profile, refuses a radius out of range without sending it, and offers no editor to a viewer", async () => {
    const { posts, row } = await profile({ radiusMiles: null, coverage: null, agencyDefaultRadiusMiles: 40 });
    await waitFor(() => expect(row).toHaveTextContent("40 miles"));
    fireEvent.click(screen.getByRole("button", { name: "Edit profile" }));
    fireEvent.change(await screen.findByLabelText("Travel radius (miles)"), { target: { value: "500" } });
    fireEvent.click(screen.getByRole("button", { name: "Save changes" }));
    expect(screen.getByRole("alert")).toHaveTextContent("from 0 to 200 miles");
    expect(posts).toEqual([]);
    fireEvent.change(screen.getByLabelText("Travel radius (miles)"), { target: { value: "30" } });
    fireEvent.click(screen.getByRole("button", { name: "Save changes" }));
    await waitFor(() => expect(posts).toContainEqual({ path: `/v1/caregivers/${CG1}/travel-preference`, body: { organizationId: ORG, radiusMiles: 30, coverage: null, expectedRadiusMiles: null, expectedCoverage: null } }));
    cleanup();
    await profile({ radiusMiles: 30, coverage: null, agencyDefaultRadiusMiles: 40 }, CG1, ["visits.manage", "visits.read"]);
    expect(screen.queryByRole("button", { name: "Edit profile" })).not.toBeInTheDocument();
    expect(screen.queryByLabelText("Travel radius (miles)")).not.toBeInTheDocument();
  });
  it("says Not available yet where the release switch is off", async () => {
    const { row } = await profile();
    await waitFor(() => expect(row).toHaveTextContent("Not available yet"));
  });
});

describe("who changed an assignment, and when", () => {
  it("the caregiver profile lists each change newest first with who, when, the new value and the old one", async () => {
    renderAt(`/care-team/${CG1}`, MANAGER);
    const summary = await screen.findByText(/Office history \(2\)/, {}, { timeout: 15000 });
    fireEvent.click(summary);
    const list = await screen.findByRole("list", { name: "Office history" });
    const items = within(list).getAllByRole("listitem").map((li) => li.textContent ?? "");
    expect(items[0]).toContain("Olivia Owner"); expect(items[0]).toContain("Caregiver Color: Yellow (was: none)");
    expect(items[1]).toContain("Offices: Temecula Office (primary), Moreno Valley Office (was: Moreno Valley Office)");
  });
});

describe("assigning an office when creating a record", () => {
  it("Add caregiver: the chosen primary office is saved right after the record is created", async () => {
    const { posts } = renderAt("/care-team", [...MANAGER]);
    fireEvent.click(await screen.findByRole("button", { name: "Add caregiver" }, { timeout: 15000 }));
    fireEvent.change(await screen.findByLabelText("First name"), { target: { value: "New" } });
    fireEvent.change(screen.getByLabelText("Last name"), { target: { value: "Person" } });
    const select = await screen.findByLabelText("Primary office (optional)");
    expect(within(select).queryByRole("option", { name: "Old Office" })).not.toBeInTheDocument();   // a retired office cannot be chosen
    fireEvent.change(select, { target: { value: TEM } });
    fireEvent.submit(select.closest("form")!);
    await waitFor(() => expect(posts.map((p) => p.path)).toContain(`/v1/caregivers/${CG2}/offices`));
    expect(posts.find((p) => p.path === `/v1/caregivers/${CG2}/offices`)!.body).toEqual({ organizationId: ORG, primaryOfficeId: TEM, secondaryOfficeIds: [] });
    expect(posts.findIndex((p) => p.path === "/v1/caregivers")).toBeLessThan(posts.findIndex((p) => p.path === `/v1/caregivers/${CG2}/offices`));
  });
  it("Add client: the office control is offered to someone who can manage clients", async () => {
    renderAt("/clients", ["clients.manage", "clients.names.manage", "clients.names.read", "visits.read"]);
    fireEvent.click(await screen.findByRole("button", { name: "Add client" }, { timeout: 15000 }));
    expect(await screen.findByLabelText("Office (required)")).toBeInTheDocument();
  });
  it("Add client with several offices: refused without one, and the office goes with the create itself", async () => {
    const { posts } = renderAt("/clients", ["clients.manage", "clients.names.manage", "clients.names.read", "visits.read"]);
    fireEvent.click(await screen.findByRole("button", { name: "Add client" }, { timeout: 15000 }));
    const select = await screen.findByLabelText("Office (required)");
    fireEvent.change(screen.getByLabelText("First name"), { target: { value: "New" } });
    fireEvent.change(screen.getByLabelText("Last name"), { target: { value: "Person" } });
    fireEvent.submit(select.closest("form")!);
    expect(await screen.findByText("Choose the client's office.")).toBeInTheDocument();
    expect(posts.map((p) => p.path)).not.toContain("/v1/clients");
    fireEvent.change(select, { target: { value: TEM } });
    fireEvent.submit(select.closest("form")!);
    await waitFor(() => expect(posts.find((p) => p.path === "/v1/clients")?.body).toMatchObject({ officeId: TEM }));
  });
  it("is not offered to someone who cannot assign offices", async () => {
    renderAt("/care-team", ["visits.manage", "visits.read"]);
    await screen.findByText(/Alpha Tester/, {}, { timeout: 15000 });
    expect(screen.queryByRole("button", { name: "Add caregiver" })).not.toBeInTheDocument();
  });
});

describe("shared lists", () => {
  it("the palette has red, yellow and blue with a visible outline, and every key is one the database accepts", () => {
    const keys = CAREGIVER_COLORS.map((c) => c.key);
    expect(keys).toEqual(expect.arrayContaining(["red", "yellow", "blue"]));
    expect(new Set(keys).size).toBe(keys.length);
    for (const c of CAREGIVER_COLORS) expect(c.line).not.toBe(c.fill);
  });
  it("lists 58 distinct California counties", () => {
    expect(CA_COUNTIES).toHaveLength(58);
    expect(new Set(CA_COUNTIES).size).toBe(58);
    expect(CA_COUNTIES).toContain("Riverside");
  });
});
