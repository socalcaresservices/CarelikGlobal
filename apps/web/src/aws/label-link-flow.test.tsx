// The sticker link end to end in the browser: signed in, signed out (the link survives sign-in), a caregiver who is not authorized, and the address shapes some tag-writing
// apps produce. The server decides who may do what from the token (see apps/sv-api/test/home-labels.db.test.ts); these tests pin what the page does with each answer.
// SYNTHETIC token and ids only.
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { CognitoAuthProvider, type CognitoAuthClient } from "@carelik/auth";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createAwsApiClient } from "@/lib/aws-api";
import { AwsRoutes } from "./aws-root";
import { normalizeLabelAddress } from "./label-address";
import { UNVERIFIED } from "./label-punch-page";

const ORG = "aaaaaaaa-0000-4000-8000-000000000001";
const TOKEN = "ab12".repeat(16);
const json = (code: number, body: unknown) => new Response(JSON.stringify(body), { status: code, headers: { "content-type": "application/json" } });
const READY = { state: "ready", action: "arrival", organizationId: ORG, clientCode: "CL-TEST000001", city: "Synthetictown", shifts: [{ id: "s1", startsAt: "2026-11-23T17:00:00Z", endsAt: "2026-11-23T19:00:00Z" }] };

type Req = { method: string; path: string; body: Record<string, unknown> };
function mount(opts: { signedIn: boolean; preview?: () => Response; punch?: () => Response; assigned?: () => Response }) {
  const requests: Req[] = [];
  const fetchImpl = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(String(input));
    requests.push({ method: init?.method ?? "GET", path: url.pathname, body: (init?.body ? JSON.parse(String(init.body)) : {}) as Record<string, unknown> });
    switch (url.pathname) {
      case "/v1/me": return json(200, { memberships: [{ organizationId: ORG, organizationSlug: "a", organizationName: "Synthetic Care Co", organizationTimezone: "America/Los_Angeles", role: "caregiver", permissions: [] }], profile: { displayName: "Synthetic Caregiver" } });
      case "/v1/branding": return json(200, { branding: { organizationId: ORG, displayName: "Synthetic Care Co", accentColor: null, logoSha256: null } });
      case "/v1/label-punch/preview": return (opts.preview ?? (() => json(200, READY)))();
      case "/v1/clients/assigned": return (opts.assigned ?? (() => json(200, { clients: [] })))();
      case "/v1/label-punch": return (opts.punch ?? (() => json(200, {})))();
      default: return json(404, { error: { code: "not_found", message: "No such endpoint." } });
    }
  });
  const auth = {
    subscribe: vi.fn(() => () => {}),
    getSession: vi.fn(async () => (opts.signedIn ? { user: { id: "11111111-2222-4333-8444-555555555555", email: "p@example.test", emailVerified: true }, access_token: "t", expires_at: Date.now() + 3_600_000 } : null)),
    getAccessToken: vi.fn(async () => "t"), signIn: vi.fn(async () => undefined), handleCallback: vi.fn(), startPasswordReset: vi.fn(), signOut: vi.fn(),
  };
  const client = createAwsApiClient({ baseUrl: "https://api.example.test", getAccessToken: () => auth.getAccessToken(), fetch: fetchImpl as never });
  // As in the browser: the address is normalized once, then the router reads it.
  normalizeLabelAddress();
  render(
    <MemoryRouter initialEntries={[window.location.pathname + window.location.search]}>
      <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
        <CognitoAuthProvider client={auth as unknown as CognitoAuthClient}><AwsRoutes api={client} publicApi={client} /></CognitoAuthProvider>
      </QueryClientProvider>
    </MemoryRouter>,
  );
  return { requests, auth };
}
const previews = (r: Req[]) => r.filter((x) => x.path === "/v1/label-punch/preview");
beforeEach(() => { sessionStorage.clear(); });
afterEach(() => { cleanup(); sessionStorage.clear(); window.history.pushState({}, "", "/"); });

describe("sticker link, signed in", () => {
  it("opens the sticker page for the sticker's client, asks the server about the token, removes the token from the address bar and punches nothing", async () => {
    window.history.pushState({}, "", `/l#${TOKEN}`);
    const { requests } = mount({ signedIn: true });
    expect(await screen.findByRole("button", { name: "Clock in" }, { timeout: 15000 })).toBeInTheDocument();
    expect(screen.getByText(/Client CL-TEST000001/)).toBeInTheDocument();
    expect(previews(requests)).toHaveLength(1);
    expect(previews(requests)[0]!.body).toEqual({ token: TOKEN });
    expect(window.location.hash).toBe("");
    expect(window.location.pathname).toBe("/l");
    expect(requests.filter((r) => r.path === "/v1/label-punch")).toEqual([]);
  }, 40000);
});

describe("sticker link, client name", () => {
  it("shows the client's name (first name and last initial) above the code, taken from the assigned-clients answer", async () => {
    window.history.pushState({}, "", `/l#${TOKEN}`);
    mount({ signedIn: true, assigned: () => json(200, { clients: [{ client_code: "CL-TEST000001", client_name: "Sam T.", display_label: "Sam T." }, { client_code: "CL-OTHER", client_name: "Other O." }] }) });
    expect(await screen.findByTestId("client-name", undefined, { timeout: 15000 })).toHaveTextContent("Sam T.");
    expect(screen.getByText(/Client CL-TEST000001/)).toBeInTheDocument();
    expect(screen.queryByText(/Other O\./)).toBeNull();
  }, 40000);
  it("without a name from the server the code still shows and nothing breaks", async () => {
    window.history.pushState({}, "", `/l#${TOKEN}`);
    mount({ signedIn: true });
    expect(await screen.findByRole("button", { name: "Clock in" }, { timeout: 15000 })).toBeInTheDocument();
    expect(screen.queryByTestId("client-name")).toBeNull();
  }, 40000);
});

describe("sticker link, signed out", () => {
  it("goes to sign-in without calling the server, keeps the link in this tab only, and after sign-in (a fresh page load at /l) previews the SAME sticker", async () => {
    window.history.pushState({}, "", `/l#${TOKEN}`);
    const first = mount({ signedIn: false });
    const signIn = await screen.findByRole("button", { name: /sign in/i }, { timeout: 15000 });
    expect(first.requests.filter((r) => r.path.startsWith("/v1/label-punch"))).toEqual([]);   // no sticker request while signed out
    expect(window.location.hash).toBe("");                                                    // the token is not left in the address bar
    expect(JSON.stringify(sessionStorage.getItem("ogevia.label.pending"))).toContain(TOKEN);  // kept for this tab only
    fireEvent.click(signIn);
    await waitFor(() => expect(first.auth.signIn).toHaveBeenCalledWith("/l", expect.objectContaining({ lang: expect.any(String) })));                // the return address is the sticker page
    cleanup();
    // Sign-in returns to /l (no fragment) in the same tab.
    window.history.pushState({}, "", "/l");
    const second = mount({ signedIn: true });
    expect(await screen.findByRole("button", { name: "Clock in" }, { timeout: 15000 })).toBeInTheDocument();
    expect(previews(second.requests)[0]!.body).toEqual({ token: TOKEN });
  }, 60000);
  it("a link that waits longer than ten minutes for sign-in is dropped and shows the one public refusal, never another client", async () => {
    sessionStorage.setItem("ogevia.label.pending", JSON.stringify({ token: TOKEN, expires: Date.now() - 1000 }));
    window.history.pushState({}, "", "/l");
    const { requests } = mount({ signedIn: true });
    expect(await screen.findByTestId("denied", undefined, { timeout: 15000 })).toHaveTextContent(UNVERIFIED);
    expect(previews(requests)).toEqual([]);
  }, 40000);
});

describe("sticker link, caregiver who is not authorized", () => {
  it("an account the server refuses (not an active caregiver of this agency, unknown or turned-off sticker) sees only the one public message: no client, no place, no button", async () => {
    window.history.pushState({}, "", `/l#${TOKEN}`);
    const { requests } = mount({ signedIn: true, preview: () => json(200, { state: "unavailable" }) });
    expect(await screen.findByTestId("denied", undefined, { timeout: 15000 })).toHaveTextContent(UNVERIFIED);
    expect(screen.queryByText(/Client CL-/)).toBeNull();
    expect(screen.queryByRole("button", { name: /Clock in|Clock out/ })).toBeNull();
    expect(requests.filter((r) => r.path === "/v1/label-punch")).toEqual([]);
  }, 40000);
  it("a caregiver of the agency who is NOT scheduled for this client gets no client code and no start button", async () => {
    window.history.pushState({}, "", `/l#${TOKEN}`);
    mount({ signedIn: true, preview: () => json(200, { state: "ready", action: "none", organizationId: ORG }) });
    expect(await screen.findByText(/No visit is scheduled for you at this time/, undefined, { timeout: 15000 })).toBeInTheDocument();
    expect(screen.queryByText(/Client CL-/)).toBeNull();
    expect(screen.queryByRole("button", { name: "Clock in" })).toBeNull();
  }, 40000);
  it("if the server refuses at the button, the same public words show, nothing is shown as saved, and the request carries only the token and the intent (the tag cannot name a client, place or agency)", async () => {
    window.history.pushState({}, "", `/l#${TOKEN}`);
    const { requests } = mount({ signedIn: true, punch: () => json(200, { outcome: "not_saved", reason: "unverified", message: UNVERIFIED, intent: "arrival", organizationId: null }) });
    fireEvent.click(await screen.findByRole("button", { name: "Clock in" }, { timeout: 15000 }));
    expect(await screen.findByTestId("not-saved", undefined, { timeout: 15000 })).toHaveTextContent(UNVERIFIED);
    expect(screen.queryByTestId("saved-title")).toBeNull();
    const sent = requests.find((r) => r.path === "/v1/label-punch")!.body;
    expect(Object.keys(sent).sort()).toEqual(["intent", "shiftId", "channel"].filter((k) => k in sent).concat("token").sort());
    for (const forbidden of ["clientId", "organizationId", "serviceLocationId", "locationId", "caregiverId"]) expect(sent).not.toHaveProperty(forbidden);
  }, 40000);
});

describe("address shapes written by tag apps", () => {
  it("'#' stored as %23 in the path still opens the sticker page (it used to fall through to Home)", async () => {
    window.history.pushState({}, "", `/l%23${TOKEN.toUpperCase()}`);
    const { requests } = mount({ signedIn: true });
    expect(await screen.findByRole("button", { name: "Clock in" }, { timeout: 15000 })).toBeInTheDocument();
    expect(previews(requests)[0]!.body).toEqual({ token: TOKEN });
    expect(window.location.pathname).toBe("/l");
  }, 40000);
  it("a trailing slash (/l/#token) still opens the sticker page", async () => {
    window.history.pushState({}, "", `/l/#${TOKEN}`);
    const { requests } = mount({ signedIn: true });
    expect(await screen.findByRole("button", { name: "Clock in" }, { timeout: 15000 })).toBeInTheDocument();
    expect(previews(requests)[0]!.body).toEqual({ token: TOKEN });
  }, 40000);
  it("anything else is NOT rescued: a path that is not exactly one of those shapes carries no sticker, and no sticker request is made", async () => {
    for (const path of [`/l%23${TOKEN}extra`, `/l%23${TOKEN.slice(0, 40)}`, `/l/${TOKEN}`, `/x%23${TOKEN}`]) {
      window.history.pushState({}, "", path);
      sessionStorage.clear();
      normalizeLabelAddress();
      expect(sessionStorage.getItem("ogevia.label.pending"), path).toBeNull();
    }
  });
});
