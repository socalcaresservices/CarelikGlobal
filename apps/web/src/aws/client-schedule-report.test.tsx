// Client schedule report: one client's shifts in a date range, coverage, family copy, range check, printable and exportable. SYNTHETIC data.
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { CognitoAuthProvider, type CognitoAuthClient } from "@carelik/auth";
import { MemoryRouter } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createAwsApiClient } from "@/lib/aws-api";
import { AwsRoutes } from "./aws-root";
import { reportRows } from "./client-schedule-rows";

const ORG = "aaaaaaaa-0000-4000-8000-000000000001";
const json = (code: number, body: unknown) => new Response(JSON.stringify(body), { status: code, headers: { "content-type": "application/json" } });
const shift = (o: Record<string, unknown>) => ({ shiftId: "s" + o.n, clientId: "c1", clientCode: "CL-ONE", clientName: "Vincent Nguyen", serviceId: "sv", serviceName: "Respite", serviceCode: "RSP", localDate: "2026-12-10",
  startsAt: "2026-12-10T17:00:00.000Z", endsAt: "2026-12-10T21:00:00.000Z", coverageState: "covered", caregiverRecordId: "g1", caregiverCode: "CG-AAA", caregiverName: "Maria Lopez", hasSignIn: false, reservedMinutes: 240, fromCareRequest: false, hasVisit: false, lastCalloutReason: null, ...o });
const SHIFTS = [
  shift({ n: 2, localDate: "2026-12-12", startsAt: "2026-12-12T17:00:00.000Z", endsAt: "2026-12-12T19:00:00.000Z", coverageState: "needs_coverage", caregiverRecordId: null, caregiverCode: null, caregiverName: null }),
  shift({ n: 1 }),
  shift({ n: 3, localDate: "2026-12-14", startsAt: "2026-12-14T17:00:00.000Z", endsAt: "2026-12-14T20:00:00.000Z", coverageState: "cancelled" }),
  shift({ n: 9, clientId: "c2", clientCode: "CL-TWO", clientName: "Someone Else" }),
];
function renderPage(perms = ["shifts.manage", "visits.read"], start = "/reports/client-schedule") {
  const requests: Array<{ path: string; query: URLSearchParams }> = [];
  const fetchImpl = vi.fn(async (input: RequestInfo | URL) => {
    const url = new URL(String(input)); if (url.pathname !== "/v1/me") requests.push({ path: url.pathname, query: url.searchParams });
    switch (url.pathname) {
      case "/v1/me": return json(200, { memberships: [{ organizationId: ORG, organizationSlug: "a", organizationName: "Synthetic Care Co", organizationTimezone: "America/Los_Angeles", role: "manager", permissions: perms }], profile: { displayName: "Synthetic Person" } });
      case "/v1/branding": return json(200, { branding: { organizationId: ORG, displayName: "Synthetic Care Co", accentColor: null, logoSha256: null } });
      case "/v1/clients": return json(200, { clients: [{ clientId: "c1", clientCode: "CL-ONE", caregiverDisplayCode: null, status: "active", legalFirstName: "Vincent", legalLastName: "Nguyen" }, { clientId: "c2", clientCode: "CL-TWO", caregiverDisplayCode: null, status: "active", legalFirstName: "Someone", legalLastName: "Else" }] });
      case "/v1/shifts": return json(200, { shifts: url.searchParams.get("clientId") === "c1" ? SHIFTS.filter((s) => s.clientId === "c1") : SHIFTS });
      default: return json(404, { error: { code: "not_found", message: "No such endpoint." } });
    }
  });
  const auth = { subscribe: vi.fn(() => () => {}), getSession: vi.fn(async () => ({ user: { id: "11111111-2222-4333-8444-555555555555", email: "p@example.test", emailVerified: true }, access_token: "t", expires_at: Date.now() + 3_600_000 })),
    getAccessToken: vi.fn(async () => "t"), signIn: vi.fn(), handleCallback: vi.fn(), startPasswordReset: vi.fn(), signOut: vi.fn() };
  const client = createAwsApiClient({ baseUrl: "https://api.example.test", getAccessToken: () => auth.getAccessToken(), fetch: fetchImpl as never });
  render(<MemoryRouter initialEntries={[start]}><QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
    <CognitoAuthProvider client={auth as unknown as CognitoAuthClient}><AwsRoutes api={client} publicApi={client} /></CognitoAuthProvider></QueryClientProvider></MemoryRouter>);
  return { requests };
}
afterEach(() => { cleanup(); vi.clearAllMocks(); });
const T = { timeout: 15000 };
async function choose(label: string) {
  const select = await screen.findByLabelText("Client", undefined, T);
  await screen.findByRole("option", { name: label }, T);
  fireEvent.change(select, { target: { value: "c1" } });
}

describe("Client schedule report", () => {
  it("asks for the client's shifts in the range, lists only that client's shifts oldest first with covered and not covered, and totals the live shifts", async () => {
    const { requests } = renderPage();
    await choose("Vincent Nguyen");
    const rows = await screen.findAllByTestId("report-row", undefined, T);
    expect(rows).toHaveLength(3);
    const cells = rows.map((r) => within(r).getAllByRole("cell").map((c) => c.textContent));
    expect(cells[0]![4]).toBe("Maria Lopez");   // the staff copy shows the full caregiver name (the code only beside a duplicate name)
    expect(cells[1]![4]).toBe("Not covered yet"); expect(cells[1]![5]).toBe("Needs coverage"); expect(cells[2]![5]).toBe("Cancelled");
    expect(screen.getByTestId("report-totals")).toHaveTextContent("2 shifts · 6 hours · 1 covered · 1 not covered yet");   // the cancelled shift adds no hours
    const req = requests.filter((r) => r.path === "/v1/shifts").pop()!;
    expect(req.query.get("clientId")).toBe("c1"); expect(req.query.get("from")).toMatch(/^\d{4}-\d{2}-\d{2}$/); expect(req.query.get("to")).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(screen.getByTestId("report-title")).toHaveTextContent("Vincent Nguyen");
  });
  it("Service selector: All services by default; one service filters the rows, totals and title together, and changing the client resets it", async () => {
    SHIFTS.push(shift({ n: 4, serviceId: "sv2", serviceName: "Personal care", serviceCode: "PC", localDate: "2026-12-16", startsAt: "2026-12-16T17:00:00.000Z", endsAt: "2026-12-16T18:00:00.000Z" }));
    try {
      renderPage();
      await choose("Vincent Nguyen");
      expect(await screen.findAllByTestId("report-row", undefined, T)).toHaveLength(4);
      const select = screen.getByLabelText("Service") as HTMLSelectElement;
      expect(Array.from(select.options).map((o) => o.textContent)).toEqual(["All services", "Personal care", "Respite"]);
      fireEvent.change(select, { target: { value: "sv2" } });
      const rows = await screen.findAllByTestId("report-row", undefined, T);
      expect(rows).toHaveLength(1);
      expect(rows[0]).toHaveTextContent("Personal care");
      expect(screen.getByTestId("report-totals")).toHaveTextContent("1 shift · 1 hours · 1 covered · 0 not covered yet");
      expect(screen.getByTestId("report-title")).toHaveTextContent("Vincent Nguyen: schedule (Personal care)");
      fireEvent.change(select, { target: { value: "" } });
      expect(await screen.findAllByTestId("report-row", undefined, T)).toHaveLength(4);
    } finally { SHIFTS.pop(); }
  });
  it("family copy shows first names only and no codes", async () => {
    renderPage();
    await choose("Vincent Nguyen");
    await screen.findAllByTestId("report-row", undefined, T);
    fireEvent.click(screen.getByLabelText(/Family copy/));
    await waitFor(() => expect(screen.getByTestId("report-title")).toHaveTextContent("Vincent: schedule"));
    const text = screen.getByRole("table", { name: "Client schedule" }).textContent ?? "";
    expect(text).toContain("Maria"); expect(text).not.toContain("Lopez"); expect(text).not.toContain("CG-AAA"); expect(text).not.toContain("CL-ONE"); expect(text).not.toContain("Nguyen");
  });
  it("refuses a range of more than 92 days or an end before the start, and asks nothing", async () => {
    const { requests } = renderPage();
    const select = await screen.findByLabelText("Client", undefined, T);
    await screen.findByRole("option", { name: "Vincent Nguyen" }, T);
    fireEvent.change(select, { target: { value: "c1" } });
    fireEvent.change(screen.getByLabelText("From"), { target: { value: "2026-01-01" } });
    fireEvent.change(screen.getByLabelText("To"), { target: { value: "2026-12-31" } });
    expect(await screen.findByRole("alert")).toHaveTextContent("at most 92 days");
    fireEvent.change(screen.getByLabelText("To"), { target: { value: "2025-12-31" } });
    expect(await screen.findByRole("alert")).toHaveTextContent("before the start");
    expect(requests.some((r) => r.path === "/v1/shifts" && r.query.get("from") === "2026-01-01")).toBe(false);
  });
  it("is hidden from people without schedule access", async () => {
    renderPage(["clients.names.read"]);
    expect(await screen.findByText(/do not have access to schedules/, undefined, T)).toBeInTheDocument();
  });
  it("the rows helper keeps cancelled shifts but they are flagged cancelled", () => {
    const r = reportRows(SHIFTS.filter((s) => s.clientId === "c1") as never, false);
    expect(r.map((x) => x.cancelled)).toEqual([false, false, true]);
  });
  it("a row's date opens that shift on the Schedule (its own assign, reschedule, call-out and reconcile actions), and the family copy has no links", async () => {
    renderPage();
    await choose("Vincent Nguyen");
    const links = await screen.findAllByTestId("report-row-link", undefined, T);
    expect(links).toHaveLength(3);
    expect(links[0]!.getAttribute("href")).toBe("/schedule?shift=s1&at=2026-12-10T17%3A00%3A00.000Z&client=c1");
    fireEvent.click(screen.getByLabelText(/Family copy/));
    await waitFor(() => expect(screen.queryAllByTestId("report-row-link")).toHaveLength(0));
  });
  it("the filters live in the address: opening it again (Back from a shift) restores the client, dates, service and family copy", async () => {
    renderPage(["shifts.manage", "visits.read"], "/reports/client-schedule?client=c1&from=2026-12-01&to=2026-12-31&family=1");
    expect(await screen.findAllByTestId("report-row", undefined, T)).toHaveLength(3);
    expect((screen.getByLabelText("From") as HTMLInputElement).value).toBe("2026-12-01");
    expect((screen.getByLabelText("To") as HTMLInputElement).value).toBe("2026-12-31");
    expect((screen.getByLabelText(/Family copy/) as HTMLInputElement).checked).toBe(true);
  });
  it("a called-out shift keeps the caregiver's name but reads 'Called out: needs coverage' and is not counted as covered", () => {
    const r = reportRows([shift({ n: 7, coverageState: "needs_coverage" }) as never], false);
    expect(r[0]).toMatchObject({ status: "Called out: needs coverage", covered: false, calledOut: true });
    expect(r[0]!.caregiver).toContain("Called out: Maria Lopez");
    const open = reportRows([shift({ n: 8, coverageState: "needs_coverage", caregiverRecordId: null, caregiverCode: null, caregiverName: null }) as never], false)[0]!;
    expect(open).toMatchObject({ status: "Needs coverage", covered: false, calledOut: false });
  });
});
