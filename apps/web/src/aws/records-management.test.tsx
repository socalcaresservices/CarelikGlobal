// 0167 screens: Records history (list, filter, restore with a reason), shift clean-up on the schedule (impact first, one request, nothing sent before Confirm), and the client service closure impact. SYNTHETIC data only.
import { cleanup, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { json, renderAws } from "./test-support";

const CLIENT = "cccccccc-0000-4000-8000-000000000001";
const OWNER = ["shifts.manage", "visits.manage", "visits.read", "authorizations.read", "authorizations.update", "clients.manage", "clients.names.manage", "clients.names.read", "caregivers.manage"];
afterEach(() => cleanup());
const T = { timeout: 15000 };

describe("Records history", () => {
  it("lists archived shifts, asks for a reason, restores them in one request, and refreshes", async () => {
    let restored = false;
    const row = { id: "s1", kind: "shift", date: "2026-12-30", status: "archived", clientCode: "CL-1", serviceName: "Respite", caregiverName: "Synthetic CG", reason: "Obsolete test shift", archivedBy: "Synthetic Manager", restorable: true };
    const { calls } = renderAws("/records-history", OWNER, {
      "GET /v1/records-history": ({ url }) => json(200, { records: url.searchParams.get("kind") === "shifts" && !restored ? [row] : [] }),
      "GET /v1/clients": () => json(200, { clients: [{ clientId: CLIENT, clientCode: "CL-1" }] }),
      "POST /v1/shift-actions/restore": () => { restored = true; return json(200, { result: { restored: 1, skipped: 0 } }); },
    });
    await screen.findByRole("heading", { name: "Records history" }, T);
    const table = await screen.findByRole("table", { name: "Records history" }, T);
    expect(within(table).getByText("Archived")).toBeInTheDocument();
    expect(within(table).getByText("Obsolete test shift")).toBeInTheDocument();
    expect(within(table).getByRole("columnheader", { name: "By" })).toBeInTheDocument();
    expect(within(table).getByTestId("history-by")).toHaveTextContent("Synthetic Manager");              // who archived it (0169); a record with no stored actor shows a dash
    fireEvent.click(within(table).getByLabelText("Select to restore"));
    const restore = await screen.findByRole("button", { name: "Restore 1" });
    expect(restore).toBeDisabled();                                                                   // a reason is required
    fireEvent.change(screen.getByLabelText("Reason for restoring"), { target: { value: "Needed after all" } });
    expect(screen.getByText(/still cancelled; nothing is re-booked/)).toBeInTheDocument();
    fireEvent.click(restore);
    await waitFor(() => expect(calls.some((c) => c.method === "POST" && c.path === "/v1/shift-actions/restore")).toBe(true));
    expect(calls.find((c) => c.path === "/v1/shift-actions/restore")!.body).toMatchObject({ shiftIds: ["s1"], reason: "Needed after all" });
    expect(await screen.findByText("1 restored.")).toBeInTheDocument();
  }, 30000);

  it("a manager without shift or authorization rights sees the list but no restore control; the kind and dates are sent to the server", async () => {
    const { calls } = renderAws("/records-history", ["shifts.manage", "caregivers.manage"], {
      "GET /v1/records-history": () => json(200, { records: [{ id: "c1", kind: "caregiver", date: "2026-12-01", status: "terminated", caregiverName: "Synthetic CG", reason: "End of contract", restorable: true }] }),
    });
    await screen.findByRole("heading", { name: "Records history" }, T);
    fireEvent.change(screen.getByLabelText("Show"), { target: { value: "caregivers" } });
    const table = await screen.findByRole("table", { name: "Records history" }, T);
    expect(within(table).getByText("Terminated")).toBeInTheDocument();
    expect(screen.queryByLabelText("Select to restore")).toBeNull();                                  // caregivers return through Manage employment status
    expect(screen.getByText(/Manage employment status/)).toBeInTheDocument();
    const last = calls.filter((c) => c.path === "/v1/records-history").at(-1)!;
    expect(last.query.get("kind")).toBe("caregivers");
    expect(last.query.get("from")).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  }, 30000);
});

describe("Records history names", () => {
  it("shows the client's name, not the code, and filters by status", async () => {
    const rows = [
      { id: "s1", kind: "shift", date: "2026-12-30", status: "archived", clientCode: "CL-1", serviceName: "Respite", caregiverName: "Synthetic CG", reason: "Obsolete", restorable: true },
      { id: "s2", kind: "shift", date: "2026-12-31", status: "cancelled", clientCode: "CL-1", serviceName: "Respite", caregiverName: null, reason: "Duplicate", restorable: false },
    ];
    renderAws("/records-history", OWNER, {
      "GET /v1/records-history": () => json(200, { records: rows }),
      "GET /v1/clients": () => json(200, { clients: [{ clientId: CLIENT, clientCode: "CL-1", legalFirstName: "Ann", legalLastName: "Synthetic" }] }),   // the shape the server really sends
    });
    const table = await screen.findByRole("table", { name: "Records history" }, T);
    await waitFor(() => expect(within(table).getAllByText(/Ann Synthetic · Respite/).length).toBe(2));
    fireEvent.change(screen.getByLabelText("Status"), { target: { value: "cancelled" } });
    await waitFor(() => expect(within(table).queryByText("Obsolete")).toBeNull());
    expect(within(table).getByText("Duplicate")).toBeInTheDocument();
  }, 30000);
});

describe("Shift clean-up on the schedule", () => {
  it("the heading has one named button beside Add shift; it opens the panel and Close shuts it", async () => {
    renderAws("/schedule", OWNER, { "GET /v1/shifts": () => json(200, { shifts: [] }) });
    const button = await screen.findByRole("button", { name: "Cancel or archive old shifts" }, T);
    expect(button).toHaveAttribute("aria-expanded", "false");
    expect(button.parentElement).toContainElement(screen.getByRole("button", { name: "Add shift" }));
    expect(screen.queryByRole("region", { name: "Cancel or archive old shifts" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Manage shifts" })).not.toBeInTheDocument();
    fireEvent.click(button);
    expect(button).toHaveAttribute("aria-expanded", "true");
    const panel = screen.getByRole("region", { name: "Cancel or archive old shifts" });
    fireEvent.click(within(panel).getByRole("button", { name: "Close" }));
    expect(screen.queryByRole("region", { name: "Cancel or archive old shifts" })).not.toBeInTheDocument();
  }, 30000);
  it("shows the impact before anything is sent, then cancels and archives the selected shifts in one request", async () => {
    const at = (d: number) => new Date(Date.now() + d * 864e5).toISOString();
    const shift = (id: string, over: Record<string, unknown> = {}) => ({ shiftId: id, startsAt: at(3), endsAt: at(3.1), localDate: at(3).slice(0, 10), coverageState: "needs_coverage", clientId: CLIENT, clientCode: "CL-1", clientName: null, serviceName: "Respite", serviceCode: "R", caregiverRecordId: null, caregiverCode: null, caregiverName: null, hasSignIn: false, reservedMinutes: 120, fromCareRequest: false, hasVisit: false, lastCalloutReason: null, ...over });
    const { calls } = renderAws("/schedule", OWNER, {
      "GET /v1/shifts": () => json(200, { shifts: [shift("a1"), shift("a2", { coverageState: "cancelled", reservedMinutes: null }), shift("a3", { hasVisit: true, coverageState: "completed" })] }),
      "POST /v1/shift-actions/bulk-cancel": () => json(200, { result: { cancelled: 1, archived: 2, skipped: 0, releasedMinutes: 120 } }),
    });
    fireEvent.click(await screen.findByRole("button", { name: "Cancel or archive old shifts" }, T));
    expect(await screen.findByText(/Select all 2 in this view/)).toBeInTheDocument();               // the completed shift with a visit is not offered
    fireEvent.click(screen.getByLabelText(/Select all 2/));
    fireEvent.change(screen.getByLabelText(/Reason \(kept on each shift\)/), { target: { value: "Obsolete test shifts" } });
    fireEvent.click(screen.getByRole("button", { name: "Review 2 selected" }));
    const impact = await screen.findByTestId("cleanup-impact");
    expect(impact).toHaveTextContent("1 will be cancelled and archived; 1 already cancelled will be archived");
    expect(impact).toHaveTextContent("Nothing is deleted");
    expect(calls.some((c) => c.path === "/v1/shift-actions/bulk-cancel")).toBe(false);
    fireEvent.click(within(impact).getByRole("button", { name: "Confirm (2)" }));
    await waitFor(() => expect(calls.some((c) => c.path === "/v1/shift-actions/bulk-cancel")).toBe(true));
    expect(calls.find((c) => c.path === "/v1/shift-actions/bulk-cancel")!.body).toMatchObject({ shiftIds: ["a1", "a2"], reason: "Obsolete test shifts", archive: true });
  }, 40000);

  it("filters by client, status and when, and a chosen date range loads that range from the server", async () => {
    const at = (d: number) => new Date(Date.now() + d * 864e5).toISOString();
    const shift = (id: string, over: Record<string, unknown> = {}) => ({ shiftId: id, startsAt: at(3), endsAt: at(3.1), localDate: at(3).slice(0, 10), coverageState: "needs_coverage", clientId: CLIENT, clientCode: "CL-1", clientName: "Ann Synthetic", serviceName: "Respite", serviceCode: "RSP", caregiverRecordId: null, caregiverCode: null, caregiverName: null, hasSignIn: false, reservedMinutes: 60, fromCareRequest: false, hasVisit: false, ...over });
    const { calls } = renderAws("/schedule", OWNER, {
      "GET /v1/shifts": () => json(200, { shifts: [shift("f1"), shift("f2", { startsAt: at(-5), endsAt: at(-4.9), localDate: at(-5).slice(0, 10) }), shift("f3", { coverageState: "cancelled", reservedMinutes: null })] }),
    });
    fireEvent.click(await screen.findByRole("button", { name: "Cancel or archive old shifts" }, T));
    expect(await screen.findByText(/Select all 3 in this view/)).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText("When"), { target: { value: "past" } });
    expect(await screen.findByText(/Select all 1 in this view/)).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText("When"), { target: { value: "" } });
    fireEvent.change(screen.getByLabelText("Status"), { target: { value: "cancelled" } });
    expect(await screen.findByText(/Select all 1 in this view/)).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText("Status"), { target: { value: "" } });
    fireEvent.change(screen.getByLabelText("When"), { target: { value: "past" } });
    fireEvent.click(await screen.findByLabelText(/Select all 1/));
    fireEvent.click(await screen.findByRole("button", { name: "Service did not occur" }));
    expect(screen.getByLabelText(/Reason \(kept on each shift\)/)).toHaveValue("Service did not occur");
    expect(screen.getByRole("link", { name: "Outage records" })).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText("From"), { target: { value: "2026-01-01" } });
    fireEvent.change(screen.getByLabelText("To"), { target: { value: "2026-01-31" } });
    await waitFor(() => expect(calls.some((c) => c.path === "/v1/shifts" && c.query.get("from") === "2026-01-01" && c.query.get("to") === "2026-01-31")).toBe(true));
  }, 40000);
});
