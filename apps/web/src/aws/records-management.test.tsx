/* eslint-disable @typescript-eslint/no-explicit-any -- a test double: request bodies are free-form JSON */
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
    const row = { id: "s1", kind: "shift", date: "2026-12-30", status: "archived", clientCode: "CL-1", serviceName: "Respite", caregiverName: "Synthetic CG", reason: "Obsolete test shift", restorable: true };
    const { calls } = renderAws("/records-history", OWNER, {
      "GET /v1/records-history": ({ url }) => json(200, { records: url.searchParams.get("kind") === "shifts" && !restored ? [row] : [] }),
      "GET /v1/clients": () => json(200, { clients: [{ clientId: CLIENT, clientCode: "CL-1" }] }),
      "POST /v1/shift-actions/restore": () => { restored = true; return json(200, { result: { restored: 1, skipped: 0 } }); },
    });
    await screen.findByRole("heading", { name: "Records history" }, T);
    const table = await screen.findByRole("table", { name: "Records history" }, T);
    expect(within(table).getByText("Archived")).toBeInTheDocument();
    expect(within(table).getByText("Obsolete test shift")).toBeInTheDocument();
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

describe("Shift clean-up on the schedule", () => {
  it("shows the impact before anything is sent, then cancels and archives the selected shifts in one request", async () => {
    const at = (d: number) => new Date(Date.now() + d * 864e5).toISOString();
    const shift = (id: string, over: Record<string, unknown> = {}) => ({ shiftId: id, startsAt: at(3), endsAt: at(3.1), localDate: at(3).slice(0, 10), coverageState: "needs_coverage", clientId: CLIENT, clientCode: "CL-1", clientName: null, serviceName: "Respite", serviceCode: "R", caregiverRecordId: null, caregiverCode: null, caregiverName: null, hasSignIn: false, reservedMinutes: 120, fromCareRequest: false, hasVisit: false, lastCalloutReason: null, ...over });
    const { calls } = renderAws("/schedule", OWNER, {
      "GET /v1/shifts": () => json(200, { shifts: [shift("a1"), shift("a2", { coverageState: "cancelled", reservedMinutes: null }), shift("a3", { hasVisit: true, coverageState: "completed" })] }),
      "POST /v1/shift-actions/bulk-cancel": () => json(200, { result: { cancelled: 1, archived: 2, skipped: 0, releasedMinutes: 120 } }),
    });
    fireEvent.click(await screen.findByRole("button", { name: "Clean up obsolete shifts" }, T));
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
});
