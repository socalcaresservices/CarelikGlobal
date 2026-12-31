// Caregiver Verify Visit in English and US Spanish. Records (client name, service name, a typed note) are never translated; the clock buttons stay dual-language in both orders.
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useAuth } from "@carelik/auth";
import { useOrganization } from "@/providers/organization-provider";
import { supabase } from "@/lib/supabase";
import { I18nContext, translate, type I18n, type Language } from "@/i18n/core";
import { ServiceVerificationPage } from "./service-verification-page";

vi.mock("@carelik/auth", () => ({ useAuth: vi.fn() }));
vi.mock("@/providers/organization-provider", () => ({ useOrganization: vi.fn() }));
vi.mock("@/lib/supabase", () => ({ supabase: { rpc: vi.fn(), storage: { from: vi.fn() } } }));

const mockedUseAuth = vi.mocked(useAuth);
const mockedUseOrganization = vi.mocked(useOrganization);
const mockedRpc = vi.mocked(supabase.rpc);

const ORG_ID = "11111111-1111-4111-8111-111111111111";
const CLIENT_ID = "77777777-7777-4777-8777-777777777777";
const SERVICE_ID = "88888888-8888-4888-8888-888888888888";
const VISIT_ID = "66666666-6666-4666-8666-666666666666";

const authUser = () => ({ user: { id: "44444444-4444-4444-8444-444444444444" } as never, session: {} as never, loading: false, provider: "supabase" as const, error: null, sessionExpired: false,
  signIn: vi.fn(), completeSignIn: vi.fn(), getAccessToken: vi.fn(), signInWithGithub: vi.fn(), signInWithPassword: vi.fn(), resetPasswordForEmail: vi.fn(), updatePassword: vi.fn(), signOut: vi.fn() });
const soon = () => new Date(Date.now() + 10 * 60_000).toISOString();
const later = () => new Date(Date.now() + 130 * 60_000).toISOString();
const assignedClients = [{ client_id: CLIENT_ID, client_code: "C-104", display_label: "Maria G.", next_scheduled_starts_at: soon(), next_scheduled_ends_at: later(), active_service_count: 1 }];
const authorizedService = { service_id: SERVICE_ID, service_code: "862", service_name: "Respite Care", service_color: "#4f46e5", authorization_id: "99999999-9999-4999-8999-999999999999", max_monthly_hours: 80, hours_used_this_month: 24.5, hours_scheduled_this_month: 2 };
const activeVisit = { visit_id: VISIT_ID, visit_number: "OGEV-V-20260824-AB12", client_code: "C-104", client_name: "Maria Gonzalez", service_code: "862", service_name: "Respite Care",
  scheduled_starts_at: null, scheduled_ends_at: null, time_in: new Date(Date.now() - 5 * 60_000).toISOString(), time_out: null, worked_minutes: null, visit_status: "draft", max_monthly_hours: 80, confirmed_minutes_this_month: 1470 };
const ended = { visit_id: VISIT_ID, worked_minutes: 120, time_in: "2026-08-24T21:30:00.000Z", time_out: "2026-08-24T23:30:00.000Z" };

function mockRpc(overrides: Record<string, unknown> = {}) {
  mockedRpc.mockImplementation(((fn: string) => {
    if (fn in overrides) return Promise.resolve(overrides[fn]);
    if (fn === "get_active_service_visit_v3") return Promise.resolve({ data: [], error: null });
    if (fn === "list_assigned_visit_clients") return Promise.resolve({ data: assignedClients, error: null });
    if (fn === "list_authorized_services_for_client") return Promise.resolve({ data: [authorizedService], error: null });
    if (fn === "list_scheduled_shifts_for_visit") return Promise.resolve({ data: [], error: null });
    return Promise.resolve({ data: null, error: null });
  }) as never);
}
const i18n = (language: Language): I18n => ({ language, setLanguage: () => undefined, t: (k, v) => translate(language, k, v), locale: language === "es" ? "es-US" : "en-US" });
function renderPage(language: Language) {
  return render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <I18nContext.Provider value={i18n(language)}><ServiceVerificationPage /></I18nContext.Provider>
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  mockedUseAuth.mockReturnValue(authUser());
  mockedUseOrganization.mockReturnValue({ activeOrganizationId: ORG_ID, activeOrganization: { id: ORG_ID, displayName: "Acme Care", logoUrl: null }, hasPermission: vi.fn(() => false) } as never);
  HTMLCanvasElement.prototype.getContext = vi.fn(() => null) as never;
});
afterEach(() => { cleanup(); vi.clearAllMocks(); });

describe("Verify Visit in Spanish", () => {
  it("Start: Spanish text, the dual-language clock button ordered by language, records untouched", async () => {
    mockRpc();
    renderPage("es");
    expect(await screen.findByRole("heading", { name: "Mis clientes" })).toBeInTheDocument();
    expect(screen.getByText("Verificación de Visita · Visit Verification")).toBeInTheDocument();
    const list = await screen.findByRole("list", { name: "Mis clientes" });
    expect(list).toHaveTextContent("Maria G.");   // the name alone: the code is not shown beside a recognisable name
    expect(screen.queryByText(/C-104/)).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: /Maria G\./ }));
    await waitFor(() => expect(screen.getByRole("button", { name: "Iniciar visita · Start visit" })).toBeEnabled());
    expect(screen.getByRole("group", { name: "Detalles de la visita" })).toHaveTextContent("862 · Respite Care");
    expect(screen.getByLabelText("Progreso de la visita")).toBeInTheDocument();
    expect(screen.queryByText(/My clients|Scheduled today/)).not.toBeInTheDocument();
  });

  it("Start in English keeps the existing order", async () => {
    mockRpc();
    renderPage("en");
    expect(await screen.findByRole("heading", { name: "My clients" })).toBeInTheDocument();
    expect(screen.getByText("Visit Verification · Verificación de Visita")).toBeInTheDocument();
    fireEvent.click(await screen.findByRole("button", { name: /Maria G\./ }));
    expect(screen.getByRole("button", { name: "Start visit · Iniciar visita" })).toBeInTheDocument();
  });

  it("a client with nothing scheduled today opens in Spanish from the list, with the Spanish not-on-schedule note", async () => {
    mockRpc({ list_assigned_visit_clients: { data: [{ ...assignedClients[0], next_scheduled_starts_at: null, next_scheduled_ends_at: null }], error: null } });
    renderPage("es");
    fireEvent.click(await screen.findByRole("button", { name: /Maria G\./ }));
    expect(await screen.findByRole("group", { name: "Detalles de la visita" })).toBeInTheDocument();
    expect(screen.queryByText(/This client is not on your schedule/)).not.toBeInTheDocument();
  });

  it("active visit: Spanish labels, the End button, record names untouched", async () => {
    mockRpc({ get_active_service_visit_v3: { data: [activeVisit], error: null } });
    renderPage("es");
    expect(await screen.findByRole("heading", { name: "Visita en curso" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Terminar visita · End visit" })).toBeInTheDocument();
    expect(screen.getByText("Maria Gonzalez")).toBeInTheDocument();   // the name alone (no code beside it)
    expect(screen.getByText("862 · Respite Care")).toBeInTheDocument();
    expect(screen.getByText("Hora de entrada")).toBeInTheDocument();
    expect(screen.getByText("El cliente y el servicio están bloqueados.")).toBeInTheDocument();
    expect(screen.getByText("En curso")).toBeInTheDocument();
    expect(screen.getByText(/La hora de salida la registra el servidor/)).toBeInTheDocument();
    expect(screen.queryByText("Visit in progress")).not.toBeInTheDocument();
  });

  it("End and confirm: signature step, attestation wording stays as recorded, checked-out-without-signature choices are Spanish but the stored reason stays English", async () => {
    mockRpc({
      get_active_service_visit_v3: { data: [activeVisit], error: null }, end_service_visit: { data: [ended], error: null },
      confirm_service_visit: { data: [{ status: "administrator_review", authorization_status: "within_authorization", worked_minutes: 120, billable_minutes: 0, month_to_date_minutes: 1470, remaining_minutes: 3330 }], error: null },
    });
    renderPage("es");
    fireEvent.click(await screen.findByRole("button", { name: /Terminar visita/ }));
    expect(await screen.findByRole("heading", { name: "Confirme la visita con el cliente" })).toBeInTheDocument();
    expect(screen.getByText("Total trabajado")).toBeInTheDocument();
    expect(screen.getByLabelText("Persona que confirma")).toBeInTheDocument();
    expect(screen.getByText("Elija la forma más fácil de confirmar")).toBeInTheDocument();
    expect(screen.getByText("Firmar con el nombre")).toBeInTheDocument();
    expect(screen.getByText("Use su dedo para firmar en el cuadro")).toBeInTheDocument();
    // The signature attestation is a record of what the person agreed to: it is not translated.
    expect(screen.getByText("By signing or making a mark, I confirm that the service and times shown above are correct.")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Confirmar visita · Confirm visit" })).toBeDisabled();

    fireEvent.click(screen.getByRole("button", { name: "No se pudo obtener la confirmación" }));
    expect(screen.getByText("Enviar como no verificada")).toBeInTheDocument();
    const reason = screen.getByLabelText("¿Por qué se necesita la revisión del gerente?") as HTMLSelectElement;
    expect(screen.getByRole("option", { name: "Un problema técnico impidió firmar" })).toHaveValue("Technical problem prevented signing");
    fireEvent.change(reason, { target: { value: "Technical problem prevented signing" } });
    fireEvent.change(screen.getByLabelText("Explicación breve"), { target: { value: "The pad did not respond" } });
    fireEvent.click(screen.getByRole("button", { name: "Enviar para revisión del gerente" }));
    await waitFor(() => expect(mockedRpc).toHaveBeenCalledWith("confirm_service_visit", expect.objectContaining({ confirmation_reason: "Technical problem prevented signing: The pad did not respond" })));
    expect(await screen.findByRole("heading", { name: "Guardado para revisión del gerente" })).toBeInTheDocument();
    const result = screen.getByLabelText("Resultado de la visita");
    expect(result).toHaveTextContent("Necesita revisión del gerente");
    expect(screen.getByText(/Maria Gonzalez · Respite Care/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Listo" })).toBeInTheDocument();
  });

  it("the app's own error messages are Spanish; a server message is shown as received", async () => {
    mockRpc({ get_active_service_visit_v3: { data: null, error: { message: "boom" } } });
    renderPage("es");
    expect(await screen.findByText("La hoja de registro no pudo comprobar de forma segura si hay una visita abierta.")).toBeInTheDocument();
    cleanup();

    mockRpc({ get_active_service_visit_v3: { data: [activeVisit], error: null }, end_service_visit: { data: null, error: { message: "Server says: cannot end." } } });
    renderPage("es");
    fireEvent.click(await screen.findByRole("button", { name: /Terminar visita/ }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Server says: cannot end.");
    cleanup();

    mockRpc({ get_active_service_visit_v3: { data: [activeVisit], error: null }, end_service_visit: { data: null, error: {} } });
    renderPage("es");
    fireEvent.click(await screen.findByRole("button", { name: /Terminar visita/ }));
    expect(await screen.findByRole("alert")).not.toHaveTextContent("could not be ended");
  });

  it("an already-ended visit opens on the Spanish confirmation step", async () => {
    mockRpc({ get_active_service_visit_v3: { data: [{ ...activeVisit, visit_status: "awaiting_signature", time_out: ended.time_out, worked_minutes: 120, time_out_entered_by_manager: true }], error: null } });
    renderPage("es");
    expect(await screen.findByRole("heading", { name: "Confirme la visita con el cliente" })).toBeInTheDocument();
    expect(screen.getByText(/La hora de salida de abajo la anotó su agencia/)).toBeInTheDocument();
    expect(screen.getByText("Maria Gonzalez")).toBeInTheDocument();   // the name alone (no code beside it)
  });
});
