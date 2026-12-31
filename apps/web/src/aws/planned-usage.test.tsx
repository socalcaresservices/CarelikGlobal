// Planned usage screen (0147 data via GET /v1/utilisation). SYNTHETIC data; the fake API records every request.
import { cleanup, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { json, renderAws } from "./test-support";
import { minutesFromHours, signedDuration, statusWord } from "./planned-usage-model";

afterEach(() => cleanup());
const month = new Date().toISOString().slice(0, 7);
const SETTINGS = { checkpointDays: [10, 15, 20, 25], atRiskPercent: 85, behindPacePercent: 15, isDefault: true };
const row = (o: Record<string, unknown> = {}) => ({
  clientId: "c1", clientCode: "K1", clientName: "Sam Synthetic", duplicateName: false, serviceId: "s1", serviceName: "Respite", authorizationLineageId: "l1",
  authorizedMinutes: 6000, plannedMinutes: 3000, planPattern: "even", hasPlannedTarget: true, scheduledAheadMinutes: 600, needsReconciliationMinutes: 0, workedMinutes: 1500,
  verifiedDeliveredMinutes: 1200, billableMinutes: 1200, hoursLeftMinutes: 4800, expectedByNowMinutes: 2000, paceGapMinutes: -500, projectedMinutes: 2400, projectedUnusedMinutes: 3600, projectedUtilisationPercent: 80,
  lastCheckpointDay: 15, nextCheckpointDay: 20, checkpointReached: true, monthClosed: false, unsignedVisitCount: 0, reviewVisitCount: 0, status: "at_risk", needsAttention: true, attentionReasons: ["at_risk"], ...o,
});
const base = (rows: unknown[], extra: Record<string, (a: { url: URL; body: Record<string, unknown> | null }) => Response> = {}) => ({
  "GET /v1/verification-settings": () => json(200, { settings: {} }),
  "GET /v1/utilisation": () => json(200, { settings: SETTINGS, rows }),
  ...extra,
});
const PERMS = ["visits.read", "clients.manage", "organization.update", "clients.names.read"];

describe("Planned usage", () => {
  it("shows the separate measures, the thresholds and the advisory note; the monthStart is the chosen month", async () => {
    const { calls } = renderAws("/planned-usage", PERMS, base([row()]));
    const table = await screen.findByTestId("planned-usage-table");
    const r = within(table).getByTestId("planned-usage-row");
    expect(r).toHaveTextContent("Sam Synthetic");
    for (const t of ["50 hr", "20 hr", "40 hr", "80%", "At risk"]) expect(r).toHaveTextContent(t);
    expect(r).toHaveTextContent("Projected delivery is below the planned target");
    expect(screen.getAllByTestId("kpi").length).toBe(4);
    fireEvent.click(within(r).getByRole("button", { name: "Edit plan" }));
    expect(r).toHaveTextContent("Authorized 100 hr · Remaining 80 hr");
    fireEvent.click(screen.getByRole("button", { name: "Monitoring settings" }));
    expect(screen.getByTestId("thresholds")).toHaveTextContent(/day 10, 15, 20, 25.*85%.*15%/);
    expect(screen.getByText(/nothing here schedules anyone, changes an authorization, contacts a family or changes billing/)).toBeInTheDocument();
    expect(calls.find((c) => c.path === "/v1/utilisation")!.query.get("monthStart")).toBe(`${month}-01`);
  });

  it("with no planned target it shows remaining authorized time and potential unused capacity, never 'behind pace'", async () => {
    renderAws("/planned-usage", PERMS, base([row({ hasPlannedTarget: false, plannedMinutes: null, planPattern: null, expectedByNowMinutes: null, paceGapMinutes: null, status: "no_planned_target", needsAttention: false, attentionReasons: [], projectedUtilisationPercent: 40 })]));
    expect(await screen.findByText(/1 of 1 have no target/)).toBeInTheDocument();
    expect(screen.queryByTestId("planned-usage-row")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Set targets" }));
    const r = screen.getByTestId("planned-usage-row");
    expect(r).toHaveTextContent("No planned target");
    expect(r).not.toHaveTextContent(/behind pace/i);
    fireEvent.click(within(r).getByRole("button", { name: "Edit plan" }));
    expect(r).toHaveTextContent("Remaining 80 hr");
  });

  it("never hides a line that needs attention just because it has no target", async () => {
    renderAws("/planned-usage", PERMS, base([row({ hasPlannedTarget: false, plannedMinutes: null, status: "over_authorization", attentionReasons: ["over_authorization"] })]));
    expect(await screen.findByTestId("planned-usage-row")).toHaveTextContent("Worked more than authorized");
  });

  it("saves a planned target with the client, service and spread, and refuses a bad amount without calling the server", async () => {
    const { calls } = renderAws("/planned-usage", PERMS, base([row()], { "POST /v1/utilisation/plans": () => json(200, { saved: true }) }));
    fireEvent.click(await screen.findByRole("button", { name: "Edit plan" }));
    const input = await screen.findByLabelText(/Planned hours for Sam Synthetic, Respite/);
    expect(screen.getByRole("button", { name: "Save target" })).toBeDisabled();   // nothing changed yet
    expect(screen.queryByText("Unsaved changes")).not.toBeInTheDocument();
    fireEvent.change(input, { target: { value: "abc" } });
    expect(screen.getByText("Unsaved changes")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Save target" }));
    expect(await screen.findByText(/Unable to save\. Your entries are still here\. Enter the planned hours as a number/)).toBeInTheDocument();
    expect(input).toHaveValue("abc");
    expect(calls.some((c) => c.path === "/v1/utilisation/plans")).toBe(false);
    fireEvent.change(input, { target: { value: "42.5" } });
    fireEvent.click(screen.getByRole("button", { name: "Save target" }));
    await waitFor(() => expect(calls.some((c) => c.path === "/v1/utilisation/plans")).toBe(true));
    expect(calls.find((c) => c.path === "/v1/utilisation/plans")!.body).toMatchObject({ clientId: "c1", serviceId: "s1", plannedMinutes: 2550, pattern: "even" });
    expect(await screen.findByText("Changes saved")).toBeInTheDocument();   // only after the server answered
    expect(screen.getByRole("button", { name: "Save target" })).toBeDisabled();
    fireEvent.click(screen.getByRole("button", { name: "Clear target" }));
    await waitFor(() => expect(calls.filter((c) => c.path === "/v1/utilisation/plans")).toHaveLength(2));
    expect(calls.filter((c) => c.path === "/v1/utilisation/plans")[1]!.body).toMatchObject({ plannedMinutes: null });
  });

  it("saves thresholds only when valid", async () => {
    const { calls } = renderAws("/planned-usage", PERMS, base([row()], { "POST /v1/utilisation/settings": () => json(200, { saved: true }) }));
    fireEvent.click(await screen.findByRole("button", { name: "Monitoring settings" }));
    const form = await screen.findByRole("form", { name: "Utilisation thresholds" });
    fireEvent.change(within(form).getByLabelText("Checkpoint days"), { target: { value: "5, 40" } });
    fireEvent.click(within(form).getByRole("button", { name: "Save thresholds" }));
    expect(await within(form).findByText(/1 to 6 checkpoint days between 1 and 31/)).toBeInTheDocument();
    expect(calls.some((c) => c.path === "/v1/utilisation/settings")).toBe(false);
    fireEvent.change(within(form).getByLabelText("Checkpoint days"), { target: { value: "5, 12" } });
    fireEvent.click(within(form).getByRole("button", { name: "Save thresholds" }));
    await waitFor(() => expect(calls.some((c) => c.path === "/v1/utilisation/settings")).toBe(true));
    expect(calls.find((c) => c.path === "/v1/utilisation/settings")!.body).toMatchObject({ checkpointDays: [5, 12], atRiskPercent: 85, behindPacePercent: 15 });
  });

  it("a read-only user sees the figures but no editors; a failed load says so instead of showing zeros", async () => {
    renderAws("/planned-usage", ["visits.read", "clients.names.read"], base([row()]));
    await screen.findByTestId("planned-usage-row");
    expect(screen.queryByRole("button", { name: "Edit plan" })).toBeNull();
    expect(screen.queryByRole("form", { name: "Utilisation thresholds" })).toBeNull();
    cleanup();
    renderAws("/planned-usage", PERMS, base([], { "GET /v1/utilisation": () => json(500, { error: { code: "boom", message: "x" } }) }));
    expect(await screen.findByRole("alert")).toHaveTextContent(/could not be loaded/);
    expect(screen.queryByTestId("planned-usage-table")).toBeNull();
  });
});

describe("planned usage helpers", () => {
  it("parses hours, signs the pace gap and words every status", () => {
    expect(minutesFromHours("")).toBeNull(); expect(minutesFromHours("12.5")).toBe(750); expect(minutesFromHours("1e3")).toBeUndefined(); expect(minutesFromHours("-1")).toBeUndefined(); expect(minutesFromHours("2000")).toBeUndefined();
    expect(signedDuration(-120, (m) => `${m}m`)).toBe("−120m"); expect(signedDuration(30, (m) => `${m}m`)).toBe("+30m"); expect(signedDuration(null, () => "x")).toBe("—");
    for (const s of ["on_track", "at_risk", "behind_pace", "no_planned_target", "monitoring", "not_started", "month_closed", "over_authorization", "projected_over", "no_authorized_time"]) expect(statusWord(s)).not.toBe(s);
  });
});

describe("Dashboard planned-usage follow-ups", () => {
  it("lists only clients that need a follow-up, counts clients without a target without judging them, and links to the page", async () => {
    renderAws("/?tab=utilisation", PERMS, {
      ...base([row({ clientName: "Pat Follow", status: "behind_pace", attentionReasons: ["behind_pace"] }), row({ clientId: "c2", clientCode: "K2", clientName: "Ona Track", status: "on_track", needsAttention: false, attentionReasons: [] }),
        row({ clientId: "c3", clientCode: "K3", clientName: "Nia Notarget", hasPlannedTarget: false, plannedMinutes: null, status: "no_planned_target", needsAttention: false, attentionReasons: [] })]),
      "GET /v1/reports/utilisation": () => json(200, { services: [] }),
    });
    const card = await screen.findByTestId("planned-followups");
    await within(card).findByTestId("planned-followup-row");
    const rows = within(card).getAllByTestId("planned-followup-row");
    expect(rows).toHaveLength(1);
    expect(rows[0]).toHaveTextContent("Pat Follow");
    expect(card).not.toHaveTextContent("Ona Track");
    expect(card).toHaveTextContent(/1 has no planned target yet/);
    expect(card).not.toHaveTextContent(/Nia Notarget.*behind/);
    expect(within(card).getByRole("link", { name: "Open Planned usage" })).toHaveAttribute("href", "/planned-usage");
  });
});

describe("Client calendar hours line (schedule, one client, month or list view)", () => {
  const sched = { "GET /v1/shifts": () => json(200, { shifts: [] }), "GET /v1/verification-settings": () => json(200, { settings: {} }) };
  it("shows authorized, delivered (verified), scheduled/reserved and available hours for the chosen client, per service, with the planned target only when one exists", async () => {
    const { calls } = renderAws("/schedule?client=c1", ["shifts.manage", "visits.read"], { ...sched, "GET /v1/utilisation": () => json(200, { settings: SETTINGS, rows: [row()] }) }, "manager");
    fireEvent.click(await screen.findByRole("button", { name: "List" }, { timeout: 15000 }));
    const line = await screen.findByTestId("client-calendar-hours-row", {}, { timeout: 15000 });
    expect(line).toHaveTextContent(/Respite · Authorized 100 hr · Delivered \(verified\) 20 hr · Billable 20 hr · Scheduled \/ reserved 10 hr · Available 80 hr · Planned target 50 hr/);
    expect(calls.find((c) => c.path === "/v1/utilisation" && c.query.get("clientId"))!.query.get("clientId")).toBe("c1");
  }, 40000);
  it("a failed read says so instead of showing zeros; no client chosen means no line", async () => {
    renderAws("/schedule?client=c1", ["shifts.manage", "visits.read"], { ...sched, "GET /v1/utilisation": () => json(500, { error: { code: "boom", message: "x" } }) }, "manager");
    fireEvent.click(await screen.findByRole("button", { name: "List" }, { timeout: 15000 }));
    expect(await screen.findByText(/could not be loaded for this client/, {}, { timeout: 15000 })).toBeInTheDocument();
    cleanup();
    renderAws("/schedule", ["shifts.manage", "visits.read"], { ...sched, "GET /v1/utilisation": () => json(200, { settings: SETTINGS, rows: [row()] }) }, "manager");
    fireEvent.click(await screen.findByRole("button", { name: "List" }, { timeout: 15000 }));
    await screen.findByTestId("month-totals", {}, { timeout: 15000 });
    expect(screen.queryByTestId("client-calendar-hours")).toBeNull();
  }, 60000);
});
