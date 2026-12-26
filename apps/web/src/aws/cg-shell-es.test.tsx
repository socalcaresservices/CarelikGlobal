// Caregiver Portal shell and non-visit screens in the shared EN | ES framework. SYNTHETIC data only.
// A caregiver sees the app's own words in their language; records stay as recorded; agency staff and management stay English on the same shared screens and get no selector.
import { cleanup, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { json, renderAws, type Handler } from "./test-support";

// These screens list "today and this week". Pin only the clock's Date to a mid-week midday so the one-hour-ahead shifts below never fall past local midnight or into next week
// (the suite failed when it ran in the last hour before midnight in Los Angeles).
vi.useFakeTimers({ toFake: ["Date"] });
vi.setSystemTime(new Date("2026-12-09T20:00:00Z"));

beforeEach(() => localStorage.clear());
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });
const CG = ["availability.manage_own", "documents.manage_own", "visits.verify_own"];
const lang = (language: "en" | "es" | null): Record<string, Handler> => ({ "GET /v1/me/language": () => json(200, { language }) });
const soon = () => new Date(Date.now() + 3600_000).toISOString();
const later = () => new Date(Date.now() + 2 * 3600_000).toISOString();
const shift = { shiftId: "ffffffff-0000-4000-8000-000000000001", startsAt: soon(), endsAt: later(), clientCode: "CL-0001", clientName: "Rosa Synthetic", serviceName: "Personal care", coverageState: "scheduled", canCallOut: true };
const range = { weekday: 1, start_local: "08:00", end_local: "12:00" };
const availability = { caregiverRecordId: "cg1", timezone: "America/Los_Angeles", version: 1, provided: true, asOf: "2026-12-01", weekly: [range], upcomingWeekly: [], exceptions: [],
  pending: [{ requestId: "r1", kind: "weekly", status: "pending", reason: "Doctor appointment on Fridays", effectiveFrom: "2026-12-10", effectiveUntil: null, windows: [range] }], recent: [] };
const doc = { documentId: "d1", caregiverRecordId: "cg1", personName: "Caro Synthetic", documentTypeId: "t1", documentTypeName: "CPR card", requiresExpiry: true, dueOn: null, latestVersionId: "v1", latestVersionNumber: 2, latestContentType: "application/pdf",
  latestUploadedAt: "2026-12-01T17:00:00Z", latestReviewStatus: "rejected", latestRejectionReason: "Photo is blurry", issuedOn: null, expiresOn: null, verifiedExpiresOn: null, displayStatus: "rejected", daysUntil: null };
const note = (id: string) => ({ id, category: "cover_shift", title: "A shift needs cover", body: "x", link: "/schedule", shiftId: "ffffffff-0000-4000-8000-000000000009", createdAt: "2026-12-01T17:00:00Z", readAt: null, archivedAt: null, state: "unread",
  shift: { shiftId: "ffffffff-0000-4000-8000-000000000009", status: "open", startsAt: soon(), endsAt: later(), city: "Winchester", serviceName: "Personal care", officeName: null, minutes: 60 } });
const data: Record<string, Handler> = {
  "GET /v1/my-shifts": () => json(200, { shifts: [shift] }),
  "GET /v1/open-shifts": () => json(200, { shifts: [] }),
  "GET /v1/availability": () => json(200, { availability }),
  "GET /v1/care-opportunities": () => json(200, { opportunities: [{ offerId: "o1", status: "sent", serviceCode: "PC", serviceName: "Personal care", startsAt: soon(), endsAt: later(), clientLabel: "Rosa Synthetic" }] }),
  "GET /v1/documents": () => json(200, { documents: [doc] }),
  "GET /v1/notification-center": () => json(200, { notifications: { asOf: "x", unread: 1, items: [note("n1")] } }),
  "GET /v1/notification-preferences": () => json(200, { preferences: { coverShift: { inApp: true, email: false }, emailAvailable: false } }),
};
const caregiver = (path: string, language: "en" | "es" | null) => renderAws(path, CG, { ...data, ...lang(language) }, "caregiver");
const sidebar = () => screen.findByRole("navigation", { name: /^(Main|Principal)$/ }, { timeout: 15000 });

describe("caregiver shell", () => {
  it("English is unchanged and the EN | ES selector is shown to the caregiver", async () => {
    caregiver("/my-shifts", "en");
    const nav = await sidebar();
    for (const name of ["My Schedule", "Verify Visit", "Availability", "My documents"]) expect(within(nav).getByRole("link", { name })).toBeInTheDocument();
    expect(within(nav).getByText("My Work")).toBeInTheDocument();
    expect(screen.getByText("CAREGIVER VIEW")).toBeInTheDocument();
    expect(screen.getByRole("radiogroup", { name: "Language" })).toBeInTheDocument();
    expect(screen.getByText("Sign out")).toBeInTheDocument();
  }, 30000);

  it("Spanish: the navigation, the group, the view label and the account entries", async () => {
    caregiver("/my-shifts", "es");
    const nav = await sidebar();
    await waitFor(() => expect(within(nav).getByRole("link", { name: "Mi horario" })).toBeInTheDocument());
    expect(within(nav).getByRole("link", { name: "Verificar visita" })).toBeInTheDocument();
    expect(within(nav).getByRole("link", { name: "Disponibilidad" })).toBeInTheDocument();
    expect(within(nav).getByRole("link", { name: "Mis documentos" })).toBeInTheDocument();
    expect(within(nav).getByText("Mi trabajo")).toBeInTheDocument();
    expect(screen.getByText("VISTA DE CUIDADOR(A)")).toBeInTheDocument();
    expect(screen.getByText("Cerrar sesión")).toBeInTheDocument();
    expect(screen.getByRole("radiogroup", { name: "Idioma" })).toBeInTheDocument();
  }, 30000);

  it("choosing Español switches the caregiver at once and saves the choice for the person", async () => {
    const { calls } = caregiver("/my-shifts", null);
    await sidebar();
    fireEvent.click(await screen.findByRole("radio", { name: "Español" }));
    await waitFor(() => expect(screen.getByText("VISTA DE CUIDADOR(A)")).toBeInTheDocument());
    await waitFor(() => expect(calls.some((c) => c.method === "POST" && c.path === "/v1/me/language" && c.body?.language === "es")).toBe(true));
  }, 30000);
});

describe("caregiver screens in Spanish", () => {
  it("My Schedule: our words are Spanish; the client name, client code and service name are not", async () => {
    caregiver("/my-shifts", "es");
    expect(await screen.findByRole("heading", { level: 1, name: /^Mi horario · / }, { timeout: 15000 })).toBeInTheDocument();
    expect(await screen.findByText("Programado")).toBeInTheDocument();
    expect(screen.getByText(/Rosa Synthetic · Personal care/)).toBeInTheDocument();   // the name and service; the code is not shown beside a name
    expect(screen.getByRole("button", { name: "No puedo ir" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Semana anterior" })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "No puedo ir" }));
    fireEvent.click(await screen.findByRole("button", { name: "Avisar a la oficina" }));
    expect(await screen.findByText("Falta el motivo. Dígale a la oficina por qué no puede ir.")).toBeInTheDocument();
  }, 30000);

  it("My Schedule in English keeps today's wording", async () => {
    caregiver("/my-shifts", "en");
    expect(await screen.findByRole("heading", { level: 1, name: /^My Schedule · / }, { timeout: 15000 })).toBeInTheDocument();
    expect(await screen.findByText("Scheduled")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "I can't make it" })).toBeInTheDocument();
  }, 30000);

  it("Availability: headings, status and form are Spanish; the caregiver's own reason and the client/service names are not", async () => {
    caregiver("/availability", "es");
    expect(await screen.findByRole("heading", { level: 1, name: "Disponibilidad" }, { timeout: 15000 })).toBeInTheDocument();
    expect(await screen.findByText("Horas aprobadas")).toBeInTheDocument();
    expect(screen.getByText("Lunes")).toBeInTheDocument();
    expect(screen.getByText("Oportunidades de cuidado")).toBeInTheDocument();
    expect(screen.getByText("Personal care · Rosa Synthetic")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Disponible" })).toBeInTheDocument();
    expect(screen.getByText("Pendiente")).toBeInTheDocument();
    expect(screen.getByText("Motivo: Doctor appointment on Fridays")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Solicitar un cambio" }));
    expect(await screen.findByRole("form", { name: "Solicitar un cambio" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Enviar solicitud" })).toBeDisabled();
  }, 30000);

  it("My documents: headings, status and buttons are Spanish; the document name and the agency's rejection reason are not", async () => {
    caregiver("/documents", "es");
    expect(await screen.findByRole("heading", { level: 1, name: "Mis documentos" }, { timeout: 15000 })).toBeInTheDocument();
    expect(await screen.findByText("CPR card")).toBeInTheDocument();
    expect(screen.getByText("Rechazado, reemplácelo")).toBeInTheDocument();
    expect(screen.getByText("Rechazado: Photo is blurry")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Reemplazar" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Ver" })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Reemplazar" }));
    fireEvent.click(await screen.findByRole("button", { name: "Guardar documento" }));
    expect(await screen.findByText("Elija una foto o un PDF del documento.")).toBeInTheDocument();
  }, 30000);

  it("Notifications: heading, filters, state and actions are Spanish; the record text is not", async () => {
    caregiver("/notifications", "es");
    expect(await screen.findByRole("heading", { level: 1, name: "Notificaciones" }, { timeout: 15000 })).toBeInTheDocument();
    expect(await screen.findByText("Turno abierto en Winchester")).toBeInTheDocument();
    expect(screen.getByText("Abierto — puede pedirlo")).toBeInTheDocument();
    expect(screen.getByText(/Personal care/)).toBeInTheDocument();
    expect(screen.getByTestId("center-unread")).toHaveTextContent("1 sin leer");
    expect(screen.getByRole("link", { name: "Ver turno" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Marcar todas como leídas" })).toBeInTheDocument();
    expect(screen.getByText("Su agencia no tiene activado el correo.")).toBeInTheDocument();
  }, 30000);
});

describe("agency staff and management stay English", () => {
  const staffPerms = ["visits.read", "shifts.manage", "clients.names.read", "documents.read", "documents.manage", "availability.manage_own"];
  const staff = (path: string) => renderAws(path, staffPerms, { ...data, ...lang("es") }, "manager");

  it("a manager whose saved language is Spanish sees the shell in English with no selector", async () => {
    staff("/notifications");
    const nav = await screen.findByRole("navigation", { name: "Main" }, { timeout: 15000 });
    expect(within(nav).getByRole("link", { name: "My Schedule" })).toBeInTheDocument();
    expect(within(nav).getByText("My Work")).toBeInTheDocument();
    expect(screen.getByText("MANAGER VIEW")).toBeInTheDocument();
    expect(screen.getByText("Sign out")).toBeInTheDocument();
    expect(screen.queryByRole("radiogroup")).toBeNull();
    expect(screen.queryByRole("radio", { name: "Español" })).toBeNull();
  }, 30000);

  it("the shared Notifications page is English for a manager", async () => {
    staff("/notifications");
    expect(await screen.findByRole("heading", { level: 1, name: "Notifications" }, { timeout: 15000 })).toBeInTheDocument();
    expect(await screen.findByText("Open shift in Winchester")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Mark all read" })).toBeInTheDocument();
  }, 30000);

  it("the shared Documents page is English for a manager", async () => {
    staff("/documents");
    expect(await screen.findByRole("heading", { level: 1, name: "Documents & compliance" }, { timeout: 15000 })).toBeInTheDocument();
    expect(await screen.findByText("Rejected, replace")).toBeInTheDocument();
    expect(screen.getByText("Rejected: Photo is blurry")).toBeInTheDocument();
  }, 30000);

  it("a manager who also manages their own availability sees My Schedule in English", async () => {
    staff("/my-shifts");
    expect(await screen.findByRole("heading", { level: 1, name: /^My Schedule · / }, { timeout: 15000 })).toBeInTheDocument();
    expect(await screen.findByText("Scheduled")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "I can't make it" })).toBeInTheDocument();
  }, 30000);
});
