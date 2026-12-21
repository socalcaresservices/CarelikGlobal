// The Client Monthly Calendar report (/service-verification/reports?view=calendar): the Service selector beside Client and Month.
// All services or one of the client's services; it filters the calendar entries, authorised hours, caregiver summary, service totals, print header and the CSV. SYNTHETIC data only.
import { MemoryRouter } from "react-router-dom";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, describe, expect, it, vi } from "vitest";
import { useOrganization } from "@/providers/organization-provider";
import { ServiceVerificationBackendContext, type ServiceVerificationBackend } from "@/lib/sv-backend";
import { AwsApiContext } from "@/aws/aws-workspace";
import { ServiceVerificationReportsPage } from "./service-verification-reports-page";
import { getAgencyTimeZone } from "@/lib/service-verification";

vi.mock("@/providers/organization-provider", () => ({ useOrganization: vi.fn() }));
vi.mock("@/lib/supabase", () => ({ supabase: { rpc: vi.fn(), from: vi.fn() } }));
const mockedUseOrganization = vi.mocked(useOrganization);
const ORG = "11111111-1111-4111-8111-111111111111";
const C1 = "33333333-3333-4333-8333-333333333331";
const S_PC = "55555555-5555-4555-8555-555555555551";
const S_RS = "55555555-5555-4555-8555-555555555552";
const S_UNUSED = "55555555-5555-4555-8555-555555555553";
const parts = new Intl.DateTimeFormat("en-US", { timeZone: getAgencyTimeZone(), year: "numeric", month: "2-digit" }).formatToParts(new Date());
const MONTH = `${parts.find((x) => x.type === "year")!.value}-${parts.find((x) => x.type === "month")!.value}`;

const visit = (n: number, serviceId: string, serviceName: string, caregiverId: string, caregiver: string, day: string, minutes: number) => ({
  id: `22222222-2222-4222-8222-22222222222${n}`, visit_number: `V-${n}`, client_id: C1, client_code: "CL-001", client_legal_name: "Robin Unique",
  caregiver_user_id: caregiverId, caregiver_name: caregiver, service_id: serviceId, service_name: serviceName,
  service_date: `${MONTH}-${day}`, time_in: `${MONTH}-${day}T13:00:00.000Z`, time_out: `${MONTH}-${day}T14:00:00.000Z`, worked_minutes: minutes, verified_minutes: minutes, billable_minutes: minutes,
  status: "signed" as const, authorization_status: "within_authorization", signed_at: `${MONTH}-${day}T14:05:00.000Z`, original_visit_id: null, is_corrected: false,
  month_to_date_before_minutes: 0, month_to_date_after_minutes: minutes, remaining_minutes: 100, client_name_duplicate: false,
});
const VISITS = [
  visit(1, S_PC, "Personal Care", "44444444-4444-4444-8444-444444444441", "Alex Kim", "03", 60),
  visit(2, S_RS, "Respite", "44444444-4444-4444-8444-444444444442", "Blake Lee", "04", 120),
];
const row = (serviceId: string, serviceName: string, lineage: string, authorized: number, worked: number) => ({
  clientId: C1, clientCode: "CL-001", serviceId, serviceCode: serviceName.slice(0, 3).toUpperCase(), serviceName, authorizationLineageId: lineage, authorizationVersion: 1,
  authorizationPeriodStart: "2026-01-01", authorizationPeriodEnd: "2036-12-31", authorizedMinutes: authorized, workedMinutes: worked, verifiedMinutes: worked, billableMinutes: worked,
  reservedMinutes: 0, remainingMinutes: authorized - worked, reviewMinutes: 0, visitCount: 1, hoursLeftMinutes: authorized - worked,
});
const SUMMARY = [row(S_PC, "Personal Care", "l1", 1200, 60), row(S_RS, "Respite", "l2", 2400, 120), row(S_UNUSED, "Adult Day", "l3", 600, 0)];

function setup(post?: ReturnType<typeof vi.fn>, visits: unknown[] = VISITS) {
  mockedUseOrganization.mockReturnValue({ activeOrganizationId: ORG, activeOrganization: { displayName: "Acme Care" }, hasPermission: vi.fn(() => true) } as never);
  const backend = {
    kind: post ? "aws" : "supabase",
    listVisits: vi.fn().mockResolvedValue(visits),
    getLetterhead: vi.fn().mockResolvedValue({ legal_name: "Acme Care LLC", display_name: "Acme Care" }),
    listClientLocations: vi.fn().mockResolvedValue([]),
    listCorrections: vi.fn().mockResolvedValue([]),
    listMonthlyServiceSummary: vi.fn(async () => SUMMARY),
  } as unknown as ServiceVerificationBackend;
  const tree = (
    <MemoryRouter initialEntries={["/service-verification/reports?view=calendar"]}>
      <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
        <ServiceVerificationBackendContext.Provider value={backend}><ServiceVerificationReportsPage /></ServiceVerificationBackendContext.Provider>
      </QueryClientProvider>
    </MemoryRouter>
  );
  render(post ? <AwsApiContext.Provider value={{ get: vi.fn(async () => ({})), post } as never}>{tree}</AwsApiContext.Provider> : tree);
}
const chooseClient = async () => {
  const select = await screen.findByLabelText("Calendar client");
  await waitFor(() => expect(within(select).getAllByRole("option").length).toBeGreaterThan(1));
  fireEvent.change(select, { target: { value: C1 } });
  await screen.findByRole("grid");
  // The Service options come from the client's authorisations: wait until all three are offered before choosing one.
  await waitFor(() => expect(within(screen.getByTestId("calendar-service")).getAllByRole("option")).toHaveLength(4));
};
// Text on the page outside the Service dropdown's own options.
const shown = (text: string) => screen.queryAllByText(text).filter((e) => e.tagName !== "OPTION");
afterEach(() => cleanup());

describe("Client Monthly Calendar: Service selector", () => {
  it("sits beside Client and Month; offers All services and each service of the selected client (including one with no visits)", async () => {
    setup();
    const service = await screen.findByTestId("calendar-service");
    expect(service).toBeDisabled(); // no client yet
    expect(service.closest("label")!.parentElement).toBe(screen.getByLabelText("Calendar client").closest("label")!.parentElement);
    expect(service.closest("label")!.parentElement).toBe(screen.getByLabelText("Calendar month").closest("label")!.parentElement);
    await chooseClient();
    await waitFor(() => expect(within(service).getAllByRole("option").map((o) => o.textContent)).toEqual(["All services", "Adult Day", "Personal Care", "Respite"]));
    expect(service).toBeEnabled();
    expect(service).toHaveValue("");
  });

  it("All services shows every service; one service filters the calendar entries, authorised hours, caregiver summary and service totals; All restores them", async () => {
    setup();
    await chooseClient();
    const grid = screen.getByRole("grid");
    expect(await within(grid).findByText("Personal Care")).toBeInTheDocument();
    expect(within(grid).getByText("Respite")).toBeInTheDocument();
    const authorised = () => screen.getByTestId("authorised-hours");
    expect(within(authorised()).getAllByRole("listitem")).toHaveLength(3);
    expect(screen.getByText(/Total worked this month: 3 hr/)).toBeInTheDocument();
    expect(screen.getAllByText("Alex Kim").length).toBeGreaterThan(0);
    expect(screen.getAllByText("Blake Lee").length).toBeGreaterThan(0);

    fireEvent.change(screen.getByTestId("calendar-service"), { target: { value: S_RS } });
    await waitFor(() => expect(within(screen.getByRole("grid")).queryByText("Personal Care")).toBeNull());
    expect(within(screen.getByRole("grid")).getByText("Respite")).toBeInTheDocument();
    expect(within(authorised()).getAllByRole("listitem").map((li) => li.textContent)).toEqual(["Respite — Authorised: 40 h"]);
    expect(screen.getByText(/Total worked this month: 2 hr/)).toBeInTheDocument();
    expect(shown("Alex Kim")).toHaveLength(0);           // the caregiver who only did Personal Care leaves the caregiver summary
    expect(screen.getAllByText("Blake Lee").length).toBeGreaterThan(0);
    expect(shown("Adult Day")).toHaveLength(0);          // another service's totals are gone
    expect(screen.getByText("Service: Respite")).toBeInTheDocument(); // print / PDF header names the selection

    fireEvent.change(screen.getByTestId("calendar-service"), { target: { value: "" } });
    expect(await within(screen.getByRole("grid")).findByText("Personal Care")).toBeInTheDocument();
    expect(screen.getByText("Service: All services")).toBeInTheDocument();
    expect(screen.getByText(/Total worked this month: 3 hr/)).toBeInTheDocument();
  });

  it("a service with no visits selects an empty calendar that still shows its authorised hours (never another service's)", async () => {
    setup();
    await chooseClient();
    fireEvent.change(screen.getByTestId("calendar-service"), { target: { value: S_UNUSED } });
    await waitFor(() => expect(within(screen.getByTestId("authorised-hours")).getAllByRole("listitem").map((li) => li.textContent)).toEqual(["Adult Day — Authorised: 10 h"]));
    const grid = screen.getByRole("grid");
    expect(within(grid).queryByText("Personal Care")).toBeNull();
    expect(within(grid).queryByText("Respite")).toBeNull();
    expect(screen.getByText(/Total worked this month: 0 min|Total worked this month: 0/)).toBeInTheDocument();
  });

  it("choosing another client resets the Service to All services", async () => {
    setup();
    await chooseClient();
    fireEvent.change(screen.getByTestId("calendar-service"), { target: { value: S_PC } });
    expect(screen.getByTestId("calendar-service")).toHaveValue(S_PC);
    fireEvent.change(screen.getByLabelText("Calendar client"), { target: { value: "" } });
    expect(screen.getByTestId("calendar-service")).toHaveValue("");
  });

  it("the server-made CSV is requested for the chosen service only (and for all services when none is chosen)", async () => {
    const post = vi.fn(async () => ({ filename: "client-service-calendar.csv", csv: "x", rowCount: 1 }));
    URL.createObjectURL = vi.fn(() => "blob:x"); URL.revokeObjectURL = vi.fn();
    setup(post);
    await chooseClient();
    const exportBtn = () => screen.findByRole("button", { name: /Export CSV/ });
    fireEvent.click(await exportBtn());
    await waitFor(() => expect(post).toHaveBeenCalledTimes(1));
    expect((post.mock.calls[0] as unknown[])[1]).toMatchObject({ report: "client_service_calendar", params: { clientId: C1 } });
    expect(((post.mock.calls[0] as unknown[])[1] as { params: Record<string, unknown> }).params).not.toHaveProperty("serviceId");
    fireEvent.change(screen.getByTestId("calendar-service"), { target: { value: S_RS } });
    fireEvent.click(await exportBtn());
    await waitFor(() => expect(post).toHaveBeenCalledTimes(2));
    expect((post.mock.calls[1] as unknown[])[1]).toMatchObject({ report: "client_service_calendar", params: { clientId: C1, serviceId: S_RS } });
  });

  it("the browser-made CSV (older build) contains only the chosen service's row", async () => {
    let saved = "";
    const RealBlob = Blob;
    vi.stubGlobal("Blob", class extends RealBlob { constructor(parts: BlobPart[], o?: BlobPropertyBag) { super(parts, o); saved = parts.map(String).join(""); } });
    URL.createObjectURL = vi.fn(() => "blob:x"); URL.revokeObjectURL = vi.fn();
    setup();
    await chooseClient();
    fireEvent.change(screen.getByTestId("calendar-service"), { target: { value: S_PC } });
    fireEvent.click(await screen.findByRole("button", { name: /Export CSV/ }));
    await waitFor(() => expect(saved).not.toBe(""));
    expect(saved).toContain("Personal Care");
    expect(saved).not.toContain("Respite");
    expect(saved).not.toContain("Adult Day");
    vi.unstubAllGlobals();
  });

  it("C2.6: a day entry says when it includes office-corrected times, and only then", async () => {
    setup(undefined, [{ ...VISITS[0]!, is_corrected: true }, VISITS[1]!]);
    await chooseClient();
    const marks = await screen.findAllByTestId("calendar-corrected");
    expect(marks).toHaveLength(1);                                            // the Respite day was not corrected
    expect(marks[0]!.closest("div")).toHaveTextContent("Personal Care");
  });
});
