// Care Team and Services screens (0023) against an in-memory fake of the AWS
// API, through the real API client and routes. SYNTHETIC data only.
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { CognitoAuthProvider, type CognitoAuthClient } from "@carelik/auth";
import { MemoryRouter } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createAwsApiClient } from "@/lib/aws-api";
import { AwsRoutes } from "./aws-root";

const ORG = "aaaaaaaa-0000-4000-8000-000000000001";
const CG = "abababab-0000-4000-8000-000000000001";
const SVC = "dddddddd-0000-4000-8000-000000000001";
type Role = "caregiver" | "manager" | "organization_owner";
type Call = { method: string; path: string; body: Record<string, unknown> | null; headers: Record<string, string> };

function fakeApi(role: Role, extra: string[] = [], cpr: Record<string, unknown> | null = null) {
  const calls: Call[] = [];
  const permissions =
    role === "manager" ? ["authorizations.read", "caregivers.manage", "visits.manage", "visits.read"]
    : role === "organization_owner" ? ["authorizations.read", "caregivers.manage", "caregivers.compliance.manage", "readiness.read", "services.manage", "visits.manage", "visits.read", "organization.update"]
    : ["availability.manage_own", "documents.manage_own"];
  permissions.push(...extra);
  let status = "active";
  let invited: { email: string; at: string; count: number } | null = null;
  let contact: string | null = null;
  let approved = false;
  let extended: string | null = null;
  const canApproveNew = role !== "caregiver" && (globalThis as { __ready?: boolean }).__ready === true;
  const NEW = "abababab-0000-4000-8000-000000000009";
  const item = (requirement: string, label: string, kind: string, state: string, detail: string, extra: Record<string, unknown> = {}) =>
    ({ requirement, label, kind, state, detail, dueDate: null, metOn: null, actorName: null, blocksShifts: false, nextAction: "none", extra, ...extra });
  const readinessFor = (id: string) => {
    if (id === CG) {
      return { caregiverRecordId: CG, caregiverCode: "CG-1A2B3C4D", status: "active", approved: true, approvedAt: "2026-10-01T18:00:00Z", approvedByName: "Olivia Owner", approvalSource: "approval", met: 5, total: 5, waitingOn: [], canApprove: false,
        hireDate: "2026-09-01", graceDays: 30, cprTbDueDate: "2026-10-01", enforcementActive: false,
        items: [item("background", "Background check", "hard", "met", "Verified", { metOn: "2026-10-30", actorName: "ogeviamanager", nextAction: "view" }), item("training", "Required training", "hard", "met", "Done", { metOn: "2026-10-18", nextAction: "reopen", extra: { requirementId: "r1" } }),
          item("signin", "App sign-in", "followup", "met", "Signed in"), item("cpr", "CPR certificate", "flexible", "met", "Verified"), item("tb", "TB clearance", "flexible", "met", "Verified")] };
    }
    const signinDetail = contact || invited ? (invited ? "Invited, has not signed in yet" : "Not invited yet") : "No email on file";
    const signinAction = contact || invited ? (invited ? "resend_link" : "send_link") : "add_contact";
    return { caregiverRecordId: NEW, caregiverCode: "CG-NEW00001", status: approved ? "approved" : "not_ready", approved, approvedAt: approved ? "2026-10-30T18:00:00Z" : null, approvedByName: approved ? "Mia Manager" : null, approvalSource: approved ? "approval" : null,
      met: approved ? 5 : (canApproveNew ? 2 : 1), total: 5, waitingOn: approved || canApproveNew ? [] : ["Required training"], canApprove: !approved && canApproveNew, hireDate: "2026-10-01", graceDays: 30, cprTbDueDate: "2026-10-31", enforcementActive: false,
      items: [item("background", "Background check", "hard", "met", "Verified", { metOn: "2026-10-30", actorName: "ogeviamanager", nextAction: "view" }), item("training", "Required training", "hard", approved || canApproveNew ? "met" : "unmet", approved || canApproveNew ? "Done" : "Not recorded", approved || canApproveNew ? { metOn: "2026-10-18", nextAction: "reopen" } : { nextAction: "record" }),
        { ...item("signin", "App sign-in", "followup", "unmet", signinDetail, { nextAction: signinAction, extra: { lastSentAt: invited?.at ?? null, sendCount: invited?.count ?? null } }) },
        { ...item("cpr", "CPR certificate", "flexible", "pending", "Not uploaded"), dueDate: extended ?? "2026-10-31", nextAction: "upload", ...cpr, ...(extra.includes("test:not-delegated") ? { extra: { canExtend: false } } : {}) }, { ...item("tb", "TB clearance", "flexible", "pending", "Not uploaded"), dueDate: "2026-10-31", nextAction: "upload" }] };
  };
  const json = (code: number, body: unknown) => new Response(JSON.stringify(body), { status: code, headers: { "content-type": "application/json" } });
  const fetchImpl = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(String(input));
    const body = (init?.body ? JSON.parse(String(init.body)) : null) as Record<string, unknown> | null;
    calls.push({ method: init?.method ?? "GET", path: url.pathname, body, headers: (init?.headers ?? {}) as Record<string, string> });
    switch (`${init?.method ?? "GET"} ${url.pathname}`) {
      case `GET /v1/caregivers/${NEW}/cpr-tb/receipts`:
        return json(200, { receipts: [{ requirement: "cpr", receivedAt: "2026-10-12T18:00:00Z", receivedByName: "Mia Manager" }] });
      case "GET /v1/me":
        return json(200, { memberships: [{ organizationId: ORG, organizationSlug: "org-a", organizationName: "Synthetic Care Co", organizationTimezone: "America/Los_Angeles", role, permissions }], profile: { displayName: "Synthetic Person" } });
      case "GET /v1/branding":
        return json(200, { branding: { organizationId: ORG, displayName: "Synthetic Care Co", accentColor: null, logoSha256: null } });
      case "GET /v1/attention":
        return json(200, { summary: null });
      case `GET /v1/caregivers/${CG}/onboarding`:
      case `GET /v1/caregivers/${NEW}/onboarding`:
        return json(200, { onboarding: { caregiverRecordId: CG, status: "active", onboardingRequired: false, done: 0, total: 0, complete: true, items: [] } });
      case "GET /v1/caregivers":
        return json(200, { caregivers: [
          { caregiverRecordId: NEW, caregiverCode: "CG-NEW00001", firstName: "Synthetic", lastName: "Newcomer", preferredName: null, status: approved ? "ready" : "onboarding", workStatus: approved ? "approved" : "not_ready", readinessMet: approved ? 5 : 2, readinessTotal: 5, signedIn: false, hasContact: !!contact || !!invited,
            hasSignIn: !!invited, signInStatus: invited ? "active" : null, activeAssignments: 1, plannedAssignments: invited ? 0 : 1, openVisits: 0, invitationEmail: invited?.email ?? null, invitedAt: invited?.at ?? null, invitationLastSentAt: invited?.at ?? null, invitationSendCount: invited?.count ?? null, firstSignedInAt: null },
          { caregiverRecordId: CG, caregiverCode: "CG-1A2B3C4D", firstName: "Synthetic", lastName: "Caregiver One", preferredName: null, status, workStatus: status === "inactive" ? "inactive" : "active", readinessMet: 5, readinessTotal: 5, signedIn: true, hasContact: true,
            hasSignIn: true, signInStatus: status === "inactive" ? "suspended" : "active", activeAssignments: status === "inactive" ? 0 : 2, openVisits: 0 }] });
      case `GET /v1/caregivers/${NEW}/readiness`:
        return json(200, { readiness: readinessFor(NEW) });
      case `GET /v1/caregivers/${CG}/readiness`:
        return json(200, { readiness: readinessFor(CG) });
      case `POST /v1/caregivers/${NEW}/contact`:
        contact = String(body?.email);
        return json(200, { contact: { hasEmail: true } });
      case `POST /v1/caregivers/${NEW}/signin-link`:
        if (!contact && !invited) return json(409, { error: { code: "conflict", message: "Add an email address first" } });
        invited = invited ? { ...invited, count: invited.count + 1 } : { email: contact!, at: "2026-10-04T20:00:00Z", count: 1 };
        return json(invited.count === 1 ? 200 : 200, { invitation: { sendCount: invited.count } });
      case `POST /v1/caregivers/${NEW}/approve`:
        approved = true;
        return json(200, { readiness: readinessFor(NEW) });
      case `POST /v1/caregivers/${NEW}/cpr-tb/extend`:
        extended = String(body?.newDueDate);
        return json(200, { readiness: readinessFor(NEW) });
      case `POST /v1/caregivers/${NEW}/cpr-tb/received`:
        return json(200, { receipt: { receiptId: "r1" } });
      case `POST /v1/caregivers/${NEW}/background-check/verify`:
        return json(200, { compliance: {} });
      case "POST /v1/caregivers":
        return json(201, { caregiver: { caregiverRecordId: "abababab-0000-4000-8000-000000000002", caregiverCode: "CG-99999999" } });
      case "GET /v1/caregiver-employment":
        return json(200, { employment: [] });
      case "POST /v1/documents/requests":
        return json(201, { documentId: "d0d0d0d0-0000-4000-8000-000000000001" });
      case `GET /v1/caregivers/${CG}/employment-status`:
        if (separation) return json(200, { employment: { employmentStatus: "terminated", lastDayWorked: "2026-12-20", effectiveDate: "2026-12-20", reason: "Synthetic", separated: true, hasSignIn: true, activeAssignments: 0, pending: null, history: [], shifts: [], upcoming: [], reinstatement: separation } });
        return json(200, { employment: { employmentStatus: "active", lastDayWorked: null, effectiveDate: null, reason: null, separated: false, hasSignIn: true, activeAssignments: 2, pending: null, history: [],
          shifts: [], upcoming: [{ shiftId: "s1", startsAt: "2027-01-12T17:00:00Z", localDate: "2027-01-12", clientCode: "C-1", serviceName: "Personal care", needsCoverage: false }, { shiftId: "s2", startsAt: "2027-01-02T17:00:00Z", localDate: "2027-01-02", clientCode: "C-2", serviceName: "Personal care", needsCoverage: false }] } });
      case `POST /v1/caregivers/${CG}/employment-status`:
        return json(200, { result: { applied: true, employmentStatus: body?.employmentStatus, endedAssignments: 2, signInStatus: "suspended", coverageNeeded: 1, coverageSkipped: 0, effectiveDate: "2026-12-25" } });
      case `POST /v1/caregivers/${CG}/status`:
        status = String(body?.status);
        return json(200, { result: { endedAssignments: 2, signInStatus: "suspended" } });
      case `POST /v1/caregivers/${NEW}/invitation`:
        invited = { email: String(body?.email), at: "2026-10-04T20:00:00Z", count: 1 };
        return json(201, { invitation: { invitationId: "i1", existingAccount: false } });
      case `POST /v1/caregivers/${NEW}/invitation/resend`:
        invited = { ...invited!, count: invited!.count + 1 };
        return json(200, { invitation: { sendCount: invited.count } });
      case "GET /v1/services":
        return json(200, { services: [{ serviceId: SVC, code: "PCS", name: "Personal care", isActive: true }] });
      case "POST /v1/services":
        return json(201, { serviceId: "s2" });
      case `POST /v1/services/${SVC}/status`:
        return json(409, { error: { code: "conflict", message: "Clients still have current authorizations for this service; let them end or amend them first" } });
      case "GET /v1/assignments":
        return json(200, { assignments: [] });
      default:
        return json(404, { error: { code: "not_found", message: "No such endpoint." } });
    }
  });
  return { calls, fetchImpl };
}

/** 0181: when set, the caregiver is terminated and this is what the server says they need before coming back. */
let separation: Record<string, unknown> | null = null;
afterEach(() => { separation = null; });
function renderAt(path: string, role: Role, extra: string[] = [], cpr: Record<string, unknown> | null = null) {
  const api = fakeApi(role, extra, cpr);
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

describe("Care Team", () => {
  it("manager lists caregivers with sign-in state and adds one with an idempotency key", async () => {
    const api = renderAt("/care-team", "manager");
    expect(await screen.findByText(/Synthetic Caregiver One/)).toBeInTheDocument();
    expect(screen.getByText(/Sign-in active · 2 active assignments/)).toBeInTheDocument();
    // one status vocabulary: calculated by the server, identical to the detail page
    const newcomerRow = screen.getByText(/Synthetic Newcomer/).closest("tr")!;
    expect(within(newcomerRow).getByText("Not ready")).toBeInTheDocument();
    expect(within(newcomerRow).getByText("2 of 5 done")).toBeInTheDocument();
    expect(within(screen.getByText(/Synthetic Caregiver One/).closest("tr")!).getByText("Active")).toBeInTheDocument();
    expect(screen.queryByText("Pending documents")).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Add caregiver" }));
    fireEvent.click(screen.getByRole("button", { name: "Add caregiver" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("first and last name");
    fireEvent.change(screen.getByLabelText("First name"), { target: { value: "Synthetic" } });
    fireEvent.change(screen.getByLabelText("Last name"), { target: { value: "Caregiver Two" } });
    fireEvent.change(screen.getByLabelText("Starting status"), { target: { value: "onboarding" } });
    expect(Array.from((screen.getByLabelText("Starting status") as HTMLSelectElement).options).map((o) => o.value)).toEqual(["applicant", "onboarding"]); // Approved/Active are never chosen here
    fireEvent.click(screen.getByRole("button", { name: "Add caregiver" }));
    expect(await screen.findByText(/Caregiver added/)).toBeInTheDocument();
    const post = api.calls.find((c) => c.method === "POST" && c.path === "/v1/caregivers")!;
    expect(post.body).toMatchObject({ organizationId: ORG, firstName: "Synthetic", lastName: "Caregiver Two", preferredName: null, status: "onboarding" });
    expect(Object.keys(post.headers).map((h) => h.toLowerCase())).toContain("idempotency-key");
  });

  it("the caregiver list has a No. column numbered 1..n in the order shown", async () => {
    renderAt("/care-team", "manager");
    const table = await screen.findByRole("table", { name: "Caregivers" });
    expect(within(table).getAllByRole("columnheader")[0]).toHaveTextContent("No.");
    const numbers = within(table).getAllByTestId("row-no").map((c) => Number(c.textContent));
    expect(numbers.length).toBeGreaterThan(0);
    expect(numbers).toEqual(numbers.map((_, i) => i + 1));
  });

  // The TEST line's "caregiver page opens with the overall outcome" test described the page that the readiness release replaces (its
  // caregiver-outcome panel is gone by design); the readiness test below covers the page now.
  it("the caregiver page is one checklist: five requirements and a single Approve for work step that says what it is waiting on", async () => {
    renderAt("/care-team/abababab-0000-4000-8000-000000000009?tab=readiness", "manager");
    const list = await screen.findByTestId("readiness-checklist");
    await waitFor(() => expect(list).toHaveTextContent("1 of 5 done"));
    expect(within(list).getByTestId("work-approval-chip")).toHaveTextContent("Not approved");
    const rows = within(list).getByRole("table", { name: "Requirements" }).querySelectorAll("tbody");
    expect(Array.from(rows).map((r) => r.getAttribute("data-requirement"))).toEqual(["background", "training", "signin", "cpr", "tb", "approve"]);
    expect(within(list).getByText("No email on file")).toBeInTheDocument();
    expect(within(list).getAllByText("Due 10/31/2026")).toHaveLength(2);
    // Approve is disabled and says why; no form ever opens that then errors
    const approve = within(list).getByRole("button", { name: "Approve" });
    expect(approve).toBeDisabled();
    expect(within(list).getByText("Waiting on: Required training")).toBeInTheDocument();
    expect(approve).toHaveAccessibleDescription("Waiting on: Required training");
    // the sections the brief removed are gone
    for (const gone of ["Compliance", "Not eligible under the rules", "Compliance clearance", "Change status"]) expect(screen.queryByText(gone)).not.toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: "Onboarding" })).not.toBeInTheDocument();   // the header pill may say Onboarding; the old section may not return
    expect(screen.queryByRole("heading", { name: "Status" })).not.toBeInTheDocument();
  });

  it("an approved, signed-in caregiver shows Active with every row done and no Approve button", async () => {
    renderAt(`/care-team/${CG}?tab=readiness`, "manager");
    const list = await screen.findByTestId("readiness-checklist");
    await waitFor(() => expect(list).toHaveTextContent("Approved"));
    expect(list).not.toHaveTextContent("of 5 done");
    expect(within(list).queryByRole("button", { name: "Approve" })).not.toBeInTheDocument();
    expect(within(list).getByText(/, Olivia Owner$/)).toBeInTheDocument();
    expect(within(list).getByText(/, ogeviamanager$/)).toBeInTheDocument();
    expect(within(list).getAllByText("Verified").length).toBeGreaterThan(0);
  });

  it("the caregiver page header shows the name only: the staff ID code (CG-...) is not repeated next to it", async () => {
    renderAt(`/care-team/${CG}?tab=readiness`, "manager");
    expect(await screen.findByRole("heading", { name: "Synthetic Caregiver One" })).toBeInTheDocument();
    expect(screen.queryByText("CG-1A2B3C4D")).not.toBeInTheDocument();
  });

  it("Manage employment status is on the Employment section of the Overview tab: it needs a reason and the dates, shows the impact first, then records a resignation", async () => {
    const api = renderAt(`/care-team/${CG}`, "organization_owner");
    expect(await screen.findByRole("heading", { name: "Synthetic Caregiver One" })).toBeInTheDocument();
    const row = await screen.findByTestId("row-employment-status");
    fireEvent.click(await within(row).findByRole("button", { name: "Change status" }));
    const form = await screen.findByRole("form", { name: "Change employment status" });
    fireEvent.change(within(form).getByLabelText(/New status/), { target: { value: "resigned" } });
    fireEvent.change(within(form).getByLabelText(/Last day worked/), { target: { value: "2027-01-05" } });
    fireEvent.change(within(form).getByLabelText(/Effective separation date/), { target: { value: "2027-01-06" } });
    expect(within(form).getByRole("button", { name: "Review impact" })).toBeDisabled();           // a reason is required
    expect(within(form).queryByText("Unsaved changes")).not.toBeInTheDocument();
    fireEvent.change(within(form).getByLabelText(/Reason/), { target: { value: "Gave notice (synthetic)" } });
    expect(within(form).getByText("Unsaved changes")).toBeInTheDocument();
    fireEvent.click(within(form).getByRole("button", { name: "Review impact" }));
    const impact = await screen.findByTestId("employment-impact");
    expect(impact).toHaveTextContent("2 active client assignments will end");
    expect(impact).toHaveTextContent("1 future shift after the last day worked");                 // only the 12 January shift, not the 2 January one
    expect(impact).toHaveTextContent("Kept: worked hours, visits and EVV records, payroll");
    expect(api.calls.some((c) => c.method === "POST" && c.path === `/v1/caregivers/${CG}/employment-status`)).toBe(false);   // nothing is saved until Confirm
    fireEvent.click(within(impact).getByRole("button", { name: "Confirm" }));
    expect(await screen.findByTestId("employment-result")).toHaveTextContent("Changes saved. Recorded: Resigned");   // only after the server answered
    expect(screen.getByTestId("employment-result")).toHaveTextContent("2 client assignments ended. Sign-in suspended.");
    expect(screen.getByTestId("employment-result")).toHaveTextContent("1 future shift now needs coverage");
    expect(api.calls.find((c) => c.method === "POST" && c.path === `/v1/caregivers/${CG}/employment-status`)!.body).toMatchObject({ employmentStatus: "resigned", lastDayWorked: "2027-01-05", effectiveDate: "2027-01-06", reason: "Gave notice (synthetic)" });
  });

  const FORM_TYPE = "f0f0f0f0-0000-4000-8000-000000000001";
  const openEmployment = async () => {
    const api = renderAt(`/care-team/${CG}`, "organization_owner");
    const row = await screen.findByTestId("row-employment-status");
    fireEvent.click(await within(row).findByRole("button", { name: /Manage employment status|Change status/ }));
    return { api, form: await screen.findByRole("form", { name: "Reactivate caregiver" }) };
  };

  it("0181 within 30 days: Reactivate waits for the signed return-to-work form, and the upload starts from the same place", async () => {
    separation = { kind: "return_to_work", separationStatus: "terminated", lastOfficialDay: "2026-12-20", daysSince: 11, withinDays: 30, returnBy: "2027-01-19", formName: "Return to work form",
      documentTypeId: FORM_TYPE, documentId: null, formState: "missing", formUploadedAt: null, hireDate: "2026-01-05", recheck: [] };
    const { api, form } = await openEmployment();
    const box = screen.getByTestId("reinstatement");
    expect(box).toHaveTextContent("Last official day 12/20/2026 (11 days ago). Within 30 days: the signed return-to-work form is needed before reactivating.");
    expect(box).toHaveTextContent("After 01/19/2027 a new application is needed instead. The hire date stays.");
    expect(screen.getByTestId("reinstatement-form-state")).toHaveTextContent("Return to work form: not uploaded yet.");
    fireEvent.change(within(form).getByLabelText(/Reason/), { target: { value: "Rehired (synthetic)" } });
    expect(within(form).getByRole("button", { name: "Reactivate / rehire" })).toBeDisabled();
    expect(within(form).queryByLabelText(/New hire date/)).not.toBeInTheDocument();
    fireEvent.click(within(box).getByRole("button", { name: "Upload the signed form" }));
    await waitFor(() => expect(api.calls.find((c) => c.method === "POST" && c.path === "/v1/documents/requests")?.body).toMatchObject({ caregiverRecordId: CG, documentTypeId: FORM_TYPE }));
  });

  it("0181 after 30 days: the application is on file; Reactivate needs every item checked off again and a new hire date, and sends both", async () => {
    separation = { kind: "reapplication", separationStatus: "terminated", lastOfficialDay: "2026-11-01", daysSince: 60, withinDays: 30, returnBy: "2026-12-01", formName: "Employment application",
      documentTypeId: FORM_TYPE, documentId: "d0d0d0d0-0000-4000-8000-000000000001", formState: "uploaded", formUploadedAt: "2026-12-30T18:00:00Z", hireDate: "2026-01-05",
      recheck: [{ key: "background", label: "Background check" }, { key: "cpr", label: "CPR" }] };
    const { api, form } = await openEmployment();
    expect(screen.getByTestId("reinstatement")).toHaveTextContent("More than 30 days: the caregiver reapplies.");
    expect(screen.getByTestId("reinstatement-form-state")).toHaveTextContent("Employment application: ✓ uploaded 12/30/2026");
    const go = within(form).getByRole("button", { name: "Reactivate / rehire" });
    fireEvent.change(within(form).getByLabelText(/Reason/), { target: { value: "Reapplied (synthetic)" } });
    expect(go).toBeDisabled();
    fireEvent.click(within(form).getByLabelText("Background check"));
    fireEvent.change(within(form).getByLabelText(/New hire date/), { target: { value: "2026-12-31" } });
    expect(go).toBeDisabled();                                                                    // CPR not checked off yet
    fireEvent.click(within(form).getByLabelText("CPR"));
    expect(go).toBeEnabled();
    expect(form).toHaveTextContent("Earlier hire date 01/05/2026 stays in the history. The new date starts the CPR and TB period again.");
    fireEvent.click(go);
    await waitFor(() => expect(api.calls.find((c) => c.method === "POST" && c.path === `/v1/caregivers/${CG}/employment-status`)?.body)
      .toMatchObject({ employmentStatus: "active", reason: "Reapplied (synthetic)", newHireDate: "2026-12-31", recheckedRequirements: ["background", "cpr"] }));
  });

  it("caregivers have no Care Team or Services menu and the page sends them to Verify Visit", async () => {
    renderAt("/care-team", "caregiver");
    await waitFor(() => expect(within(screen.getByRole("navigation", { name: "Main" })).getByRole("link", { name: "Verify Visit" })).toHaveAttribute("aria-current", "page"), { timeout: 15000 });
    expect(screen.queryByRole("link", { name: "Care Team" })).not.toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "Services" })).not.toBeInTheDocument();
  });
});

describe("Sign-in link (0086, email through the Cognito invitation)", () => {
  it("with no email on file the row offers Add email first; the link is sent after the email is saved, then it can be resent and shows Last sent", async () => {
    const api = renderAt("/care-team/abababab-0000-4000-8000-000000000009?tab=readiness", "manager");
    const list = await screen.findByTestId("readiness-checklist");
    expect(await within(list).findByText("No email on file")).toBeInTheDocument();
    expect(within(list).queryByRole("button", { name: /sign-in link/ })).not.toBeInTheDocument();
    fireEvent.click(within(list).getByRole("button", { name: "Add email" }));
    fireEvent.click(within(list).getByRole("button", { name: "Save and send sign-in link" }));
    expect(await within(list).findByRole("alert")).toHaveTextContent("own email");
    fireEvent.change(within(list).getByLabelText("Caregiver's own email"), { target: { value: "newcomer@example.test" } });
    fireEvent.click(within(list).getByRole("button", { name: "Save and send sign-in link" }));
    expect(await within(list).findByText("Email saved and sign-in link sent.")).toBeInTheDocument();
    const contactCall = api.calls.find((c) => c.path.endsWith("/contact"))!;
    expect(contactCall.body).toEqual({ organizationId: ORG, email: "newcomer@example.test" });
    expect(api.calls.some((c) => c.path.endsWith("/signin-link"))).toBe(true);
    expect(await within(list).findByText("Invited, has not signed in yet")).toBeInTheDocument();
    expect(await within(list).findByText(/Last sent/)).toBeInTheDocument();
    fireEvent.click(await within(list).findByRole("button", { name: "Resend sign-in link" }));
    expect(await within(list).findByText("Sign-in link sent.")).toBeInTheDocument();
    expect(api.calls.filter((c) => c.path.endsWith("/signin-link"))).toHaveLength(2);
    expect(document.body.textContent).not.toMatch(/password:\s*\S/i);
  });

  it("the Caregivers list offers Add email / Send sign-in link only to people who have not signed in; one click sends it and shows the result", async () => {
    const api = renderAt("/care-team", "manager");
    const row = (await screen.findByText(/Synthetic Newcomer/)).closest("tr")!;
    expect(within(row).getByRole("link", { name: "Add email" })).toHaveAttribute("href", `/care-team/abababab-0000-4000-8000-000000000009`);
    expect(within(screen.getByText(/Synthetic Caregiver One/).closest("tr")!).queryByText(/sign-in link|Add email/i)).not.toBeInTheDocument();
    expect(api.calls.some((c) => c.path.endsWith("/signin-link"))).toBe(false);
  });

  it("a caregiver who has signed in shows no send-link control on the page", async () => {
    renderAt(`/care-team/${CG}?tab=readiness`, "manager");
    const list = await screen.findByTestId("readiness-checklist");
    await waitFor(() => expect(list).toHaveTextContent("Work approval"));
    expect(list.querySelector('[data-requirement="signin"]')).toBeNull();   // nothing to do about sign-in: it is managed on Overview
    expect(screen.queryByRole("button", { name: /sign-in link/ })).not.toBeInTheDocument();
  });
});

describe("Approve for work and CPR/TB extensions (0086)", () => {
  afterEach(() => { delete (globalThis as { __ready?: boolean }).__ready; });

  it("Approve is enabled only when the server says every hard requirement is met; a double-click sends ONE request with an Idempotency-Key", async () => {
    (globalThis as { __ready?: boolean }).__ready = true;
    const api = renderAt("/care-team/abababab-0000-4000-8000-000000000009?tab=readiness", "manager");
    const list = await screen.findByTestId("readiness-checklist");
    const approve = await within(list).findByRole("button", { name: "Approve" });
    await waitFor(() => expect(approve).toBeEnabled());
    expect(within(list).getByText("Every required item is done")).toBeInTheDocument();
    fireEvent.click(approve);
    fireEvent.click(approve);
    await waitFor(() => expect(within(list).getByText(/, Mia Manager$/)).toBeInTheDocument());
    const posts = api.calls.filter((c) => c.method === "POST" && c.path.endsWith("/approve"));
    expect(posts).toHaveLength(1);
    expect(Object.keys(posts[0]!.headers).map((h) => h.toLowerCase())).toContain("idempotency-key");
    expect(posts[0]!.body).toEqual({ organizationId: ORG });
    expect(within(list).queryByRole("button", { name: "Approve" })).not.toBeInTheDocument();
  });

  it("only an administrator sees Extend and Verify; extending needs a date and a reason, then posts both and shows the new due date", async () => {
    renderAt("/care-team/abababab-0000-4000-8000-000000000009?tab=readiness", "manager");
    const asManager = await screen.findByTestId("readiness-checklist");
    await within(asManager).findByText("CPR");
    expect(within(asManager).queryByRole("button", { name: "Extend" })).not.toBeInTheDocument();
    cleanup();

    const api = renderAt("/care-team/abababab-0000-4000-8000-000000000009?tab=readiness", "organization_owner");
    const list = await screen.findByTestId("readiness-checklist");
    const cprRow = (await within(list).findByText("CPR")).closest("tbody")!;
    fireEvent.click(within(cprRow).getByRole("button", { name: "Extend" }));
    fireEvent.click(within(cprRow).getAllByRole("button", { name: "Extend" }).at(-1)!); // the form's own Extend button, with nothing filled in
    expect(await within(cprRow).findByRole("alert")).toHaveTextContent("Choose the new due date");
    expect(within(cprRow).queryByText("Unsaved changes")).toBeNull();   // nothing entered yet
    fireEvent.change(within(cprRow).getByLabelText("New due date"), { target: { value: "2026-11-15" } });
    expect(within(cprRow).getByText("Unsaved changes")).toBeInTheDocument();
    fireEvent.click(within(cprRow).getAllByRole("button", { name: "Extend" }).at(-1)!);
    expect(await within(cprRow).findByRole("alert")).toHaveTextContent("reason");
    fireEvent.change(within(cprRow).getByLabelText("Reason (required)"), { target: { value: "Clinic booked (synthetic)" } });
    fireEvent.click(within(cprRow).getAllByRole("button", { name: "Extend" }).at(-1)!);
    await waitFor(() => expect(api.calls.some((c) => c.path.endsWith("/cpr-tb/extend"))).toBe(true));
    expect(api.calls.find((c) => c.path.endsWith("/cpr-tb/extend"))!.body).toEqual({ organizationId: ORG, requirement: "cpr", newDueDate: "2026-11-15", reason: "Clinic booked (synthetic)" });
    await waitFor(() => expect(cprRow).toHaveTextContent("Due 11/15/2026"));
  });

  it("after 0170 a manager can mark CPR received and extend; without the new permission the button is not offered", async () => {
    renderAt("/care-team/abababab-0000-4000-8000-000000000009?tab=readiness", "organization_owner");
    await within(await screen.findByTestId("readiness-checklist")).findByText("CPR");
    expect(screen.queryByRole("button", { name: "Mark received" })).not.toBeInTheDocument();
    cleanup();

    const api = renderAt("/care-team/abababab-0000-4000-8000-000000000009?tab=readiness", "manager", ["caregivers.compliance.extend"]);
    const cprRow = (await within(await screen.findByTestId("readiness-checklist")).findByText("CPR")).closest("tbody")!;
    expect(within(cprRow).getByRole("button", { name: "Extend" })).toBeInTheDocument();
    fireEvent.click(within(cprRow).getByRole("button", { name: "Mark received" }));
    await waitFor(() => expect(api.calls.some((c) => c.path.endsWith("/cpr-tb/received"))).toBe(true));
    expect(api.calls.find((c) => c.path.endsWith("/cpr-tb/received"))!.body).toEqual({ organizationId: ORG, requirement: "cpr" });
  });

  const cprRowWith = async (cpr: Record<string, unknown>, perms: string[] = ["documents.manage"]) => {
    renderAt("/care-team/abababab-0000-4000-8000-000000000009?tab=readiness", "organization_owner", perms, cpr);
    return (await within(await screen.findByTestId("readiness-checklist")).findByText("CPR")).closest("tbody")!;
  };
  it("a received document says who recorded it, is not verified and keeps blocking", async () => {
    const row = await cprRowWith({ blocksShifts: true, extra: { waiver: "received", issueStatus: "missing" } });
    await waitFor(() => expect(row).toHaveTextContent(/Received 10\/12\/2026.*Mia Manager/));
    expect(row).toHaveTextContent("Received, upload needed");
    expect(row).toHaveTextContent("Blocks shifts");
    expect(row).not.toHaveTextContent("Verified");
    expect(within(row).queryByRole("button", { name: /Approve/ })).not.toBeInTheDocument();
  });
  it("an extended date is never shown as approval, whether or not the server still blocks", async () => {
    const blockedRow = await cprRowWith({ blocksShifts: true, extra: { waiver: "extended", issueStatus: "missing" } });
    expect(blockedRow).toHaveTextContent("Blocks shiftsExtending the date does not lift the block");
    cleanup();
    const openRow = await cprRowWith({ blocksShifts: false, extra: { waiver: "extended", issueStatus: "missing" } });
    expect(openRow).toHaveTextContent("Date extended; the document is not verified");
  });
  it("an upload waiting for review links to the document review, separately from the extension and the Owner exception", async () => {
    const row = await cprRowWith({ blocksShifts: true, extra: { waiver: "awaiting_review", issueStatus: "awaiting_review" } });
    expect(within(row).getByRole("link", { name: "Review document" })).toHaveAttribute("href", "/care-team/abababab-0000-4000-8000-000000000009?tab=documents");
    expect(within(row).getByRole("button", { name: "Extend" })).toBeInTheDocument();
    expect(within(row).queryByRole("button", { name: /^Approve/ })).not.toBeInTheDocument();
    expect(within(row).queryByRole("button", { name: "Mark received" })).not.toBeInTheDocument();
    const background = within(screen.getByTestId("readiness-checklist")).getByText("Background check").closest("tbody")!;
    expect(within(background).queryByRole("button", { name: /Allow shifts|Override|Extend/ })).not.toBeInTheDocument();
  });
  it("with 0170, a manager the Owner has not delegated is not offered Extend, and can still mark received", async () => {
    renderAt("/care-team/abababab-0000-4000-8000-000000000009?tab=readiness", "manager", ["caregivers.compliance.extend", "test:not-delegated"]);
    const cprRow = (await within(await screen.findByTestId("readiness-checklist")).findByText("CPR")).closest("tbody")!;
    expect(within(cprRow).queryByRole("button", { name: "Extend" })).not.toBeInTheDocument();
    expect(within(cprRow).getByRole("button", { name: "Mark received" })).toBeInTheDocument();
  });

  it("every action button is at least 44px high on a phone and the requirements table stacks into one column", async () => {
    renderAt("/care-team/abababab-0000-4000-8000-000000000009?tab=readiness", "organization_owner");
    const list = await screen.findByTestId("readiness-checklist");
    await within(list).findByText("CPR");
    for (const control of [...within(list).getAllByRole("button"), ...within(list).getAllByRole("link")]) expect(control.className, control.textContent ?? "").toMatch(/min-h-\[44px\]/);
    expect(list.querySelector("table")!.className).toContain("max-[900px]:block");
  });
});

describe("Services", () => {
  it("manager sees the list read-only", async () => {
    renderAt("/services", "manager");
    expect(await screen.findByText(/Personal care/)).toBeInTheDocument();
    expect(screen.getByText(/Only the agency Administrator can change this list/)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Add service" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Deactivate" })).not.toBeInTheDocument();
  });

  it("Administrator adds a service; deactivating one in use shows the server's reason", async () => {
    const api = renderAt("/services", "organization_owner");
    fireEvent.click(await screen.findByRole("button", { name: "Add service" }));
    fireEvent.change(await screen.findByLabelText("Code"), { target: { value: "bad code!" } });
    fireEvent.change(screen.getByLabelText("Name"), { target: { value: "Synthetic Respite" } });
    fireEvent.click(screen.getByRole("button", { name: "Add service" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("1 to 20 letters");
    fireEvent.change(screen.getByLabelText("Code"), { target: { value: "RSP" } });
    fireEvent.click(screen.getByRole("button", { name: "Add service" }));
    expect(await screen.findByText("Changes saved. Service added.")).toBeInTheDocument();
    expect(api.calls.find((c) => c.method === "POST" && c.path === "/v1/services")!.body).toMatchObject({ code: "RSP", name: "Synthetic Respite" });
    fireEvent.click(screen.getByRole("button", { name: /^Edit Personal care/ }));
    fireEvent.click(screen.getByRole("button", { name: "Deactivate" }));
    fireEvent.change(screen.getByLabelText("Reason to deactivate PCS"), { target: { value: "No longer offered" } });
    fireEvent.click(screen.getAllByRole("button", { name: "Deactivate" }).at(-1)!);
    expect(await screen.findByText(/still have current authorizations/)).toBeInTheDocument();
  });
});
