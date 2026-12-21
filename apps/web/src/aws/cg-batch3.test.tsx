// Caregiver Portal Batch 3: the contact-the-office note on a shift that cannot be called out of here. SYNTHETIC data only.
import { cleanup, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { json, renderAws, type Handler } from "./test-support";

afterEach(() => { cleanup(); vi.unstubAllGlobals(); });
const CG = ["availability.manage_own", "documents.manage_own", "visits.verify_own"];
const at = (h: number) => new Date(Date.now() + h * 3600_000).toISOString();
const shift = (id: string, canCallOut: boolean, coverageState = "covered") => ({ shiftId: id, startsAt: at(1), endsAt: at(2), clientCode: "CL-0001", clientName: "Rosa Synthetic", serviceName: "Personal care", coverageState, canCallOut });
const page = (shifts: unknown[], lang: "en" | "es" = "en") => renderAws("/my-shifts", CG, { "GET /v1/my-shifts": () => json(200, { shifts }), "GET /v1/open-shifts": () => json(200, { shifts: [] }), "GET /v1/me/language": () => json(200, { language: lang }) } satisfies Record<string, Handler>, "caregiver");

describe("my shifts: contact the office", () => {
  it("a shift that cannot be called out of here says to contact the office; one that can does not", async () => {
    page([shift("ffffffff-0000-4000-8000-000000000001", false), shift("ffffffff-0000-4000-8000-000000000002", true)]);
    const notes = await screen.findAllByTestId("contact-office-note", {}, { timeout: 15000 });
    expect(notes).toHaveLength(1);
    expect(notes[0]).toHaveTextContent("contact your office");
  }, 30000);
  it("Spanish", async () => {
    page([shift("ffffffff-0000-4000-8000-000000000001", false)], "es");
    expect(await screen.findByText(/comunícate con tu oficina/, {}, { timeout: 15000 })).toBeInTheDocument();
  }, 30000);
});
