// Repeating shifts: an explicit decision for each date outside approved availability (0131). SYNTHETIC data only.
import { cleanup, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { json, renderAws, type Handler } from "./test-support";

afterEach(() => cleanup());
const SERIES = "aaaaaaaa-1111-4111-8111-111111111111";
const date = (d: string, over: Record<string, unknown> = {}) => ({ seriesId: SERIES, localDate: d, reason: "availability_outside", minutes: 120, startsAt: `${d}T05:00:00Z`, endsAt: `${d}T07:00:00Z`, clientCode: "CL-0001", caregiverCode: "CG-0001", decision: null, decisionReason: null, ...over });
const SCHEDULER = ["shifts.manage", "visits.read", "clients.names.read", "caregivers.manage"];
const ADMIN = [...SCHEDULER, "availability.override"];
const base = (dates: unknown[], extra: Record<string, Handler> = {}): Record<string, Handler> => ({
  "GET /v1/shift-series/decisions": () => json(200, { dates }), "GET /v1/shifts": () => json(200, { shifts: [] }), "GET /v1/shift-series": () => json(200, { series: [] }), ...extra,
});

describe("dates that need a decision", () => {
  it("lists every undecided date, with no choice made; Save stays off until each date has a choice", async () => {
    renderAws("/schedule", SCHEDULER, base([date("2026-12-08"), date("2026-12-15")]), "scheduler");
    const panel = await screen.findByTestId("series-decisions");
    expect(panel).toHaveTextContent("2 repeating dates need a decision"); expect(panel).toHaveTextContent("Overlaps, client authorization, required credentials and work-hour limits are never overridden");
    expect(within(panel).queryAllByRole("radio", { checked: true })).toHaveLength(0);
    const save = within(panel).getByRole("button", { name: "Save decisions" });
    expect(save).toBeDisabled();
    const groups = within(panel).getAllByRole("group");
    fireEvent.click(within(groups[0]!).getByRole("radio", { name: /Save it unassigned/ }));
    expect(save).toBeDisabled();                                                                             // one date still has no choice
    fireEvent.click(within(groups[1]!).getByRole("radio", { name: /Skip this date/ }));
    expect(save).toBeEnabled();
  });

  it("R68: each undecided date names the client and caregiver (codes only when no name is visible)", async () => {
    renderAws("/schedule", SCHEDULER, base([date("2026-12-08", { clientCode: "CL-1", caregiverCode: "CG-1" })], {
      "GET /v1/clients": () => json(200, { clients: [{ clientId: "a", clientCode: "CL-1", legalFirstName: "Robin", legalLastName: "Unique", duplicateName: false }] }),
      "GET /v1/caregivers": () => json(200, { caregivers: [{ caregiverRecordId: "g", caregiverCode: "CG-1", firstName: "Alex", lastName: "Kim", preferredName: null }] }),
    }), "scheduler");
    const panel = await screen.findByTestId("series-decisions");
    await waitFor(() => expect(within(panel).getByRole("group", { name: /Robin Unique · Alex Kim/ })).toBeInTheDocument(), { timeout: 15000 });
    expect(panel).not.toHaveTextContent("CL-1");
  }, 40000);

  it("a scheduler cannot choose the override (it says why); an administrator must give a reason, and the exact choices are sent for the whole series", async () => {
    let sent: { decisions: unknown[] } | null = null;
    const handlers = base([date("2026-12-08"), date("2026-12-15")], { [`POST /v1/shift-series/${SERIES}/decisions`]: ({ body }) => { sent = body as { decisions: unknown[] }; return json(200, { result: { decided: [], stillNeedDecision: 0 } }); } });
    renderAws("/schedule", SCHEDULER, handlers, "scheduler");
    const panel = await screen.findByTestId("series-decisions");
    const override = within(panel).getAllByRole("radio", { name: /Assign with an administrator override/ })[0]!;
    expect(override).toBeDisabled(); expect(panel).toHaveTextContent("only an administrator can approve this");
    cleanup();
    renderAws("/schedule", ADMIN, handlers, "organization_owner");
    const p2 = await screen.findByTestId("series-decisions");
    const g = within(p2).getAllByRole("group");
    fireEvent.click(within(g[0]!).getByRole("radio", { name: /Assign with an administrator override/ }));
    fireEvent.click(within(g[1]!).getByRole("radio", { name: /Save it unassigned/ }));
    const save = within(p2).getByRole("button", { name: "Save decisions" });
    expect(save).toBeDisabled();                                                                             // an override needs its reason
    fireEvent.change(within(g[0]!).getByLabelText(/Reason for the override/), { target: { value: "Caregiver agreed by phone" } });
    expect(save).toBeEnabled();
    fireEvent.click(save);
    await waitFor(() => expect(sent).not.toBeNull());
    expect(sent!.decisions).toEqual([{ localDate: "2026-12-08", decision: "override", reason: "Caregiver agreed by phone" }, { localDate: "2026-12-15", decision: "unassigned" }]);
  });

  it("shows the server's exact words when a decision is refused, and keeps the choices", async () => {
    renderAws("/schedule", ADMIN, base([date("2026-12-08")], { [`POST /v1/shift-series/${SERIES}/decisions`]: () => json(409, { error: { code: "conflict", message: "This caregiver already has a shift at that time" } }) }), "organization_owner");
    const panel = await screen.findByTestId("series-decisions");
    fireEvent.click(within(panel).getByRole("radio", { name: /Assign with an administrator override/ }));
    fireEvent.change(within(panel).getByLabelText(/Reason for the override/), { target: { value: "Caregiver agreed by phone" } });
    fireEvent.click(within(panel).getByRole("button", { name: "Save decisions" }));
    expect(await within(panel).findByRole("alert")).toHaveTextContent("This caregiver already has a shift at that time");
    expect(within(panel).getByRole("radio", { name: /Assign with an administrator override/ })).toBeChecked();
  });

  it("is absent when nothing needs a decision, for a caregiver view, and where the switch is off", async () => {
    renderAws("/schedule", SCHEDULER, base([date("2026-12-08", { decision: "skip" })]), "scheduler");
    await screen.findByRole("heading", { name: "Schedule" }); expect(screen.queryByTestId("series-decisions")).not.toBeInTheDocument();
    cleanup();
    renderAws("/schedule", SCHEDULER, { "GET /v1/shift-series/decisions": () => json(404, { error: { code: "not_available", message: "This is not available in this environment yet." } }), "GET /v1/shifts": () => json(200, { shifts: [] }), "GET /v1/shift-series": () => json(200, { series: [] }) }, "scheduler");
    await screen.findByRole("heading", { name: "Schedule" }); expect(screen.queryByTestId("series-decisions")).not.toBeInTheDocument();
  });
});
