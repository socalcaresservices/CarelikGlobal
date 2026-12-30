/* eslint-disable @typescript-eslint/no-explicit-any -- a test double: request bodies are free-form JSON */
// 0143 (R65): the agency's "waiting for a family signer" panel and the reminder intervals. SYNTHETIC data; a fake API records requests.
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { MemoryRouter } from "react-router-dom";
import { FamilySigningPanel, FamilySigningSettings } from "./family-signing-panel";

const ORG = "aaaaaaaa-0000-4000-8000-000000000001";
let perms = ["visits.read", "visits.manage"];
let calls: Array<{ m: string; p: string; body?: any }> = [];
let listAnswer: () => unknown = () => ({ visits: [] });
vi.mock("@/providers/organization-provider", () => ({ useOrganization: () => ({ activeOrganizationId: ORG, hasPermission: (p: string) => perms.includes(p) }) }));
vi.mock("./aws-workspace", async () => ({
  AwsApiContext: (await import("react")).createContext(null),   // the client cell reads it for the office name; none here
  useAwsApi: () => ({
    get: async (p: string) => { calls.push({ m: "GET", p }); if (p === "/v1/family-signing/unsigned") return listAnswer(); if (p === "/v1/family-signing/settings") return { settings: { firstReminderHours: 24, secondReminderHours: 48, emailEnabled: true } }; throw new Error("no route"); },
    post: async (p: string, body: any) => { calls.push({ m: "POST", p, body }); return { saved: true }; },
  }),
}));
const row = (o: Record<string, unknown> = {}) => ({ visitId: "v1", visitNumber: "V-1", serviceDate: "2026-12-10", clientCode: "CL-1042", caregiverName: "Dana Lee", serviceName: "Respite", timeIn: "2026-12-10T17:00:00Z", timeOut: "2026-12-10T19:00:00Z", workedMinutes: 120,
  status: "needs_signature", signerName: "Maria Rivera", signerRelationship: "mother", lastReminderAt: "2026-12-11T18:00:00Z", lastReminderStage: "first", nextReminderAt: "2026-12-12T19:00:00Z", signedAt: null, needsOfficeFollowup: false, ...o });
const mount = (settings = false) => render(<MemoryRouter><QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>{settings ? <FamilySigningSettings /> : <FamilySigningPanel />}</QueryClientProvider></MemoryRouter>);
afterEach(() => { cleanup(); calls = []; perms = ["visits.read", "visits.manage"]; listAnswer = () => ({ visits: [] }); });

describe("family signing panel", () => {
  it("shows client, caregiver, hours, status, signer, relationship, reminders and the follow-up flag", async () => {
    listAnswer = () => ({ visits: [row(), row({ visitId: "v2", clientCode: "CL-2", status: "needs_signature", signerName: null, signerRelationship: null, lastReminderStage: "second", needsOfficeFollowup: true })] });
    mount();
    expect(await screen.findByText("CL-1042")).toBeTruthy(); expect(screen.getByText("Maria Rivera")).toBeTruthy(); expect(screen.getByText("Mother")).toBeTruthy(); expect(screen.getAllByText("2 h 0 min").length).toBe(2);
    expect(screen.getByText(/1st reminder/)).toBeTruthy(); expect(screen.getByText("No authorised signer")).toBeTruthy(); expect(screen.getAllByText("Office follow-up").length).toBeGreaterThanOrEqual(1);
  });
  it("saves the intervals for a manager and refuses an order that does not make sense before sending", async () => {
    mount(true); await screen.findByLabelText(/First reminder after/);
    fireEvent.change(screen.getByLabelText(/Second reminder/), { target: { value: "10" } });
    expect(screen.getByRole("alert").textContent).toMatch(/must come after/); expect((screen.getByRole("button", { name: "Save reminders" }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.change(screen.getByLabelText(/Second reminder/), { target: { value: "72" } }); fireEvent.click(screen.getByLabelText(/Email verified signers/));
    fireEvent.click(screen.getByRole("button", { name: "Save reminders" }));
    await waitFor(() => expect(calls.find((c) => c.m === "POST")?.body).toEqual({ organizationId: ORG, firstReminderHours: 24, secondReminderHours: 72, emailEnabled: false }));
  });
  it("a reader can see the settings but not change them; the list says where the settings are, and nothing is drawn when the server refuses (feature off)", async () => {
    perms = ["visits.read"]; mount(true); await screen.findByLabelText(/First reminder after/);
    expect(screen.queryByRole("button", { name: "Save reminders" })).toBeNull(); expect((screen.getByLabelText(/First reminder after/) as HTMLInputElement).disabled).toBe(true);
    cleanup(); mount(); expect(screen.queryByLabelText(/First reminder after/)).toBeNull();
    cleanup(); listAnswer = () => { throw new Error("404"); }; const { container } = mount(); await waitFor(() => expect(calls.length).toBeGreaterThan(1)); expect(container.textContent).toBe("");
  });
});
