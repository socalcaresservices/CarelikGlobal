// Assignments (0024) on the client and caregiver pages, against an in-memory
// fake of the AWS API through the real API client and routes. SYNTHETIC data only.
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, within } from "@testing-library/react";
import { CognitoAuthProvider, type CognitoAuthClient } from "@carelik/auth";
import { MemoryRouter } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createAwsApiClient } from "@/lib/aws-api";
import { AwsRoutes } from "./aws-root";

// The assignment forms compare entered days with today's date, and the fixtures below use fixed days (a future last day of 2027-06-30, a past last day of 2026-10-05).
// Pin only the clock's Date to mid-December 2026 (noon in Los Angeles), so the suite does not change with the calendar.
vi.useFakeTimers({ toFake: ["Date"] });
vi.setSystemTime(new Date("2026-12-15T20:00:00Z"));


const ORG = "aaaaaaaa-0000-4000-8000-000000000001";
const CLIENT = "cccccccc-0000-4000-8000-000000000001";
const CG = "abababab-0000-4000-8000-000000000001";
const CG_NO_LOGIN = "abababab-0000-4000-8000-000000000002";
const SVC = "dddddddd-0000-4000-8000-000000000001";
const ASG = "efefefef-0000-4000-8000-000000000001";
type Call = { method: string; path: string; body: Record<string, unknown> | null };

function fakeApi(opts: { covered: boolean; endsOn?: string | null }) {
  const calls: Call[] = [];
  const permissions = ["assignments.manage", "authorizations.read", "caregivers.manage", "clients.manage", "clients.names.manage", "clients.names.read", "visits.manage", "visits.read"];
  const assignment = { assignmentId: ASG, caregiverRecordId: CG, caregiverCode: "CG-1", caregiverName: "Synthetic Caregiver One", clientId: CLIENT, clientCode: "CL-1", clientName: "Synthetic Client Alpha",
    serviceId: SVC, serviceCode: "PCS", serviceName: "Personal care", effectiveStart: "2026-10-01", effectiveEnd: opts.endsOn ?? null, state: "current", hasAuthorization: true };
  const json = (code: number, body: unknown) => new Response(JSON.stringify(body), { status: code, headers: { "content-type": "application/json" } });
  const fetchImpl = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(String(input));
    const body = (init?.body ? JSON.parse(String(init.body)) : null) as Record<string, unknown> | null;
    calls.push({ method: init?.method ?? "GET", path: url.pathname + url.search, body });
    switch (`${init?.method ?? "GET"} ${url.pathname}`) {
      case "GET /v1/me":
        return json(200, { memberships: [{ organizationId: ORG, organizationSlug: "org-a", organizationName: "Synthetic Care Co", organizationTimezone: "America/Los_Angeles", role: "manager", permissions }], profile: { displayName: "Synthetic Manager" } });
      case "GET /v1/branding":
        return json(200, { branding: { organizationId: ORG, displayName: "Synthetic Care Co", accentColor: null, logoSha256: null } });
      case "GET /v1/attention":
        return json(200, { summary: null });
      case "GET /v1/clients":
        return json(200, { clients: [{ clientId: CLIENT, clientCode: "CL-1", caregiverDisplayCode: null, status: "active", legalFirstName: "Synthetic", legalLastName: "Client Alpha", city: null, clientTypeId: null, clientTypeName: null, currentAuthorizations: 1, openVisits: 0 }] });
      case `GET /v1/caregivers/${CG}/onboarding`:
      case `GET /v1/caregivers/${CG_NO_LOGIN}/onboarding`:
        return json(200, { onboarding: { caregiverRecordId: CG, status: "active", onboardingRequired: false, done: 0, total: 0, complete: true, items: [] } });
      case "GET /v1/caregivers":
        return json(200, { caregivers: [
          { caregiverRecordId: CG, caregiverCode: "CG-1", firstName: "Synthetic", lastName: "Caregiver One", preferredName: null, status: "active", hasSignIn: true, signInStatus: "active", activeAssignments: 1, openVisits: 0 },
          { caregiverRecordId: CG_NO_LOGIN, caregiverCode: "CG-2", firstName: "Synthetic", lastName: "Caregiver Two", preferredName: null, status: "ready", hasSignIn: false, signInStatus: null, activeAssignments: 0, openVisits: 0 },
        ] });
      case "GET /v1/services":
        return json(200, { services: [{ serviceId: SVC, code: "PCS", name: "Personal care", isActive: true }] });
      case "GET /v1/client-types":
        return json(200, { clientTypes: [] });
      case `GET /v1/clients/${CLIENT}/authorizations`:
        return json(200, { authorizations: [] });
      case "GET /v1/reports/monthly-service-summary":
        return json(200, { services: [] });
      case "GET /v1/assignments":
        return json(200, { assignments: [assignment] });
      case "POST /v1/assignments":
        return json(201, { assignment: { assignmentId: "new", hasAuthorization: opts.covered, grantsAccess: body?.caregiverRecordId !== CG_NO_LOGIN } });
      case `POST /v1/assignments/${ASG}/end`:
        return json(200, { outcome: "ended" });
      case `GET /v1/caregivers/${CG}/readiness`:
      case `GET /v1/caregivers/${CG_NO_LOGIN}/readiness`:
        // 0086: the profile also shows the readiness checklist; this test is about assignments
        return json(200, { readiness: { caregiverRecordId: CG, caregiverCode: "CG-1", status: "active", approved: true, approvedAt: "2026-10-01T18:00:00Z", approvedByName: "Olivia Owner", approvalSource: "approval", met: 5, total: 5, waitingOn: [], canApprove: false, hireDate: "2026-09-01", graceDays: 30, cprTbDueDate: "2026-10-01", enforcementActive: false, items: [] } });
      case "GET /v1/action-issues":
        return json(200, { asOf: new Date().toISOString(), matching: 0, limit: 50, offset: 0, counts: { total: 0, critical: 0, urgent: 0, routine: 0, actionNeeded: 0, byQueue: {} }, issues: [] });
      case `GET /v1/clients/${CLIENT}/issue-history`:
        return json(200, { history: { resolved: [] } });
      case `GET /v1/clients/${CLIENT}/readiness`:
        return json(200, { readiness: { clientId: CLIENT, status: "active", stage: "active", stageNote: null, canSchedule: true, ready: true, services: [] } });
      case `GET /v1/clients/${CLIENT}/documents`:
        return json(200, { documents: [] });
      case "GET /v1/shifts":
        return json(200, { shifts: [] });
      default:
        return json(404, { error: { code: "not_found", message: "No such endpoint." } });
    }
  });
  return { calls, fetchImpl };
}

function renderAt(path: string, opts: { covered: boolean; endsOn?: string | null } = { covered: true }) {
  const api = fakeApi(opts);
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

afterEach(() => vi.clearAllMocks());

describe("assignments", () => {
  it("client page: lists the assigned caregiver; caregivers without a sign-in can be planned (0025); an uncovered assignment is flagged", async () => {
    const api = renderAt(`/clients/${CLIENT}`, { covered: false });
    fireEvent.click(await screen.findByRole("button", { name: "Assignment details" })); // the compact summary opens the assignment tools (B2-D9)
    const card = (await screen.findByRole("heading", { name: "Caregivers assigned" })).closest("div")!.parentElement!;
    expect(await within(card).findByText(/Synthetic Caregiver One/)).toBeInTheDocument();
    fireEvent.click(within(card).getByRole("button", { name: "Assign" }));
    await screen.findByRole("option", { name: /Synthetic Caregiver Two.*planned: no sign-in yet/ });
    expect((screen.getByRole("option", { name: /Synthetic Caregiver Two/ }) as HTMLOptionElement).disabled).toBe(false);
    expect(screen.getAllByRole("button", { name: "Assign" }).at(-1)!).toBeDisabled();   // nothing chosen yet
    fireEvent.change(screen.getByLabelText("Last day (optional)"), { target: { value: "2027-06-30" } });
    expect(screen.getByText("Unsaved changes")).toBeInTheDocument();
    fireEvent.click(screen.getAllByRole("button", { name: "Assign" }).at(-1)!);
    expect(await screen.findByRole("alert")).toHaveTextContent("Choose the caregiver");
    fireEvent.change(screen.getByLabelText("Last day (optional)"), { target: { value: "" } });
    fireEvent.change(screen.getByLabelText("Caregiver"), { target: { value: CG } });
    await screen.findByRole("option", { name: "Personal care (PCS)" });
    fireEvent.change(screen.getByLabelText("Service"), { target: { value: SVC } });
    fireEvent.click(screen.getAllByRole("button", { name: "Assign" }).at(-1)!);
    expect(await screen.findByText(/no current authorization covers it/i)).toBeInTheDocument();
    const post = api.calls.find((c) => c.method === "POST" && c.path === "/v1/assignments")!;
    expect(post.body).toMatchObject({ organizationId: ORG, caregiverRecordId: CG, clientId: CLIENT, serviceId: SVC, effectiveEnd: null });
    expect(post.body!.effectiveStart).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  });

  it("planning for a caregiver without a sign-in says plainly that no access is given yet", async () => {
    renderAt(`/clients/${CLIENT}`, { covered: true });
    fireEvent.click(await screen.findByRole("button", { name: "Assignment details" })); // the compact summary opens the assignment tools (B2-D9)
    const card = (await screen.findByRole("heading", { name: "Caregivers assigned" })).closest("div")!.parentElement!;
    fireEvent.click(within(card).getByRole("button", { name: "Assign" }));
    await screen.findByRole("option", { name: /Synthetic Caregiver Two/ });
    fireEvent.change(screen.getByLabelText("Caregiver", { exact: true }), { target: { value: CG_NO_LOGIN } });
    await screen.findByRole("option", { name: "Personal care (PCS)" });
    fireEvent.change(screen.getByLabelText("Service"), { target: { value: SVC } });
    fireEvent.click(screen.getAllByRole("button", { name: "Assign" }).at(-1)!);
    expect(await screen.findByText(/Planned\. Access starts once the caregiver has signed in/)).toBeInTheDocument();
  });

  it("caregiver page: Unassign is its own visible action, needs a reason and reports that access stopped", async () => {
    const api = renderAt(`/care-team/${CG}?tab=assignments`);
    expect(await screen.findByRole("heading", { name: "Current assignments" })).toBeInTheDocument();   // mockup C5 title
    expect(await screen.findByRole("link", { name: "Synthetic Client Alpha" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Reassign" })).toBeInTheDocument();                       // both actions show without opening anything
    fireEvent.click(screen.getByRole("button", { name: "Unassign" }));
    const save = () => screen.getAllByRole("button", { name: "Unassign" }).at(-1)!;                     // the form's own button
    expect(save()).toBeDisabled();   // nothing entered yet
    fireEvent.change(screen.getByLabelText("Reason for unassigning"), { target: { value: "ab" } });
    fireEvent.click(save());
    expect(await screen.findByRole("alert")).toHaveTextContent("Give a reason");   // two letters is not a reason
    fireEvent.change(screen.getByLabelText("Last day of work"), { target: { value: "2026-10-02" } });
    fireEvent.change(screen.getByLabelText("Reason for unassigning"), { target: { value: "Schedule change" } });
    fireEvent.click(save());
    expect(await screen.findByText("Changes saved. Unassigned. Access has stopped.")).toBeInTheDocument();
    expect(api.calls.find((c) => c.method === "POST" && c.path.endsWith("/end"))!.body).toMatchObject({ lastDay: "2026-10-02", reason: "Schedule change" });
  });

  it("caregiver page: Reassign moves the client to another caregiver in one step: the new one is assigned first, then this one is unassigned the day before", async () => {
    const api = renderAt(`/care-team/${CG}?tab=assignments`);
    expect(await screen.findByRole("link", { name: "Synthetic Client Alpha" })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Reassign" }));
    const form = screen.getByRole("form", { name: "Reassign client" });
    await within(form).findByRole("option", { name: /Synthetic Caregiver Two/ });
    expect(within(form).queryByRole("option", { name: /Synthetic Caregiver One/ })).not.toBeInTheDocument();   // not to the same caregiver
    fireEvent.change(within(form).getByLabelText("Caregiver who takes over"), { target: { value: CG_NO_LOGIN } });
    fireEvent.change(within(form).getByLabelText("First day for the new caregiver"), { target: { value: "2026-11-10" } });
    fireEvent.change(within(form).getByLabelText("Reason for reassigning"), { target: { value: "Client request" } });
    fireEvent.click(within(form).getByRole("button", { name: "Reassign" }));
    expect(await screen.findByText(/Changes saved\. Reassigned from 11\/10\/2026\./)).toBeInTheDocument();
    const posts = api.calls.filter((c) => c.method === "POST" && c.path.startsWith("/v1/assignments"));
    expect(posts.map((c) => c.path)).toEqual(["/v1/assignments", `/v1/assignments/${ASG}/end`]);
    expect(posts[0]!.body).toMatchObject({ caregiverRecordId: CG_NO_LOGIN, clientId: CLIENT, serviceId: SVC, effectiveStart: "2026-11-10", effectiveEnd: null });
    expect(posts[1]!.body).toMatchObject({ lastDay: "2026-11-09", reason: "Client request" });
  });

  it("an assignment whose last day has come is no longer under Current assignments: it is under ended assignments, marked Ends today", async () => {
    renderAt(`/care-team/${CG}?tab=assignments`, { covered: true, endsOn: "2026-10-05" });               // unassigned with a last day that is not in the future
    expect(await screen.findByRole("heading", { name: "Current assignments" })).toBeInTheDocument();
    const toggle = await screen.findByRole("button", { name: "Show ended assignments (1)" });
    expect(screen.queryByRole("link", { name: "Synthetic Client Alpha" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Unassign" })).not.toBeInTheDocument();
    fireEvent.click(toggle);
    expect(await screen.findByRole("link", { name: "Synthetic Client Alpha" })).toBeInTheDocument();
    expect(screen.getByText("Ends today")).toBeInTheDocument();
  });
});
