// Caregiver Portal Batch 2: the remaining caregiver-visible screens in Spanish, English unchanged, staff stay English. SYNTHETIC data only.
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { json, renderAws, type Handler } from "./test-support";
import { documentStatusLabel } from "./readiness/format";
import { caregiverDifferenceNote } from "@/lib/hours-accounting";
import { localizedFailure } from "@/lib/localized-failure";
import { translate } from "@/i18n/core";
import { SignaturePad } from "@/components/signature-pad";
import { CaregiverAccessHelp } from "@/components/caregiver-access-help";
import { I18nContext } from "@/i18n/core";

beforeEach(() => localStorage.clear());
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });
const tEs = (key: Parameters<typeof translate>[1], vars?: Record<string, string | number>) => translate("es", key, vars);
const lang = (language: "en" | "es"): Record<string, Handler> => ({ "GET /v1/me/language": () => json(200, { language }) });
const CG = ["availability.manage_own", "documents.manage_own", "visits.verify_own", "caregiver_services.read_own"];
const base: Record<string, Handler> = {
  "GET /v1/document-readiness": () => json(200, { readiness: { requirements: [{ requirement: "cpr", status: "expired", validUntil: null }, { requirement: "tb", status: "ok", validUntil: "2027-03-01" }] } }),
  "GET /v1/caregiver-services": () => json(200, { approvals: [] }),
  "GET /v1/availability": () => json(200, { availability: { caregiverRecordId: "cg1", timezone: "America/Los_Angeles", version: 1, provided: false, asOf: "2026-12-01", weekly: [], upcomingWeekly: [], exceptions: [], pending: [], recent: [] } }),
};

describe("pure helpers", () => {
  it("document status: English is unchanged, Spanish is translated, and the setup code is stable", () => {
    expect(documentStatusLabel("expired", "cpr")).toEqual({ label: "Expired", detail: "CPR has expired.", ok: false, code: "expired" });
    expect(documentStatusLabel("awaiting_review", "tb", tEs)).toMatchObject({ label: "Pendiente de revisión", ok: false });
    expect(documentStatusLabel("ok", "tb", tEs)).toMatchObject({ label: "Vigente", ok: true });
    expect(documentStatusLabel("type_not_set", "cpr").code).toBe("setup");
    expect(documentStatusLabel("type_not_set", "cpr", tEs).code).toBe("setup");
    expect(documentStatusLabel(null, "cpr", tEs).label).toBe("No presentado");
  });

  it("hours note: English text is unchanged and Spanish has no English left", () => {
    const b = { leftToRecordMinutes: 600, hoursLeftMinutes: 380, officePendingMinutes: 130, officeReservedMinutes: 90 };
    expect(caregiverDifferenceNote(b)).toMatch(/lower by .* Reserved for scheduled visits and .* Pending/);
    const es = caregiverDifferenceNote(b, tEs);
    expect(es).toMatch(/Por registrar/);
    expect(es).toMatch(/Reservadas para visitas programadas y .* Pendientes/);
    expect(es).not.toMatch(/Hours left is|Pending and/);
    expect(caregiverDifferenceNote(null, tEs)).toMatch(/Horas restantes/);
  });

  it("failures: English shows the server message; Spanish shows the Spanish sentence and keeps the English detail; a network failure is Spanish only", () => {
    const cause = new Error("Authorization has no hours left");
    expect(localizedFailure(cause, "fallback", tEs, "en")).toBe("Authorization has no hours left");
    const es = localizedFailure(cause, "No se pudo iniciar la visita.", tEs, "es");
    expect(es.startsWith("No se pudo iniciar la visita.")).toBe(true);
    expect(es).toContain("Authorization has no hours left");
    expect(localizedFailure(new TypeError("Failed to fetch"), "x", tEs, "es")).toBe(tEs("cg.err.network"));
  });
});

describe("components", () => {
  const withLang = (language: "en" | "es", ui: React.ReactElement) => render(<I18nContext.Provider value={{ language, setLanguage: () => undefined, t: (k, v) => translate(language, k, v), locale: language === "es" ? "es-US" : "en-US" }}>{ui}</I18nContext.Provider>);
  it("signature pad labels follow the language; a caller-supplied label still wins", () => {
    const { unmount } = withLang("es", <SignaturePad onChange={() => undefined} />);
    expect(screen.getByLabelText("Firma del cliente o tutor")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Borrar firma" })).toBeInTheDocument();
    unmount();
    withLang("en", <SignaturePad onChange={() => undefined} label="Recipient" />);
    expect(screen.getByLabelText("Recipient")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Clear signature" })).toBeInTheDocument();
  });
  it("phone sign-in help is Spanish for a Spanish caregiver and unchanged in English", () => {
    const { unmount } = withLang("es", <CaregiverAccessHelp />);
    expect(screen.getByText("Guarda Ogevia en tu teléfono · Ayuda para iniciar sesión")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Copiar la dirección de la app" })).toBeInTheDocument();
    unmount();
    withLang("en", <CaregiverAccessHelp />);
    expect(screen.getByText("Save Ogevia on your phone · Sign-in help")).toBeInTheDocument();
  });
});

describe("Profile page", () => {
  it("a Spanish caregiver sees the profile, the documents block and approved services in Spanish", async () => {
    renderAws("/profile", CG, { ...base, ...lang("es") }, "caregiver");
    expect(await screen.findByRole("heading", { name: "Tu perfil" }, { timeout: 15000 })).toBeInTheDocument();
    expect(screen.getByText("Tu nombre, como lo ve tu agencia")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Guardar nombre" })).toBeInTheDocument();
    await waitFor(() => expect(screen.getByText("Documentos")).toBeInTheDocument());
    expect(screen.getByText("Servicios aprobados")).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText("Tu nombre, como lo ve tu agencia"), { target: { value: "A" } });
    fireEvent.click(screen.getByRole("button", { name: "Guardar nombre" }));
    expect(await screen.findByText("Escribe un nombre de entre 2 y 80 caracteres.")).toBeInTheDocument();
  }, 40000);

  it("agency staff stay English on the same page, whatever language is saved", async () => {
    renderAws("/profile", ["caregivers.read"], { ...base, ...lang("es") }, "manager");
    expect(await screen.findByRole("heading", { name: "Your profile" }, { timeout: 15000 })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Save name" })).toBeInTheDocument();
    expect(screen.queryByText("Tu perfil")).not.toBeInTheDocument();
  }, 40000);
});
