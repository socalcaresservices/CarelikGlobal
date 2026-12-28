// Office box and office access screens (0171). The server enforces; these check what is shown and what is sent. SYNTHETIC data only.
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { OfficeCountyFilters } from "./office-assignments";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createAwsApiClient } from "@/lib/aws-api";
import { selectedOffice, selectOffice } from "@/lib/office-selection";
import { AwsApiContext } from "./aws-workspace";
import { OfficeAccessSwitch, OfficeSelector, PersonOfficeAccess } from "./office-access";
import type { OfficeAccess } from "./office-access-data";

const ORG = "aaaaaaaa-0000-4000-8000-000000000001";
const NORTH = "bbbbbbbb-0000-4000-8000-000000000001", SOUTH = "bbbbbbbb-0000-4000-8000-000000000002";
vi.mock("@/providers/organization-provider", () => ({ useOrganization: () => ({ activeOrganizationId: ORG, hasPermission: () => true }) }));

const office = (officeId: string, name: string, canEdit = true) => ({ officeId, name, canEdit });
const base: OfficeAccess = { enforced: false, canManage: true, canSwitch: true, limited: false, offices: [office(NORTH, "North"), office(SOUTH, "South")], grantable: [office(NORTH, "North"), office(SOUTH, "South", false)],
  people: [{ userId: "u1", name: "Synthetic Scheduler", role: "scheduler", isSelf: false, grants: [{ officeId: NORTH, level: "view" }] }, { userId: "u2", name: "Synthetic Nobody", role: "manager", isSelf: false, grants: [] }] };

function show(ui: React.ReactElement, access: OfficeAccess | null | "missing") {
  const calls: Array<{ method: string; url: URL; body: unknown }> = [];
  const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
  const fetchImpl = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(String(input));
    calls.push({ method: init?.method ?? "GET", url, body: init?.body ? JSON.parse(String(init.body)) : null });
    if (access === "missing") return json(404, { error: { code: "not_found", message: "No such endpoint." } });
    if (url.pathname === "/v1/office-access") return json(200, { access });
    if (url.pathname === "/v1/office-access/history") return json(200, { events: [] });
    return json(200, { status: "set", clients: [] });
  });
  const api = createAwsApiClient({ baseUrl: "https://api.example.test", getAccessToken: async () => "t", fetch: fetchImpl as never });
  render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><AwsApiContext.Provider value={api}>{ui}</AwsApiContext.Provider></QueryClientProvider>);
  return { api, calls };
}
afterEach(() => { cleanup(); window.sessionStorage.clear(); });

describe("Office box", () => {
  it("is shown with more than one office, and sends the chosen office with list reads only", async () => {
    const { api, calls } = show(<OfficeSelector />, base);
    const box = await screen.findByRole("combobox", { name: "Office" });
    expect(screen.getByRole("option", { name: "All offices" })).toBeTruthy();
    fireEvent.change(box, { target: { value: SOUTH } });
    expect(selectedOffice(ORG)).toBe(SOUTH);
    await api.get("/v1/clients", { organizationId: ORG });
    await api.get("/v1/people-facets", { organizationId: ORG });
    await api.get("/v1/clients", { organizationId: "cccccccc-0000-4000-8000-000000000001" });
    const sent = calls.filter((c) => c.url.pathname !== "/v1/office-access").map((c) => c.url.searchParams.get("officeScope"));
    expect(sent).toEqual([SOUTH, null, null]);
  });
  it.each([["one office", { ...base, offices: [office(NORTH, "North")] }], ["no migration", null], ["no route", "missing" as const]])("is hidden with %s", async (_, access) => {
    const { calls } = show(<OfficeSelector />, access);
    await waitFor(() => expect(calls.length).toBeGreaterThan(0));
    expect(screen.queryByRole("combobox")).toBeNull();
  });
  it("forgets a chosen office the person no longer has", async () => {
    selectOffice(ORG, SOUTH);
    show(<OfficeSelector />, { ...base, offices: [office(NORTH, "North")] });
    await waitFor(() => expect(selectedOffice(ORG)).toBe(""));
  });
});

describe("one Office control", () => {
  const filters = <OfficeCountyFilters idPrefix="client" offices={[]} counties={[]} office="" onOffice={() => {}} county="" onCounty={() => {}} />;
  it("where office access exists the page shows no Office filter of its own; County stays", async () => {
    show(filters, base);
    await waitFor(() => expect(screen.queryByLabelText("Office")).toBeNull());
    expect(screen.getByLabelText("County")).toBeTruthy();
  });
  it("without the migration the page filter is still there", async () => {
    const { calls } = show(filters, null);
    await waitFor(() => expect(calls.length).toBeGreaterThan(0));
    expect(screen.getByLabelText("Office")).toBeTruthy();
  });
});

describe("office access screens", () => {
  it("offers edit only where the grantor has it, and saves one office at a time", async () => {
    const { calls } = show(<PersonOfficeAccess userId="u1" personName="Synthetic Scheduler" />, base);
    const north = await screen.findByRole("combobox", { name: "North access for Synthetic Scheduler" });
    const south = screen.getByRole("combobox", { name: "South access for Synthetic Scheduler" });
    expect([...south.querySelectorAll("option")].map((o) => o.value)).toEqual(["none", "view"]);
    fireEvent.change(north, { target: { value: "edit" } });
    await waitFor(() => expect(calls.find((c) => c.method === "POST")?.body).toEqual({ organizationId: ORG, userId: "u1", officeId: NORTH, level: "edit" }));
  });
  it("turning limits on names who would see nothing and needs a second step; an Administrator has no switch", async () => {
    const { calls } = show(<OfficeAccessSwitch />, base);
    fireEvent.click(await screen.findByRole("button", { name: "Turn limits on" }));
    expect(screen.getByText(/Synthetic Nobody/)).toBeTruthy();
    expect(calls.some((c) => c.method === "POST")).toBe(false);
    fireEvent.click(screen.getByRole("button", { name: "Yes, turn on" }));
    await waitFor(() => expect(calls.find((c) => c.method === "POST")?.body).toEqual({ organizationId: ORG, enforced: true }));
    cleanup();
    show(<OfficeAccessSwitch />, { ...base, canSwitch: false });
    await screen.findByText(/Office access limits: Off/);
    expect(screen.queryByRole("button", { name: "Turn limits on" })).toBeNull();
  });
});
