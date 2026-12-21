// C2.6: the calendar tells recorded clock-in/out apart from office corrections. Only the existing correction record is used. SYNTHETIC data only.
import { cleanup, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { json, renderAws } from "./test-support";

afterEach(() => cleanup());
const start = new Date(); start.setUTCHours(17, 0, 0, 0);
const iso = (d: Date) => d.toISOString();
const shift = (id: string, clientId: string, startsAt: string) => ({ shiftId: id, startsAt, endsAt: iso(new Date(new Date(startsAt).getTime() + 3600_000)), localDate: startsAt.slice(0, 10), coverageState: "covered", clientId, clientCode: clientId.toUpperCase(), clientName: `Client ${clientId}`, serviceId: "s1", serviceName: "Personal care", serviceCode: "PC", caregiverRecordId: "g1", caregiverCode: "G-1", caregiverName: "Caro Synthetic", hasSignIn: false, reservedMinutes: 60, fromCareRequest: false, hasVisit: true, lastCalloutReason: null, scheduledMinutes: 60, visitWorkedMinutes: 60 });
const visit = (id: string, clientId: string, scheduledStartsAt: string, isCorrected: boolean) => ({ id, clientId, scheduledStartsAt, isCorrected });
const PERMS = ["shifts.manage", "visits.read", "visits.manage"];

describe("calendar: recorded versus office-corrected times", () => {
  it("marks only the shift whose visit was corrected, and shows the caregiver's recorded times and each correction with who, when and why", async () => {
    const t = iso(start);
    const { calls } = renderAws("/schedule", PERMS, {
      "GET /v1/shifts": () => json(200, { shifts: [shift("11111111-0000-4000-8000-000000000001", "c1", t), shift("11111111-0000-4000-8000-000000000002", "c2", t)] }),
      "GET /v1/visits": () => json(200, { visits: [visit("v1", "c1", t, true), visit("v2", "c2", t, false)] }),
      "GET /v1/visits/v1/corrections": () => json(200, { corrections: [
        { id: "k1", correctedByName: "Office Manager", reason: "Caregiver forgot to clock out", createdAt: "2026-12-01T20:00:00Z",
          beforeSnapshot: { timeIn: "2026-12-01T17:02:00Z", timeOut: null, workedMinutes: 0, billableMinutes: 0 }, afterSnapshot: { timeIn: "2026-12-01T17:02:00Z", timeOut: "2026-12-01T18:00:00Z", workedMinutes: 58, billableMinutes: 58 } },
      ] }),
    }, "manager");
    const chips = await screen.findAllByTestId("shift-adjusted", {}, { timeout: 15000 });
    expect(chips).toHaveLength(1);                                       // the second shift's visit was not corrected: no marker
    expect(chips[0]).toHaveTextContent("Times corrected by office");
    expect(calls.some((c) => c.path === "/v1/visits/v1/corrections")).toBe(false); // nothing is loaded until someone opens it
    fireEvent.click(chips[0]!);
    const panel = await screen.findByTestId("adjusted-times", {}, { timeout: 15000 });
    await waitFor(() => expect(within(panel).getByTestId("recorded-times")).toHaveTextContent(/no time out/));
    expect(within(panel).getByTestId("correction")).toHaveTextContent("Corrected by Office Manager");
    expect(within(panel).getByTestId("correction")).toHaveTextContent("Caregiver forgot to clock out");
    expect(panel).toHaveTextContent("It is not a clock-in or clock-out");
  }, 60000);

  it("a visit list that cannot load adds no marker and does not break the schedule", async () => {
    const t = iso(start);
    renderAws("/schedule", PERMS, {
      "GET /v1/shifts": () => json(200, { shifts: [shift("11111111-0000-4000-8000-000000000001", "c1", t)] }),
      "GET /v1/visits": () => json(500, { error: { code: "internal_error", message: "Something went wrong. Please try again." } }),
    }, "manager");
    expect((await screen.findAllByText(/Personal care/, {}, { timeout: 15000 })).length).toBeGreaterThan(0);
    expect(screen.queryByTestId("shift-adjusted")).toBeNull();
  }, 60000);
});
