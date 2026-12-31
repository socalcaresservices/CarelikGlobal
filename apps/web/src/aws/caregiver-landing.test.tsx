// Owner decision 2026-12-31: a Direct Hire caregiver lands on My Schedule; every EOR caregiver (and one whose hire type is not set) lands on My clients. My Schedule still shows what to do now (visit in progress, else next shift today). SYNTHETIC data only.
import { cleanup, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { json, renderAws, type Handler } from "./test-support";

afterEach(() => { cleanup(); vi.unstubAllGlobals(); });
const CG = ["availability.manage_own", "documents.manage_own", "visits.verify_own"];
const soon = (m: number) => new Date(Date.now() + m * 60_000).toISOString();
const base = (shifts: unknown[], active: unknown, lang: "en" | "es" = "en") => ({
  "GET /v1/my-shifts": () => json(200, { shifts }), "GET /v1/open-shifts": () => json(200, { shifts: [] }), "GET /v1/me/language": () => json(200, { language: lang }),
  "GET /v1/visits/active": () => json(200, { visit: active }),
} satisfies Record<string, Handler>);
const sh = (id: string, s: number, e: number, coverageState = "covered") => ({ shiftId: id, startsAt: soon(s), endsAt: soon(e), clientCode: "CL-0001", clientName: "Rosa Synthetic", serviceName: "Personal care", coverageState, canCallOut: true });

describe("caregiver landing", () => {
  it("opening the app root lands on My clients when the hire type is not set", async () => {
    renderAws("/", CG, { ...base([], null), "GET /v1/clients/assigned": () => json(200, { clients: [] }) }, "caregiver");
    expect(await screen.findByRole("heading", { name: "My clients" }, { timeout: 15000 })).toBeInTheDocument();
  }, 40000);

  it("an EOR caregiver lands on My clients", async () => {
    renderAws("/", CG, { ...base([], null), "GET /v1/clients/assigned": () => json(200, { clients: [] }) }, "caregiver", "eor");
    expect(await screen.findByRole("heading", { name: "My clients" }, { timeout: 15000 })).toBeInTheDocument();
  }, 40000);

  it("a Direct Hire caregiver lands on My Schedule", async () => {
    renderAws("/", CG, { ...base([sh("ffffffff-0000-4000-8000-000000000002", 20, 80)], null), "GET /v1/clients/assigned": () => json(200, { clients: [] }) }, "caregiver", "direct_hire");
    expect(await screen.findByTestId("today-next-action", {}, { timeout: 15000 })).toHaveTextContent("Up next");   // the My Schedule screen
    expect(screen.queryByRole("heading", { name: "My clients" })).not.toBeInTheDocument();
  }, 40000);
  it("My Schedule shows the next shift today and a way to Verify Visit", async () => {
    renderAws("/my-shifts", CG, base([sh("ffffffff-0000-4000-8000-000000000001", 20, 80)], null), "caregiver");
    const card = await screen.findByTestId("today-next-action", {}, { timeout: 15000 });
    expect(card).toHaveTextContent("Up next");
    expect(card).toHaveTextContent("Personal care");
    expect(card.querySelector("a")).toHaveAttribute("href", "/service-verification");
  }, 40000);
  it("a visit in progress comes first; a called-out shift is never offered; nothing left says so; Spanish works", async () => {
    renderAws("/my-shifts", CG, base([sh("ffffffff-0000-4000-8000-000000000001", 20, 80)], { visitId: "v1", clientCode: "CL-0001" }), "caregiver");
    expect(await screen.findByTestId("today-next-action", {}, { timeout: 15000 })).toHaveTextContent("A visit is in progress.");
    cleanup();
    renderAws("/my-shifts", CG, base([sh("ffffffff-0000-4000-8000-000000000002", 20, 80, "called_out")], null), "caregiver");
    expect(await screen.findByTestId("today-next-action", {}, { timeout: 15000 })).toHaveTextContent("Nothing else is scheduled today.");
    cleanup();
    renderAws("/my-shifts", CG, base([sh("ffffffff-0000-4000-8000-000000000003", 20, 80)], null, "es"), "caregiver");
    expect(await screen.findByText("Próximo", {}, { timeout: 15000 })).toBeInTheDocument();
  }, 60000);
});
