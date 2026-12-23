// Caregiver NFC / QR sticker landing (/l), the sign-now panel and the QR check-in (/checkin) in US Spanish. SYNTHETIC data.
// Records (client name, a server message) are shown as received; the app's own text follows the language.
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { CognitoAuthProvider, type CognitoAuthClient } from "@carelik/auth";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createAwsApiClient } from "@/lib/aws-api";
import { AwsRoutes } from "./aws-root";

const ORG = "aaaaaaaa-0000-4000-8000-000000000001";
const USER = "11111111-2222-4333-8444-555555555555";
const TOKEN = "ab".repeat(32);
const QR_TOKEN = "A".repeat(43);
const VISIT = "bbbbbbbb-0000-4000-8000-000000000002";
const json = (code: number, body: unknown) => new Response(JSON.stringify(body), { status: code, headers: { "content-type": "application/json" } });
if (typeof window.PointerEvent === "undefined") {
  class PointerEventPolyfill extends MouseEvent { pointerId: number; constructor(type: string, init: PointerEventInit = {}) { super(type, init); this.pointerId = init.pointerId ?? 1; } }
  (window as unknown as { PointerEvent: unknown }).PointerEvent = PointerEventPolyfill;
}
HTMLCanvasElement.prototype.getContext = vi.fn(() => ({ scale() {}, beginPath() {}, moveTo() {}, lineTo() {}, stroke() {}, save() {}, restore() {}, setTransform() {}, clearRect() {} })) as never;

type Handlers = { preview?: () => Response; punch?: () => Response; checkin?: () => Response; other?: (path: string) => Response | null };
function renderAt(entry: "/l" | "/checkin", language: "es" | "en", h: Handlers) {
  localStorage.setItem(`ogevia.language.${USER}`, language); localStorage.setItem("ogevia.language", language);
  const fetchImpl = vi.fn(async (input: RequestInfo | URL) => {
    const url = new URL(String(input));
    switch (url.pathname) {
      case "/v1/me": return json(200, { memberships: [{ organizationId: ORG, organizationSlug: "a", organizationName: "Synthetic Care Co", organizationTimezone: "America/Los_Angeles", role: "caregiver", permissions: [] }], profile: { displayName: "Synthetic Caregiver" } });
      case "/v1/branding": return json(200, { branding: { organizationId: ORG, displayName: "Synthetic Care Co", accentColor: null, logoSha256: null } });
      case "/v1/label-punch/preview": return h.preview!();
      case "/v1/label-punch": return h.punch!();
      case "/v1/checkin": return h.checkin!();
      case "/v1/clients/assigned": return json(200, { clients: [{ client_code: "CL-TEST000001", client_name: "Maria Gonzalez" }] });
      default: return h.other?.(url.pathname) ?? json(404, { error: { code: "not_found", message: "No such endpoint." } });
    }
  });
  const auth = { subscribe: vi.fn(() => () => {}), getSession: vi.fn(async () => ({ user: { id: USER, email: "p@example.test", emailVerified: true }, access_token: "t", expires_at: Date.now() + 3_600_000 })),
    getAccessToken: vi.fn(async () => "t"), signIn: vi.fn(), handleCallback: vi.fn(), startPasswordReset: vi.fn(), signOut: vi.fn() };
  const client = createAwsApiClient({ baseUrl: "https://api.example.test", getAccessToken: () => auth.getAccessToken(), fetch: fetchImpl as never });
  render(
    <MemoryRouter initialEntries={[entry]}>
      <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
        <CognitoAuthProvider client={auth as unknown as CognitoAuthClient}><AwsRoutes api={client} publicApi={client} /></CognitoAuthProvider>
      </QueryClientProvider>
    </MemoryRouter>,
  );
}
beforeEach(() => { sessionStorage.setItem("ogevia.label.pending", JSON.stringify({ token: TOKEN, expires: Date.now() + 60_000 })); sessionStorage.setItem("ogevia.checkin.pending", JSON.stringify({ token: QR_TOKEN, expires: Date.now() + 60_000 })); });
afterEach(() => { cleanup(); sessionStorage.clear(); localStorage.clear(); vi.clearAllMocks(); });

const ARRIVAL = { state: "ready", action: "arrival", organizationId: ORG, clientCode: "CL-TEST000001", city: "Synthetictown", shifts: [{ id: "s1", startsAt: "2026-11-23T17:00:00Z", endsAt: "2026-11-23T19:00:00Z" }] };
const T = { timeout: 15000 };

describe("sticker landing in Spanish", () => {
  it("clock in: Spanish controls, the client name is a record and is not translated, the saved state and location result are Spanish", async () => {
    renderAt("/l", "es", { preview: () => json(200, ARRIVAL), punch: () => json(200, { outcome: "saved", intent: "arrival", visitId: VISIT, savedAt: "2026-11-23T17:02:00Z", locationResult: "unavailable", organizationId: ORG }) });
    const clockIn = await screen.findByRole("button", { name: "Registrar entrada" }, T);
    expect(screen.getByRole("heading", { name: "Registro de la visita" })).toBeInTheDocument();
    expect(await screen.findByTestId("client-name", undefined, T)).toHaveTextContent("Maria Gonzalez");
    expect(screen.getByText(/Cliente CL-TEST000001/)).toBeInTheDocument();
    fireEvent.click(clockIn);
    expect(await screen.findByTestId("saved-title")).toHaveTextContent("Entrada guardada");
    expect(screen.getByTestId("saved-time")).toHaveTextContent(/Guardado/);
    expect(screen.getByText(/No se pudo obtener la ubicación de su teléfono/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Ir a su visita" })).toBeInTheDocument();
  });
  it("clock out: early-checkout question from the server stays as received; the confirm button and the off-site note are Spanish", async () => {
    const running = { state: "ready", action: "departure", organizationId: ORG, clientCode: "CL-TEST000001", visit: { id: VISIT, timeIn: "2026-11-23T17:00:00Z" } };
    let n = 0;
    renderAt("/l", "es", { preview: () => json(200, running), punch: () => json(200, ++n === 1
      ? { outcome: "needs_confirmation", reason: "early_checkout", message: "This is much earlier than the scheduled end. Confirm to end the visit now.", intent: "departure" }
      : { outcome: "saved", intent: "departure", visitId: VISIT, savedAt: "2026-11-23T17:30:00Z", signing: "direct_required", locationResult: "outside_range", organizationId: ORG }) });
    expect(await screen.findByText(/Usted registró su entrada a las/, undefined, T)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Registrar salida" }));
    expect(await screen.findByText("This is much earlier than the scheduled end. Confirm to end the visit now.")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Sí, registrar la salida ahora" }));
    expect(await screen.findByTestId("saved-title")).toHaveTextContent("Salida guardada");
    expect(screen.getByTestId("signature-pending")).toHaveTextContent("Salida guardada. Firma pendiente.");
    expect(screen.getByText(/su oficina confirmará esta visita directamente con el cliente/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Listo" })).toBeInTheDocument();
  });
  it("a refusal: the public message is Spanish; a server refusal reason is shown as received after the Spanish prefix", async () => {
    renderAt("/l", "es", { preview: () => json(200, { state: "unavailable" }) });
    expect(await screen.findByTestId("denied", undefined, T)).toHaveTextContent("No pudimos verificar esta visita.");
    cleanup();
    renderAt("/l", "es", { preview: () => json(200, ARRIVAL), punch: () => json(200, { outcome: "not_saved", reason: "start_refused", message: "No active authorization covers this client and service", intent: "arrival" }) });
    fireEvent.click(await screen.findByRole("button", { name: "Registrar entrada" }, T));
    expect(await screen.findByTestId("not-saved")).toHaveTextContent("No se guardó. No active authorization covers this client and service");
  });
  it("the app's own error text is Spanish: a lost answer and a failed schedule check", async () => {
    let calls = 0;
    renderAt("/l", "es", { preview: () => json(200, ARRIVAL), punch: () => { calls++; throw new TypeError("network down"); } });
    fireEvent.click(await screen.findByRole("button", { name: "Registrar entrada" }, T));
    expect(await screen.findByText(/No pudimos confirmar que se guardó/)).toBeInTheDocument();
    expect(calls).toBe(1);
    cleanup();
    renderAt("/l", "es", { preview: () => json(500, { error: { code: "x", message: "x" } }) });
    expect(await screen.findByText("No se pudo revisar su horario.", { exact: false }, T)).toBeInTheDocument();
    expect(screen.getByText("No se registró ninguna hora.")).toBeInTheDocument();
  });
  it("sign now: the signing panel is Spanish, the attestation wording is not translated, and the later reasons are Spanish", async () => {
    const answer = { outcome: "saved", intent: "departure", visitId: VISIT, savedAt: "2026-11-23T17:30:00Z", signing: "sign_now", organizationId: ORG };
    const running = { state: "ready", action: "departure", organizationId: ORG, clientCode: "CL-TEST000001", visit: { id: VISIT, timeIn: "2026-11-23T17:00:00Z" } };
    renderAt("/l", "es", { preview: () => json(200, running), punch: () => json(200, answer),
      other: (p) => p === `/v1/visits/${VISIT}/signature-session` ? json(200, { session: { sessionId: "sess", expiresAt: "2026-11-23T18:00:00Z", serviceDate: "2026-11-23", timeIn: "2026-11-23T17:00:00Z", timeOut: "2026-11-23T17:30:00Z" } }) : null });
    fireEvent.click(await screen.findByRole("button", { name: "Registrar salida" }, T));
    expect(await screen.findByLabelText("Firma del cliente", undefined)).toBeInTheDocument();
    expect(screen.getByText("Revise la visita antes de firmar")).toBeInTheDocument();
    expect(screen.getByText("Nombre de la persona que firma")).toBeInTheDocument();
    expect(screen.getByRole("option", { name: "El cliente" })).toBeInTheDocument();
    expect(screen.getByText("I confirm that the date and times shown above are correct and that I signed this myself, now.")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Guardar la firma" })).toBeDisabled();
    fireEvent.click(screen.getByRole("button", { name: "El cliente no puede firmar ahora" }));
    expect(screen.getByRole("button", { name: "El cliente firmará más tarde" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Volver a la firma" })).toBeInTheDocument();
  });
});

describe("QR check-in in Spanish", () => {
  it("scheduled: Spanish text and button, the client code untouched; unavailable and failure messages are Spanish", async () => {
    renderAt("/checkin", "es", { checkin: () => json(200, { state: "scheduled", organizationId: ORG, clientCode: "CL-TEST000001", shifts: [{ id: "s1", startsAt: "2026-11-23T17:00:00Z", endsAt: "2026-11-23T19:00:00Z" }] }) });
    expect(await screen.findByRole("button", { name: "Iniciar visita" }, T)).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Registro de la visita" })).toBeInTheDocument();
    expect(screen.getByText("Cliente CL-TEST000001")).toBeInTheDocument();
    cleanup();
    renderAt("/checkin", "es", { checkin: () => json(200, { state: "empty" }) });
    expect(await screen.findByText("No se encontró ninguna visita programada.", undefined, T)).toBeInTheDocument();
    cleanup();
    renderAt("/checkin", "es", { checkin: () => json(200, { state: "unavailable" }) });
    expect(await screen.findByText("No se encontró una visita elegible.", undefined, T)).toBeInTheDocument();
  });
  it("English stays as it was", async () => {
    renderAt("/checkin", "en", { checkin: () => json(200, { state: "active", organizationId: ORG, clientCode: "CL-TEST000001", visitId: VISIT }) });
    expect(await screen.findByRole("button", { name: "End Visit" }, T)).toBeInTheDocument();
    expect(screen.getByText("Client CL-TEST000001")).toBeInTheDocument();
    await waitFor(() => expect(screen.getByRole("heading", { name: "Visit check-in" })).toBeInTheDocument());
  });
});
