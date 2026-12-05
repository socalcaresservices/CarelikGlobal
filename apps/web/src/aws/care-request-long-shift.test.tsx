// 0133: assigning a care request longer than 12 hours needs the same one confirmation as a shift, and sends it. SYNTHETIC data only.
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { describe, expect, it, vi } from "vitest";
import { createAwsPublicApiClient } from "@/lib/aws-api";

vi.mock("@/providers/organization-provider", () => ({ useOrganization: () => ({ activeOrganizationId: "aaaaaaaa-0000-4000-8000-000000000001", hasPermission: () => true }) }));
import { CareRequestsPage } from "./care-requests-page";
import { AwsApiContext } from "./aws-workspace";

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
const REQ = (minutes: number) => ({ requestId: "r1", status: "requested", clientCode: "C-1", clientName: "Ann Open", serviceCode: "RSP", serviceName: "Respite", startsAt: "2026-12-05T14:30:00Z", endsAt: "2026-12-06T04:30:00Z",
  requestedMinutes: minutes, shortNotice: false, availableCount: 1, awaitingCount: 0, assignedCaregiverName: null });

function setup(minutes: number) {
  const posts: Array<{ path: string; body: Record<string, unknown> }> = [];
  const fetchImpl = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(String(input));
    if (init?.method === "POST") { posts.push({ path: url.pathname, body: JSON.parse(String(init.body)) }); return json({ shiftId: "s1" }); }
    if (url.pathname === "/v1/care-requests") return json({ requests: [REQ(minutes)] });
    if (url.pathname.endsWith("/offers")) return json({ offers: [{ offerId: "o1", caregiverName: "Dana Sample", status: "available" }] });
    if (url.pathname === "/v1/care-notifications") return json({ notifications: [] });
    if (url.pathname === "/v1/care-alert-staff") return json({ staff: [] });
    if (url.pathname === "/v1/care-portals/clients") return json({ clients: [] });
    return json({});
  }) as unknown as typeof fetch;
  const api = createAwsPublicApiClient("https://api.example.test", fetchImpl);
  render(<MemoryRouter><QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><AwsApiContext.Provider value={api as never}><CareRequestsPage api={api} /></AwsApiContext.Provider></QueryClientProvider></MemoryRouter>);
  return { posts };
}

describe("care request longer than 12 hours", () => {
  it("shows its length, keeps Assign off until the box is ticked, then sends confirmLongShift: true", async () => {
    const { posts } = setup(14 * 60);
    const table = await screen.findByRole("table", { name: "Request queue" });
    fireEvent.click(within(table).getByRole("button", { name: "Open" }));
    const notice = await screen.findByTestId("long-shift");
    expect(notice).toHaveTextContent("14 hr long");
    const assign = await screen.findByRole("button", { name: "Assign" });
    expect(assign).toBeDisabled();
    fireEvent.click(within(notice).getByRole("checkbox"));
    expect(assign).toBeEnabled();
    fireEvent.click(assign);
    await waitFor(() => expect(posts.find((p) => p.path.endsWith("/assign"))?.body).toMatchObject({ offerId: "o1", confirmLongShift: true }));
  });
  it("a normal request shows no box and sends no confirmation", async () => {
    const { posts } = setup(5 * 60);
    const table = await screen.findByRole("table", { name: "Request queue" });
    fireEvent.click(within(table).getByRole("button", { name: "Open" }));
    const assign = await screen.findByRole("button", { name: "Assign" });
    expect(screen.queryByTestId("long-shift")).toBeNull();
    fireEvent.click(assign);
    await waitFor(() => expect(posts.some((p) => p.path.endsWith("/assign"))).toBe(true));
    expect(posts.find((p) => p.path.endsWith("/assign"))!.body).toEqual({ organizationId: "aaaaaaaa-0000-4000-8000-000000000001", offerId: "o1" });
  });
});
