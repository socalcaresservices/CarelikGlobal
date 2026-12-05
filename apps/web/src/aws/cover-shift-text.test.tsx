// "Copy cover-shift text" on the schedule: staff paste a short, privacy-safe message into their own texting app. SYNTHETIC data only.
import { cleanup, fireEvent, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { json, renderAws } from "./test-support";

afterEach(() => { cleanup(); vi.restoreAllMocks(); });
const SHIFT = "51515151-0000-4000-8000-000000000002", CLIENT = "cccccccc-0000-4000-8000-000000000002";
const later = (h: number) => new Date(Date.now() + h * 3600e3).toISOString();
const base = { shiftId: SHIFT, clientId: CLIENT, clientCode: "CL-7777", clientName: "Synthetic Client Name", serviceId: "s1", serviceCode: "PCS", serviceName: "Personal care", startsAt: later(30), endsAt: later(33), localDate: "2026-12-07",
  coverageState: "needs_coverage", caregiverRecordId: null, caregiverCode: null, caregiverName: null, hasSignIn: false, reservedMinutes: 180, fromCareRequest: false, hasVisit: false, lastCalloutReason: null };
const PERMS = ["shifts.manage", "visits.read", "visits.manage", "clients.names.read", "caregivers.manage", "assignments.manage", "authorizations.read"];
const handlers = (shift: Record<string, unknown>) => ({
  "GET /v1/shifts": () => json(200, { shifts: [shift] }),
  "GET /v1/notification-center": () => json(200, { notifications: { asOf: "x", unread: 0, items: [] } }),
});
const writeText = vi.fn();
beforeEach(() => { writeText.mockReset(); Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true }); });
async function openMore() { fireEvent.click(await screen.findByRole("button", { name: /More actions/ }, { timeout: 15000 })); }

describe("copy cover-shift text", () => {
  it("an open future shift offers the action; the copied text has the times and the sign-in link and no client identity", async () => {
    writeText.mockResolvedValue(undefined);
    renderAws("/schedule", PERMS, handlers(base), "manager");
    await openMore();
    fireEvent.click(await screen.findByRole("button", { name: "Copy cover-shift text" }));
    await waitFor(() => expect(writeText).toHaveBeenCalledTimes(1), { timeout: 15000 });
    const text = writeText.mock.calls[0]![0] as string;
    expect(text).toMatch(/^Cover shift: .+ to .+\. Request in Ogevia: https?:\/\/[^ ]+\/my-shifts\. Office approval required\.$/);
    expect(text).not.toMatch(/Synthetic Client|CL-7777|PCS|Personal care/);
    expect(await screen.findByText("Shift text copied. Paste it into a message to an eligible caregiver.", undefined, { timeout: 15000 })).toBeInTheDocument();
  }, 40000);
  it("a refused clipboard says so in plain words and nothing is claimed copied", async () => {
    writeText.mockRejectedValue(new Error("denied"));
    renderAws("/schedule", PERMS, handlers(base), "manager");
    await openMore();
    fireEvent.click(await screen.findByRole("button", { name: "Copy cover-shift text" }));
    expect(await screen.findByText(/Could not copy the shift text/, undefined, { timeout: 15000 })).toBeInTheDocument();
    expect(screen.queryByText(/Shift text copied/)).toBeNull();
  }, 40000);
  it("a shift that already has a caregiver does not offer it", async () => {
    renderAws("/schedule", PERMS, handlers({ ...base, coverageState: "covered", caregiverRecordId: "dddddddd-0000-4000-8000-0000000000b1", caregiverName: "Synthetic Caregiver", caregiverCode: "CG-1" }), "manager");
    await openMore();
    await screen.findByRole("button", { name: "History" }, { timeout: 15000 });
    expect(screen.queryByRole("button", { name: "Copy cover-shift text" })).toBeNull();
  }, 40000);
  it("a shift that already started does not offer it", async () => {
    renderAws("/schedule", PERMS, handlers({ ...base, startsAt: later(-1), endsAt: later(2) }), "manager");
    await screen.findByText(/Synthetic Client Name/, undefined, { timeout: 15000 });
    const more = screen.queryByRole("button", { name: /More actions/ });
    if (more) fireEvent.click(more);
    expect(screen.queryByRole("button", { name: "Copy cover-shift text" })).toBeNull();
  }, 40000);
  it("a caregiver account never sees it (the schedule sends them to My shifts)", async () => {
    renderAws("/schedule", ["availability.manage_own"], { ...handlers(base), "GET /v1/my-shifts": () => json(200, { shifts: [] }) }, "caregiver");
    await new Promise((r) => setTimeout(r, 500));
    expect(screen.queryByRole("button", { name: "Copy cover-shift text" })).toBeNull();
  }, 40000);
});
