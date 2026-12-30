// Setup > People (mockups S1 and S3), Staff Types and Roles and access (0086), against an in-memory fake of the AWS API. SYNTHETIC data only.
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { CognitoAuthProvider, type CognitoAuthClient } from "@carelik/auth";
import { MemoryRouter } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createAwsApiClient } from "@/lib/aws-api";
import { AwsRoutes } from "./aws-root";

const ORG = "aaaaaaaa-0000-4000-8000-000000000001";
const ME = "bbbbbbbb-0000-4000-8000-000000000001";
const MGR = "bbbbbbbb-0000-4000-8000-000000000002";
const PROFILE_NEW = "cccccccc-0000-4000-8000-000000000001";
const PROFILE_ACTIVE = "cccccccc-0000-4000-8000-000000000002";
const PROFILE_PENDING = "cccccccc-0000-4000-8000-000000000003";
const PROFILE_DISABLED = "cccccccc-0000-4000-8000-000000000004";
const T_MANAGER = "dddddddd-0000-4000-8000-000000000001";
const T_OFFICE = "dddddddd-0000-4000-8000-000000000002";
const T_OLD = "dddddddd-0000-4000-8000-000000000003";
type Role = "organization_owner" | "manager";
/** Set by a test to serve the Care Team list; otherwise that endpoint is absent. */
let careTeam: unknown[] | null = null;
type Call = { method: string; path: string; query: string; body: Record<string, unknown> | null };

function fakeApi(role: Role) {
  const calls: Call[] = [];
  const permissions = role === "organization_owner"
    ? ["staff.read", "staff.manage", "accounts.manage", "caregivers.manage", "visits.read", "visits.manage", "organization.update", "clients.names.read"]
    : ["caregivers.manage", "visits.read", "visits.manage", "clients.names.read"];
  const types = [
    { id: T_MANAGER, name: "Manager", isActive: true, sortOrder: 20, staffCount: "1" },
    { id: T_OFFICE, name: "Office Assistant", isActive: true, sortOrder: 60, staffCount: "1" },
    { id: T_OLD, name: "Intake Clerk", isActive: false, sortOrder: 100, staffCount: "0" },
  ];
  const staff = [
    { staffKey: `member:${ME}`, profileId: null, caregiverRecordId: null, userId: ME, displayName: "Synthetic Admin", staffTypeId: null, staffTypeName: null, contactEmail: null, phone: null, status: "active", systemRole: "organization_owner", accessStatus: "active", isSelf: true },
    { staffKey: `member:${MGR}`, profileId: null, caregiverRecordId: null, userId: MGR, displayName: "Synthetic Manager", staffTypeId: null, staffTypeName: null, contactEmail: null, phone: null, status: "active", systemRole: "manager", accessStatus: "active", isSelf: false },
    { staffKey: `profile:${PROFILE_NEW}`, profileId: PROFILE_NEW, caregiverRecordId: null, userId: null, displayName: "Nia NoAccess", staffTypeId: T_OFFICE, staffTypeName: "Office Assistant", contactEmail: "nia.contact@example.test", phone: "555 0101", status: "active", systemRole: null, accessStatus: "none", isSelf: false },
    { staffKey: `profile:${PROFILE_ACTIVE}`, profileId: PROFILE_ACTIVE, caregiverRecordId: null, userId: "bbbbbbbb-0000-4000-8000-000000000003", displayName: "Abe Active", staffTypeId: T_MANAGER, staffTypeName: "Manager", contactEmail: null, phone: null, status: "active", systemRole: "scheduler", accessStatus: "active", isSelf: false },
    { staffKey: `profile:${PROFILE_PENDING}`, profileId: PROFILE_PENDING, caregiverRecordId: null, userId: "bbbbbbbb-0000-4000-8000-000000000004", displayName: "Pia Pending", staffTypeId: T_OFFICE, staffTypeName: "Office Assistant", contactEmail: null, phone: null, status: "active", systemRole: "staff", accessStatus: "invitation_pending", isSelf: false },
    { staffKey: `profile:${PROFILE_DISABLED}`, profileId: PROFILE_DISABLED, caregiverRecordId: null, userId: "bbbbbbbb-0000-4000-8000-000000000005", displayName: "Dee Disabled", staffTypeId: T_OFFICE, staffTypeName: "Office Assistant", contactEmail: "dee.contact@example.test", phone: "555 0105", status: "active", systemRole: "staff", accessStatus: "disabled", isSelf: false },
    { staffKey: "caregiver:eeeeeeee-0000-4000-8000-000000000001", profileId: null, caregiverRecordId: "eeeeeeee-0000-4000-8000-000000000001", userId: null, displayName: "Cara Caregiver", staffTypeId: null, staffTypeName: "Caregiver", contactEmail: null, phone: null, status: "active", systemRole: null, accessStatus: "none", isSelf: false },
  ];
  const roles = [
    { role: "organization_owner", memberCount: "1", assignable: false, permissions: [{ key: "staff.manage", description: "Add and edit staff" }, { key: "accounts.manage", description: "Disable sign-ins" }] },
    { role: "manager", memberCount: "1", assignable: true, permissions: [{ key: "visits.manage", description: "Manage visits" }] },
    { role: "caregiver", memberCount: "3", assignable: false, permissions: [] },
  ];
  const json = (code: number, body: unknown) => new Response(JSON.stringify(body), { status: code, headers: { "content-type": "application/json" } });
  const fetchImpl = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(String(input));
    const body = (init?.body ? JSON.parse(String(init.body)) : null) as Record<string, unknown> | null;
    const method = init?.method ?? "GET";
    calls.push({ method, path: url.pathname, query: url.search, body });
    if (method === "POST" && body?.reason === "FAIL") return json(409, { error: { code: "conflict", message: "The Owner role is protected and cannot be changed here." } });
    switch (`${method} ${url.pathname}`) {
      case "GET /v1/me":
        return json(200, { memberships: [{ organizationId: ORG, organizationSlug: "org-a", organizationName: "Synthetic Care Co", organizationTimezone: "America/Los_Angeles", role, permissions }], profile: { displayName: "Synthetic Admin" } });
      case "GET /v1/branding":
        return json(200, { branding: { organizationId: ORG, displayName: "Synthetic Care Co", accentColor: null, logoSha256: null } });
      case "GET /v1/attention":
        return json(200, { summary: null });
      case "GET /v1/caregivers":
        return careTeam ? json(200, { caregivers: careTeam }) : json(404, { error: { code: "not_found", message: "No such endpoint." } });
      case "GET /v1/staff":
        return json(200, { staff });
      case "GET /v1/staff-types":
        return json(200, { staffTypes: types });
      case "GET /v1/role-permissions":
        return json(200, { roles });
      case "GET /v1/staff-audit":
        return json(200, { events: [{ occurredAt: "2026-10-20T10:00:00Z", action: "staff.created", actorName: "Synthetic Admin", reason: null }, { occurredAt: "2026-10-21T10:00:00Z", action: "staff.role_changed", actorName: "Synthetic Admin", reason: "New duties" }] });
      case "POST /v1/staff":
      case "POST /v1/staff-types":
        return json(201, { staff: { id: "new" }, staffType: { id: "new" } });
      case "POST /v1/staff-types/dddddddd-0000-4000-8000-000000000001/rename":
      case "POST /v1/staff-types/dddddddd-0000-4000-8000-000000000001/active":
        return json(200, { staffType: { id: T_MANAGER } });
      case `POST /v1/staff/${PROFILE_NEW}`:   // edit saved
        return json(200, {});
      case `POST /v1/staff/${PROFILE_NEW}/invitation`:
        return json(201, { invitation: { profileId: PROFILE_NEW } });
      case `POST /v1/staff/${PROFILE_PENDING}/invitation/resend`:
        return json(200, { invitation: { sendCount: 2 } });
      case `POST /v1/staff-roles/${MGR}`:
      case "POST /v1/staff-roles/bbbbbbbb-0000-4000-8000-000000000003":
        return json(200, { staff: { userId: MGR, role: "scheduler" } });
      case `POST /v1/staff-members/${MGR}/profile`:
        return json(201, { staff: { id: "p" } });
      default:
        return json(404, { error: { code: "not_found", message: "No such endpoint." } });
    }
  });
  return { calls, fetchImpl };
}

function renderAt(path: string, role: Role) {
  const api = fakeApi(role);
  const auth = {
    subscribe: vi.fn(() => () => {}),
    getSession: vi.fn(async () => ({ user: { id: "11111111-2222-4333-8444-555555555555", email: "person@example.test", emailVerified: true }, access_token: "t", expires_at: 4_000_000_000 })),
    getAccessToken: vi.fn(async () => "t"), signIn: vi.fn(), handleCallback: vi.fn(), startPasswordReset: vi.fn(), signOut: vi.fn(),
  };
  const client = createAwsApiClient({ baseUrl: "https://api.example.test", getAccessToken: () => auth.getAccessToken(), fetch: api.fetchImpl as never });
  render(
    <MemoryRouter initialEntries={[path]}>
      <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
        <CognitoAuthProvider client={auth as unknown as CognitoAuthClient}>
          <AwsRoutes api={client} publicApi={client} />
        </CognitoAuthProvider>
      </QueryClientProvider>
    </MemoryRouter>,
  );
  return api;
}

afterEach(() => { cleanup(); vi.clearAllMocks(); careTeam = null; });

const rowOf = async (name: string) => (await within(await screen.findByRole("table", { name: "People" })).findByText(name)).closest("tr")!;
/** Opens a person's actions (the name for staff; the next-step button for a caregiver, whose name opens the caregiver page) and returns them. */
const manage = async (name: string) => {
  const row = within(await rowOf(name));
  const already = screen.queryByRole("region", { name: `Manage ${name}` });
  if (already) return within(already);
  fireEvent.click(row.queryByRole("button", { name }) ?? row.getByRole("button", { name: new RegExp(`^(Manage|Invite|Resend link): ${name}$`) }));
  return within(await screen.findByRole("region", { name: `Manage ${name}` }));
};
const nameIn = (row: HTMLElement) => row.querySelector("th a, th button")?.textContent;
const lastPost = (api: ReturnType<typeof fakeApi>, path: string) => api.calls.filter((c) => c.method === "POST" && c.path === path).at(-1);

describe("Staff", () => {
  it("lists every person once with the S1 columns, role, sign-in and next step in plain words; contact details open with the person", async () => {
    renderAt("/staff", "organization_owner");
    const table = await screen.findByRole("table", { name: "People" });
    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent("People");
    expect(within(table).getAllByRole("columnheader").map((c) => c.textContent)).toEqual(["Name", "Role", "Offices", "Sign-in", "Work status", "Next step"]);
    expect(within(table).getAllByRole("rowheader")).toHaveLength(7);
    expect(await rowOf("Nia NoAccess")).toHaveTextContent("Office Assistant");
    expect(await rowOf("Nia NoAccess")).toHaveTextContent("Not invited");
    expect(await rowOf("Abe Active")).toHaveTextContent("Scheduler");
    expect(await rowOf("Pia Pending")).toHaveTextContent("Invited");
    expect(await rowOf("Dee Disabled")).toHaveTextContent("Off");
    expect(await rowOf("Synthetic Admin")).toHaveTextContent("Owner");
    expect(await rowOf("Synthetic Admin")).toHaveTextContent("All offices");
    expect(await rowOf("Synthetic Admin")).toHaveTextContent("you");
    const nia = await manage("Nia NoAccess");
    expect(nia.getByText(/nia\.contact@example\.test/)).toBeInTheDocument();   // the contact email, never the sign-in email
    expect(nia.getByText(/555 0101/)).toBeInTheDocument();
    // a caregiver is read from the Care Team: a link there, no second profile to edit
    expect(within(await rowOf("Cara Caregiver")).getByRole("link", { name: "Cara Caregiver" }).getAttribute("href")).toBe("/care-team/eeeeeeee-0000-4000-8000-000000000001");
    const cara = await manage("Cara Caregiver");
    expect(cara.queryByRole("button", { name: /^Edit/ })).toBeNull();
    expect(document.body.textContent).not.toMatch(/cognito|password/i);
  });

  it("never says Ready for a caregiver the scheduling rules hold, even when the work approval is in place", async () => {
    careTeam = [{ caregiverRecordId: "eeeeeeee-0000-4000-8000-000000000001", firstName: "Cara", lastName: "Caregiver", status: "active", workStatus: "approved", onHold: true }];
    renderAt("/staff", "organization_owner");
    await waitFor(async () => expect(await rowOf("Cara Caregiver")).toHaveTextContent("On hold"));
    expect(await rowOf("Cara Caregiver")).not.toHaveTextContent("Ready");
  });

  it("the filter chips carry counts and narrow the list", async () => {
    renderAt("/staff", "organization_owner");
    await screen.findByRole("table", { name: "People" });
    const chips = within(screen.getByRole("group", { name: "Show" })).getAllByRole("button");
    expect(chips.map((c) => c.textContent)).toEqual(["All 7", "Needs a step 3", "Office staff 6", "Caregivers 1", "Sign-in off 1"]);
    const names = () => within(screen.getByRole("table", { name: "People" })).getAllByRole("row").slice(1).map(nameIn);
    fireEvent.click(chips[1]!);
    expect(names()).toEqual(["Nia NoAccess", "Pia Pending", "Cara Caregiver"]);
    fireEvent.click(chips[3]!);
    expect(names()).toEqual(["Cara Caregiver"]);
    fireEvent.click(chips[4]!);
    expect(names()).toEqual(["Dee Disabled"]);
    expect(chips[4]).toHaveAttribute("aria-pressed", "true");
  });

  it("phone: a Sort by control sorts the same list by the same columns as the headings, and reverses it", async () => {
    renderAt("/staff", "organization_owner");
    const table = await screen.findByRole("table", { name: "People" });
    const control = screen.getByTestId("mobile-sort");
    const select = within(control).getByRole("combobox", { name: "Sort by" });
    expect(within(select).getAllByRole("option").map((o) => o.textContent)).toEqual(["Choose a column", "Name", "Staff type", "Role", "Sign-in status", "Staff record", "Contact email", "Phone"]);
    fireEvent.change(select, { target: { value: "name" } });
    expect(within(table).getAllByRole("rowheader")).toHaveLength(7);
    expect(within(table).getByRole("columnheader", { name: /Name/ })).toHaveAttribute("aria-sort", "ascending");
    expect(await rowOf("Abe Active")).toBe(within(table).getAllByRole("row")[1]);
    fireEvent.click(within(control).getByRole("button", { name: /Tap to reverse/ }));
    expect(within(table).getByRole("columnheader", { name: /Name/ })).toHaveAttribute("aria-sort", "descending");
    expect(within(table).getAllByRole("row")[1]).toHaveTextContent("Synthetic Manager");
  });

  it("an administrator adds staff with a contact email that is separate from the sign-in email", async () => {
    const api = renderAt("/staff", "organization_owner");
    fireEvent.click(await screen.findByRole("button", { name: "Add person" }));
    expect(screen.getByRole("link", { name: "Add caregiver" }).getAttribute("href")).toBe("/care-team?add=1");
    fireEvent.click(screen.getByRole("button", { name: "Add office staff" }));
    const form = await screen.findByRole("form", { name: "Add office staff" });
    expect(within(form).getAllByRole("option").map((o) => o.textContent)).toEqual(["Manager", "Office Assistant"]);   // inactive types cannot be chosen for someone new
    fireEvent.change(within(form).getByLabelText("Name"), { target: { value: "  Quinn Newhire " } });
    fireEvent.change(within(form).getByLabelText("Staff type"), { target: { value: T_OFFICE } });
    fireEvent.change(within(form).getByLabelText("Contact email"), { target: { value: "quinn.contact@example.test" } });
    fireEvent.change(within(form).getByLabelText("Phone"), { target: { value: "555 0102" } });
    fireEvent.click(within(form).getByRole("button", { name: "Add office staff" }));
    await waitFor(() => expect(screen.getAllByRole("status").map((e) => e.textContent)).toContain("Staff added."));
    expect(lastPost(api, "/v1/staff")?.body).toEqual({ organizationId: ORG, displayName: "Quinn Newhire", staffTypeId: T_OFFICE, contactEmail: "quinn.contact@example.test", phone: "555 0102" });
  });

  it("setting a person who has a sign-in inactive warns that it also ends their access (0087); a person without a sign-in gets no such warning", async () => {
    renderAt("/staff", "organization_owner");
    fireEvent.click((await manage("Abe Active")).getByRole("button", { name: "Edit: Abe Active" }));
    let edit = await screen.findByRole("form", { name: "Edit staff" });
    expect(within(edit).queryByText(/also stops their access/)).toBeNull();
    fireEvent.change(within(edit).getByLabelText("Status"), { target: { value: "inactive" } });
    expect(within(edit).getByText(/also stops their access to this organization.*Accounts > Enable/)).toBeInTheDocument();
    fireEvent.click(within(edit).getByRole("button", { name: "Cancel" }));
    fireEvent.click(within(await screen.findByRole("alertdialog")).getByRole("button", { name: "Discard changes" }));   // the changed status is not dropped silently
    fireEvent.click((await manage("Nia NoAccess")).getByRole("button", { name: "Edit: Nia NoAccess" }));
    edit = await screen.findByRole("form", { name: "Edit staff" });
    fireEvent.change(within(edit).getByLabelText("Status"), { target: { value: "inactive" } });
    expect(within(edit).queryByText(/also stops their access/)).toBeNull();
  });

  it("edit keeps an inactive current type selectable and posts the change; invite offers only the supported roles", async () => {
    const api = renderAt("/staff", "organization_owner");
    fireEvent.click((await manage("Nia NoAccess")).getByRole("button", { name: "Edit: Nia NoAccess" }));
    const edit = await screen.findByRole("form", { name: "Edit staff" });
    expect(within(edit).getByLabelText("Contact email")).toHaveValue("nia.contact@example.test");
    fireEvent.change(within(edit).getByLabelText("Status"), { target: { value: "inactive" } });
    fireEvent.click(within(edit).getByRole("button", { name: "Save changes" }));
    await waitFor(() => expect(lastPost(api, `/v1/staff/${PROFILE_NEW}`)?.body).toMatchObject({ status: "inactive", displayName: "Nia NoAccess" }));
    await waitFor(() => expect(screen.queryByTestId("drawer")?.textContent ?? "closed").toBe("closed"));   // the panel closes once the save is confirmed

    fireEvent.click(within(await rowOf("Nia NoAccess")).getByRole("button", { name: "Invite: Nia NoAccess" }));
    const invite = await screen.findByRole("form", { name: "Invite to sign in" });
    expect(within(within(invite).getByLabelText("Role")).getAllByRole("option").map((o) => o.textContent)).toEqual(["Administrator", "Manager", "Scheduler", "Coordinator", "Staff", "Read-only"]);   // never Owner or Caregiver
    fireEvent.change(within(invite).getByLabelText("Sign-in email"), { target: { value: "nia.signin@example.test" } });
    fireEvent.change(within(invite).getByLabelText("Role"), { target: { value: "scheduler" } });
    fireEvent.click(within(invite).getByRole("button", { name: "Send invitation" }));
    await waitFor(() => expect(screen.getAllByRole("status").some((e) => /Invitation recorded\. If this email already has an Ogevia sign-in, the person is asked to accept/.test(e.textContent ?? ""))).toBe(true));
    expect(lastPost(api, `/v1/staff/${PROFILE_NEW}/invitation`)?.body).toEqual({ organizationId: ORG, email: "nia.signin@example.test", role: "scheduler" });
  });

  it("a person who has not signed in yet can be sent the invitation again", async () => {
    const api = renderAt("/staff", "organization_owner");
    fireEvent.click(within(await rowOf("Pia Pending")).getByRole("button", { name: "Resend link: Pia Pending" }));
    fireEvent.click(await screen.findByRole("button", { name: "Resend invitation" }));
    expect(await screen.findByRole("status")).toHaveTextContent("Invitation sent again.");
    expect(lastPost(api, `/v1/staff/${PROFILE_PENDING}/invitation/resend`)?.body).toEqual({ organizationId: ORG });
  });

  it("the person panel follows the shared save pattern: one Save, off until something changes, Unsaved changes, and a warning before entries are dropped", async () => {
    const api = renderAt("/staff", "organization_owner");
    const panel = await manage("Synthetic Manager");
    const save = panel.getByRole("button", { name: "Save changes" });
    expect(save).toBeDisabled();
    expect(panel.queryByText("Unsaved changes")).not.toBeInTheDocument();
    expect(panel.queryByLabelText("Reason for the role change")).toBeNull();   // asked for only when the role changes
    fireEvent.change(panel.getByLabelText("Role"), { target: { value: "scheduler" } });
    expect(panel.getByText("Unsaved changes")).toBeInTheDocument();
    expect(save).toBeEnabled();
    fireEvent.change(panel.getByLabelText("Reason for the role change"), { target: { value: "Covering the front desk" } });
    fireEvent.click(panel.getByRole("button", { name: "Cancel" }));
    const warn = await screen.findByRole("alertdialog");
    fireEvent.click(within(warn).getByRole("button", { name: "Keep editing" }));
    expect(panel.getByLabelText("Role")).toHaveValue("scheduler");
    expect(panel.getByLabelText("Reason for the role change")).toHaveValue("Covering the front desk");
    fireEvent.click(panel.getByRole("button", { name: "Cancel" }));
    fireEvent.click(within(await screen.findByRole("alertdialog")).getByRole("button", { name: "Discard changes" }));
    await waitFor(() => expect(screen.queryByRole("region", { name: "Manage Synthetic Manager" })).not.toBeInTheDocument());
    expect(lastPost(api, `/v1/staff-roles/${MGR}`)).toBeUndefined();
  });

  it("changing a role needs a different role and a reason; yourself and the Owner cannot be changed; a refusal from the server is shown", async () => {
    const api = renderAt("/staff", "organization_owner");
    const own = await manage("Synthetic Admin");
    expect(own.queryByRole("combobox", { name: "Role" })).toBeNull();   // yourself / the Owner role: shown, not changeable
    const panel = await manage("Synthetic Manager");
    const save = panel.getByRole("button", { name: "Save changes" });
    expect(save).toBeDisabled();   // same role
    fireEvent.change(panel.getByLabelText("Role"), { target: { value: "scheduler" } });
    fireEvent.click(save);   // no reason yet
    expect(await panel.findByRole("alert")).toHaveTextContent("Give the reason for the role change");
    expect(lastPost(api, `/v1/staff-roles/${MGR}`)).toBeUndefined();
    fireEvent.change(panel.getByLabelText("Reason for the role change"), { target: { value: "FAIL" } });
    fireEvent.click(save);
    await waitFor(() => expect(panel.getByRole("alert")).toHaveTextContent("The Owner role is protected"));
    expect(panel.getByLabelText("Role")).toHaveValue("scheduler");   // the entries are still there
    fireEvent.change(panel.getByLabelText("Reason for the role change"), { target: { value: "New duties" } });
    fireEvent.click(save);
    await waitFor(() => expect(screen.getAllByRole("status").map((e) => e.textContent)).toContain("Changes saved."));
    expect(lastPost(api, `/v1/staff-roles/${MGR}`)?.body).toEqual({ organizationId: ORG, role: "scheduler", reason: "New duties" });
  });

  // Owner on TEST, 2026-12-30: "no warning when i added data and moved on". The panel is modal (backdrop and Escape close it), so those ways are covered here;
  // the Add office staff form is in the page, so a click on a person in the list used to drop its entries silently.
  it.each([
    ["Escape", async () => { fireEvent.keyDown(document, { key: "Escape" }); }],
    ["a click outside the panel", async () => { fireEvent.click(screen.getByTestId("drawer").firstElementChild!); }],
  ])("asks before unsaved panel entries are dropped by %s", async (_way, leave) => {
    renderAt("/staff", "organization_owner");
    const panel = await manage("Synthetic Manager");
    fireEvent.change(panel.getByLabelText("Role"), { target: { value: "scheduler" } });
    await leave();
    fireEvent.click(within(await screen.findByRole("alertdialog")).getByRole("button", { name: "Keep editing" }));
    expect(panel.getByLabelText("Role")).toHaveValue("scheduler");
  });
  it.each([
    ["the person's name", /^Synthetic Manager$/],
    ["the row's next step", /^Manage: Synthetic Manager$/],
  ])("asks before a half-filled Add office staff form is dropped by clicking %s", async (_way, name) => {
    renderAt("/staff", "organization_owner");
    await rowOf("Synthetic Manager");
    fireEvent.click(screen.getByRole("button", { name: "Add person" }));
    fireEvent.click(screen.queryByRole("button", { name: "Add office staff" }) ?? screen.getByRole("button", { name: "Add person" }));
    const typed = await screen.findByLabelText(/^Name/);
    fireEvent.change(typed, { target: { value: "Synthetic Newperson" } });
    fireEvent.click(within(await rowOf("Synthetic Manager")).getByRole("button", { name }));
    fireEvent.click(within(await screen.findByRole("alertdialog")).getByRole("button", { name: "Keep editing" }));
    expect(screen.getByLabelText(/^Name/)).toHaveValue("Synthetic Newperson");
    expect(screen.queryByRole("region", { name: "Manage Synthetic Manager" })).not.toBeInTheDocument();
  });

  it("the job title is saved with the same Save; for an account without a profile it adds the profile", async () => {
    const api = renderAt("/staff", "organization_owner");
    const panel = await manage("Synthetic Manager");
    expect(panel.getByLabelText("Job title")).toHaveValue("");   // Not added yet
    fireEvent.change(panel.getByLabelText("Job title"), { target: { value: T_OFFICE } });
    fireEvent.click(panel.getByRole("button", { name: "Save changes" }));
    await waitFor(() => expect(lastPost(api, `/v1/staff-members/${MGR}/profile`)?.body).toEqual({ organizationId: ORG, staffTypeId: T_OFFICE }));
    expect(lastPost(api, `/v1/staff-roles/${MGR}`)).toBeUndefined();   // the role was not touched
    await waitFor(() => expect(screen.getAllByRole("status").map((e) => e.textContent)).toContain("Changes saved."));
  });

  it("when the role saves and the job title does not, the panel says which part is saved and keeps the title entry", async () => {
    const api = renderAt("/staff", "organization_owner");
    const panel = await manage("Abe Active");
    fireEvent.change(panel.getByLabelText("Role"), { target: { value: "manager" } });
    fireEvent.change(panel.getByLabelText("Reason for the role change"), { target: { value: "Promoted" } });
    fireEvent.change(panel.getByLabelText("Job title"), { target: { value: T_OFFICE } });
    fireEvent.click(panel.getByRole("button", { name: "Save changes" }));   // the fake server has no route for this profile's save
    await waitFor(() => expect(panel.getByRole("alert")).toHaveTextContent("The role is saved. The job title is not:"));
    expect(lastPost(api, "/v1/staff-roles/bbbbbbbb-0000-4000-8000-000000000003")?.body).toMatchObject({ role: "manager", reason: "Promoted" });
    expect(lastPost(api, `/v1/staff/${PROFILE_ACTIVE}`)?.body).toMatchObject({ displayName: "Abe Active", staffTypeId: T_OFFICE, status: "active" });
    expect(panel.getByLabelText("Job title")).toHaveValue(T_OFFICE);
    expect(screen.getAllByRole("status").map((e) => e.textContent)).not.toContain("Changes saved.");
  });

  it("disable access reuses the accounts rule: a reason is required", async () => {
    renderAt("/staff", "organization_owner");
    fireEvent.click((await manage("Abe Active")).getByRole("button", { name: "Disable access: Abe Active" }));
    const form = await screen.findByRole("form", { name: "Disable access" });
    expect(within(form).getByRole("button", { name: "Disable access" })).toBeDisabled();
    fireEvent.change(within(form).getByLabelText("Reason"), { target: { value: "ok" } });
    expect(within(form).getByRole("button", { name: "Disable access" })).toBeDisabled();   // fewer than 3 characters
  });

  it("history shows what was done, by whom and why", async () => {
    renderAt("/staff", "organization_owner");
    fireEvent.click((await manage("Abe Active")).getByRole("button", { name: "History: Abe Active" }));
    const history = await screen.findByRole("region", { name: "History of Abe Active" });
    expect(await within(history).findByText("Role changed")).toBeInTheDocument();
    expect(history).toHaveTextContent("by Synthetic Admin");
    expect(history).toHaveTextContent("New duties");
  });

  it("someone without staff.read sees a refusal, and the menu shows no People item", async () => {
    const api = renderAt("/staff", "manager");
    expect(await screen.findByText("Only an administrator can manage staff.")).toBeInTheDocument();
    expect(api.calls.some((c) => c.path === "/v1/staff")).toBe(false);   // nothing is even requested
    const nav = screen.getByRole("navigation", { name: "Main" });
    expect(within(nav).getByRole("link", { name: "Caregivers" })).toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "People" })).toBeNull();   // not a menu line and not a tab
  });

  it("the owner's Setup tabs have the mockup's labels in order; Roles and access, Staff Types and Accounts belong to People", async () => {
    renderAt("/staff", "organization_owner");
    const nav = await screen.findByRole("navigation", { name: "Main" });
    expect(within(nav).getByRole("link", { name: "Setup" })).toHaveAttribute("aria-current", "page");
    const setup = screen.getByRole("navigation", { name: "Setup pages" });
    expect(within(setup).getAllByRole("link").map((a) => a.textContent).slice(0, 2)).toEqual(["People", "Agency and offices"]);
    expect(within(setup).getByRole("link", { name: "People" })).toHaveAttribute("aria-current", "page");
    expect(within(setup).getByRole("link", { name: "Agency and offices" }).getAttribute("href")).toBe("/settings/offices");
    for (const gone of ["Staff", "Staff Types", "Roles & Permissions", "Agency Settings", "Accounts"]) { expect(within(nav).queryByRole("link", { name: gone })).toBeNull(); expect(within(setup).queryByRole("link", { name: gone })).toBeNull(); }
    const tabs = screen.getByRole("navigation", { name: "People pages" });
    expect(within(tabs).getByRole("link", { name: "Roles and access" }).getAttribute("href")).toBe("/settings/roles");
    await screen.findByRole("table", { name: "People" });
    expect(screen.getByRole("link", { name: "Staff types" }).getAttribute("href")).toBe("/settings/staff-types");
    expect(screen.getByRole("link", { name: "Sign-in accounts" }).getAttribute("href")).toBe("/accounts");
    cleanup();
    renderAt("/settings/roles", "organization_owner");
    const settingsNav = await screen.findByRole("navigation", { name: "Main" });
    expect(within(settingsNav).getByRole("link", { name: "Setup" })).toHaveAttribute("aria-current", "page");
    expect(within(screen.getByRole("navigation", { name: "Setup pages" })).getByRole("link", { name: "People" })).toHaveAttribute("aria-current", "page");
  });

  it("search and the Staff Type, Role and Status filters narrow the list; Clear Filters brings everyone back", async () => {
    renderAt("/staff", "organization_owner");
    await screen.findByRole("table", { name: "People" });
    const names = () => within(screen.getByRole("table", { name: "People" })).getAllByRole("row").slice(1).map(nameIn);
    const clear = () => fireEvent.click(screen.getByRole("button", { name: "Clear Filters" }));
    expect(names()).toHaveLength(7);
    fireEvent.change(screen.getByLabelText("Search"), { target: { value: "nia.contact" } });   // the contact email is searchable
    expect(names()).toEqual(["Nia NoAccess"]);
    clear();
    expect(names()).toHaveLength(7);
    fireEvent.change(screen.getByLabelText("Staff type"), { target: { value: T_OFFICE } });
    expect(names()).toEqual(["Nia NoAccess", "Pia Pending", "Dee Disabled"]);
    fireEvent.change(screen.getByLabelText("Sign-in status"), { target: { value: "Invited" } });
    expect(names()).toEqual(["Pia Pending"]);
    clear();
    fireEvent.change(screen.getByLabelText("Role"), { target: { value: "manager" } });
    expect(names()).toEqual(["Synthetic Manager"]);
    fireEvent.change(screen.getByLabelText("Search"), { target: { value: "zzz" } });
    expect(await screen.findByText(/No staff match/)).toBeInTheDocument();
  });

  it("each person offers only the actions that are true for them: Invite, Resend link, Turn on; never both Disable and Enable", async () => {
    renderAt("/staff", "organization_owner");
    const step = async (who: string) => within(await rowOf(who)).getAllByRole("button").at(-1)!.textContent;
    expect(await step("Nia NoAccess")).toBe("Invite");
    expect(await step("Pia Pending")).toBe("Resend link");
    expect(await step("Dee Disabled")).toBe("Turn on");
    expect(await step("Abe Active")).toBe("Manage");
    const has = async (who: string, name: RegExp) => (await manage(who)).queryByRole("button", { name }) !== null;
    expect(await has("Nia NoAccess", /^Disable|^Enable/)).toBe(false);      // no account yet
    expect(await has("Abe Active", /^Disable access/)).toBe(true);
    expect(await has("Abe Active", /^Enable access/)).toBe(false);
    expect(await has("Dee Disabled", /^Enable access/)).toBe(true);
    expect(await has("Dee Disabled", /^Disable access/)).toBe(false);
    expect(await has("Synthetic Admin", /Disable|Enable|Invite/)).toBe(false);   // yourself
  });
});

describe("Staff Types", () => {
  it("lists the types with how many people use each, marks inactive ones, and lets an administrator add, rename and deactivate", async () => {
    const api = renderAt("/settings/staff-types", "organization_owner");
    const list = await screen.findByRole("list", { name: "Staff types" });
    expect(await within(list).findAllByRole("listitem")).toHaveLength(3);
    expect(within(list).getByText("Intake Clerk").closest("li")).toHaveTextContent("Inactive");
    fireEvent.change(screen.getByLabelText("New staff type"), { target: { value: " Billing Lead " } });
    fireEvent.click(screen.getByRole("button", { name: "Add" }));
    expect(await screen.findByRole("status")).toHaveTextContent("Staff type added.");
    expect(lastPost(api, "/v1/staff-types")?.body).toEqual({ organizationId: ORG, name: "Billing Lead" });
    fireEvent.click(screen.getByRole("button", { name: "Rename Manager" }));
    fireEvent.change(await screen.findByLabelText("Staff type name"), { target: { value: "Team Manager" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(lastPost(api, `/v1/staff-types/${T_MANAGER}/rename`)?.body).toEqual({ organizationId: ORG, name: "Team Manager" }));
    fireEvent.click(await screen.findByRole("button", { name: "Deactivate Manager" }));
    await waitFor(() => expect(lastPost(api, `/v1/staff-types/${T_MANAGER}/active`)?.body).toEqual({ organizationId: ORG, active: false }));
  });

  it("states that a type grants nothing, and is refused to someone without staff.read", async () => {
    renderAt("/settings/staff-types", "organization_owner");
    fireEvent.click(await screen.findByRole("button", { name: "Help for this page" }));
    await waitFor(() => expect(screen.getByTestId("page-help-panel")).toHaveTextContent(/never gives access/));
    cleanup();
    renderAt("/settings/staff-types", "manager");
    expect(await screen.findByText("Only an administrator can manage staff.")).toBeInTheDocument();
  });
});

describe("Roles and access", () => {
  it("summarises each role (only the Owner can override) and reveals the read-only permission grid on request: no permission keys", async () => {
    renderAt("/settings/roles", "organization_owner");
    const roles = await screen.findByRole("table", { name: "Roles" });
    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent("People");
    expect(within(roles).getAllByRole("columnheader").map((c) => c.textContent)).toEqual(["Role", "Can do", "Sees", "Can override a block", "People"]);
    const row = (name: string) => within(roles).getByText(name, { selector: "th" }).closest("tr")!;
    const cells = (name: string) => within(row(name)).getAllByRole("cell").map((c) => c.textContent);
    expect(cells("Owner")).toEqual(["Everything, including settings, sign-ins and billing rates", "Every office", "Yes", "1"]);
    expect(cells("Manager")).toEqual(["Clients, caregivers, scheduling, visits and billing approval", "Every office", "No", "1"]);
    expect(cells("Caregiver")).toEqual(["No permissions granted", "—", "No", "3"]);   // from the data: a role with no permissions says so
    expect(screen.queryByRole("table", { name: "Permissions by role" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "See every permission" }));
    const matrix = screen.getByRole("table", { name: "Permissions by role" });
    expect(within(matrix.querySelector("thead")!).getAllByRole("columnheader").map((c) => c.textContent)).toEqual(["Permission", "Owner", "Manager", "Caregiver"]);
    const perm = (text: string) => within(matrix).getByText(text).closest("tr")!;
    expect(within(perm("Add and edit staff")).getAllByRole("cell").map((c) => c.textContent)).toEqual(["✓Granted", "–Not granted", "–Not granted"]);
    expect(within(perm("Manage visits")).getAllByRole("cell").map((c) => c.textContent)).toEqual(["–Not granted", "✓Granted", "–Not granted"]);
    expect(document.body.textContent).not.toMatch(/staff\.manage|accounts\.manage|visits\.manage/);   // no permission keys
    expect(screen.queryAllByRole("button", { name: /save|change|edit|delete/i })).toHaveLength(0);   // read only
  });
});
