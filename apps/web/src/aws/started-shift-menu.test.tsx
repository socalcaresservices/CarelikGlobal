// A shift that has started but not ended, with no visit, can be changed (not only cancelled). Once a visit exists, or the shift has ended, the change is not offered. SYNTHETIC data only.
import { cleanup, fireEvent, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { json, renderAws } from "./test-support";

afterEach(() => cleanup());
const SHIFT = "51515151-0000-4000-8000-000000000003", CLIENT = "cccccccc-0000-4000-8000-000000000003";
const later = (h: number) => new Date(Date.now() + h * 3600e3).toISOString();
const base = { shiftId: SHIFT, clientId: CLIENT, clientCode: "CL-8888", clientName: "Synthetic Client Name", serviceId: "s1", serviceCode: "PCS", serviceName: "Personal care", startsAt: later(-1), endsAt: later(2), localDate: "2026-12-07",
  coverageState: "covered", caregiverRecordId: "dddddddd-0000-4000-8000-0000000000b1", caregiverCode: "CG-1", caregiverName: "Synthetic Caregiver", hasSignIn: false, reservedMinutes: 180, fromCareRequest: false, hasVisit: false, lastCalloutReason: null };
const PERMS = ["shifts.manage", "visits.read", "visits.manage", "clients.names.read", "caregivers.manage", "assignments.manage", "authorizations.read"];
const handlers = (shift: Record<string, unknown>) => ({
  "GET /v1/shifts": () => json(200, { shifts: [shift] }),
  "GET /v1/notification-center": () => json(200, { notifications: { asOf: "x", unread: 0, items: [] } }),
});
async function openMore() { fireEvent.click(await screen.findByRole("button", { name: /More actions/ }, { timeout: 15000 })); }

describe("change a started shift", () => {
  it("a shift in progress with no visit offers Change time (and still Cancel shift)", async () => {
    renderAws("/schedule", PERMS, handlers(base), "manager");
    await openMore();
    expect(await screen.findByRole("button", { name: "Change time" }, { timeout: 15000 })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Cancel shift" })).toBeInTheDocument();
  }, 40000);
  it("a shift that has a visit does not offer Change time", async () => {
    renderAws("/schedule", PERMS, handlers({ ...base, hasVisit: true }), "manager");
    await new Promise((r) => setTimeout(r, 800));
    await screen.findByText(/Synthetic Client Name/, undefined, { timeout: 15000 });
    const more = screen.queryByRole("button", { name: /More actions/ });
    if (more) fireEvent.click(more);
    expect(screen.queryByRole("button", { name: "Change time" })).toBeNull();
  }, 40000);
  it("a shift that has already ended does not offer Change time", async () => {
    renderAws("/schedule", PERMS, handlers({ ...base, startsAt: later(-4), endsAt: later(-1) }), "manager");
    await screen.findByText(/Synthetic Client Name/, undefined, { timeout: 15000 });
    const more = screen.queryByRole("button", { name: /More actions/ });
    if (more) fireEvent.click(more);
    expect(screen.queryByRole("button", { name: "Change time" })).toBeNull();
  }, 40000);
});
