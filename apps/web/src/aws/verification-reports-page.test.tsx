// 0124: Visit verification reports, exception actions, follow-up actions, the label inventory and the printed label. SYNTHETIC data; the fake API records every request.
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { CognitoAuthProvider, type CognitoAuthClient } from "@carelik/auth";
import { MemoryRouter } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createAwsApiClient } from "@/lib/aws-api";
import { AwsRoutes } from "./aws-root";
import { LabelSheet } from "./home-labels-panel";
import { qrStickerUrl } from "./home-labels-data";

const ORG = "aaaaaaaa-0000-4000-8000-000000000001";
const json = (code: number, body: unknown) => new Response(JSON.stringify(body), { status: code, headers: { "content-type": "application/json" } });
const STAFF = ["visits.read", "visits.manage", "clients.manage", "clients.names.manage", "reports.export", "clients.names.read", "billing.visits.read"];
type Req = { method: string; path: string; query: URLSearchParams; body: Record<string, unknown> };

function renderPage(opts: { start?: string; perms?: string[]; on?: boolean; reports?: Record<string, unknown[]>; extra?: Record<string, unknown>; post?: (r: Req) => Response | null } = {}) {
  const requests: Req[] = [];
  const fetchImpl = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(String(input));
    const req: Req = { method: init?.method ?? "GET", path: url.pathname, query: url.searchParams, body: (init?.body ? JSON.parse(String(init.body)) : {}) as Record<string, unknown> };
    if (req.path !== "/v1/me") requests.push(req);
    if (req.method === "POST") { const r = opts.post?.(req); if (r) return r; }
    if (req.path === "/v1/me") return json(200, { memberships: [{ organizationId: ORG, organizationSlug: "a", organizationName: "Synthetic Care Co", organizationTimezone: "America/Los_Angeles", role: "manager", permissions: opts.perms ?? STAFF }], profile: { displayName: "Synthetic Person" } });
    if (req.path === "/v1/branding") return json(200, { branding: { organizationId: ORG, displayName: "Synthetic Care Co", accentColor: "#0a7c86", logoSha256: null } });
    if (req.path === "/v1/verification-settings") return opts.on === false ? json(404, { error: { code: "not_found", message: "No such endpoint." } }) : json(200, { settings: { earlyCheckoutMinutes: 30 } });
    const m = /^\/v1\/verification-reports\/(.+)$/.exec(req.path);
    if (m) return req.query.get("format") === "csv" ? json(200, { csv: "\"A\"\r\n\"1\"", filename: `${m[1]}.csv`, rowCount: 1 }) : json(200, { rows: opts.reports?.[m[1]!] ?? [] });
    if (opts.extra && req.method === "GET" && opts.extra[req.path] !== undefined) return json(200, opts.extra[req.path]);
    if (req.path === "/v1/home-labels" && req.method === "GET") return json(200, { labels: opts.reports?.labels ?? [] });
    return json(404, { error: { code: "not_found", message: "No such endpoint." } });
  });
  const auth = { subscribe: vi.fn(() => () => {}), getSession: vi.fn(async () => ({ user: { id: "11111111-2222-4333-8444-555555555555", email: "p@example.test", emailVerified: true }, access_token: "t", expires_at: Date.now() + 3_600_000 })),
    getAccessToken: vi.fn(async () => "t"), signIn: vi.fn(), handleCallback: vi.fn(), startPasswordReset: vi.fn(), signOut: vi.fn() };
  const client = createAwsApiClient({ baseUrl: "https://api.example.test", getAccessToken: () => auth.getAccessToken(), fetch: fetchImpl as never });
  render(
    <MemoryRouter initialEntries={[opts.start ?? "/service-verification/reports?view=exceptions"]}>
      <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
        <CognitoAuthProvider client={auth as unknown as CognitoAuthClient}><AwsRoutes api={client} publicApi={client} /></CognitoAuthProvider>
      </QueryClientProvider>
    </MemoryRouter>,
  );
  return { requests };
}
afterEach(() => { cleanup(); vi.clearAllMocks(); });
const T = { timeout: 15000 };

describe("Visit verification page", () => {
  it("is not shown where the switch is off: the page says it is not turned on and the menu has no link", async () => {
    renderPage({ on: false, start: "/verification" });
    await screen.findByText(/not turned on for your agency yet/, undefined, T);
    expect(screen.queryByRole("tab", { name: "Visit exceptions" })).toBeNull();
    expect(screen.queryByRole("link", { name: "Visit verification" })).toBeNull();
  });
  it("opens on the report named in the address (?report=); the exceptions address and an unknown one open the Needs action tab; the four tabs are links", async () => {
    const { requests } = renderPage({ start: "/verification?report=unsigned_checkouts" });
    expect(await screen.findByRole("heading", { name: "Checked out without signature" }, { timeout: 15000 })).toBeInTheDocument();
    await waitFor(() => expect(requests.some((r) => r.path === "/v1/verification-reports/unsigned_checkouts")).toBe(true));
    const bar = screen.getByTestId("visits-evv-tabs");
    expect(within(bar).getAllByRole("link").map((a) => a.textContent).slice(0, 4)).toEqual(["Needs action", "Visit records", "Signatures", "Corrections & audit"]);
    expect(within(bar).getByRole("link", { name: "Signatures" })).toHaveAttribute("aria-current", "page");
    expect(within(bar).getByRole("link", { name: "Needs action" })).toHaveAttribute("href", "/service-verification/reports?view=exceptions");
    cleanup();
    renderPage({ start: "/verification?report=nonsense" });
    expect(await screen.findByRole("heading", { name: "Open exceptions" }, { timeout: 15000 })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Needs action" })).toHaveAttribute("aria-current", "page");
    cleanup();
    renderPage({ start: "/verification?report=visit_exceptions" });
    expect(await screen.findByRole("heading", { name: "Open exceptions" }, { timeout: 15000 })).toBeInTheDocument();
  }, 30000);

  it("shows the four Visits & EVV tabs, reads the open exceptions first and lets a reviewer start and finish a review with a note", async () => {
    const exception = { exceptionId: "e1", kind: "location_issue", status: "open", openedAt: "2026-11-23T17:00:00Z", ageHours: 3, caregiverName: "Synthetic CG", clientCode: "CL-1", scheduledStart: "2026-11-23T16:00:00Z", actualTimeIn: "2026-11-23T16:01:00Z", actualTimeOut: null, visitId: "v1" };
    const { requests } = renderPage({ reports: { visit_exceptions: [exception] } });
    await screen.findByRole("heading", { name: "Open exceptions" }, T);
    expect(within(screen.getByTestId("visits-evv-tabs")).getAllByRole("link").map((t) => t.textContent).slice(0, 4)).toEqual(["Needs action", "Visit records", "Signatures", "Corrections & audit"]);
    const table = await screen.findByRole("table", { name: "Visit exceptions" });
    expect(within(table).getByText("Location issue")).toBeInTheDocument();
    expect(requests.find((r) => r.path === "/v1/verification-reports/visit_exceptions")!.query.get("status")).toBe("open");
    fireEvent.click(within(table).getByRole("button", { name: "Resolve" }));
    const save = within(table).getByRole("button", { name: "Save decision" });
    expect(save).toBeDisabled();
    fireEvent.change(within(table).getByLabelText("What was decided?"), { target: { value: "Client confirmed by phone" } });
    fireEvent.click(save);
    await waitFor(() => expect(requests.some((r) => r.method === "POST" && r.path === "/v1/visit-exceptions/e1/resolve")).toBe(true));
    expect(requests.find((r) => r.path === "/v1/visit-exceptions/e1/resolve")!.body).toEqual({ organizationId: ORG, action: "resolved", note: "Client confirmed by phone" });
  });
  it("bulk close: only eligible kinds can be selected, the impact is shown first, one reason is sent, and a correction request is never selectable", async () => {
    const base = { status: "open", openedAt: "2026-12-04T17:00:00Z", ageHours: 300, caregiverName: "Synthetic CG", clientCode: "CL-1", scheduledStart: "2026-12-04T16:00:00Z" };
    const rows = [{ ...base, exceptionId: "b1", kind: "missing_punch" }, { ...base, exceptionId: "b2", kind: "failed_punch" }, { ...base, exceptionId: "b3", kind: "correction_request", detail: { request_id: "r1" } }];
    const { requests } = renderPage({ reports: { visit_exceptions: rows },
      post: (r) => (r.path === "/v1/visit-exceptions/bulk-resolve" ? json(200, { result: { closed: 2, skipped: 0 } }) : json(200, { saved: true })) });
    await screen.findByRole("heading", { name: "Open exceptions" }, T);
    const bar = await screen.findByTestId("bulk-bar");
    expect(bar).toHaveTextContent("Select all 2 that can be closed here");                       // the correction request is not counted
    fireEvent.click(within(bar).getByLabelText(/Select all 2/));
    expect(bar).toHaveTextContent("2 selected");
    const review = within(bar).getByRole("button", { name: "Review 2 selected" });
    expect(review).toBeDisabled();                                                               // a reason is required
    fireEvent.change(within(bar).getByLabelText(/Reason/), { target: { value: "Obsolete December test items" } });
    fireEvent.change(within(bar).getByLabelText("Outcome"), { target: { value: "not_applicable" } });
    fireEvent.click(review);
    const impact = await screen.findByTestId("bulk-impact");
    expect(impact).toHaveTextContent("does not cancel any shift, void any visit");
    expect(requests.some((r) => r.path === "/v1/visit-exceptions/bulk-resolve")).toBe(false);   // nothing is sent before Confirm
    fireEvent.click(within(impact).getByRole("button", { name: "Close 2" }));
    await waitFor(() => expect(requests.some((r) => r.path === "/v1/visit-exceptions/bulk-resolve")).toBe(true));
    expect(requests.find((r) => r.path === "/v1/visit-exceptions/bulk-resolve")!.body).toEqual({ organizationId: ORG, exceptionIds: ["b1", "b2"], action: "not_applicable", note: "Obsolete December test items" });
    expect(await screen.findByText(/2 closed/)).toBeInTheDocument();
  });
  it("a visit checked out without a signature can be owned and sent a signing link; the link is shown once and the delivery is logged without it", async () => {
    const row = { visitId: "v9", visitNumber: "V-9", state: "pending", reason: "signing_later", directRequired: false, caregiverName: "Synthetic CG", clientCode: "CL-9", pendingHours: 4, lastRequestAt: null };
    const writes: string[] = [];
    const { requests } = renderPage({ start: "/verification?report=unsigned_checkouts", reports: { unsigned_checkouts: [row] },
      post: (r) => { writes.push(r.path); return r.path === "/v1/visits/v9/confirmation-requests" ? json(201, { requestId: "r1", token: "ab".repeat(32), code: "123456", expiresAt: "2026-11-30T00:00:00Z" }) : json(200, { saved: true, logged: true }); } });
    await screen.findByRole("heading", { name: "Checked out without signature" }, T);
    const table = await screen.findByRole("table", { name: "Checked out without signature" });
    fireEvent.click(within(table).getByRole("button", { name: "Take ownership" }));
    await waitFor(() => expect(requests.find((r) => r.path === "/v1/visits/v9/signature-followup/owner")?.body).toEqual({ organizationId: ORG, assignToMe: true }));
    fireEvent.click(within(table).getByRole("button", { name: "Send signing link" }));
    fireEvent.change(within(table).getByLabelText("Name"), { target: { value: "Synthetic Parent" } });
    fireEvent.change(within(table).getByLabelText("How you checked who they are"), { target: { value: "Called the number on file" } });
    fireEvent.click(within(table).getByRole("button", { name: "Create link" }));
    const shown = await screen.findByTestId("signing-link");
    expect(shown.textContent).toContain(`/confirm-visit#${"ab".repeat(32)}`);
    expect(shown.textContent).toContain("code 123456");
    const delivery = requests.filter((r) => r.path === "/v1/visits/v9/signature-followup/delivery");
    expect(delivery.map((d) => d.body.action)).toEqual(["request_created"]);
    expect(JSON.stringify(delivery.map((d) => d.body))).not.toMatch(/ab{4}|123456|token|code/);
    const create = requests.find((r) => r.path === "/v1/visits/v9/confirmation-requests")!;
    expect(create.body).toMatchObject({ channel: "link", recipientName: "Synthetic Parent", recipientRole: "client", expiresInDays: 7 });
  });
  it("a missed clock-out can be corrected through a request; another reviewer approves it with a note and the location decision is sent", async () => {
    const rows = [
      { exceptionId: "e2", kind: "overdue_clock_out", status: "open", visitId: "v2", openedAt: "2026-11-23T17:00:00Z", ageHours: 5, caregiverName: "Synthetic CG", clientCode: "CL-2" },
      { exceptionId: "e3", kind: "correction_request", status: "open", visitId: "v3", openedAt: "2026-11-23T17:00:00Z", ageHours: 1, caregiverName: "Synthetic CG", clientCode: "CL-3", detail: { reason_code: "lost_tag", request_id: "dddddddd-0000-4000-8000-000000000004" } },
    ];
    const { requests } = renderPage({ reports: { visit_exceptions: rows }, post: () => json(200, { requestId: "r", visitId: "v" }) });
    const table = await screen.findByRole("table", { name: "Visit exceptions" }, T);
    const [overdue, correction] = within(table).getAllByRole("row").slice(1);
    fireEvent.click(within(overdue!).getByRole("button", { name: "Request time correction" }));
    fireEvent.change(within(overdue!).getByLabelText("Actual clock-out time"), { target: { value: "2026-11-23T10:30" } });
    fireEvent.change(within(overdue!).getByLabelText("Details"), { target: { value: "Sticker was missing; caregiver called the office" } });
    fireEvent.click(within(overdue!).getByRole("button", { name: "Send request" }));
    await waitFor(() => expect(requests.some((r) => r.path === "/v1/visits/v2/punch-corrections")).toBe(true));
    expect(requests.find((r) => r.path === "/v1/visits/v2/punch-corrections")!.body).toMatchObject({ reasonCode: "poor_connectivity", reasonNote: "Sticker was missing; caregiver called the office" });
    expect(String((requests.find((r) => r.path === "/v1/visits/v2/punch-corrections")!.body as { requestedTimeOut: string }).requestedTimeOut)).toMatch(/^\d{4}-\d{2}-\d{2}T.*Z$/);
    const approve = within(correction!).getByRole("button", { name: "Approve" });
    expect(approve).toBeDisabled();
    fireEvent.change(within(correction!).getByLabelText("Decision note"), { target: { value: "Verified with the caregiver" } });
    fireEvent.click(approve);
    await waitFor(() => expect(requests.some((r) => r.path === "/v1/punch-corrections/dddddddd-0000-4000-8000-000000000004/decide")).toBe(true));
    expect(requests.find((r) => r.path.endsWith("/decide"))!.body).toEqual({ organizationId: ORG, approve: true, note: "Verified with the caregiver", locationDecision: "accepted" });
  });
  it("a signing link can be emailed: the address is sent once, the 6-digit code is shown for the phone call and is not in the email; a failed email falls back to the copyable link", async () => {
    const row = { visitId: "v8", visitNumber: "V-8", state: "pending", reason: "signing_later", directRequired: false, caregiverName: "Synthetic CG", clientCode: "CL-8", pendingHours: 2, lastRequestAt: null };
    let fail = false;
    const { requests } = renderPage({ start: "/verification?report=unsigned_checkouts", reports: { unsigned_checkouts: [row] }, post: (r) => r.path === "/v1/visits/v8/signature-link-email"
      ? (fail ? json(201, { requestId: "r2", emailSent: false, error: "recipient_not_allowed", token: "cd".repeat(32), code: "654321" }) : json(201, { requestId: "r1", emailSent: true, code: "123456" })) : json(200, {}) });
    await screen.findByRole("heading", { name: "Checked out without signature" }, T);
    const table = await screen.findByRole("table", { name: "Checked out without signature" });
    fireEvent.click(within(table).getByRole("button", { name: "Send signing link" }));
    expect(within(table).queryByRole("button", { name: "Email the link" })).toBeNull();            // needs an address first
    fireEvent.change(within(table).getByLabelText("Name"), { target: { value: "Synthetic Parent" } });
    fireEvent.change(within(table).getByLabelText("How you checked who they are"), { target: { value: "Called the number on file" } });
    fireEvent.change(within(table).getByLabelText(/Email address/), { target: { value: "parent@example.test" } });
    fireEvent.click(within(table).getByRole("button", { name: "Email the link" }));
    expect(await within(table).findByTestId("emailed-note")).toHaveTextContent("123456");
    const sent = requests.find((r) => r.path === "/v1/visits/v8/signature-link-email")!;
    expect(sent.body).toMatchObject({ organizationId: ORG, recipientEmail: "parent@example.test", recipientName: "Synthetic Parent", recipientRole: "client", expiresInDays: 7 });
    expect(within(table).queryByTestId("signing-link")).toBeNull();                                // the link itself is never shown after a successful email
    fail = true;
    fireEvent.change(within(table).getByLabelText(/Email address/), { target: { value: "parent@example.test" } });
    fireEvent.click(within(table).getByRole("button", { name: "Email the link" }));
    expect(await within(table).findByTestId("signing-link")).toHaveTextContent(`confirm-visit#${"cd".repeat(32)}`);
    expect(within(table).getByText(/could not be sent/)).toBeInTheDocument();
  });
  it("the CSV button appears only with the export permission and asks the server for the file", async () => {
    const created: string[] = [];
    (URL as unknown as { createObjectURL: (b: Blob) => string }).createObjectURL = (b) => { created.push(String(b.size)); return "blob:x"; };
    (URL as unknown as { revokeObjectURL: () => void }).revokeObjectURL = () => {};
    const { requests } = renderPage({ reports: { visit_exceptions: [] } });
    fireEvent.click(await screen.findByRole("button", { name: "Download CSV" }, T));
    await waitFor(() => expect(requests.some((r) => r.query.get("format") === "csv")).toBe(true));
    expect(screen.getByRole("button", { name: "Download Excel" })).toBeInTheDocument(); expect(screen.getByRole("button", { name: "Print" })).toBeInTheDocument();
    cleanup();
    renderPage({ perms: ["visits.read", "visits.manage", "billing.visits.read"] });
    await screen.findByRole("heading", { name: "Open exceptions" }, T);
    expect(screen.queryByRole("button", { name: "Download CSV" })).toBeNull(); expect(screen.queryByRole("button", { name: "Download Excel" })).toBeNull();
  });
  it("Visits & EVV: the Needs action and Visit records screens carry the same bar; where verification reports are off only the two tabs that work are offered and no exception table is requested", async () => {
    const on = renderPage({ start: "/service-verification/reports?view=visits" });
    const bar = await screen.findByTestId("visits-evv-tabs", {}, T);
    await waitFor(() => expect(within(bar).getAllByRole("link").map((a) => a.textContent)).toEqual(expect.arrayContaining(["Needs action", "Visit records", "Signatures", "Corrections & audit"])), T);
    expect(within(bar).getByRole("link", { name: "Visit records" })).toHaveAttribute("aria-current", "page");
    expect(within(bar).getByRole("link", { name: "Time and signature register" })).toHaveAttribute("href", "/verification?report=time_signature_register");
    expect(on.requests.some((r) => r.path === "/v1/verification-reports/visit_exceptions")).toBe(false);   // exceptions are only read on the Needs action tab
    cleanup();
    const off = renderPage({ on: false, start: "/service-verification/reports?view=exceptions" });
    const bar2 = await screen.findByTestId("visits-evv-tabs", {}, T);
    expect(within(bar2).getAllByRole("link").map((a) => a.textContent).slice(0, 2)).toEqual(["Needs action", "Visit records"]);
    expect(within(bar2).queryByRole("link", { name: "Signatures" })).toBeNull();
    expect(screen.queryByRole("heading", { name: "Open exceptions" })).toBeNull();
    expect(off.requests.some((r) => r.path.startsWith("/v1/verification-reports/"))).toBe(false);
  }, 30000);
  it("permissions on the workspace: a reader sees the rows and their links but no review, resolve or signing-link actions; a person without visits.read sees nothing on any tab", async () => {
    const exception = { exceptionId: "e1", kind: "missing_punch", status: "open", openedAt: "2026-12-21T20:00:00Z", ageHours: 3, visitId: "v1", caregiverName: "Dana Okafor", clientName: "James O'Connell", serviceName: "Respite", scheduledStart: "2026-12-21T17:00:00Z", scheduledEnd: "2026-12-21T19:00:00Z" };
    renderPage({ perms: ["visits.read"], reports: { visit_exceptions: [exception] } });
    const row = await screen.findByTestId("report-row", {}, T);
    expect(within(row).getByTestId("open-record")).toHaveAttribute("href", "/visits/v1");
    expect(within(row).queryByRole("button", { name: "Start review" })).toBeNull(); expect(within(row).queryByRole("button", { name: "Resolve" })).toBeNull();
    cleanup();
    for (const start of ["/verification?report=unsigned_checkouts", "/verification?report=corrections_audit", "/service-verification/reports?view=exceptions"]) {
      const none = renderPage({ perms: ["clients.manage"], start });
      await screen.findByText(/do not have access|not allowed|no access|permission/i, undefined, T).catch(() => undefined);
      expect(none.requests.some((r) => r.path.startsWith("/v1/verification-reports/"))).toBe(false);
      cleanup();
    }
  }, 60000);
  it("a person without visit access sees nothing", async () => {
    renderPage({ perms: ["clients.manage"], start: "/verification" });
    await screen.findByText(/do not have access to this page/, undefined, T);
  });
});

describe("home label inventory and the printed label", () => {
  it("registers a batch, offers the supplier file with sticker IDs only, and lists stickers with their status", async () => {
    const labels = [
      { labelId: "l1", labelCode: "OGL-AAAAAAAA", status: "active", clientCode: "CL-7", locationName: "Client home", locationCity: "Synthetictown", installedAt: "2026-11-01T10:00:00Z", lastUsedAt: null, replacedByCode: null },
      { labelId: "l2", labelCode: "OGL-BBBBBBBB", status: "unassigned", clientCode: null, locationName: null, locationCity: null, installedAt: null, lastUsedAt: null, replacedByCode: null },
    ];
    const { requests } = renderPage({ start: "/verification?report=label_inventory", reports: { labels }, post: (r) => r.path === "/v1/home-labels" ? json(200, { batchId: "b1", codes: ["OGL-CCCCCCCC", "OGL-DDDDDDDD"] }) : null });
    await screen.findByText(/Register new stickers/, undefined, T);
    const rows = await screen.findAllByTestId("label-row");
    expect(rows).toHaveLength(2);
    expect(rows[0]).toHaveTextContent("OGL-AAAAAAAA");
    expect(rows[0]).toHaveTextContent("Client CL-7");
    expect(rows[1]).toHaveTextContent(/not assigned/);
    fireEvent.change(screen.getByLabelText("How many"), { target: { value: "2" } });
    fireEvent.click(screen.getByRole("button", { name: "Register stickers" }));
    await screen.findByText(/2 stickers registered/);
    expect(requests.find((r) => r.method === "POST" && r.path === "/v1/home-labels")!.body).toEqual({ organizationId: ORG, count: 2 });
    expect(screen.getByRole("button", { name: /Download the supplier file \(IDs only\)/ })).toBeInTheDocument();
  });
  it("Home stickers has its own menu entry and page: the three steps are written out, register works and each row says where Print is", async () => {
    const labels = [{ labelId: "l2", labelCode: "OGL-BBBBBBBB", status: "unassigned", clientCode: null, locationName: null, locationCity: null, installedAt: null, lastUsedAt: null, replacedByCode: null }];
    const { requests } = renderPage({ start: "/home-stickers", reports: { labels }, post: (r) => r.path === "/v1/home-labels" ? json(200, { batchId: "b1", codes: ["OGL-CCCCCCCC"] }) : null });
    await screen.findByRole("heading", { name: "Home stickers" }, T);
    const steps = await screen.findByTestId("sticker-steps");
    expect(steps).toHaveTextContent(/Register/);
    expect(steps).toHaveTextContent(/Print, copy link or change/);
    expect(steps).toHaveTextContent(/Service address and home label/);
    expect(screen.getAllByRole("link", { name: "Home stickers" }).length).toBeGreaterThan(0);
    const row = await screen.findByTestId("label-row");
    expect(within(row).getByRole("button", { name: "Print, copy link or change" })).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText("How many"), { target: { value: "1" } });
    fireEvent.click(screen.getByRole("button", { name: "Register stickers" }));
    await screen.findByText(/1 stickers registered/);
    expect(requests.find((r) => r.method === "POST" && r.path === "/v1/home-labels")!.body).toEqual({ organizationId: ORG, count: 1 });
  });
  it("Home stickers is not shown where the switch is off, and the menu has no link", async () => {
    renderPage({ start: "/home-stickers", on: false });
    await screen.findByText(/not turned on for your agency yet/, undefined, T);
    expect(screen.queryByRole("link", { name: "Home stickers" })).toBeNull();
  });
  it("a printed label shows the QR code, the sticker ID and an instruction: no client name or address; three layouts", () => {
    for (const layout of ["discreet", "agency", "large"] as const) {
      const { unmount, container } = render(<LabelSheet token={"cd".repeat(32)} code="OGL-AAAAAAAA" layout={layout} agencyName="Synthetic Care Co" accent="#0a7c86" />);
      const sheet = screen.getByTestId("label-sheet");
      expect(sheet).toHaveTextContent("OGL-AAAAAAAA");
      expect(qrStickerUrl("cd".repeat(32))).toBe(`${window.location.origin}/l?src=qr#${"cd".repeat(32)}`);
      expect(sheet).toHaveTextContent("Tap NFC to clock in or out");
      expect(sheet).toHaveTextContent("Scan QR to open this visit");
      expect(sheet).toHaveTextContent(layout === "agency" ? "Synthetic Care Co" : "Ogevia");
      expect(sheet.textContent).not.toMatch(/Way|Street|CL-|Client/);
      expect(container.querySelector("svg")).not.toBeNull();
      unmount();
    }
  });
  it("each sticker prints its OWN QR: different stickers give different codes, and one with no link falls back to the sign-in code", () => {
    const qr = (token?: string) => { const { container, unmount } = render(<LabelSheet {...(token ? { token } : {})} code="OGL-AAAAAAAA" layout="discreet" />); const d = [...container.querySelectorAll("svg path")].map((p) => p.getAttribute("d")).join("|"); unmount(); return d; };
    const a = qr("ab".repeat(32)), b = qr("cd".repeat(32)), none = qr();
    expect(a).toBeTruthy();
    expect(a).not.toBe(b);
    expect(a).not.toBe(none);
    expect(qr("ab".repeat(32))).toBe(a);
  });
});

describe("report usability: names, dates, the simplified register, signed visits", () => {
  const reg = { visitId: "v1", visitNumber: "V-1", serviceDate: "2026-12-21", caregiverName: "Dana Okafor", clientName: "Maria Hernandez", duplicateName: true, clientCode: "CL-0412", serviceName: "Respite care",
    scheduledStart: "2026-12-21T17:00:00Z", scheduledEnd: "2026-12-21T19:00:00Z", actualTimeIn: "2026-12-21T17:04:00Z", actualTimeOut: "2026-12-21T19:02:00Z", punchInMethod: "nfc", punchOutMethod: "manual",
    expectedStart: "home", expectedEnd: "home", locationIn: "within_range", locationOut: "outside_range", signatureStatus: "signed", signatureMethod: "drawn", signedAt: "2026-12-21T19:05:00Z", visitStatus: "signed" };
  it("the register shows only the essential columns, names first, readable agency-zone dates and times, and keeps every other field under Details", async () => {
    renderPage({ start: "/verification?report=time_signature_register", reports: { time_signature_register: [reg, { ...reg, visitId: "v2", clientName: undefined, duplicateName: undefined, clientCode: "CL-0999", actualTimeOut: null }] } });
    const table = await screen.findByRole("table", { name: "Visit time and signature register" }, T);
    expect(within(table).getAllByRole("columnheader").map((h) => h.textContent)).toEqual(["Client", "Caregiver", "Service date", "Scheduled time", "Actual in", "Actual out", "Signature status", "Action"]);
    const [first, second] = within(table).getAllByTestId("report-row");
    expect(first).toHaveTextContent("Maria Hernandez"); expect(first).toHaveTextContent("CL-0412");   // a shared name keeps its code, as the secondary identifier
    expect(first).toHaveTextContent("Dec 21, 2026"); expect(first).toHaveTextContent("9:00 AM – 11:00 AM"); expect(first).toHaveTextContent("9:04 AM"); expect(first).toHaveTextContent("Signed");
    expect(table.textContent).not.toMatch(/\d{4}-\d{2}-\d{2}T|Z\b/);
    expect(second).toHaveTextContent("Name not on file"); expect(second).toHaveTextContent("CL-0999");   // missing data is stated, nothing is invented
    expect(within(table).queryByText("nfc")).toBeNull();   // punch methods are not in the row
    fireEvent.click(within(first!).getByRole("button", { name: "Details" }));
    const details = await screen.findByTestId("row-details");
    for (const t of ["Punch in", "Punch out", "Expected start", "Location in", "Location out", "Signature method", "Visit status", "V-1", "Outside range"]) expect(details).toHaveTextContent(t);
    fireEvent.click(within(first!).getByRole("button", { name: "Hide details" }));
    expect(screen.queryByTestId("row-details")).toBeNull();
  });
  it("Visit exceptions: client name | caregiver | service | date | scheduled time | exception | action, with the review actions kept", async () => {
    renderPage({ reports: { visit_exceptions: [{ exceptionId: "e1", kind: "missing_punch", status: "open", openedAt: "2026-12-21T20:00:00Z", ageHours: 3, visitId: "v1", caregiverName: "Dana Okafor", clientName: "James O'Connell", clientCode: "CL-0377", serviceName: "Personal care", scheduledStart: "2026-12-21T17:00:00Z", scheduledEnd: "2026-12-21T19:00:00Z", actualTimeIn: null, actualTimeOut: null }] } });
    const table = await screen.findByRole("table", { name: "Visit exceptions" }, T);
    expect(within(table).getAllByRole("columnheader").map((h) => h.textContent)).toEqual(["Select", "Client", "Caregiver", "Service", "Date", "Scheduled time", "Exception", "Action"]);   // a reviewer also gets a leading selection column (bulk close, 0165)
    const row = within(table).getByTestId("report-row");
    expect(row).toHaveTextContent("James O'Connell"); expect(row).not.toHaveTextContent("CL-0377"); expect(row).toHaveTextContent("Dec 21, 2026"); expect(row).toHaveTextContent("9:00 AM – 11:00 AM"); expect(row).toHaveTextContent("Missing punch");
    expect(within(row).getByRole("button", { name: "Start review" })).toBeInTheDocument();
    expect(within(row).getByTestId("open-record").getAttribute("href")).toBe("/visits/v1");                           // the row opens its own visit
    expect(row).toHaveTextContent("Open: nobody has looked yet");
    expect(row).toHaveTextContent("Start review only marks that someone is looking. It does not correct anything.");   // review is not a correction
  });
  it("a role that never sees names keeps the code and is not told the name is missing", async () => {
    renderPage({ perms: ["visits.read", "visits.manage"], start: "/verification?report=time_signature_register", reports: { time_signature_register: [{ ...reg, clientName: undefined, duplicateName: undefined }] } });
    const row = await screen.findByTestId("report-row", {}, T);
    expect(row).toHaveTextContent("CL-0412"); expect(row).not.toHaveTextContent("Name not on file");
  });
  it("a signed visit is not listed under Waiting for a family signer; it is under Recently signed", async () => {
    const fam = (o: Record<string, unknown>) => ({ visitId: "x", visitNumber: "V", serviceDate: "2026-12-21", clientCode: "CL-1", clientName: "Ruth Waiting", caregiverName: "Dana Okafor", serviceName: "Respite", timeIn: "2026-12-21T17:00:00Z", timeOut: "2026-12-21T19:00:00Z", workedMinutes: 120, status: "needs_signature", signerName: "A Parent", signerRelationship: "parent", lastReminderAt: null, lastReminderStage: null, nextReminderAt: "2026-12-22T19:00:00Z", signedAt: null, needsOfficeFollowup: false, ...o });
    renderPage({ start: "/verification?report=unsigned_checkouts", reports: { unsigned_checkouts: [] }, extra: { "/v1/family-signing/unsigned": { visits: [fam({ visitId: "a" }), fam({ visitId: "b", clientName: "Sam Signed", status: "signed", signedAt: "2026-12-21T20:00:00Z" })] }, "/v1/family-signing/settings": { settings: { firstReminderHours: 24, secondReminderHours: 48, emailEnabled: true } } } });
    const waiting = await screen.findByRole("table", { name: "Waiting for a family signer" }, T);
    expect(waiting).toHaveTextContent("Ruth Waiting"); expect(waiting).not.toHaveTextContent("Sam Signed"); expect(waiting).not.toHaveTextContent("Signed (portal)");
    const signed = within(screen.getByTestId("recently-signed")).getByText("Sam Signed");
    expect(signed).toBeInTheDocument();
  });
});
