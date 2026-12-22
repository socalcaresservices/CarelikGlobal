// The serviceDelivery release switch (migrations 0145-0154). homeLabels is ALREADY ON in TEST, so every case here has homeLabels ON and varies only serviceDelivery.
// Off (the routes answer 404): none of the new screens, controls, requests or notes appear and nothing new is requested; the homeLabels features keep working. SYNTHETIC data only.
import { cleanup, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { json, renderAws } from "./test-support";

afterEach(() => cleanup());
const LABELS_ON = { "GET /v1/verification-settings": () => json(200, { settings: {} }) };       // homeLabels ON
const SD_ON = { "GET /v1/utilisation": () => json(200, { settings: null, rows: [] }) };          // serviceDelivery ON (the probe route exists)
const SD_OFF_404 = { "GET /v1/utilisation": () => json(404, { message: "Not Found" }) };         // serviceDelivery OFF: API Gateway answers 404 for a route that does not exist
const PERMS = ["visits.read", "shifts.manage", "clients.names.read"];

describe("serviceDelivery OFF with homeLabels ON", () => {
  it("the menu has no Planned usage or Service delivery", async () => {
    const { calls } = renderAws("/reports", PERMS, { ...LABELS_ON, ...SD_OFF_404 });
    expect(await screen.findByRole("link", { name: "All reports" }, { timeout: 15000 })).toBeInTheDocument();
    await waitFor(() => expect(calls.some((c) => c.path === "/v1/utilisation")).toBe(true));
    expect(screen.queryByRole("link", { name: "Planned usage" })).toBeNull();
    expect(screen.queryByRole("link", { name: "Service delivery" })).toBeNull();
  }, 40000);
  it("a refused probe (403) is also OFF", async () => {
    renderAws("/reports", PERMS, { ...LABELS_ON, "GET /v1/utilisation": () => json(403, { error: { code: "forbidden", message: "no" } }) });
    expect(await screen.findByRole("link", { name: "All reports" }, { timeout: 15000 })).toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "Planned usage" })).toBeNull();
  }, 40000);
  it("the homeLabels Visit verification page keeps working (homeLabels is unaffected by the new switch being off)", async () => {
    renderAws("/verification", PERMS, { ...LABELS_ON, ...SD_OFF_404, "GET /v1/verification-reports/visit_exceptions": () => json(200, { rows: [] }) });
    expect(await screen.findByRole("heading", { name: "Open exceptions" }, { timeout: 15000 })).toBeInTheDocument();
    expect(screen.queryByText(/not turned on for your agency yet/)).toBeNull();
  }, 40000);
  it("a direct link to Planned usage or Service delivery shows a notice and requests none of the page's data", async () => {
    for (const path of ["/planned-usage", "/service-delivery"]) {
      const { calls } = renderAws(path, PERMS, { ...LABELS_ON, ...SD_OFF_404 });
      expect(await screen.findByTestId("service-delivery-off", {}, { timeout: 15000 })).toHaveTextContent("not turned on");
      expect(calls.filter((c) => c.path === "/v1/service-delivery" || c.path === "/v1/utilisation/settings" || c.path === "/v1/utilisation/plans")).toEqual([]);
      cleanup();
    }
  }, 60000);
  it("the Services page has no two-caregivers-at-once control and never reads /v1/service-concurrent-care", async () => {
    const SVC = "aaaaaaaa-1111-4111-8111-aaaaaaaaaaaa";
    const { calls } = renderAws("/services", ["authorizations.read", "services.manage"], { ...LABELS_ON, ...SD_OFF_404, "GET /v1/services": () => json(200, { services: [{ serviceId: SVC, code: "RSP", name: "Respite", isActive: true, color: null }] }) }, "organization_owner");
    expect(await screen.findByText("Respite", {}, { timeout: 15000 })).toBeInTheDocument();
    await waitFor(() => expect(calls.some((c) => c.path === "/v1/utilisation")).toBe(true));
    expect(screen.queryByTestId("concurrent-care")).toBeNull();
    expect(calls.some((c) => c.path === "/v1/service-concurrent-care")).toBe(false);
  }, 40000);
  it("a client's calendar has no hours line and does not read the utilisation data for the client", async () => {
    const { calls } = renderAws("/schedule?client=c1", ["shifts.manage", "visits.read"], { ...LABELS_ON, ...SD_OFF_404, "GET /v1/shifts": () => json(200, { shifts: [] }) });
    await waitFor(() => expect(calls.some((c) => c.path === "/v1/utilisation")).toBe(true), { timeout: 15000 });
    expect(screen.queryByTestId("client-calendar-hours")).toBeNull();
    expect(calls.some((c) => c.path === "/v1/utilisation" && c.query.get("clientId"))).toBe(false);
  }, 40000);
});

describe("serviceDelivery ON", () => {
  it("the menu shows Planned usage and Service delivery", async () => {
    renderAws("/reports", PERMS, { ...LABELS_ON, ...SD_ON });
    expect(await screen.findByRole("link", { name: "Planned usage" }, { timeout: 15000 })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Service delivery" })).toBeInTheDocument();
  }, 40000);
  it("without homeLabels the new screens stay hidden even if the probe route answered (both switches are required)", async () => {
    renderAws("/reports", PERMS, { "GET /v1/verification-settings": () => json(404, { message: "Not Found" }), ...SD_ON });
    await screen.findByRole("link", { name: "All reports" }, { timeout: 15000 });
    expect(screen.queryByRole("link", { name: "Planned usage" })).toBeNull();
  }, 40000);
});
