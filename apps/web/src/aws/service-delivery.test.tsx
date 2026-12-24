// Service delivery screen (0145/0146 data via GET /v1/service-delivery). SYNTHETIC data; the fake API records every request.
import { cleanup, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { json, renderAws } from "./test-support";
import { DELIVERY_WORDS, monthRange } from "./service-delivery-model";

afterEach(() => cleanup());
const row = (o: Record<string, unknown> = {}) => ({
  shiftId: "s1", clientId: "c1", clientCode: "K1", clientName: "Sam Synthetic", duplicateName: false, serviceId: "sv1", serviceName: "Respite", caregiverUserId: "u1", caregiverName: "Cara Giver", hireType: "dsp", schedulingMode: "fixed",
  startsAt: "2026-12-10T17:00:00Z", endsAt: "2026-12-10T19:00:00Z", scheduledMinutes: 120, status: "completed", matchBasis: "linked", visitId: "v1", visitStatus: "signed", actualStart: "2026-12-10T20:00:00Z", actualEnd: "2026-12-10T22:00:00Z",
  deliveredMinutes: 120, shortfallMinutes: 0, timeChanged: false, needsAttention: false, alertEligible: true, ...o,
});
const base = (rows: unknown[], extra: Record<string, () => Response> = {}) => ({ "GET /v1/verification-settings": () => json(200, { settings: {} }), "GET /v1/utilisation": () => json(200, { settings: null, rows: [] }), "GET /v1/service-delivery": () => json(200, { rows }), ...extra });
const PERMS = ["visits.read", "visits.manage", "clients.names.read"];

describe("Service delivery", () => {
  it("words each status; a same-day time change is Completed — Time changed, never missed; the month range is sent", async () => {
    const { calls } = renderAws("/service-delivery", PERMS, base([row({ status: "completed_time_changed", timeChanged: true }), row({ shiftId: "s2", clientName: "Ona Other", status: "possible_missed", visitId: null, actualStart: null, actualEnd: null, deliveredMinutes: null, needsAttention: true })]));
    const rows = await screen.findAllByTestId("service-delivery-row");
    expect(rows[0]).toHaveTextContent("Completed — Time changed");
    expect(rows[0]).not.toHaveTextContent(/missed/i);
    expect(rows[1]).toHaveTextContent("Possibly missed");
    const c = calls.find((x) => x.path === "/v1/service-delivery")!;
    expect(c.query.get("from")).toMatch(/^\d{4}-\d{2}-01$/);
    expect(c.query.get("to")).toMatch(/^\d{4}-\d{2}-(28|29|30|31)$/);
  });

  it("filters by status and attention, and sends them to the server", async () => {
    const { calls } = renderAws("/service-delivery", PERMS, base([row()]));
    await screen.findByTestId("service-delivery-table");
    fireEvent.change(screen.getByLabelText("Status"), { target: { value: "partial_service" } });
    fireEvent.click(screen.getByLabelText("Needs attention only"));
    await waitFor(() => expect(calls.some((x) => x.path === "/v1/service-delivery" && x.query.get("status") === "partial_service" && x.query.get("attentionOnly") === "true")).toBe(true));
  });

  it("records why the times changed (visit managers only, reason required) without changing anything else, and shows who recorded earlier notes", async () => {
    const hist = { notes: [{ id: "n0", recorded_at: "2026-12-10T21:00:00Z", recorded_by_name: "Cara Giver", recorded_by_caregiver: true, client_requested: true, reason: "Client had an appointment" }] };
    const { calls } = renderAws("/service-delivery", PERMS, base([row({ status: "completed_time_changed", timeChanged: true })], { "POST /v1/visits/v1/time-change": () => json(200, { noteId: "n1" }), "GET /v1/visits/v1/time-changes": () => json(200, hist) }));
    fireEvent.click(await screen.findByRole("button", { name: "Time change" }));
    expect(await screen.findByTestId("time-change-history")).toHaveTextContent(/Client had an appointment.*Cara Giver \(caregiver\)/);
    const form = await screen.findByRole("form", { name: /Why the times changed for Sam Synthetic/ });
    fireEvent.click(within(form).getByRole("button", { name: "Save reason" }));
    expect(await within(form).findByText(/Say why the times changed/)).toBeInTheDocument();
    expect(calls.some((x) => x.path.endsWith("/time-change"))).toBe(false);
    fireEvent.change(within(form).getByLabelText("Why did the times change?"), { target: { value: "Family event" } });
    fireEvent.click(within(form).getByRole("button", { name: "Save reason" }));
    await waitFor(() => expect(calls.some((x) => x.path === "/v1/visits/v1/time-change")).toBe(true));
    expect(calls.find((x) => x.path === "/v1/visits/v1/time-change")!.body).toMatchObject({ reason: "Family event", clientRequested: true });
    expect(calls.find((x) => x.path === "/v1/visits/v1/time-change")!.key).toBeTruthy();
  });

  it("the time-change entry is reachable on ANY visit that ran at a different time, not only one already marked as changed", async () => {
    renderAws("/service-delivery", PERMS, base([row({ status: "completed", timeChanged: false, actualStart: "2026-12-10T17:45:00Z" })], { "GET /v1/visits/v1/time-changes": () => json(200, { notes: [] }) }));
    fireEvent.click(await screen.findByRole("button", { name: "Time change" }));
    expect(await screen.findByRole("form", { name: /Why the times changed/ })).toBeInTheDocument();
    cleanup();
    renderAws("/service-delivery", PERMS, base([row({ status: "completed", timeChanged: false, actualStart: "2026-12-10T17:00:00Z" })]));      // same start as scheduled: nothing to explain
    await screen.findByTestId("service-delivery-row");
    expect(screen.queryByRole("button", { name: "Time change" })).toBeNull();
  });

  it("KPIs state their denominators; rows link to the existing visit and schedule screens; the group filter narrows the list", async () => {
    renderAws("/service-delivery", PERMS, base([row(), row({ shiftId: "s2", clientName: "Ona Other", status: "possible_missed", needsAttention: true, visitId: null, actualStart: null, actualEnd: null, deliveredMinutes: null })]));
    await screen.findAllByTestId("service-delivery-row");
    expect(screen.getByText(/of 2 shifts \(completed, time changed, partial\)/)).toBeInTheDocument();
    expect(screen.getByText(/2 hr of 4 hr scheduled/)).toBeInTheDocument();
    expect(screen.getAllByRole("link", { name: "Open visit" })).toHaveLength(1);
    expect(screen.getAllByRole("link", { name: "Schedule" })[0]).toHaveAttribute("href", "/schedule");
    fireEvent.change(screen.getByLabelText("Group"), { target: { value: "attention" } });
    await waitFor(() => expect(screen.getAllByTestId("service-delivery-row")).toHaveLength(1));
    expect(screen.getByTestId("service-delivery-row")).toHaveTextContent("Ona Other");
  });

  it("a read-only user sees no note form; a failed load says so", async () => {
    renderAws("/service-delivery", ["visits.read", "clients.names.read"], base([row({ status: "completed_time_changed", timeChanged: true })], { "GET /v1/visits/v1/time-changes": () => json(200, { notes: [] }) }));
    fireEvent.click(await screen.findByRole("button", { name: "Time change" }));
    await screen.findByTestId("time-change-panel");
    expect(screen.queryByRole("form")).toBeNull();
    cleanup();
    renderAws("/service-delivery", PERMS, base([], { "GET /v1/service-delivery": () => json(500, { error: { code: "boom", message: "x" } }) }));
    expect(await screen.findByRole("alert")).toHaveTextContent(/could not be loaded/);
  });
});

describe("service delivery helpers", () => {
  it("month range covers the whole month and every status has plain words", () => {
    expect(monthRange("2026-02")).toEqual({ from: "2026-02-01", to: "2026-02-28" });
    expect(monthRange("2028-02").to).toBe("2028-02-29");
    expect(Object.keys(DELIVERY_WORDS)).toHaveLength(16);
  });
});
