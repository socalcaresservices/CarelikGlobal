// Schedule color views: Service (default), Caregiver, Client, Office, Shift status. The color never replaces the written service name or the status chip,
// and the choice is kept for the signed-in user in this browser. SYNTHETIC data only.
import { cleanup, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { json, renderAws } from "./test-support";

beforeEach(() => window.localStorage.clear());
afterEach(() => cleanup());
const at = (h: number) => new Date(Date.now() + h * 3600_000).toISOString();
const base = { localDate: new Date().toISOString().slice(0, 10), coverageState: "covered", clientCode: "CL-1", hasSignIn: true, reservedMinutes: 60, fromCareRequest: false, hasVisit: false, lastCalloutReason: null };
const shifts = [
  { ...base, shiftId: "ffffffff-0000-4000-8000-000000000001", startsAt: at(1), endsAt: at(2), clientId: "c1", clientName: "Rosa Synthetic", serviceId: "s1", serviceName: "Personal care", serviceCode: "PC", caregiverRecordId: "g1", caregiverCode: "G-1", caregiverName: "Alex Synthetic" },
  { ...base, shiftId: "ffffffff-0000-4000-8000-000000000002", startsAt: at(3), endsAt: at(4), clientId: "c2", clientCode: "CL-2", clientName: "Demo Synthetic", serviceId: "s2", serviceName: "Respite", serviceCode: "RS", caregiverRecordId: null, caregiverCode: null, caregiverName: null, coverageState: "needs_coverage" },
];
const services = [{ serviceId: "s1", code: "PC", name: "Personal care", isActive: true }, { serviceId: "s2", code: "RS", name: "Respite", isActive: true }];
const open = () => renderAws("/schedule", ["shifts.manage", "visits.read", "authorizations.read"], { "GET /v1/shifts": () => json(200, { shifts }), "GET /v1/services": () => json(200, { services }) }, "manager");
const labels = () => screen.getAllByTestId("shift-color").map((m) => m.getAttribute("aria-label"));

describe("schedule color views", () => {
  it("starts on Color by Service, says what each color means, and keeps the service name written", async () => {
    open();
    const pick = await screen.findByLabelText("Color by", {}, { timeout: 15000 });
    expect(pick).toHaveValue("service");
    expect(Array.from(pick.querySelectorAll("option")).map((o) => o.textContent)).toEqual(["Service", "Caregiver", "Client", "Office", "Shift status"]);
    fireEvent.click(screen.getByRole("button", { name: "List" }));
    await screen.findAllByTestId("shift-color", {}, { timeout: 15000 });
    expect(labels()).toEqual(expect.arrayContaining(["Service: Personal care", "Service: Respite"]));
    const legend = screen.getByTestId("schedule-color-legend");
    expect(legend).toHaveAccessibleName("Colors: Service");
    expect(within(legend).getByText("Personal care")).toBeInTheDocument();
    expect(within(legend).getByText("Respite")).toBeInTheDocument();
    await waitFor(() => expect(new Set(screen.getAllByTestId("shift-color").map((m) => m.getAttribute("data-color"))).size).toBe(2));   // two services, two different colors
  }, 40000);

  it("Shift status, Client and Caregiver views recolor the marks; the service name and the status chip stay as they were", async () => {
    open();
    const pick = await screen.findByLabelText("Color by", {}, { timeout: 15000 });
    fireEvent.click(screen.getByRole("button", { name: "List" }));
    await screen.findAllByTestId("shift-color", {}, { timeout: 15000 });
    const chipsBefore = screen.getAllByTestId("shift-state").map((c) => c.textContent);
    fireEvent.change(pick, { target: { value: "status" } });
    expect(labels()).toEqual(expect.arrayContaining(["Shift status: Scheduled", "Shift status: Needs coverage"]));
    expect(screen.getAllByTestId("shift-state").map((c) => c.textContent)).toEqual(chipsBefore);
    expect(screen.getAllByText(/Personal care/).length).toBeGreaterThan(0);   // the service is still named
    expect(screen.getAllByText(/Respite/).length).toBeGreaterThan(0);
    fireEvent.change(pick, { target: { value: "client" } });
    expect(labels()).toEqual(expect.arrayContaining(["Client: Rosa Synthetic", "Client: Demo Synthetic"]));
    fireEvent.change(pick, { target: { value: "caregiver" } });
    expect(labels()).toEqual(expect.arrayContaining(["Caregiver: No caregiver"]));
    fireEvent.change(pick, { target: { value: "office" } });
    expect(labels()).toEqual(expect.arrayContaining(["Office: No office"]));   // no office data in this fixture: said in words, gray mark
  }, 40000);

  it("remembers the choice for this user in this browser", async () => {
    open();
    fireEvent.change(await screen.findByLabelText("Color by", {}, { timeout: 15000 }), { target: { value: "status" } });
    const keys = Object.keys(window.localStorage).filter((k) => k.startsWith("ogevia.schedule.colorBy."));
    expect(keys).toHaveLength(1);
    expect(window.localStorage.getItem(keys[0]!)).toBe("status");
    cleanup();
    open();
    expect(await screen.findByLabelText("Color by", {}, { timeout: 15000 })).toHaveValue("status");
  }, 40000);
});
