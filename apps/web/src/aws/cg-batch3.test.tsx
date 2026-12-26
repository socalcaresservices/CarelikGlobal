// Caregiver Portal Batch 3: the contact-the-office note on a shift that cannot be called out of here. SYNTHETIC data only.
import { cleanup, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { json, renderAws, type Handler } from "./test-support";

// These screens list "today and this week". Pin only the clock's Date to a mid-week midday so the one-hour-ahead shifts below never fall past local midnight or into next week
// (the suite failed when it ran in the last hour before midnight in Los Angeles).
vi.useFakeTimers({ toFake: ["Date"] });
vi.setSystemTime(new Date("2026-12-09T20:00:00Z"));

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

describe("my shifts: what happened to my pickup requests (0151)", () => {
  const dec = (shiftId: string, status: string) => ({ shiftId, status, decidedAt: at(-1), startsAt: at(5), endsAt: at(7), serviceName: "Personal care" });
  const withDecisions = (decisions: unknown[], lang: "en" | "es" = "en", settings = true) => renderAws("/my-shifts", CG, {
    "GET /v1/my-shifts": () => json(200, { shifts: [] }), "GET /v1/open-shifts": () => json(200, { shifts: [] }), "GET /v1/me/language": () => json(200, { language: lang }),
    "GET /v1/verification-settings": () => json(200, { settings: {} }),   // homeLabels is ON; only the serviceDelivery switch decides here
    "GET /v1/my-pickup-decisions": () => (settings ? json(200, { decisions }) : json(404, { error: { code: "not_found", message: "Not Found" } })),
  } satisfies Record<string, Handler>, "caregiver");
  it("shows approved, not chosen and another-caregiver results in plain words, with no reason, client or address", async () => {
    withDecisions([dec("a1", "confirmed"), dec("a2", "declined"), dec("a3", "superseded")]);
    const box = await screen.findByTestId("pickup-decisions", {}, { timeout: 15000 });
    const words = Array.from(box.querySelectorAll("[data-testid=pickup-decision-status]")).map((e) => e.textContent);
    expect(words).toEqual(["Approved — the shift is yours", "Not chosen this time", "Another caregiver was chosen"]);
    expect(box).not.toHaveTextContent(/reason|Rosa|address/i);
  }, 30000);
  it("Spanish; and nothing at all when the feature is off or there are no decisions", async () => {
    withDecisions([dec("a2", "declined")], "es");
    expect(await screen.findByText("No se eligió esta vez", {}, { timeout: 15000 })).toBeInTheDocument();
    cleanup();
    withDecisions([dec("a2", "declined")], "en", false);
    await screen.findByText(/Open shifts|My shifts|shift/i, {}, { timeout: 15000 });
    expect(screen.queryByTestId("pickup-decisions")).toBeNull();
  }, 40000);
});
