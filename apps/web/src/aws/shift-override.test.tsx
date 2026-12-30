// The Owner override inline where a shift is saved: new shift, assignment and time change (OD-1228-12; 0176). SYNTHETIC data only.
import { cleanup, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { json, renderAws } from "./test-support";

afterEach(cleanup);

const CG = "abababab-0000-4000-8000-000000000001";
const SHIFT = "51515151-0000-4000-8000-000000000001";
const CLIENT = "cccccccc-0000-4000-8000-000000000001";
const SVC = "dddddddd-0000-4000-8000-000000000001";
const later = (h: number) => new Date(Date.now() + h * 3600e3).toISOString();
const block = (check: string, code: string, message: string, allowed = true) => ({ check, code, message, allowed, inForce: false });
const HOURS = block("hours", "daily_hour_limit", "Synthetic daily limit.");
const CLIENT_REQ = block("client", "experience_missing", "Synthetic requirement not confirmed.");
const BACKGROUND = block("background", "background_not_recorded", "Synthetic background.", false);

function setup(o: { blocks?: unknown[]; permissions?: string[]; available?: boolean; refuse?: string; earlier?: boolean; caregiver?: boolean } = {}) {
  const blocks = o.blocks ?? [HOURS];
  return renderAws("/schedule", ["shifts.manage", "caregivers.manage", "assignments.manage", "visits.read", "visits.manage", "authorizations.read", "clients.names.read", ...(o.permissions ?? ["overrides.manage"])], {
    "GET /v1/services": () => json(200, { services: [{ serviceId: SVC, code: "PCS", name: "Personal care", isActive: true }] }),
    "GET /v1/clients": () => json(200, { clients: [{ clientId: CLIENT, clientCode: "CL-1", firstName: "Synthetic", lastName: "Client", status: "active" }] }),
    "GET /v1/shifts": () => json(200, { shifts: [{ shiftId: SHIFT, clientId: CLIENT, clientCode: "CL-1", clientName: "Synthetic Client", serviceId: SVC, serviceCode: "PCS", serviceName: "Personal care", localDate: later(25).slice(0, 10), startsAt: later(25), endsAt: later(26), coverageState: o.caregiver ? "covered" : "needs_coverage", caregiverRecordId: o.caregiver ? CG : null, caregiverCode: o.caregiver ? "CG-1" : null, caregiverName: o.caregiver ? "Synthetic Caregiver" : null, hasSignIn: true, reservedMinutes: 60, fromCareRequest: false, hasVisit: false, lastCalloutReason: null }] }),
    "GET /v1/caregivers": () => json(200, { caregivers: [{ caregiverRecordId: CG, caregiverCode: "CG-1", firstName: "Synthetic", lastName: "Caregiver", preferredName: null, status: "active", hasSignIn: true, signInStatus: "active", activeAssignments: 1, openVisits: 0 }] }),
    "POST /v1/readiness/evaluate": () => json(200, { evaluation: { startsAt: "x", endsAt: "y", ready: false, wouldBlockAfterActivation: false, outcome: "blocked", summary: "Blocked", checks: [] } }),
    "GET /v1/shift-override": () => (o.available === false ? json(404, { error: { code: "not_found", message: "No such endpoint." } }) : json(200, { available: true })),
    "POST /v1/shift-override/preview": () => json(200, { preview: { blocks, date: "2030-01-07", startTime: "09:00", endTime: "10:00", caregiverName: "Synthetic Caregiver", clientCode: "CL-1", serviceName: "Personal care", endsEarlierApproval: !!o.earlier } }),
    "POST /v1/shift-override": () => (o.refuse ? json(409, { error: { code: "conflict", message: o.refuse } }) : json(200, { saved: { shiftId: SHIFT, approvals: 1, reservedMinutes: 60, remainingMinutes: 600 } })),
  }, "organization_owner");
}

async function openAssign() {
  fireEvent.click(await screen.findByRole("button", { name: /^Assign caregiver to shift for / }));
  const drawer = within(await screen.findByRole("dialog"));
  await drawer.findByRole("option", { name: /Synthetic Caregiver/ });
  fireEvent.change(drawer.getByLabelText("Caregiver"), { target: { value: CG } });
  await drawer.findByTestId("assignment-outcome");
  return drawer;
}
const reason = (scope: ReturnType<typeof within> | typeof screen, text: string) => fireEvent.change(scope.getByLabelText("Reason (required)"), { target: { value: text } });

describe("Owner override where the shift is saved", () => {
  it("assignment: lists every block and the one-shift scope; one reason and one action save the shift with the approvals", async () => {
    const { calls } = setup({ blocks: [HOURS, CLIENT_REQ] });
    const drawer = await openAssign();
    const box = within(await drawer.findByRole("group", { name: "Owner override" }));
    expect(box.getByText("Synthetic daily limit.", { exact: false })).toBeInTheDocument();
    expect(box.getByText("Synthetic requirement not confirmed.", { exact: false })).toBeInTheDocument();
    const summary = box.getByTestId("override-scope");
    for (const part of ["Synthetic Caregiver", "Synthetic Client", "Personal care", "Mon, 01/07/2030 · 9 to 10 AM"]) expect(summary).toHaveTextContent(part);
    expect(box.getByText(/^For this shift only\./)).toHaveTextContent("The caregiver's status does not change.");
    expect(box.getAllByTestId("override-block")).toHaveLength(2);
    expect(box.getAllByText("Can be overridden")).toHaveLength(2);
    expect(box.getByRole("button", { name: "Choose another caregiver" })).toBeInTheDocument();
    expect(drawer.getByTestId("assignment-outcome")).toHaveClass("sr-only");       // not repeated on screen, still announced
    expect(drawer.getByTestId("assignment-outcome")).toHaveTextContent("Blocked");
    expect(box.getByRole("button", { name: "Override and assign" })).toBeDisabled();       // a reason is required
    expect(drawer.getByRole("button", { name: "Assign" })).toBeDisabled();
    reason(box, "Synthetic: care must go ahead");
    fireEvent.click(box.getByRole("button", { name: "Override and assign" }));
    expect(await screen.findByText("Caregiver assigned with your override.")).toBeInTheDocument();
    const sent = calls.filter((c) => c.path === "/v1/shift-override" && c.method === "POST");
    expect(sent).toHaveLength(1);
    expect(sent[0]!.body).toMatchObject({ action: "assign", shiftId: SHIFT, caregiverRecordId: CG, reason: "Synthetic: care must go ahead", expected: ["hours:daily_hour_limit", "client:experience_missing"] });
  });
  it("time change: names the client in the scope, and Details sits beside the heading", async () => {
    setup({ caregiver: true });
    fireEvent.click(await screen.findByRole("button", { name: "More actions" }));
    fireEvent.click(await screen.findByRole("button", { name: "Change time" }));
    const box = within(await screen.findByRole("group", { name: "Owner override" }));
    expect(box.getByTestId("override-scope")).toHaveTextContent("Synthetic Client");
    expect(box.getByTestId("override-scope")).not.toHaveTextContent("CL-1");
    expect(box.getByText("Details").closest("div")).toContainElement(box.getByRole("heading", { name: "Override" }));
    expect(screen.getAllByText("Details")).toHaveLength(1);
  });
  it("D6: a block for authorized hours reads Not billable, and other blocks do not", async () => {
    setup({ blocks: [HOURS, block("authorization", "authorization_shortfall", "Synthetic shortfall.")] });
    const drawer = await openAssign();
    const [hours, authorization] = within(await drawer.findByRole("group", { name: "Owner override" })).getAllByTestId("override-block");
    expect(authorization).toHaveTextContent("Not billable");
    expect(hours).not.toHaveTextContent("Not billable");
  });

  it("a new shift is approved and saved directly, without first saving it open", async () => {
    const { calls } = setup();
    fireEvent.click(await screen.findByRole("button", { name: "Add shift" }));
    await screen.findByRole("option", { name: /Synthetic Caregiver/ });
    await screen.findByRole("option", { name: /Personal care/ });
    await screen.findByRole("option", { name: /CL-1/ });
    fireEvent.change(screen.getByLabelText("Client"), { target: { value: CLIENT } });
    fireEvent.change(screen.getByLabelText("Service"), { target: { value: SVC } });
    fireEvent.change(screen.getByLabelText("Caregiver (optional)"), { target: { value: CG } });
    const box = within(await screen.findByRole("group", { name: "Owner override" }));
    reason(box, "Synthetic: care must go ahead");
    expect(fireEvent.keyDown(box.getByLabelText("Reason (required)"), { key: "Enter" })).toBe(false);   // Enter must not submit the shift form
    fireEvent.click(box.getByRole("button", { name: "Override and assign" }));
    expect(await screen.findByText(/^Shift scheduled with your override\./)).toBeInTheDocument();
    expect(calls.find((c) => c.path === "/v1/shift-override" && c.method === "POST")?.body).toMatchObject({ action: "create", clientId: CLIENT, serviceId: SVC, caregiverRecordId: CG });
    expect(calls.some((c) => c.path === "/v1/shifts" && c.method === "POST")).toBe(false);
  });
  it("a restriction that cannot be overridden leaves no override action", async () => {
    setup({ blocks: [HOURS, BACKGROUND] });
    const drawer = await openAssign();
    const box = within(await drawer.findByRole("group", { name: "Owner override" }));
    expect(box.getByText("Cannot be overridden")).toBeInTheDocument();
    expect(box.queryByRole("button", { name: "Override and assign" })).not.toBeInTheDocument();
    expect(box.queryByLabelText("Reason (required)")).not.toBeInTheDocument();
  });
  it("says when an earlier approval ends, and shows a refusal from the server", async () => {
    setup({ earlier: true, refuse: "What blocks this shift has changed. Review it again." });
    const drawer = await openAssign();
    const box = within(await drawer.findByRole("group", { name: "Owner override" }));
    expect(box.getByText("The earlier approval ends and stays in history.")).toBeInTheDocument();
    reason(box, "Synthetic reason");
    fireEvent.click(box.getByRole("button", { name: "Override and assign" }));
    expect(await box.findByText("What blocks this shift has changed. Review it again.")).toBeInTheDocument();
  });
  it.each([
    ["someone without the Owner permission", { permissions: ["shifts.manage"] }],
    ["server support switched off", { available: false }],
    ["nothing blocking", { blocks: [] }],
  ])("shows nothing for %s", async (_name, o) => {
    setup(o);
    await openAssign();
    await new Promise((r) => setTimeout(r, 50));
    expect(screen.queryByRole("group", { name: "Owner override" })).not.toBeInTheDocument();
    await waitFor(() => expect(screen.queryByRole("button", { name: "Override and assign" })).not.toBeInTheDocument());
  });
});
