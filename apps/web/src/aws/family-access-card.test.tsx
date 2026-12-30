/* eslint-disable @typescript-eslint/no-explicit-any -- a test double: request bodies are free-form JSON */
// The agency's Family access card (0140): shown only to people who may manage, hidden where the feature is off, and every action goes to the server.
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { AwsApiClient } from "@/lib/aws-api";

let allowed = true;
vi.mock("@/providers/organization-provider", () => ({ useOrganization: () => ({ activeOrganizationId: "aaaaaaaa-0000-4000-8000-000000000001", hasPermission: (k: string) => allowed && k === "care_requests.manage" }) }));
let api: AwsApiClient;
vi.mock("./aws-workspace", () => ({ useAwsApi: () => api }));
import { FamilyAccessCard, FamilyAccessShortcut } from "./family-access-card";

const person = { representativeId: "r1", entitlementId: "e1", displayName: "Pat Parent", loginEmail: "pat@example.com", status: "invited", canViewHours: false, invitedAt: "2030-01-01T00:00:00Z", sendCount: 1, firstSignedInAt: null };
const mount = () => render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><FamilyAccessCard clientId="c1" /></QueryClientProvider>);
afterEach(() => { cleanup(); allowed = true; });

describe("Family access card", () => {
  it("is absent for people who may not manage, and where the feature is not switched on", async () => {
    allowed = false; const calls: string[] = [];
    api = { get: async (p: string) => { calls.push(p); return { people: [] }; }, post: async () => ({}) } as any;
    const { container } = mount(); await new Promise((r) => setTimeout(r, 30)); expect(container.textContent).toBe(""); expect(calls).toEqual([]);   // not even asked
    cleanup(); allowed = true; api = { get: async () => { throw new Error("404"); }, post: async () => ({}) } as any;
    const off = mount(); await new Promise((r) => setTimeout(r, 30)); expect(off.container.textContent).toBe("");
  });
  it("lists people with relationship and signing status, requires a relationship to invite, and sends relationship and signing authority separately", async () => {
    const posts: Array<[string, any]> = []; let people = [person];
    api = { get: async () => ({ people }), post: async (p: string, b: any) => { posts.push([p, b]); return {}; } } as any;
    vi.spyOn(window, "confirm").mockReturnValue(true);
    mount(); expect(await screen.findByText("Pat Parent")).toBeTruthy(); expect(screen.getByText("Invited")).toBeTruthy();
    expect(screen.getByText(/Not set · May not sign visits/)).toBeTruthy();                       // an older entry has no relationship until the agency sets one
    fireEvent.change(screen.getByLabelText("Email"), { target: { value: "new@example.com" } }); fireEvent.change(screen.getByLabelText("Name"), { target: { value: "Sam" } });
    expect((screen.getByRole("button", { name: "Send invitation" }) as HTMLButtonElement).disabled).toBe(true);     // no relationship chosen yet
    fireEvent.change(screen.getByLabelText("Relationship to the client"), { target: { value: "other" } });
    expect((screen.getByRole("button", { name: "Send invitation" }) as HTMLButtonElement).disabled).toBe(true);     // "Other" needs words
    fireEvent.change(screen.getByLabelText("Specify the relationship"), { target: { value: "Family friend" } });
    fireEvent.click(screen.getByRole("button", { name: "Send invitation" }));
    await waitFor(() => expect(posts.find(([p]) => p === "/v1/clients/c1/family-access")?.[1]).toMatchObject({ email: "new@example.com", displayName: "Sam", canViewHours: false, relationship: "other", relationshipOther: "Family friend", canSign: false }));
    expect(await screen.findByText(/Invitation sent to new@example.com/)).toBeTruthy();
    // an existing person: choosing a relationship does not tick signing; the agency ticks it, and saves relationship, signing and hours together
    fireEvent.change(screen.getAllByLabelText("Relationship")[0]!, { target: { value: "mother" } });
    expect((screen.getAllByLabelText(/Authorized to sign completed visits/)[0] as HTMLInputElement).checked).toBe(false);
    fireEvent.click(screen.getAllByLabelText(/Authorized to sign completed visits/)[0]!); fireEvent.click(screen.getByLabelText(/Can see hours/));
    fireEvent.click(screen.getByRole("button", { name: "Save changes" }));
    await waitFor(() => expect(posts.find(([p]) => p === "/v1/family-access/entitlements/e1/details")?.[1]).toMatchObject({ relationship: "mother", canSign: true, canViewHours: true }));
    expect(await screen.findByText("Changes saved. The change is recorded in the history.")).toBeTruthy();   // only after the server answered
    fireEvent.click(screen.getByText("Resend")); await waitFor(() => expect(posts.some(([p]) => p === "/v1/family-access/r1/resend")).toBe(true));
    fireEvent.click(screen.getByText("Remove access")); await waitFor(() => expect(posts.some(([p]) => p === "/v1/family-access/entitlements/e1/revoke")).toBe(true));
    people = [];
  });
  it("signing cannot be ticked for a person with no relationship, and a saved row shows the agency's own words for Other", async () => {
    api = { get: async () => ({ people: [person, { ...person, entitlementId: "e2", representativeId: "r2", displayName: "Fran Friend", loginEmail: "fran@example.com", relationship: "other", relationshipOther: "Family friend", canSign: true, status: "active" }] }), post: async () => ({}) } as any;
    mount(); await screen.findByText("Pat Parent");
    expect((screen.getAllByLabelText(/Authorized to sign completed visits/)[0] as HTMLInputElement).disabled).toBe(true);   // Pat has no relationship
    expect(screen.getByText(/Other: Family friend · May sign visits/)).toBeTruthy();
  });
  it("shows the server's refusal in words and changes nothing on screen", async () => {
    api = { get: async () => ({ people: [] }), post: async () => { throw new Error("That email already belongs to a staff or caregiver sign-in. Use a different email for the family member."); } } as any;
    mount(); await screen.findByText("Nobody has been invited yet.");
    fireEvent.change(screen.getByLabelText("Email"), { target: { value: "staff@example.com" } }); fireEvent.change(screen.getByLabelText("Relationship to the client"), { target: { value: "mother" } }); fireEvent.click(screen.getByRole("button", { name: "Send invitation" }));
    expect((await screen.findByRole("alert")).textContent).toMatch(/staff or caregiver sign-in/);
  });
});

describe("Manage Family Access shortcut (client profile header)", () => {
  const both = () => render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><FamilyAccessShortcut clientId="c1" /><FamilyAccessCard clientId="c1" /></QueryClientProvider>);
  it("is absent without the permission or where the feature is off; never asks for the list when not allowed", async () => {
    allowed = false; const calls: string[] = []; api = { get: async (p: string) => { calls.push(p); return { people: [] }; }, post: async () => ({}) } as any;
    const { container } = render(<QueryClientProvider client={new QueryClient()}><FamilyAccessShortcut clientId="c1" /></QueryClientProvider>);
    await new Promise((r) => setTimeout(r, 30)); expect(container.textContent).toBe(""); expect(calls).toEqual([]);
    cleanup(); allowed = true; api = { get: async () => { throw new Error("404"); }, post: async () => ({}) } as any;
    const off = render(<QueryClientProvider client={new QueryClient()}><FamilyAccessShortcut clientId="c1" /></QueryClientProvider>);
    await new Promise((r) => setTimeout(r, 30)); expect(off.container.textContent).toBe("");
  });
  it("jumps to the one existing Family access card, shares its single request, and creates no second list", async () => {
    let gets = 0; api = { get: async () => { gets += 1; return { people: [person] }; }, post: async () => ({}) } as any;
    const scroll = vi.fn(); (window.HTMLElement.prototype as any).scrollIntoView = scroll;
    both();
    const btn = await screen.findByTestId("manage-family-access"); expect(btn.textContent).toBe("Manage Family Access (1)");
    fireEvent.click(btn); expect(scroll).toHaveBeenCalled();
    expect(document.querySelectorAll("#family-access")).toHaveLength(1); expect(gets).toBe(1);
  });
});
