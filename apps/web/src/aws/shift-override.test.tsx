// OD-1228-12: the Owner's "Allow for this shift" for the work-hour limit and client requirement blocks. SYNTHETIC data only.
import { cleanup, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { json, renderAws } from "./test-support";

afterEach(cleanup);

const CG = "abababab-0000-4000-8000-000000000001";
const SHIFT = "51515151-0000-4000-8000-000000000001";
const CLIENT = "cccccccc-0000-4000-8000-000000000001";
const SVC = "dddddddd-0000-4000-8000-000000000001";
const row = (check: string, code: string, message: string) => ({ check, status: "blocked", code, message, enforced: true, blocking: true });
const HOURS = row("hours", "daily_hour_limit", "Synthetic daily limit.");
const CLIENT_REQ = row("client", "experience_missing", "Synthetic requirement not confirmed.");
const later = (h: number) => new Date(Date.now() + h * 3600e3).toISOString();

function setup(o: { checks?: unknown[]; permissions?: string[]; supported?: boolean; refuse?: string } = {}) {
  let allowed = false;
  const checks = o.checks ?? [HOURS];
  return renderAws("/schedule", ["shifts.manage", "caregivers.manage", "assignments.manage", "visits.read", "visits.manage", "authorizations.read", "clients.names.read", ...(o.permissions ?? ["overrides.manage"])], {
    "GET /v1/services": () => json(200, { services: [{ serviceId: SVC, code: "PCS", name: "Personal care", isActive: true }] }),
    "GET /v1/shifts": () => json(200, { shifts: [{ shiftId: SHIFT, clientId: CLIENT, clientCode: "CL-1", clientName: "Synthetic Client", serviceId: SVC, serviceCode: "PCS", serviceName: "Personal care", localDate: later(25).slice(0, 10), startsAt: later(25), endsAt: later(26), coverageState: "needs_coverage", caregiverRecordId: null, caregiverCode: null, caregiverName: null, hasSignIn: true, reservedMinutes: 60, fromCareRequest: false, hasVisit: false, lastCalloutReason: null }] }),
    "GET /v1/caregivers": () => json(200, { caregivers: [{ caregiverRecordId: CG, caregiverCode: "CG-1", firstName: "Synthetic", lastName: "Caregiver", preferredName: null, status: "active", hasSignIn: true, signInStatus: "active", activeAssignments: 1, openVisits: 0 }] }),
    "POST /v1/readiness/evaluate": () => json(200, { evaluation: { startsAt: "x", endsAt: "y", ready: allowed, wouldBlockAfterActivation: false, outcome: allowed ? "allowed" : "blocked", summary: allowed ? "Allowed" : "Blocked", checks: allowed ? [] : checks } }),
    [`GET /v1/caregivers/${CG}/shift-exceptions`]: () => (o.supported === false ? json(404, { error: { code: "not_found", message: "No such endpoint." } }) : json(200, { shiftExceptions: { eligible: [], history: [] } })),
    "GET /v1/operational-overrides": () => json(200, { families: ["hours", "client_requirement"] }),
    "POST /v1/operational-overrides/commands": () => { if (o.refuse) return json(409, { error: { code: "conflict", message: o.refuse } }); allowed = true; return json(200, { decisionId: "d" }); },
    [`POST /v1/shifts/${SHIFT}/caregiver`]: () => json(200, { coverageState: "covered" }),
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

describe("Allow for this shift", () => {
  it("records one decision per block with the reason, and the assignment can then be retried", async () => {
    const { calls } = setup({ checks: [HOURS, CLIENT_REQ] });
    const drawer = await openAssign();
    expect(drawer.getByRole("button", { name: "Assign" })).toBeDisabled();
    fireEvent.click(await drawer.findByRole("button", { name: "Allow for this shift…" }));
    const save = drawer.getByRole("button", { name: "Allow for this shift" });
    expect(save).toBeDisabled();                                                     // a reason is required
    fireEvent.change(drawer.getByLabelText("Reason for allowing this shift"), { target: { value: "Synthetic: care must go ahead" } });
    fireEvent.click(save);
    expect(await drawer.findByText("Allowed for this shift. Choose Assign.")).toBeInTheDocument();
    const sent = calls.filter((c) => c.path === "/v1/operational-overrides/commands").map((c) => c.body);
    expect(sent).toMatchObject([
      { action: "record_override", family: "hours", issueKey: "hours_limit", subjectType: "shift", subjectId: SHIFT, reason: "Synthetic: care must go ahead" },
      { action: "record_override", family: "client_requirement", issueKey: "client_requirement", subjectId: SHIFT },
    ]);
    await waitFor(() => expect(drawer.getByRole("button", { name: "Assign" })).toBeEnabled());
    fireEvent.click(drawer.getByRole("button", { name: "Assign" }));
    expect(await screen.findByText("Caregiver assigned. The shift is covered.")).toBeInTheDocument();
  });
  it("shows a refusal from the server", async () => {
    setup({ refuse: "Only a shift that has not started can be chosen" });
    const drawer = await openAssign();
    fireEvent.click(await drawer.findByRole("button", { name: "Allow for this shift…" }));
    fireEvent.change(drawer.getByLabelText("Reason for allowing this shift"), { target: { value: "Synthetic" } });
    fireEvent.click(drawer.getByRole("button", { name: "Allow for this shift" }));
    expect(await drawer.findByText("Only a shift that has not started can be chosen")).toBeInTheDocument();
  });
  it("a new shift gets one line, no action", async () => {
    setup();
    fireEvent.click(await screen.findByRole("button", { name: "Add shift" }));
    await screen.findByRole("option", { name: /Synthetic Caregiver/ });
    await screen.findByRole("option", { name: /Personal care/ });
    fireEvent.change(screen.getByLabelText("Service"), { target: { value: SVC } });
    fireEvent.change(screen.getByLabelText("Caregiver (optional)"), { target: { value: CG } });
    fireEvent.change(screen.getByLabelText("Date"), { target: { value: later(48).slice(0, 10) } });
    fireEvent.change(screen.getByLabelText("Start time"), { target: { value: "09:00" } });
    fireEvent.change(screen.getByLabelText("End time"), { target: { value: "10:00" } });
    expect(await screen.findByText("To allow this, save the shift without a caregiver, then assign.")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Allow for this shift/ })).not.toBeInTheDocument();
  });
  it.each([
    ["someone without the Owner permission", { permissions: ["shifts.manage"] }],
    ["server support switched off", { supported: false }],
    ["another kind of block", { checks: [row("cpr", "missing", "Synthetic CPR.")] }],
  ])("shows nothing for %s", async (_name, o) => {
    setup(o);
    await openAssign();
    await new Promise((r) => setTimeout(r, 50));
    expect(screen.queryByText(/Allow for this shift|save the shift without a caregiver/)).not.toBeInTheDocument();
  });
});
