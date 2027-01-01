// 0186: "Swap caregivers" on a shift. Two or more shifts, each given the caregiver who should work it, saved in one call. SYNTHETIC data only.
import { cleanup, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { json, renderAws } from "./test-support";

const PERMS = ["shifts.manage", "visits.manage", "visits.read", "clients.names.read"];
const today = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Los_Angeles" }).format(new Date());
const at = (h: number) => new Date(Date.now() + h * 3600e3);
afterEach(() => cleanup());
const shift = (id: string, client: string, rec: string | null, name: string | null) => ({ shiftId: id, startsAt: at(3).toISOString(), endsAt: at(5).toISOString(), localDate: today, coverageState: rec ? "covered" : "needs_coverage",
  clientId: `c-${id}`, clientCode: `CL-${id}`, clientName: client, serviceId: "s1", serviceName: "Respite", serviceCode: "R", caregiverRecordId: rec, caregiverCode: rec ? `CG-${rec}` : null, caregiverName: name,
  hasSignIn: true, reservedMinutes: 120, fromCareRequest: false, hasVisit: false, lastCalloutReason: null });
const SHIFTS = [shift("a", "Client One", "r1", "Alex Caregiver"), shift("b", "Client Two", "r2", "Blake Caregiver"), shift("c", "Client Three", "r3", "Casey Caregiver")];
const caregiver = (rec: string, name: string) => ({ caregiverRecordId: rec, caregiverCode: `CG-${rec}`, displayName: name, status: "active" });
const base = {
  "GET /v1/shifts": () => json(200, { shifts: SHIFTS }), "GET /v1/shifts-to-reconcile": () => json(200, { shifts: [] }), "GET /v1/shift-pickups": () => json(200, { requests: [] }),
  "GET /v1/caregivers": () => json(200, { caregivers: [caregiver("r1", "Alex Caregiver"), caregiver("r2", "Blake Caregiver"), caregiver("r3", "Casey Caregiver")] }),
};
const openSwap = async () => {
  const row = (await screen.findAllByText(/Client One/, {}, { timeout: 15000 }))[0]!.closest("tr,article,li")! as HTMLElement;
  fireEvent.click(within(row).getByRole("button", { name: "More actions" }));
  fireEvent.click(await within(row).findByRole("button", { name: "Swap caregivers" }));
  return screen.findByTestId("shift-swap");
};

describe("Swap caregivers (0186)", () => {
  it("is not offered where the switch is off", async () => {
    renderAws("/schedule?view=list", PERMS, { ...base, "POST /v1/shift-swaps": () => json(404, { error: { code: "not_available", message: "This is not available in this environment yet." } }) });
    const row = (await screen.findAllByText(/Client One/, {}, { timeout: 15000 }))[0]!.closest("tr,article,li")! as HTMLElement;
    fireEvent.click(within(row).getByRole("button", { name: "More actions" }));
    await within(row).findByRole("button", { name: "Change caregiver" });
    expect(within(row).queryByRole("button", { name: "Swap caregivers" })).toBeNull();
  }, 30000);

  it("choosing the second shift offers the plain trade; one call saves both", async () => {
    const sent: unknown[] = [];
    renderAws("/schedule?view=list", PERMS, { ...base, "POST /v1/shift-swaps": ({ body: sentBody }) => {
      const body = (sentBody ?? { moves: [] }) as { moves: unknown[] };
      if (body.moves.length === 0) return json(400, { error: { code: "bad_request", message: "A swap takes 2 to 8 shifts." } });
      sent.push(body); return json(200, { swap: { state: "swapped", shifts: body.moves.length } });
    } });
    const form = await openSwap();
    expect(within(form).getByLabelText("Shift 1")).toBeDisabled();
    await within(form).findAllByRole("option", { name: /Client Two/ }, { timeout: 15000 });
    fireEvent.change(within(form).getByLabelText("Shift 2"), { target: { value: "b" } });
    fireEvent.click(within(form).getByRole("button", { name: "Swap caregivers" }));
    expect(await within(form).findByRole("alert")).toHaveTextContent("Reason missing");
    fireEvent.change(within(form).getByLabelText("Reason"), { target: { value: "Synthetic: better use of hours" } });
    fireEvent.click(within(form).getByRole("button", { name: "Swap caregivers" }));
    await waitFor(() => expect(sent).toHaveLength(1), { timeout: 15000 });
    expect(sent[0]).toMatchObject({ moves: [{ shiftId: "a", caregiverRecordId: "r2" }, { shiftId: "b", caregiverRecordId: "r1" }], reason: "Synthetic: better use of hours" });
  }, 30000);

  it("a third shift can be added for a triangle, and a refusal changes nothing and says so", async () => {
    renderAws("/schedule?view=list", PERMS, { ...base, "POST /v1/shift-swaps": ({ body: sentBody }) => {
      const body = (sentBody ?? { moves: [] }) as { moves: unknown[] };
      return body.moves.length === 0 ? json(400, { error: { code: "bad_request", message: "A swap takes 2 to 8 shifts." } }) : json(409, { error: { code: "conflict", message: "This caregiver already has a shift at that time" } });
    } });
    const form = await openSwap();
    fireEvent.click(within(form).getByRole("button", { name: "Add another shift" }));
    expect(within(form).getByLabelText("Shift 3")).toBeInTheDocument();
    await within(form).findAllByRole("option", { name: /Client Three/ }, { timeout: 15000 });
    fireEvent.change(within(form).getByLabelText("Shift 2"), { target: { value: "b" } });
    fireEvent.change(within(form).getByLabelText("Shift 3"), { target: { value: "c" } });
    fireEvent.click(within(form).getByRole("button", { name: "Swap caregivers" }));
    expect(await within(form).findByRole("alert")).toHaveTextContent("Choose a shift and a caregiver on every line.");   // three shifts: each caregiver is chosen by hand
    const pickers = within(form).getAllByLabelText("Caregiver to work it");
    ["r2", "r3", "r1"].forEach((rec, i) => fireEvent.change(pickers[i]!, { target: { value: rec } }));
    fireEvent.change(within(form).getByLabelText("Reason"), { target: { value: "Synthetic: triangle" } });
    fireEvent.click(within(form).getByRole("button", { name: "Swap caregivers" }));
    await waitFor(() => expect(within(form).getByRole("alert")).toHaveTextContent(/Not saved\. Nothing was changed\. One of the caregivers cannot take their new shift: This caregiver already has a shift/), { timeout: 15000 });
  }, 30000);
});
