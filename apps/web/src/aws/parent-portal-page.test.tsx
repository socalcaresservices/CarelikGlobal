/* eslint-disable @typescript-eslint/no-explicit-any -- a test double: request bodies are free-form JSON */
// 0157 Owner/Management Parent Portal section: only for people who may manage, parents list with last seen, reported problems with the parent's words, and a READ-ONLY preview that cannot write.
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { AwsApiClient } from "@/lib/aws-api";

let allowed = true;
vi.mock("@/providers/organization-provider", () => ({ useOrganization: () => ({ activeOrganizationId: "aaaaaaaa-0000-4000-8000-000000000001", hasPermission: (k: string) => allowed && k === "care_requests.manage" }) }));
let api: AwsApiClient;
vi.mock("./aws-workspace", async () => ({ AwsApiContext: (await import("react")).createContext(null), useAwsApi: () => api }));   // the client cell reads the context for the office name; none here
vi.mock("./family-access-card", () => ({ FamilyAccessCard: ({ clientId }: { clientId: string }) => <p>access card {clientId}</p> }));
vi.mock("./family-signing-panel", () => ({ FamilySigningPanel: () => <p>signing panel</p> }));
vi.mock("./care-requests-page", () => ({ CareRequestsPage: () => <p>shift requests page</p> }));
vi.mock("./family-app", () => ({ FamilyPortalPreview: ({ representativeId, clientId }: any) => <p>portal preview {representativeId} {clientId}</p> }));
import { ParentPortalPage } from "./parent-portal-page";

const parent = { representativeId: "r1", entitlementId: "e1", clientId: "c1", clientCode: "C-1", clientName: "Ada Synthetic", displayName: "Pat Parent", loginEmail: "pat@example.com", status: "active", canViewHours: true, canSign: true, relationship: "mother", relationshipOther: null, invitedAt: "2030-01-01T00:00:00Z", lastSentAt: null, sendCount: 1, firstSignedInAt: "2030-01-02T00:00:00Z", lastSeenAt: "2030-01-05T10:00:00Z" };
const problem = { lateConfirmationId: "l1", visitId: "v1", visitNumber: "V-1", serviceDate: "2030-01-03", clientCode: "C-1", clientName: "Ada Synthetic", outcome: "disputed", method: null, signerName: "Pat Parent", signerRelationship: "mother", disputeReason: "The visit ended earlier than shown", respondedAt: "2030-01-04T00:00:00Z", hasSignatureImage: false };
const signed = { ...problem, lateConfirmationId: "l2", visitId: "v2", outcome: "confirmed", method: "draw", disputeReason: null, hasSignatureImage: true };
const mount = (url = "/parent-portal") => render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><MemoryRouter initialEntries={[url]}><ParentPortalPage /></MemoryRouter></QueryClientProvider>);
const posts: string[] = [];
const setup = () => { posts.length = 0; api = { get: async (p: string) => p.includes("/parents") ? { parents: [parent] } : p.includes("/responses") ? { responses: [problem, signed] } : p.includes("/activity") ? { activity: [{ occurredAt: "2030-01-05T10:00:00Z", action: "family_access.previewed", representativeId: "r1", representativeName: "Pat Parent", outcome: null }] } : p.includes("/care-portals/clients") ? { clients: [{ clientId: "c1", clientCode: "C-1", clientName: "Ada Synthetic" }] } : p.includes("/evidence") ? { contentType: "image/png", fileBase64: "AAAA" } : {}, post: async (p: string) => { posts.push(p); return {}; } } as any; };
afterEach(() => { cleanup(); allowed = true; });

describe("Parent Portal (owner section)", () => {
  it("is refused to anyone who may not manage parents, and asks the server nothing", async () => {
    allowed = false; setup(); const spy = vi.spyOn(api, "get"); mount();
    expect(screen.getByRole("alert").textContent).toMatch(/do not have permission/); expect(spy).not.toHaveBeenCalled();
  });
  it("lists parents with the client's name, relationship and last seen; Resend and Revoke use the existing routes; Preview opens the read-only preview", async () => {
    setup(); vi.spyOn(window, "confirm").mockReturnValue(true); mount();
    expect(await screen.findByText("Pat Parent")).toBeTruthy(); expect(screen.getAllByText("Ada Synthetic").length).toBeGreaterThan(1);   // in the table and in the client chooser
    fireEvent.click(screen.getByRole("button", { name: "Resend" })); await waitFor(() => expect(posts).toContain("/v1/family-access/r1/resend"));
    fireEvent.click(screen.getByRole("button", { name: "Revoke" })); await waitFor(() => expect(posts).toContain("/v1/family-access/entitlements/e1/revoke"));
    fireEvent.change(screen.getByLabelText("Client"), { target: { value: "c1" } }); expect(await screen.findByText("access card c1")).toBeTruthy();   // invite through the existing card
    fireEvent.click(screen.getByRole("button", { name: "Preview portal" }));
    expect(await screen.findByTestId("parent-preview")).toBeTruthy(); expect(screen.getByText(/portal preview r1 c1/)).toBeTruthy(); expect(screen.getByText(/Read-only preview/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Close preview" })); expect(await screen.findByText("Pat Parent")).toBeTruthy();
  });
  it("shows reported problems with the parent's own words and signed documents with the signature", async () => {
    setup(); mount("/parent-portal?tab=requests");
    expect(await screen.findByText(/The visit ended earlier than shown/)).toBeTruthy(); expect(screen.getByText("shift requests page")).toBeTruthy();
    expect(screen.getAllByRole("link", { name: "Open the visit record" })[0]!.getAttribute("href")).toBe("/visits/v1");
    cleanup(); mount("/parent-portal?tab=signatures");
    expect(await screen.findByText("signing panel")).toBeTruthy();
    fireEvent.click(await screen.findByRole("button", { name: "View signature" })); expect(await screen.findByAltText("Signature of Pat Parent")).toBeTruthy();
  });
  it("shows access activity", async () => {
    setup(); mount("/parent-portal?tab=activity"); expect(await screen.findByText(/Portal previewed by staff/)).toBeTruthy();
  });
});
