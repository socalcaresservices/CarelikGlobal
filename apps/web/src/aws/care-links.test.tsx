// Token links: the token lives in the URL fragment (never sent to the web
// server / CloudFront logs) and public calls carry no Authorization header.
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { describe, expect, it, vi } from "vitest";
import { createAwsApiClient, createAwsPublicApiClient } from "@/lib/aws-api";
import { PublicCareOfferPage, PublicCareRequestPage } from "./care-public-pages";

// Staff permissions for the page under test: everything by default; a test can narrow them.
let grants: string[] | "all" = "all";
vi.mock("@/providers/organization-provider", () => ({ useOrganization: () => ({ activeOrganizationId: "aaaaaaaa-0000-4000-8000-000000000001", hasPermission: (key: string) => grants === "all" || grants.includes(key) }) }));
vi.mock("./readiness/matching-panel", () => ({ MatchingPanel: () => null }));   // opening a request renders the matcher, which needs the full app provider
import { CareRequestsPage } from "./care-requests-page";
import { FamilyLinkSection } from "./family-link-section";

const TOKEN = "cd".repeat(32);
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

function harness(handler: (url: URL, init: RequestInit) => Response) {
  const calls: Array<{ url: URL; init: RequestInit }> = [];
  const fetchImpl = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(String(input));
    calls.push({ url, init: init ?? {} });
    return handler(url, init ?? {});
  });
  return { calls, fetchImpl: fetchImpl as unknown as typeof fetch };
}

function renderAt(path: string, element: JSX.Element, routePath: string) {
  render(
    <MemoryRouter initialEntries={[path]}>
      <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
        <Routes>
          <Route path={routePath} element={element} />
        </Routes>
      </QueryClientProvider>
    </MemoryRouter>,
  );
}

describe("public care links", () => {
  it("reads the portal token from the fragment and calls the API anonymously", async () => {
    const h = harness(() => json({ services: [{ organizationName: "Synthetic Care Co", clientCode: "TEST-C01", serviceId: "s1", serviceCode: "RSP", serviceName: "Respite", periodEnd: "2026-12-31" }] }));
    renderAt("/care#" + TOKEN, <PublicCareRequestPage api={createAwsPublicApiClient("https://api.example.test", h.fetchImpl)} />, "/care");
    expect(await screen.findByText(/Synthetic Care Co/)).toBeInTheDocument();
    expect(h.calls[0]!.url.pathname).toBe("/v1/public/care-portals/" + TOKEN);
    expect((h.calls[0]!.init.headers as Record<string, string>).authorization).toBeUndefined();
  });

  it("a token in the path (old format) or a malformed fragment is not accepted and nothing is called", async () => {
    const h = harness(() => json({}));
    renderAt("/care/" + TOKEN, <PublicCareRequestPage api={createAwsPublicApiClient("https://api.example.test", h.fetchImpl)} />, "/care/*");
    renderAt("/care#not-a-token", <PublicCareRequestPage api={createAwsPublicApiClient("https://api.example.test", h.fetchImpl)} />, "/care");
    expect(await screen.findAllByText(/invalid or no longer active/)).toHaveLength(2);
    expect(h.calls).toHaveLength(0);
  });

  it("a revoked/expired link (API 404) shows the invalid-link message", async () => {
    const h = harness(() => json({ error: { code: "not_found", message: "This link is not valid or is no longer active" } }, 404));
    renderAt("/care-offer#" + TOKEN, <PublicCareOfferPage api={createAwsPublicApiClient("https://api.example.test", h.fetchImpl)} />, "/care-offer");
    expect(await screen.findByText(/invalid or no longer active/)).toBeInTheDocument();
  });
});

const OFFER = (status: string) => ({ offer: { offerId: "o1", status, serviceCode: "RSP", serviceName: "Respite", startsAt: "2026-10-20T18:00:00Z", endsAt: "2026-10-20T22:00:00Z", clientLabel: "TEST-C01" } });

describe("public link actions never fail silently", () => {
  it("offer response refused by the API (409) shows the API message and refreshes the offer", async () => {
    let gets = 0;
    const h = harness((url, init) => {
      if (init.method === "POST") return json({ error: { code: "conflict", message: "This opportunity is no longer open" } }, 409);
      gets += 1;
      return json(OFFER("sent"));
    });
    renderAt("/care-offer#" + TOKEN, <PublicCareOfferPage api={createAwsPublicApiClient("https://api.example.test", h.fetchImpl)} />, "/care-offer");
    fireEvent.click(await screen.findByRole("button", { name: "I’m available" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("This opportunity is no longer open");
    await waitFor(() => expect(gets).toBe(2));
  });

  it("a network failure on Not available shows a retry message, not nothing", async () => {
    const fetchImpl = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
      if (init?.method === "POST") throw new TypeError("Failed to fetch");
      return json(OFFER("sent"));
    }) as unknown as typeof fetch;
    renderAt("/care-offer#" + TOKEN, <PublicCareOfferPage api={createAwsPublicApiClient("https://api.example.test", fetchImpl)} />, "/care-offer");
    fireEvent.click(await screen.findByRole("button", { name: "Not available" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Could not reach Ogevia");
  });

  it("a failed call-out (I can no longer work this shift) shows the error", async () => {
    const h = harness((_url, init) => init.method === "POST"
      ? json({ error: { code: "not_found", message: "This link is not valid or is no longer active" } }, 404)
      : json(OFFER("assigned")));
    renderAt("/care-offer#" + TOKEN, <PublicCareOfferPage api={createAwsPublicApiClient("https://api.example.test", h.fetchImpl)} />, "/care-offer");
    fireEvent.change(await screen.findByPlaceholderText("Reason if you can no longer work"), { target: { value: "sick" } });
    fireEvent.click(screen.getByRole("button", { name: "I can no longer work this shift" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("not valid or is no longer active");
    expect(h.calls.find((c) => c.init.method === "POST")!.url.pathname).toBe("/v1/public/care-offers/" + TOKEN + "/cancel-assignment");
  });

  it("a successful response shows no error", async () => {
    let status = "sent";
    const h = harness((_url, init) => {
      if (init.method === "POST") { status = "available"; return json({ status }); }
      return json(OFFER(status));
    });
    renderAt("/care-offer#" + TOKEN, <PublicCareOfferPage api={createAwsPublicApiClient("https://api.example.test", h.fetchImpl)} />, "/care-offer");
    fireEvent.click(await screen.findByRole("button", { name: "I’m available" }));
    expect(await screen.findByText(/Availability sent/)).toBeInTheDocument();
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("a failed client cancellation shows the error on that request", async () => {
    const h = harness((url) => {
      if (url.pathname.endsWith("/cancel")) return json({ error: { code: "conflict", message: "This request can no longer be cancelled here" } }, 409);
      if (url.pathname.endsWith("/requests")) return json({ requests: [REQ("r1", "requested")] });
      return json(PORTAL);
    });
    renderAt("/care#" + TOKEN, <PublicCareRequestPage api={createAwsPublicApiClient("https://api.example.test", h.fetchImpl)} />, "/care");
    fireEvent.click(await screen.findByRole("button", { name: "Cancel request" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("can no longer be cancelled here");
  });
});

const PORTAL = { services: [{ organizationName: "Synthetic Care Co", clientCode: "TEST-C01", serviceId: "s1", serviceCode: "RSP", serviceName: "Respite", periodEnd: "2026-12-31" }] };
const REQ = (requestId: string, status: string, extra: Record<string, unknown> = {}) =>
  ({ requestId, status, serviceCode: "RSP", serviceName: "Respite", startsAt: new Date(Date.now() + 5 * 86_400_000).toISOString(), endsAt: new Date(Date.now() + 5 * 86_400_000 + 4 * 3_600_000).toISOString(), shortNotice: false, caregiverName: null, ...extra });

describe("reusable client link: returning to the link shows its requests", () => {
  it("a reopened link lists existing requests with status and caregiver, without knowing any request id", async () => {
    const h = harness((url) => url.pathname.endsWith("/requests")
      ? json({ requests: [REQ("r1", "assigned", { caregiverName: "Test" }), REQ("r2", "coverage_needed", { shortNotice: true }), REQ("r3", "client_cancelled")] })
      : json(PORTAL));
    renderAt("/care#" + TOKEN, <PublicCareRequestPage api={createAwsPublicApiClient("https://api.example.test", h.fetchImpl)} />, "/care");
    expect(await screen.findByText("Assigned caregiver:")).toBeInTheDocument();
    expect(screen.getByText("coverage needed")).toBeInTheDocument();
    expect(screen.getByText("short notice")).toBeInTheDocument();
    expect(screen.getByText("client cancelled")).toBeInTheDocument();
    // Cancel offered only for open requests (not the cancelled one).
    expect(screen.getAllByRole("button", { name: "Cancel request" })).toHaveLength(2);
    const list = h.calls.find((c) => c.url.pathname === "/v1/public/care-portals/" + TOKEN + "/requests")!;
    expect((list.init.headers as Record<string, string>).authorization).toBeUndefined();
  });

  it("cancelling from the list cancels that request and refreshes the list", async () => {
    let status = "requested";
    const h = harness((url) => {
      if (url.pathname.endsWith("/r1/cancel")) { status = "client_cancelled"; return json({ status }); }
      if (url.pathname.endsWith("/requests")) return json({ requests: [REQ("r1", status)] });
      return json(PORTAL);
    });
    renderAt("/care#" + TOKEN, <PublicCareRequestPage api={createAwsPublicApiClient("https://api.example.test", h.fetchImpl)} />, "/care");
    fireEvent.click(await screen.findByRole("button", { name: "Cancel request" }));
    expect(await screen.findByText("client cancelled")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Cancel request" })).toBeNull();
    expect(h.calls.some((c) => c.url.pathname === "/v1/public/care-portals/" + TOKEN + "/requests/r1/cancel")).toBe(true);
  });

  it("a new request appears in the list and the form clears", async () => {
    const created: unknown[] = [];
    const h = harness((url, init) => {
      if (url.pathname.endsWith("/requests") && init.method === "POST") { created.push(REQ("r9", "requested")); return json({ request: { requestId: "r9" } }, 201); }
      if (url.pathname.endsWith("/requests")) return json({ requests: created });
      return json(PORTAL);
    });
    renderAt("/care#" + TOKEN, <PublicCareRequestPage api={createAwsPublicApiClient("https://api.example.test", h.fetchImpl)} />, "/care");
    expect(await screen.findByText("No requests yet.")).toBeInTheDocument();
    fireEvent.change(screen.getByDisplayValue("Select service"), { target: { value: "s1" } });
    const [start, end] = document.querySelectorAll('input[type="datetime-local"]');
    fireEvent.change(start!, { target: { value: "2026-10-20T11:00" } });
    fireEvent.change(end!, { target: { value: "2026-10-20T15:00" } });
    fireEvent.click(screen.getByRole("button", { name: "Request care" }));
    expect(await screen.findByRole("status")).toHaveTextContent("Request received");
    expect(await screen.findByText("requested")).toBeInTheDocument();
    expect((start as HTMLInputElement).value).toBe("");
  });
});

describe("staff care-request page link handling", () => {
  it("shows the one family link (never a second) and can revoke a client's links", async () => {
    const h = harness((url, init) => {
      if (url.pathname === "/v1/care-portals/clients") return json({ clients: [{ clientId: "c1", clientCode: "TEST-C01" }] });
      if (url.pathname === "/v1/care-portals" && init.method === "POST") return json({ portal: { portalId: "p1", token: TOKEN, created: true, needsReplace: false } });
      if (url.pathname === "/v1/care-portals/revoke") return json({ revoked: 1 });
      if (url.pathname === "/v1/care-requests") return json({ requests: [] });
      if (url.pathname === "/v1/care-notifications") return json({ notifications: [] });
      if (url.pathname === "/v1/care-alert-staff") return json({ staff: [] });
      return json({});
    });
    const api = createAwsApiClient({ baseUrl: "https://api.example.test", getAccessToken: async () => "synthetic", fetch: h.fetchImpl });
    renderAt("/clients/c1", <FamilyLinkSection api={api} clientId="c1" />, "/clients/c1");
    fireEvent.click(screen.getByRole("button", { name: "Show family link" }));
    await waitFor(() => expect(screen.getByDisplayValue(window.location.origin + "/family#" + TOKEN)).toBeInTheDocument());
    const asked = h.calls.find((c) => c.url.pathname === "/v1/care-portals" && c.init.method === "POST")!;
    expect(JSON.parse(String(asked.init.body))).toEqual({ organizationId: "aaaaaaaa-0000-4000-8000-000000000001", clientId: "c1", replace: false });
    fireEvent.click(screen.getByRole("button", { name: "Revoke this client's links" }));
    expect(await screen.findByText(/1 link\(s\) revoked/)).toBeInTheDocument();
    const revoke = h.calls.find((c) => c.url.pathname === "/v1/care-portals/revoke")!;
    expect(JSON.parse(String(revoke.init.body))).toEqual({ organizationId: "aaaaaaaa-0000-4000-8000-000000000001", clientId: "c1" });
  });
});

describe("staff: the family link is permanent", () => {
  const staffApi = (portal: Record<string, unknown>, calls: Array<{ url: URL; init: RequestInit }>) => {
    const h = harness((url, init) => {
      if (url.pathname === "/v1/care-portals/clients") return json({ clients: [{ clientId: "c1", clientCode: "TEST-C01" }] });
      if (url.pathname === "/v1/care-portals" && init.method === "POST") return json({ portal });
      if (url.pathname === "/v1/care-requests") return json({ requests: [{ requestId: "q1", clientCode: "TEST-C01", serviceCode: "RSP", serviceName: "Respite", startsAt: new Date(Date.now() + 5 * 86_400_000).toISOString(), endsAt: new Date(Date.now() + 5 * 86_400_000 + 36e6).toISOString(), requestedMinutes: 600, status: "requested", shortNotice: false, availableCount: 0, awaitingCount: 0, assignedCaregiverName: null, officeReviewFlag: "Duration exceeds 8-hour policy" }] });
      if (url.pathname === "/v1/care-notifications") return json({ notifications: [] });
      if (url.pathname === "/v1/care-alert-staff") return json({ staff: [] });
      return json({});
    });
    calls.push(...h.calls);
    return { api: createAwsApiClient({ baseUrl: "https://api.example.test", getAccessToken: async () => "synthetic", fetch: h.fetchImpl }), h };
  };
  it("an existing link is shown again with a plain explanation, and a legacy link says it must be replaced once", async () => {
    const { api } = staffApi({ portalId: "p1", token: TOKEN, created: false, needsReplace: false }, []);
    renderAt("/clients/c1", <FamilyLinkSection api={api} clientId="c1" />, "/clients/c1");
    fireEvent.click(screen.getByRole("button", { name: "Show family link" }));
    expect(await screen.findByText(/already has a family link/)).toBeInTheDocument();
    expect(screen.getByDisplayValue(window.location.origin + "/family#" + TOKEN)).toBeInTheDocument();
  });
  it("a link made before permanent links cannot be shown and says to replace it", async () => {
    const { api } = staffApi({ portalId: "p1", token: null, created: false, needsReplace: true }, []);
    renderAt("/clients/c1", <FamilyLinkSection api={api} clientId="c1" />, "/clients/c1");
    fireEvent.click(screen.getByRole("button", { name: "Show family link" }));
    expect(await screen.findByText(/Replace it once/)).toBeInTheDocument();
    expect(screen.queryByLabelText("Family link")).toBeNull();
  });
  it("Replace sends replace: true only after the administrator confirms", async () => {
    const { api, h } = staffApi({ portalId: "p2", token: TOKEN, created: true, needsReplace: false }, []);
    const confirm = vi.spyOn(window, "confirm").mockReturnValueOnce(false).mockReturnValueOnce(true);
    renderAt("/clients/c1", <FamilyLinkSection api={api} clientId="c1" />, "/clients/c1");
    fireEvent.click(screen.getByRole("button", { name: "Replace link" }));
    expect(h.calls.some((c) => c.url.pathname === "/v1/care-portals" && c.init.method === "POST")).toBe(false);
    fireEvent.click(screen.getByRole("button", { name: "Replace link" }));
    await waitFor(() => expect(h.calls.find((c) => c.url.pathname === "/v1/care-portals" && c.init.method === "POST")).toBeTruthy());
    expect(JSON.parse(String(h.calls.find((c) => c.url.pathname === "/v1/care-portals" && c.init.method === "POST")!.init.body)).replace).toBe(true);
    confirm.mockRestore();
  });
  it("a request that exceeds the 8-hour policy is flagged for the office", async () => {
    const { api } = staffApi({ portalId: "p1", token: TOKEN, created: false, needsReplace: false }, []);
    renderAt("/care-requests", <CareRequestsPage api={api} />, "/care-requests");
    expect(await screen.findByTestId("office-review-flag")).toHaveTextContent("Duration exceeds 8-hour policy");
  });
});

const hrs = (h: number) => new Date(Date.now() + h * 3_600_000).toISOString();
const visit = (coverage: string, startH: number, name: string | null = null) => ({ startsAt: hrs(startH), endsAt: hrs(startH + 4), coverage, caregiverFirstName: name });
const FAMILY = (schedule: unknown[]) => ({ ...PORTAL, family: { organizationName: "Synthetic Care Co", clientName: "William", schedule } });

describe("Family Portal: schedule and coverage beside requests", () => {
  const open = (body: unknown) => {
    const h = harness((url) => url.pathname.endsWith("/requests") ? json({ requests: [] }) : json(body));
    renderAt("/family#" + TOKEN, <PublicCareRequestPage api={createAwsPublicApiClient("https://api.example.test", h.fetchImpl)} />, "/family");
    return h;
  };
  it("shows the client, the agency, the next-7-days coverage and each visit's status with the caregiver's first name", async () => {
    open(FAMILY([visit("covered", 30, "Maria"), visit("covered", 80, "Maria"), visit("cancelled", 100), visit("covered", 24 * 6, "Ana"), visit("covered", 24 * 6.5, "Ana"), visit("covered", 24 * 9, "Ana")]));
    expect(await screen.findByText("William")).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Synthetic Care Co" })).toBeInTheDocument();
    expect(screen.getByTestId("coverage-summary")).toHaveTextContent("Next 7 Days: 4 of 4 visits covered");   // cancelled and day-9 visits are not in the 7-day count
    expect(screen.getAllByText(/Covered by Maria/)).toHaveLength(2);
    expect(screen.getByText(/Cancelled/)).toBeInTheDocument();
    expect(screen.queryByTestId("urgent-banner")).toBeNull();
    expect(screen.getByRole("heading", { name: "Request care" })).toBeInTheDocument();   // requests live on the same page
    expect(screen.queryByRole("link")).toBeNull();                                       // no second menu or link
  });
  it("an uncovered visit within 48 hours is announced, highlighted and listed first; a later uncovered visit is not", async () => {
    open(FAMILY([visit("covered", 5, "Maria"), visit("not_covered", 40), visit("not_covered", 100)]));
    expect(await screen.findByTestId("urgent-banner")).toHaveTextContent("A visit in the next 48 hours has no caregiver yet.");
    const items = screen.getAllByRole("listitem").filter((li) => li.hasAttribute("data-coverage"));
    expect(items.map((li) => li.getAttribute("data-coverage"))).toEqual(["not_covered", "covered", "not_covered"]);
    expect(items[0]).toHaveAttribute("data-urgent", "true");
    expect(items[2]).not.toHaveAttribute("data-urgent");
    expect(screen.getByTestId("coverage-summary")).toHaveTextContent("1 of 3 visits covered");
    expect(screen.getAllByText(/Not Covered Yet/)).toHaveLength(2);
  });
  it("with nothing scheduled it says so, and it still works without the schedule fields (migration not applied yet)", async () => {
    const { unmount } = render(<div />);
    unmount();
    open(FAMILY([]));
    expect(await screen.findByText("Next 7 Days: no visits scheduled")).toBeInTheDocument();
    expect(screen.getByText("No upcoming visits are scheduled.")).toBeInTheDocument();
  });
  it("an older response without the family fields still shows the request form and history", async () => {
    open(PORTAL);
    expect(await screen.findByRole("heading", { name: "Request care" })).toBeInTheDocument();
    expect(screen.queryByTestId("coverage-summary")).toBeNull();
  });
});

describe("Family Portal: the 8-hour maximum", () => {
  const form = async (post: () => Response = () => json({ request: { requestId: "r9" } }, 201)) => {
    const h = harness((url, init) => url.pathname.endsWith("/requests") ? (init.method === "POST" ? post() : json({ requests: [] })) : json(FAMILY([])));
    renderAt("/family#" + TOKEN, <PublicCareRequestPage api={createAwsPublicApiClient("https://api.example.test", h.fetchImpl)} />, "/family");
    await screen.findByRole("heading", { name: "Request care" });
    fireEvent.change(screen.getByDisplayValue("Select service"), { target: { value: "s1" } });
    const [start, end] = Array.from(document.querySelectorAll('input[type="datetime-local"]')) as HTMLInputElement[];
    return { h, start: start!, end: end! };
  };
  it("the end picker is capped at 8 hours after the start", async () => {
    const { start, end } = await form();
    fireEvent.change(start, { target: { value: "2030-01-10T09:00" } });
    expect(end.min).toBe("2030-01-10T09:00");
    expect(end.max).toBe("2030-01-10T17:00");
  });
  it("9 hours (or 147 hours) shows the message, blocks the button and sends nothing; exactly 8 hours is allowed", async () => {
    const { h, start, end } = await form();
    fireEvent.change(start, { target: { value: "2030-01-10T09:00" } });
    fireEvent.change(end, { target: { value: "2030-01-10T18:00" } });
    expect(screen.getByRole("alert")).toHaveTextContent("Maximum request length is 8 hours.");
    const button = screen.getByRole("button", { name: "Request care" });
    expect(button).toBeDisabled();
    fireEvent.click(button);
    fireEvent.change(end, { target: { value: "2030-01-16T12:00" } });
    expect(screen.getByRole("alert")).toHaveTextContent("Maximum request length is 8 hours.");
    expect(h.calls.some((c) => c.init.method === "POST")).toBe(false);
    fireEvent.change(end, { target: { value: "2030-01-10T17:00" } });
    expect(screen.queryByText("Maximum request length is 8 hours.")).toBeNull();
    expect(screen.getByRole("button", { name: "Request care" })).toBeEnabled();
  });
  it("a refusal from the server (the rule enforced there too) is shown, not swallowed", async () => {
    const { start, end } = await form(() => json({ error: { code: "validation_failed", message: "Maximum request length is 8 hours." } }, 422));
    fireEvent.change(start, { target: { value: "2030-01-10T09:00" } });
    fireEvent.change(end, { target: { value: "2030-01-10T17:00" } });
    fireEvent.click(screen.getByRole("button", { name: "Request care" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Maximum request length is 8 hours.");
  });
});

describe("staff: every request status is shown and can be filtered", () => {
  const req = (id: string, status: string, extra: Record<string, unknown> = {}) => ({ requestId: id, clientCode: "TEST-C01", serviceCode: "RSP", serviceName: "Respite", startsAt: new Date(Date.now() + 5 * 86_400_000).toISOString(), endsAt: new Date(Date.now() + 5 * 86_400_000 + 108e5).toISOString(), requestedMinutes: 180, status, shortNotice: false, availableCount: 0, awaitingCount: 0, assignedCaregiverName: null, ...extra });
  it("shows a plain-language status on each row and a Status filter listing every state with its count, under All", async () => {
    const h = harness((url) => {
      if (url.pathname === "/v1/care-requests") return json({ requests: [req("a", "requested"), req("b", "offering"), req("c", "accepted_pending_assignment"), req("d", "assigned", { assignedCaregiverName: "Maria" }), req("e", "client_cancelled")] });
      if (url.pathname === "/v1/care-notifications") return json({ notifications: [] });
      if (url.pathname === "/v1/care-alert-staff") return json({ staff: [] });
      if (url.pathname === "/v1/care-portals/clients") return json({ clients: [] });
      return json({});
    });
    const api = createAwsApiClient({ baseUrl: "https://api.example.test", getAccessToken: async () => "synthetic", fetch: h.fetchImpl });
    renderAt("/care-requests", <CareRequestsPage api={api} />, "/care-requests");
    fireEvent.click(await screen.findByRole("button", { name: /^All 5/ }));
    const statuses = (await screen.findAllByTestId("request-status")).map((e) => e.textContent);
    expect(statuses).toEqual(expect.arrayContaining(["New request", "Offered to caregivers", "Caregiver available, needs assignment", "Assigned to Maria", "Cancelled by family"]));
    const select = screen.getByLabelText("Filter by status") as HTMLSelectElement;
    expect([...select.options].map((o) => o.textContent)).toContain("Assigned (1)");
    expect([...select.options].map((o) => o.textContent)).toContain("All statuses (5)");
    fireEvent.change(select, { target: { value: "assigned" } });
    expect(screen.getAllByTestId("request-status").map((e) => e.textContent)).toEqual(["Assigned to Maria"]);
  });
});

describe("staff: new-request alerts follow the role", () => {
  it("the alert recipients are explained in a tooltip, not listed on the page; nothing to select or save", async () => {
    const h = harness((url) => {
      if (url.pathname === "/v1/care-requests") return json({ requests: [] });
      if (url.pathname === "/v1/care-notifications") return json({ notifications: [] });
      return json({});
    });
    const api = createAwsApiClient({ baseUrl: "https://api.example.test", getAccessToken: async () => "synthetic", fetch: h.fetchImpl });
    renderAt("/care-requests", <CareRequestsPage api={api} />, "/care-requests");
    expect(await screen.findByRole("heading", { name: /Care requests/ })).toBeInTheDocument();
    expect(screen.queryByText(/New-request alerts/)).toBeNull();
    expect(screen.queryByRole("list", { name: "People alerted" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Save alert recipients" })).toBeNull();
    expect(screen.queryAllByRole("checkbox")).toHaveLength(0);
    expect(screen.queryByRole("button", { name: "Show family link" })).toBeNull();   // the family link is on the client's profile
  });
});

describe("staff: a refused Assign is shown, not swallowed", () => {
  const request = { requestId: "q9", clientCode: "ASG-1", serviceCode: "RSP", serviceName: "Respite", startsAt: new Date(Date.now() + 5 * 86_400_000).toISOString(), endsAt: new Date(Date.now() + 5 * 86_400_000 + 108e5).toISOString(), requestedMinutes: 180, status: "accepted_pending_assignment", shortNotice: false, availableCount: 1, awaitingCount: 0, assignedCaregiverName: null, decision: null, decisionReason: null };
  function staff(onAssign: () => Response) {
    const h = harness((url) => {
      if (url.pathname === "/v1/care-requests") return json({ requests: [request] });
      if (url.pathname === "/v1/care-notifications") return json({ notifications: [] });
      if (url.pathname === "/v1/care-alert-staff") return json({ staff: [] });
      if (url.pathname === "/v1/care-portals/clients") return json({ clients: [] });
      if (url.pathname === "/v1/care-requests/q9/offers") return json({ offers: [{ offerId: "o1", caregiverName: "Test Caregiver", status: "available" }] });
      if (url.pathname === "/v1/care-requests/q9/assign") return onAssign();
      return json({});
    });
    const api = createAwsApiClient({ baseUrl: "https://api.example.test", getAccessToken: async () => "synthetic", fetch: h.fetchImpl });
    renderAt("/care-requests", <CareRequestsPage api={api} />, "/care-requests");
    return h;
  }
  const openRow = async () => { fireEvent.click(await screen.findByRole("button", { name: "Open" })); return screen.findByRole("button", { name: "Assign" }); };
  it("the server's reason is shown when Assign is refused (authorized time, readiness, an overlapping shift)", async () => {
    staff(() => json({ error: { code: "conflict", message: "Not enough authorized time remains for this assignment" } }, 409));
    fireEvent.click(await openRow());
    expect(await screen.findByTestId("assign-error")).toHaveTextContent("Nobody was assigned. Not enough authorized time remains for this assignment");
  });
  it("a server fault says it was not saved, and the Open button reads Hide details while the panel is open", async () => {
    staff(() => json({ error: { code: "internal_error", message: "Something went wrong. Please try again." } }, 500));
    fireEvent.click(await openRow());
    expect(await screen.findByTestId("assign-error")).toHaveTextContent("That was not saved. Try again.");
    expect(screen.getByRole("button", { name: "Hide details" })).toHaveAttribute("aria-expanded", "true");
  });
});

describe("staff: Approve and Reject (0138)", () => {
  const req = (id: string, status: string, extra: Record<string, unknown> = {}) => ({ requestId: id, clientCode: "TEST-C01", serviceCode: "RSP", serviceName: "Respite", startsAt: new Date(Date.now() + 5 * 86_400_000).toISOString(), endsAt: new Date(Date.now() + 5 * 86_400_000 + 108e5).toISOString(), requestedMinutes: 180, status, shortNotice: false, availableCount: 0, awaitingCount: 0, assignedCaregiverName: null, decision: null, ...extra });
  function staff(list: unknown[], onDecision: (body: Record<string, unknown>, id: string) => Response = () => json({ request: { decision: "approved" } })) {
    const h = harness((url, init) => {
      if (url.pathname === "/v1/care-requests") return json({ requests: list });
      if (url.pathname === "/v1/care-notifications") return json({ notifications: [] });
      if (url.pathname === "/v1/care-alert-staff") return json({ staff: [] });
      if (url.pathname === "/v1/care-portals/clients") return json({ clients: [] });
      if (url.pathname.endsWith("/decision")) return onDecision(JSON.parse(String(init.body)), url.pathname.split("/")[3]!);
      return json({});
    });
    const api = createAwsApiClient({ baseUrl: "https://api.example.test", getAccessToken: async () => "synthetic", fetch: h.fetchImpl });
    renderAt("/care-requests", <CareRequestsPage api={api} />, "/care-requests");
    return h;
  }
  const rowOf = async (testClient: string) => (await screen.findByText(new RegExp(testClient))).closest("tr")!;

  it("Approve and Reject show on a New request and on Caregiver available, needs assignment, and on nothing else", async () => {
    staff([req("new", "requested", { clientCode: "NEW-1" }), req("avail", "accepted_pending_assignment", { clientCode: "AVL-1" }), req("off", "offering", { clientCode: "OFF-1" }), req("asg", "assigned", { clientCode: "ASG-1" }), req("can", "client_cancelled", { clientCode: "CAN-1" })]);
    fireEvent.click(await screen.findByRole("button", { name: /^All 5/ }));
    for (const code of ["NEW-1", "AVL-1"]) { const row = await rowOf(code); expect(within(row).getByRole("button", { name: "Approve" })).toBeInTheDocument(); expect(within(row).getByRole("button", { name: "Reject" })).toBeInTheDocument(); }
    for (const code of ["OFF-1", "ASG-1", "CAN-1"]) { const row = await rowOf(code); expect(within(row).queryByRole("button", { name: "Approve" })).toBeNull(); expect(within(row).queryByRole("button", { name: "Reject" })).toBeNull(); }
  });
  it("a person without care-request manage access sees neither button", async () => {
    grants = ["care_requests.read"];
    try { staff([req("new", "requested", { clientCode: "NEW-1" })]); const row = await rowOf("NEW-1"); expect(within(row).queryByRole("button", { name: "Approve" })).toBeNull(); expect(within(row).queryByRole("button", { name: "Reject" })).toBeNull(); expect(within(row).getByRole("button", { name: "Open" })).toBeInTheDocument(); }
    finally { grants = "all"; }
  });
  it("a database without 0138 (the request list has no decision key) offers no Approve or Reject, so Production never shows buttons that cannot work", async () => {
    const legacy = { ...req("old", "requested", { clientCode: "OLD-1" }) } as Record<string, unknown>;
    delete legacy.decision;
    staff([legacy]);
    const row = await rowOf("OLD-1");
    expect(within(row).queryByRole("button", { name: "Approve" })).toBeNull();
    expect(within(row).queryByRole("button", { name: "Reject" })).toBeNull();
  });
  it("Close request shows on an unassigned request (New, Offered, Caregiver available, Coverage needed), also after Approve, and on nothing resolved, rejected, closed by the office, or Coverage needed after a call-out (the request still owns its shift)", async () => {
    staff([req("n", "requested", { clientCode: "NEW-1" }), req("o", "offering", { clientCode: "OFF-1" }), req("a", "accepted_pending_assignment", { clientCode: "AVL-1" }), req("c", "coverage_needed", { clientCode: "COV-1" }), req("p", "requested", { clientCode: "APR-1", decision: "approved" }),
      req("asg", "assigned", { clientCode: "ASG-1" }), req("f", "filled", { clientCode: "FIL-1" }), req("x", "client_cancelled", { clientCode: "CAN-1" }), req("r", "closed", { clientCode: "REJ-1", decision: "rejected", decisionReason: "Outside our hours" }), req("z", "closed", { clientCode: "CLO-1", decision: "closed", decisionReason: "Nobody could cover it" }), req("co", "coverage_needed", { clientCode: "COL-1", assignedCaregiverName: "Maria" })]);
    fireEvent.click(await screen.findByRole("button", { name: /^All 11/ }));
    for (const code of ["NEW-1", "OFF-1", "AVL-1", "COV-1", "APR-1"]) expect(within(await rowOf(code)).getByRole("button", { name: "Close request" })).toBeInTheDocument();
    for (const code of ["ASG-1", "FIL-1", "CAN-1", "REJ-1", "CLO-1", "COL-1"]) expect(within(await rowOf(code)).queryByRole("button", { name: "Close request" })).toBeNull();
    expect(within(await rowOf("CLO-1")).getByTestId("request-status")).toHaveTextContent("Closed by the office");
  });
  it("a person without manage access, or a database without 0138, is not offered Close request", async () => {
    grants = ["care_requests.read"];
    try { staff([req("new", "requested", { clientCode: "NEW-1" })]); expect(within(await rowOf("NEW-1")).queryByRole("button", { name: "Close request" })).toBeNull(); } finally { grants = "all"; }
    cleanup();
    const legacy = { ...req("old", "requested", { clientCode: "OLD-1" }) } as Record<string, unknown>; delete legacy.decision;
    staff([legacy]); expect(within(await rowOf("OLD-1")).queryByRole("button", { name: "Close request" })).toBeNull();
  });
  it("Close request asks for a reason (office only), sends decision close with it, and the row then reads Closed by the office", async () => {
    let closed = false; const sent: Array<Record<string, unknown>> = [];
    const h = harness((url, init) => {
      if (url.pathname === "/v1/care-requests") return json({ requests: [req("n", closed ? "closed" : "coverage_needed", { clientCode: "NEW-1", ...(closed ? { decision: "closed", decisionReason: "Nobody could cover it" } : {}) })] });
      if (url.pathname === "/v1/care-notifications") return json({ notifications: [] });
      if (url.pathname === "/v1/care-alert-staff") return json({ staff: [] });
      if (url.pathname === "/v1/care-portals/clients") return json({ clients: [] });
      if (url.pathname.endsWith("/decision")) { sent.push(JSON.parse(String(init.body))); closed = true; return json({ request: { decision: "closed" } }); }
      return json({});
    });
    const api = createAwsApiClient({ baseUrl: "https://api.example.test", getAccessToken: async () => "synthetic", fetch: h.fetchImpl });
    renderAt("/care-requests", <CareRequestsPage api={api} />, "/care-requests");
    fireEvent.click(within(await rowOf("NEW-1")).getByRole("button", { name: "Close request" }));
    expect(await screen.findByText(/does not see your reason/)).toBeInTheDocument();
    const confirm = screen.getByRole("button", { name: "Confirm close" }); expect(confirm).toBeDisabled();
    fireEvent.change(screen.getByLabelText(/Reason \(office only\)/), { target: { value: "  Nobody could cover it  " } });
    expect(confirm).toBeEnabled(); fireEvent.click(confirm);
    expect(await screen.findByTestId("decision-note")).toHaveTextContent("Closed. The family sees the request as Closed");
    expect(sent).toEqual([{ organizationId: "aaaaaaaa-0000-4000-8000-000000000001", decision: "close", reason: "Nobody could cover it" }]);
    fireEvent.click(await screen.findByRole("button", { name: /^All 1/ }));
    expect(await screen.findByTestId("request-status")).toHaveTextContent("Closed by the office");
  });
  it("a refused Close is shown, not swallowed (a request that was assigned meanwhile; Close not deployed yet)", async () => {
    staff([req("n", "requested", { clientCode: "NEW-1" })], () => json({ error: { code: "conflict", message: "This request can no longer be closed" } }, 409));
    fireEvent.click(within(await rowOf("NEW-1")).getByRole("button", { name: "Close request" }));
    fireEvent.change(await screen.findByLabelText(/Reason \(office only\)/), { target: { value: "Nobody could cover it" } });
    fireEvent.click(screen.getByRole("button", { name: "Confirm close" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("can no longer be closed");
    cleanup();
    staff([req("n", "requested", { clientCode: "NEW-1" })], () => json({ error: { code: "validation_failed", message: "Choose Approve or Reject" } }, 422));
    fireEvent.click(within(await rowOf("NEW-1")).getByRole("button", { name: "Close request" }));
    fireEvent.change(await screen.findByLabelText(/Reason \(office only\)/), { target: { value: "Nobody could cover it" } });
    fireEvent.click(screen.getByRole("button", { name: "Confirm close" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Close request is not available in this environment yet.");
  });
  it("Approve sends the decision, shows the plain result, and an approved New request reads 'Approved, finding coverage' with only Reject left", async () => {
    let approved = false; const sent: Array<Record<string, unknown>> = [];
    const h = harness((url, init) => {
      if (url.pathname === "/v1/care-requests") return json({ requests: [req("new", "requested", { clientCode: "NEW-1", decision: approved ? "approved" : null })] });
      if (url.pathname === "/v1/care-notifications") return json({ notifications: [] });
      if (url.pathname === "/v1/care-alert-staff") return json({ staff: [] });
      if (url.pathname === "/v1/care-portals/clients") return json({ clients: [] });
      if (url.pathname === "/v1/care-requests/new/decision") { sent.push(JSON.parse(String(init.body))); approved = true; return json({ request: { decision: "approved" } }); }
      return json({});
    });
    renderAt("/care-requests", <CareRequestsPage api={createAwsApiClient({ baseUrl: "https://api.example.test", getAccessToken: async () => "synthetic", fetch: h.fetchImpl })} />, "/care-requests");
    fireEvent.click(within(await rowOf("NEW-1")).getByRole("button", { name: "Approve" }));
    expect(await screen.findByTestId("decision-note")).toHaveTextContent("Approved. Nobody is assigned yet");
    expect(sent).toEqual([{ organizationId: "aaaaaaaa-0000-4000-8000-000000000001", decision: "approve" }]);
    await waitFor(() => expect(screen.getByTestId("request-status")).toHaveTextContent("Approved, finding coverage"));
    const row = await rowOf("NEW-1");
    expect(within(row).queryByRole("button", { name: "Approve" })).toBeNull();
    expect(within(row).getByRole("button", { name: "Reject" })).toBeInTheDocument();
  });
  it("Reject needs a reason: the button stays off until one is typed, then sends it", async () => {
    const sent: Array<Record<string, unknown>> = [];
    staff([req("new", "requested", { clientCode: "NEW-1" })], (body) => { sent.push(body); return json({ request: { decision: "rejected" } }); });
    fireEvent.click(within(await rowOf("NEW-1")).getByRole("button", { name: "Reject" }));
    const confirm = await screen.findByRole("button", { name: "Reject request" });
    expect(confirm).toBeDisabled();
    fireEvent.change(screen.getByLabelText(/Reason \(shown to the family\)/), { target: { value: "ab" } });
    expect(confirm).toBeDisabled();
    fireEvent.change(screen.getByLabelText(/Reason \(shown to the family\)/), { target: { value: "We cannot cover that evening." } });
    expect(confirm).toBeEnabled(); fireEvent.click(confirm);
    expect(await screen.findByTestId("decision-note")).toHaveTextContent("Rejected. The request is closed and the family can see your reason.");
    expect(sent).toEqual([{ organizationId: "aaaaaaaa-0000-4000-8000-000000000001", decision: "reject", reason: "We cannot cover that evening." }]);
  });
  it("a refused decision is shown, not swallowed (a request that changed; the route not deployed yet)", async () => {
    staff([req("new", "requested", { clientCode: "NEW-1" })], () => json({ error: { code: "conflict", message: "This request can no longer be approved or rejected" } }, 409));
    fireEvent.click(within(await rowOf("NEW-1")).getByRole("button", { name: "Approve" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("can no longer be approved or rejected");
    cleanup();
    staff([req("new", "requested", { clientCode: "NEW-1" })], () => json({ error: { code: "not_available", message: "Approve and Reject are not available yet." } }, 409));
    fireEvent.click(within(await rowOf("NEW-1")).getByRole("button", { name: "Approve" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("not available in this environment yet");
  });
  it("a rejected request reads Rejected, is filterable, and shows the reason the family sees", async () => {
    staff([req("rej", "closed", { clientCode: "REJ-1", decision: "rejected", decisionReason: "Outside the hours we cover." })]);
    fireEvent.click(await screen.findByRole("button", { name: /^All 1/ }));
    expect(await screen.findByTestId("request-status")).toHaveTextContent("Rejected");
    const select = screen.getByLabelText("Filter by status") as HTMLSelectElement;
    expect([...select.options].map((o) => o.textContent)).toContain("Rejected (1)");
    fireEvent.click(within(await rowOf("REJ-1")).getByRole("button", { name: "Open" }));
    expect(await screen.findByTestId("rejected-reason")).toHaveTextContent("Outside the hours we cover.");
  });
});

describe("family: Approved and Not approved", () => {
  it("shows Approved with a plain note, and Not approved with the reason as written and no Cancel button", async () => {
    const h = harness((url) => url.pathname.endsWith("/requests")
      ? json({ requests: [REQ("r1", "requested", { decision: "approved" }), REQ("r2", "closed", { decision: "rejected", decisionReason: "We do not have a caregiver for that evening." })] })
      : json(PORTAL));
    renderAt("/care#" + TOKEN, <PublicCareRequestPage api={createAwsPublicApiClient("https://api.example.test", h.fetchImpl)} />, "/care");
    expect(await screen.findByTestId("family-approved-note")).toHaveTextContent("The agency accepted your request and is finding a caregiver.");
    expect(screen.getAllByTestId("family-request-status").map((e) => e.textContent)).toEqual(["Approved", "Not approved"]);
    expect(screen.getByTestId("family-rejected-reason")).toHaveTextContent("We do not have a caregiver for that evening.");
    expect(screen.getAllByRole("button", { name: "Cancel request" })).toHaveLength(1);
  });
});

describe("staff: alerts about closed requests can be cleared, never hidden", () => {
  it("labels an alert whose request is closed and clears only those on request", async () => {
    const at = new Date(Date.now() + 5 * 86_400_000).toISOString();
    const req = (id: string, status: string) => ({ requestId: id, clientCode: "CL-" + id, serviceCode: "RSP", serviceName: "Respite", startsAt: at, endsAt: at, status, decision: null, shortNotice: false });
    const h = harness((url) => {
      if (url.pathname === "/v1/care-requests") return json({ requests: [req("q1", "requested"), req("q2", "closed")] });
      if (url.pathname === "/v1/care-notifications") return json({ notifications: [{ notificationId: "n1", careRequestId: "q1", eventKey: "request_created", createdAt: at }, { notificationId: "n2", careRequestId: "q2", eventKey: "request_created", createdAt: at }] });
      return json({});
    });
    const api = createAwsApiClient({ baseUrl: "https://api.example.test", getAccessToken: async () => "synthetic", fetch: h.fetchImpl });
    renderAt("/care-requests", <CareRequestsPage api={api} />, "/care-requests");
    fireEvent.click(await screen.findByRole("button", { name: "2 new alerts" }));
    expect(await screen.findByText(/request closed/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Clear 1 for closed requests" }));
    await waitFor(() => expect(h.calls.some((c) => c.url.pathname === "/v1/care-notifications/read")).toBe(true));
    expect(JSON.parse(String(h.calls.find((c) => c.url.pathname === "/v1/care-notifications/read")!.init.body)).ids).toEqual(["n2"]);
  });
});
