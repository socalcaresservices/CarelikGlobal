/* eslint-disable @typescript-eslint/no-explicit-any -- a test double: request bodies are free-form JSON */
// The family portal screens (0140). A fake API stands in for the server; the server's own refusals are proven in the database and handler tests.
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { AwsApiClient } from "@/lib/aws-api";
import { LABEL_STORAGE } from "./label-address";
import { FamilyGate } from "./family-app";
import { LanguageProvider } from "@/i18n";

vi.mock("@carelik/auth", () => ({ useAuth: () => ({ signOut: vi.fn() }) }));

const C1 = "11111111-1111-4111-8111-111111111111"; const C2 = "22222222-2222-4222-8222-222222222222";
const ME = (clients: Array<{ clientId: string; firstName: string; canViewHours: boolean; relationship?: string | null; relationshipOther?: string | null; canSign?: boolean }> = [{ clientId: C1, firstName: "Ethan", canViewHours: true }]) => ({ representative: { id: "r1", displayName: "Maria", organizationName: "Sunrise Care" }, clients });
const future = (h: number) => new Date(Date.now() + 5 * 86_400_000 + h * 3_600_000).toISOString();

function fakeApi(routes: Record<string, (body?: any, q?: any) => unknown>) {
  const calls: string[] = [];
  const api: AwsApiClient = {
    get: (async (path: string, q?: any) => { calls.push(`GET ${path}`); const h = routes[`GET ${path}`]; if (!h) throw new Error("no route " + path); return h(undefined, q); }) as never,
    post: (async (path: string, body: any) => { calls.push(`POST ${path}`); const h = routes[`POST ${path}`]; if (!h) throw new Error("no route " + path); return h(body); }) as never,
  } as AwsApiClient;
  return { api, calls };
}
const mount = (api: AwsApiClient, at = "/") => render(
  <MemoryRouter initialEntries={[at]}><QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><FamilyGate api={api}><p>STAFF APP</p></FamilyGate></QueryClientProvider></MemoryRouter>);
const HOME = { home: { organizationName: "Sunrise Care", clientName: "Ethan" }, nextVisits: [{ startsAt: future(0), endsAt: future(4), coverage: "covered", caregiverFirstName: "Dana", visitState: "scheduled" }], openRequests: 1,
  hours: [{ serviceName: "Respite", authorisedMinutes: 1200, scheduledReservedMinutes: 240, usedMinutes: 300, underReviewMinutes: 60, remainingMinutes: 600 }] };

beforeEach(() => { sessionStorage.clear(); localStorage.clear(); });
afterEach(cleanup);

describe("who sees what", () => {
  it("a person who is not a representative sees the normal app, untouched", async () => {
    const { api } = fakeApi({ "GET /v1/family/me": () => ({ representative: null, clients: [] }) });
    mount(api); expect(await screen.findByText("STAFF APP")).toBeTruthy();
  });
  it("when the feature is not switched on (the call fails) the normal app still shows", async () => {
    const { api } = fakeApi({});
    mount(api); expect(await screen.findByText("STAFF APP")).toBeTruthy();
  });
  it("a browser that last saw a representative waits for the answer instead of flashing the staff screens; everyone else sees the app at once", async () => {
    localStorage.setItem("ogevia.family.hint", "1"); let release: (v: unknown) => void = () => {}; const slow = new Promise((r) => { release = r; });
    const { api } = fakeApi({ "GET /v1/family/me": () => slow });
    mount(api); expect(screen.queryByText("STAFF APP")).toBeNull(); expect(screen.getByText("Loading…")).toBeTruthy();
    release({ representative: null, clients: [] }); expect(await screen.findByText("STAFF APP")).toBeTruthy(); expect(localStorage.getItem("ogevia.family.hint")).toBeNull();
    cleanup(); localStorage.clear(); const none = fakeApi({ "GET /v1/family/me": () => new Promise(() => {}) }); mount(none.api); expect(screen.getByText("STAFF APP")).toBeTruthy();
  });
  it("a representative sees the family portal and never the staff app", async () => {
    const { api } = fakeApi({ "GET /v1/family/me": () => ME(), [`GET /v1/family/clients/${C1}/home`]: () => HOME, [`GET /v1/family/clients/${C1}/notifications`]: () => ({ notifications: [], unread: 2 }) });
    mount(api, "/"); expect(await screen.findByText("Ethan", { selector: "h1" })).toBeTruthy();
    expect(screen.queryByText("STAFF APP")).toBeNull();
    for (const l of ["Home", "Schedule", "Request Care", "Visit History", "Notifications", "My Access"]) expect(screen.getAllByText(l).length).toBeGreaterThan(0);
    expect(screen.getByLabelText("2 unread")).toBeTruthy();
  });
});

describe("home", () => {
  it("shows the next visit as Confirmed with the caregiver's first name, and the four hour figures with plain definitions; no money anywhere", async () => {
    const { api } = fakeApi({ "GET /v1/family/me": () => ME(), [`GET /v1/family/clients/${C1}/home`]: () => HOME, [`GET /v1/family/clients/${C1}/notifications`]: () => ({ notifications: [], unread: 0 }) });
    const { container } = mount(api, "/portal"); await screen.findByTestId("next-visit");
    expect(screen.getByText("Confirmed")).toBeTruthy(); expect(screen.getByText("Caregiver: Dana")).toBeTruthy();
    for (const w of ["Authorised", "Scheduled / reserved", "Used", "Remaining"]) expect(screen.getAllByText(w).length).toBeGreaterThan(0);
    expect(screen.getByText("10 h")).toBeTruthy();   // remaining 600 minutes
    expect(container.textContent).not.toMatch(/\$|payer|invoice/i);
  });
  it("without the hours permission the bar is simply absent", async () => {
    const { api } = fakeApi({ "GET /v1/family/me": () => ME([{ clientId: C1, firstName: "Ethan", canViewHours: false }]), [`GET /v1/family/clients/${C1}/home`]: () => ({ ...HOME, hours: null }), [`GET /v1/family/clients/${C1}/notifications`]: () => ({ notifications: [], unread: 0 }) });
    mount(api, "/portal"); await screen.findByTestId("next-visit"); expect(screen.queryByText(/authorisation \(this month\)/i)).toBeNull();
  });
  it("two clients: a chooser first, and a client the person was not granted is not shown", async () => {
    const { api } = fakeApi({ "GET /v1/family/me": () => ME([{ clientId: C1, firstName: "Ethan", canViewHours: false }, { clientId: C2, firstName: "Lila", canViewHours: false }]) });
    mount(api, "/portal"); expect(await screen.findByText("Lila")).toBeTruthy(); expect(screen.getByText("Ethan")).toBeTruthy();
    cleanup(); mount(api, "/portal/33333333-3333-4333-8333-333333333333"); expect(await screen.findByText(/Whose care/)).toBeTruthy();
  });
});

describe("help / contact", () => {
  const withContact = (phone: string | null, email: string | null) => ({ ...HOME, home: { ...HOME.home, contactPhone: phone, contactEmail: email } });
  const routes = (h: unknown) => ({ "GET /v1/family/me": () => ME(), [`GET /v1/family/clients/${C1}/home`]: () => h, [`GET /v1/family/clients/${C1}/notifications`]: () => ({ notifications: [], unread: 0 }) });
  it("is in the navigation and shows the agency's own phone and email as links, with no messaging form", async () => {
    const { api } = fakeApi(routes(withContact("(555) 010-0100", "help-a@example.test")));
    const { container } = mount(api, `/portal/${C1}/help`);
    expect(await screen.findByRole("heading", { name: "Help / Contact" })).toBeTruthy();
    expect(screen.getAllByText("Help & Contact").length).toBeGreaterThan(0);                                   // the navigation entry
    expect(container.querySelector('a[href="tel:5550100100"]')).toBeTruthy(); expect(container.querySelector('a[href="mailto:help-a@example.test"]')).toBeTruthy();
    expect(container.querySelector("textarea, form")).toBeNull();
  });
  it("says so plainly when the agency has not entered contact details", async () => {
    const { api } = fakeApi(routes(withContact(null, null)));
    mount(api, `/portal/${C1}/help`); expect(await screen.findByText(/has not added contact details/)).toBeTruthy();
  });
});

describe("sticker", () => {
  const stickerRoutes = (hit: boolean) => ({ "GET /v1/family/me": () => ME(), "POST /v1/family/sticker": () => { if (!hit) throw new Error("404"); return { clientId: C1 }; },
    [`GET /v1/family/clients/${C1}/home`]: () => HOME, [`GET /v1/family/clients/${C1}/notifications`]: () => ({ notifications: [], unread: 0 }) });
  const stash = (token: string) => sessionStorage.setItem(LABEL_STORAGE, JSON.stringify({ token, expires: Date.now() + 60_000 }));
  it("an entitled person is taken to THEIR client's Home", async () => {
    stash("ab".repeat(32)); const { api, calls } = fakeApi(stickerRoutes(true));
    mount(api, "/l"); expect(await screen.findByTestId("next-visit")).toBeTruthy(); expect(calls).toContain("POST /v1/family/sticker");
    expect(sessionStorage.getItem(LABEL_STORAGE)).toBeNull();      // the sticker identifier is not kept
  });
  it("every refusal is one generic message with no client, agency or reason in it", async () => {
    stash("ab".repeat(32)); const { api } = fakeApi(stickerRoutes(false));
    const { container } = mount(api, "/l"); const box = await screen.findByTestId("family-denied");
    expect(box.textContent).toMatch(/cannot be used with your sign-in/); expect(container.textContent).not.toMatch(/Ethan|Sunrise|revoked|unknown|expired/i);
  });
  it("no sticker in the browser, or a malformed one: the same generic message and no request is sent", async () => {
    const a = fakeApi(stickerRoutes(true)); mount(a.api, "/l"); await screen.findByTestId("family-denied"); expect(a.calls).not.toContain("POST /v1/family/sticker");
    cleanup(); stash("not-a-token"); const b = fakeApi(stickerRoutes(true)); mount(b.api, "/l"); await screen.findByTestId("family-denied"); expect(b.calls).not.toContain("POST /v1/family/sticker");
  });
});

describe("request care", () => {
  const base = (check: () => unknown, extra: Record<string, any> = {}) => fakeApi({ "GET /v1/family/me": () => ME(), [`GET /v1/family/clients/${C1}/notifications`]: () => ({ notifications: [], unread: 0 }),
    [`GET /v1/family/clients/${C1}/requests`]: () => ({ requests: [], services: [{ serviceId: "s1", serviceName: "Respite" }] }),
    [`POST /v1/family/clients/${C1}/requests/check`]: check, ...extra });
  const fill = async () => {
    await screen.findByLabelText("Service");
    fireEvent.change(screen.getByLabelText("Service"), { target: { value: "s1" } });
    const t = new Date(Date.now() + 5 * 86_400_000); t.setHours(9, 0, 0, 0); const e = new Date(t.getTime() + 4 * 3_600_000);
    const f = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}T${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
    fireEvent.change(screen.getByLabelText("Start"), { target: { value: f(t) } }); fireEvent.change(screen.getByLabelText("End"), { target: { value: f(e) } });
  };
  it("an overlap with a booked visit blocks the button and says so in plain words", async () => {
    const { api } = base(() => ({ overlap: "visit" })); mount(api, `/portal/${C1}/request`); await fill();
    expect((await screen.findByTestId("blocked")).textContent).toMatch(/overlaps a visit already scheduled/); expect((screen.getByText("Submit request") as HTMLButtonElement).disabled).toBe(true);
  });
  it("an exact duplicate blocks; an overlap with another open request only warns and still allows Submit", async () => {
    const dup = base(() => ({ overlap: "duplicate" })); mount(dup.api, `/portal/${C1}/request`); await fill(); expect((await screen.findByTestId("blocked")).textContent).toMatch(/already been submitted/);
    cleanup();
    const w = base(() => ({ overlap: "request" })); mount(w.api, `/portal/${C1}/request`); await fill();
    expect((await screen.findByTestId("overlap-warning")).textContent).toMatch(/still waiting/); await waitFor(() => expect((screen.getByText("Submit request") as HTMLButtonElement).disabled).toBe(false));
  });
  it("more than 8 hours is refused before anything is sent; a valid request sends ONE request key and confirms", async () => {
    let body: any; const { api, calls } = base(() => ({ overlap: "none" }), { [`POST /v1/family/clients/${C1}/requests`]: (b: any) => { body = b; return { request: {} }; } });
    mount(api, `/portal/${C1}/request`); await fill();
    fireEvent.click(await screen.findByText("Submit request")); expect(await screen.findByTestId("submitted")).toBeTruthy();
    expect(body.requestKey).toMatch(/^[0-9a-f-]{36}$/); expect(body.serviceId).toBe("s1"); expect(calls.filter((c) => c === `POST /v1/family/clients/${C1}/requests`)).toHaveLength(1);
    cleanup(); const long = base(() => ({ overlap: "none" })); mount(long.api, `/portal/${C1}/request`); await screen.findByLabelText("Service");
    fireEvent.change(screen.getByLabelText("Start"), { target: { value: "2099-01-10T09:00" } }); fireEvent.change(screen.getByLabelText("End"), { target: { value: "2099-01-10T18:00" } });
    expect((await screen.findAllByRole("alert"))[0]!.textContent).toMatch(/longest request is 8 hours/);
  });
  it("request cards use the plain status words; Confirmed only when assigned; Declined shows the agency's reason", async () => {
    const mk = (status: string, extra: object = {}) => ({ requestId: status + Math.random(), status, decision: null, decisionReason: null, serviceName: "Respite", startsAt: future(0), endsAt: future(4), caregiverName: null, shortNotice: false, ...extra });
    const { api } = base(() => ({ overlap: "none" }), { [`GET /v1/family/clients/${C1}/requests`]: () => ({ services: [], requests: [mk("requested"), mk("requested", { decision: "approved" }), mk("assigned", { decision: "approved", caregiverName: "Dana" }), mk("closed", { decision: "rejected", decisionReason: "No caregiver that evening" }), mk("client_cancelled"), mk("closed")] }) });
    const { container } = mount(api, `/portal/${C1}/request`); await screen.findByText("Your requests");
    for (const w of ["Under review.", "Finding a caregiver.", "Confirmed.", "Declined.", "Cancelled.", "Unable to fulfil."]) expect(container.textContent).toContain(w);
    expect(container.textContent).toContain("No caregiver that evening"); expect(container.textContent).toContain("Caregiver: Dana"); expect(container.textContent).not.toMatch(/Approved|Not approved|_/);
    expect(screen.getAllByText("Cancel request")).toHaveLength(2);       // only the two still open
  });
});

describe("notifications and access", () => {
  it("shows one line per request and stage, marks them read, and My Access lists only the granted clients", async () => {
    let unread = true;
    const { api } = fakeApi({ "GET /v1/family/me": () => ME(), [`GET /v1/family/clients/${C1}/notifications`]: () => ({ notifications: [{ requestId: "r1", stage: "finding", serviceName: "Respite", startsAt: future(0), reason: null, changedAt: future(0), unread }], unread: unread ? 1 : 0 }),
      [`POST /v1/family/clients/${C1}/notifications/read`]: () => { unread = false; return { marked: 1 }; } });
    mount(api, `/portal/${C1}/notifications`); expect(await screen.findByText(/it is not scheduled yet/)).toBeTruthy();
    fireEvent.click(screen.getByText("Mark all as read")); await waitFor(() => expect(screen.queryByText(/· New/)).toBeNull());
    cleanup(); mount(api, `/portal/${C1}/access`); expect(await screen.findByText(/hours shown/)).toBeTruthy(); expect(screen.getByText(/\(viewing\)/)).toBeTruthy();
  });
  it("My Access states the relationship and whether the person may sign, per client, in the agency's own terms", async () => {
    const { api } = fakeApi({ "GET /v1/family/me": () => ME([{ clientId: C1, firstName: "Ethan", canViewHours: true, relationship: "legal_guardian", relationshipOther: null, canSign: true }, { clientId: C2, firstName: "Lila", canViewHours: false, relationship: "other", relationshipOther: "Family friend", canSign: false }]) });
    mount(api, `/portal/${C1}/access`);
    expect(await screen.findByText(/You are: Legal guardian/)).toBeTruthy(); expect(screen.getByText(/you may sign completed visits/)).toBeTruthy();
    expect(screen.getByText(/You are: Other: Family friend/)).toBeTruthy(); expect(screen.getAllByText(/you may sign completed visits/)).toHaveLength(1);   // only the first client allows signing
  });
});

describe("Review & Sign (0142)", () => {
  const V1 = "33333333-3333-4333-8333-333333333333"; const V2 = "44444444-4444-4444-8444-444444444444";
  const t0 = "2026-12-10T17:00:00.000Z"; const t1 = "2026-12-10T19:00:00.000Z";
  const row = (visitId: string, signatureState: string, canSign = true) => ({ visitId, serviceDate: "2026-12-10", timeIn: t0, timeOut: t1, workedMinutes: 120, serviceName: "Respite", caregiverFirstName: "Dana", confirmation: "awaiting_confirmation", signatureState, canSign });
  const SIGNING = { visit: { visitId: V1, agencyName: "Sunrise Care", clientFirstName: "Ethan", caregiverName: "Dana Lee", serviceName: "Respite", serviceDate: "2026-12-10", timeIn: t0, timeOut: t1, workedMinutes: 120, timezone: "America/Los_Angeles", revisionHash: "a".repeat(64), signerName: "Pat Rivera", relationship: "mother", relationshipOther: null } };
  const base = { "GET /v1/family/me": () => ME(), [`GET /v1/family/clients/${C1}`]: () => HOME };

  it("filters Visit History and shows Review & Sign only to a signer on a visit that needs one", async () => {
    const { api } = fakeApi({ ...base, [`GET /v1/family/clients/${C1}/visits`]: () => ({ visits: [row(V1, "needs_signature"), row(V2, "signed")] }) });
    mount(api, `/portal/${C1}/visits`);
    expect(await screen.findAllByText("Respite")).toHaveLength(2); expect(screen.getAllByRole("button", { name: "Review & Sign" })).toHaveLength(1);
    fireEvent.click(screen.getByRole("button", { name: "Signed" })); expect(screen.getAllByText("Respite")).toHaveLength(1); expect(screen.queryByRole("button", { name: "Review & Sign" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Needs signature" })); expect(screen.getAllByRole("button", { name: "Review & Sign" })).toHaveLength(1);
  });
  it("a person who may not sign gets no button", async () => {
    const { api } = fakeApi({ ...base, [`GET /v1/family/clients/${C1}/visits`]: () => ({ visits: [row(V1, "needs_signature", false)] }) });
    mount(api, `/portal/${C1}/visits`); await screen.findByText("Respite"); expect(screen.queryByRole("button", { name: "Review & Sign" })).toBeNull();
  });
  it("shows the visit, needs the attestation, and sends the revision with a typed confirmation", async () => {
    let sent: any = null;
    const { api } = fakeApi({ ...base, [`GET /v1/family/clients/${C1}/visits/${V1}/signing`]: () => SIGNING, [`POST /v1/family/clients/${C1}/visits/${V1}/sign`]: (b) => { sent = b; return { received: true }; } });
    mount(api, `/portal/${C1}/visits/${V1}/sign`);
    expect(await screen.findByText("Dana Lee")).toBeTruthy(); expect(screen.getByText("2 h")).toBeTruthy();
    fireEvent.click(screen.getByLabelText("Confirm & Sign")); fireEvent.click(screen.getByLabelText("Type my name"));
    fireEvent.click(screen.getAllByRole("button", { name: "Confirm & Sign" })[0]!);
    expect((await screen.findByRole("alert")).textContent).toMatch(/Tick the box/); expect(sent).toBeNull();
    fireEvent.click(screen.getByLabelText(/I confirm that Dana Lee provided Respite/)); fireEvent.click(screen.getAllByRole("button", { name: "Confirm & Sign" })[0]!);
    expect(await screen.findByText(/Your confirmation was recorded/)).toBeTruthy();
    expect(sent).toMatchObject({ outcome: "confirmed", method: "typed", signerName: "Pat Rivera", attested: true, revisionHash: "a".repeat(64), language: "en" });
    expect(sent).not.toHaveProperty("strokes"); expect(sent).not.toHaveProperty("timeIn");
  });
  it("Report a Problem needs words and sends no signature", async () => {
    let sent: any = null;
    const { api } = fakeApi({ ...base, [`GET /v1/family/clients/${C1}/visits/${V1}/signing`]: () => SIGNING, [`POST /v1/family/clients/${C1}/visits/${V1}/sign`]: (b) => { sent = b; return { received: true }; } });
    mount(api, `/portal/${C1}/visits/${V1}/sign`); await screen.findByText("Dana Lee");
    fireEvent.click(screen.getByLabelText("Report a Problem")); fireEvent.click(screen.getByRole("button", { name: "Send report" }));
    expect((await screen.findByRole("alert")).textContent).toMatch(/Describe/);
    fireEvent.change(screen.getByLabelText("What is wrong?"), { target: { value: "She left early" } }); fireEvent.click(screen.getByRole("button", { name: "Send report" }));
    expect(await screen.findByText(/report was sent/)).toBeTruthy(); expect(sent).toMatchObject({ outcome: "disputed", disputeReason: "She left early", attested: false });
  });
  it("a refused signing page gives one plain message", async () => {
    const { api } = fakeApi({ ...base, [`GET /v1/family/clients/${C1}/visits/${V1}/signing`]: () => { throw new Error("403"); } });
    mount(api, `/portal/${C1}/visits/${V1}/sign`); expect(await screen.findByText(/not available to sign/)).toBeTruthy();
  });
});

describe("missing-signature alert and notification (0143)", () => {
  const home = { [`GET /v1/family/clients/${C1}/home`]: () => HOME };
  const NOTES = { [`GET /v1/family/clients/${C1}/notifications`]: () => ({ notifications: [], unread: 0 }) };
  it("Home shows 'N Visits Awaiting Your Signature' for a signer, linking to the Needs signature list; Notifications shows the same actionable item", async () => {
    const { api } = fakeApi({ "GET /v1/family/me": () => ME(), ...home, ...NOTES, [`GET /v1/family/clients/${C1}/signature-summary`]: () => ({ awaiting: 2, oldestTimeOut: null, canSign: true }) });
    mount(api, `/portal/${C1}`);
    const alert = await screen.findByText("2 Visits Awaiting Your Signature"); expect(alert.closest("a")!.getAttribute("href")).toBe(`/portal/${C1}/visits?show=needs`);
    cleanup();
    mount(api, `/portal/${C1}/notifications`);
    expect(await screen.findByText("2 Visits Awaiting Your Signature")).toBeTruthy(); expect(screen.getByRole("link", { name: "Review & Sign" })).toBeTruthy(); expect(screen.queryByText("No notifications.")).toBeNull();
  });
  it("shows nothing for a person who may not sign, when none wait, or when the feature is off", async () => {
    for (const handler of [() => ({ awaiting: 0, oldestTimeOut: null, canSign: false }), () => ({ awaiting: 0, oldestTimeOut: null, canSign: true }), () => { throw new Error("404"); }]) {
      const { api } = fakeApi({ "GET /v1/family/me": () => ME(), ...home, [`GET /v1/family/clients/${C1}/signature-summary`]: handler });
      mount(api, `/portal/${C1}`); await screen.findByText("Pending requests"); expect(screen.queryByText(/Awaiting Your Signature/)).toBeNull(); cleanup();
    }
  });
});

describe("English and Spanish in the Parent Portal (R66)", () => {
  const V1 = "33333333-3333-4333-8333-333333333333";
  const t0 = "2026-12-10T17:00:00.000Z"; const t1 = "2026-12-10T19:00:00.000Z";
  const SIGNING = { visit: { visitId: V1, agencyName: "Sunrise Care", clientFirstName: "Ethan", caregiverName: "Dana Lee", serviceName: "Respite", serviceDate: "2026-12-10", timeIn: t0, timeOut: t1, workedMinutes: 120, timezone: "America/Los_Angeles", revisionHash: "a".repeat(64), signerName: "Pat Rivera", relationship: "mother", relationshipOther: null } };
  const wrap = (api: AwsApiClient, at: string) => render(
    <MemoryRouter initialEntries={[at]}><QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><LanguageProvider api={api}><FamilyGate api={api}><p>STAFF APP</p></FamilyGate></LanguageProvider></QueryClientProvider></MemoryRouter>);
  const lang = (saved: string | null, posts: any[] = []) => ({ "GET /v1/me/language": () => ({ language: saved }), "POST /v1/me/language": (b: any) => { posts.push(b); return b; } });
  const base = { "GET /v1/family/me": () => ME(), [`GET /v1/family/clients/${C1}/home`]: () => HOME };

  it("shows the portal in Spanish for a person whose saved language is Spanish, and the record names stay as recorded", async () => {
    const { api } = fakeApi({ ...base, ...lang("es"), [`GET /v1/family/clients/${C1}/signature-summary`]: () => ({ awaiting: 2, oldestTimeOut: null, canSign: true }) });
    wrap(api, `/portal/${C1}`);
    expect(await screen.findByText("Próxima visita")).toBeTruthy(); expect(screen.getByText("2 visitas esperan su firma")).toBeTruthy();
    expect(screen.getAllByText("Inicio").length).toBeGreaterThan(0); expect(screen.getByText("Solicitudes pendientes")).toBeTruthy(); expect(screen.getAllByText("Ethan").length).toBeGreaterThan(0);
  });
  it("changes language from Profile without signing out, and saves it to the person", async () => {
    const posts: any[] = [];
    const { api } = fakeApi({ ...base, ...lang(null, posts) });
    wrap(api, `/portal/${C1}/profile`);
    expect(await screen.findByRole("heading", { name: "Profile" })).toBeTruthy();
    fireEvent.click(screen.getByRole("radio", { name: "Español" }));
    expect(await screen.findByRole("heading", { name: "Perfil" })).toBeTruthy(); expect(screen.getAllByText("Cerrar sesión").length).toBeGreaterThan(0);
    await waitFor(() => expect(posts).toContainEqual({ language: "es" }));
    fireEvent.click(screen.getByRole("radio", { name: "English" })); expect(await screen.findByRole("heading", { name: "Profile" })).toBeTruthy();
  });
  it("signs in Spanish: the Spanish attestation is shown, the language is sent, and the recorded names are untouched", async () => {
    let sent: any = null;
    const { api } = fakeApi({ ...base, ...lang("es"), [`GET /v1/family/clients/${C1}/visits/${V1}/signing`]: () => SIGNING, [`POST /v1/family/clients/${C1}/visits/${V1}/sign`]: (b) => { sent = b; return { received: true }; } });
    wrap(api, `/portal/${C1}/visits/${V1}/sign`);
    expect(await screen.findByText("Dana Lee")).toBeTruthy(); expect(screen.getByRole("heading", { name: "Revisar y firmar" })).toBeTruthy();
    fireEvent.click(screen.getByLabelText("Confirmar y firmar")); fireEvent.click(screen.getByLabelText("Escribir mi nombre"));
    const box = screen.getByLabelText(/Confirmo que Dana Lee brindó Respite el .*Estos datos son correctos\./); fireEvent.click(box);
    fireEvent.click(screen.getAllByRole("button", { name: "Confirmar y firmar" })[0]!);
    expect(await screen.findByText(/Su confirmación quedó registrada/)).toBeTruthy();
    expect(sent).toMatchObject({ outcome: "confirmed", method: "typed", attested: true, language: "es", signerName: "Pat Rivera" });
  });
});

describe("Parent Portal navigation (R67)", () => {
  it("keeps four primary destinations on the phone bar, reaches the secondary ones through More, and has a Profile", async () => {
    const { api } = fakeApi({ "GET /v1/family/me": () => ME(), [`GET /v1/family/clients/${C1}/home`]: () => HOME, [`GET /v1/family/clients/${C1}/notifications`]: () => ({ notifications: [], unread: 3 }) });
    mount(api, `/portal/${C1}/more`);
    expect(await screen.findByRole("heading", { name: "More" })).toBeTruthy();
    const list = screen.getAllByRole("list").find((l) => l.textContent?.includes("Profile"))!;
    expect(Array.from(list.querySelectorAll("a")).map((a) => a.textContent?.replace(/\d+$/, ""))).toEqual(["Notifications", "My Access", "Profile", "Help & Contact"]);
    const nav = screen.getByRole("navigation", { name: "Family portal" });
    const hidden = Array.from(nav.querySelectorAll("a")).filter((a) => a.className.includes("max-md:hidden")).map((a) => a.textContent?.replace(/\d+$/, ""));
    expect(hidden).toEqual(["Notifications", "My Access", "Profile", "Help & Contact"]);              // not on the phone bar
    expect(Array.from(nav.querySelectorAll("a")).filter((a) => !a.className.includes("max-md:hidden") && !a.className.includes("md:hidden")).map((a) => a.textContent)).toEqual(["Home", "Schedule", "Request Care", "Visit History"]);
  });
  it("More ends with a full-width Sign out button; the greeting row has no duplicate Help or Profile links; the phone bar is Home, Schedule, Request, Visits, More", async () => {
    const { api } = fakeApi({ "GET /v1/family/me": () => ME(), [`GET /v1/family/clients/${C1}/home`]: () => HOME, [`GET /v1/family/clients/${C1}/notifications`]: () => ({ notifications: [], unread: 0 }) });
    mount(api, `/portal/${C1}/more`);
    expect(await screen.findByRole("heading", { name: "More" })).toBeTruthy();
    expect(screen.getAllByRole("button", { name: "Sign out" }).length).toBeGreaterThan(0);
    const main = document.querySelector("main")!;
    expect(Array.from(main.querySelectorAll("a")).filter((a) => !a.closest("li") && /^(Help|Profile)$/.test(a.textContent ?? ""))).toEqual([]);
    const nav = screen.getByRole("navigation", { name: "Family portal" });
    expect(Array.from(nav.querySelectorAll("a")).filter((a) => !a.className.includes("max-md:hidden")).map((a) => a.textContent?.replace(/\d+$/, ""))).toEqual(["Home", "Schedule", "Request Care", "Visit History", "More"]);
  });
});
