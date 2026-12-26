// Coverage Readiness (0128): the office sees exactly what stops an open shift from alerting anyone, what to fix and where. SYNTHETIC data only.
import { cleanup, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { json, renderAws, type Handler } from "./test-support";

afterEach(() => cleanup());
const SCHED = ["shifts.manage", "clients.names.read", "visits.read"];
const OWNER = [...SCHED, "organization.update", "clients.manage"];
const issue = (over: Record<string, unknown>) => ({ issueId: crypto.randomUUID(), shiftId: "s1", startsAt: "2026-11-30T17:00:00Z", endsAt: "2026-11-30T19:00:00Z", clientId: "c1", clientCode: "CL-0001", code: "address_incomplete", severity: "blocking",
  detail: { missing: ["zip"] }, title: "The client's service address is missing a city or ZIP", fix: "Open the client and complete the service address (city and ZIP).", target: "client", firstSeenAt: "2026-11-29T08:00:00Z", lastSeenAt: "2026-11-29T12:00:00Z", ...over });
type Row = { severity: string; shiftId: unknown };
const snap = (issues: unknown[], over: Record<string, unknown> = {}) => ({ issues, settings: { digestEnabled: false, digestHour: 7, alertsEnabled: true, emailEnabled: true, windowHours: 48, ...over },
  summary: { blocking: (issues as Row[]).filter((i) => i.severity === "blocking").length, warning: (issues as Row[]).filter((i) => i.severity === "warning").length, shifts: new Set((issues as Row[]).map((i) => i.shiftId)).size } });
const base = (issues: unknown[], extra: Record<string, Handler> = {}, over = {}): Record<string, Handler> => ({
  "GET /v1/coverage-readiness": () => json(200, snap(issues, over)),
  "GET /v1/coverage-readiness/reports": () => json(200, { reports: [{ reportId: "r1", reportDate: "2026-11-29", createdAt: "2026-11-29T15:00:00Z", blockingCount: 2, warningCount: 1, shiftsAffected: 2,
    rows: [{ shiftId: "s1", startsAt: "2026-11-30T09:00", clientCode: "CL-0001", code: "address_incomplete", severity: "blocking", title: "The client's service address is missing a city or ZIP", fix: "Complete the address." }] }] }),
  ...extra,
});

describe("Coverage readiness page", () => {
  it("names every problem with the shift, the client code, what is wrong, what to do and where, and never prints an address", async () => {
    renderAws("/coverage-readiness", SCHED, base([
      issue({}), issue({ issueId: "b", code: "office_required", title: "No coordinating office is set for this shift", fix: "Open the shift (or the client) and choose its coordinating office.", target: "shift", detail: { activeOffices: 2 } }),
      issue({ issueId: "c", shiftId: "s2", clientCode: "CL-0002", code: "recipients_without_email", severity: "warning", title: "Some eligible caregivers have no email address on file", fix: "Add a contact email to the caregiver.", target: "caregivers", detail: { eligible: 3, withoutEmail: 1 } }),
    ]), "scheduler");
    expect(await screen.findByTestId("count-blocking")).toHaveTextContent("2");
    expect(screen.getByTestId("count-warning")).toHaveTextContent("1"); expect(screen.getByTestId("count-shifts")).toHaveTextContent("2");
    const a = screen.getByTestId("issue-address_incomplete");
    expect(a).toHaveTextContent("CL-0001"); expect(a).toHaveTextContent("missing a city or ZIP"); expect(a).toHaveTextContent("Missing: zip."); expect(a).toHaveTextContent("To fix:"); expect(a).toHaveTextContent("Alert will not be sent");
    expect(within(a).getByRole("link", { name: "Open the client" })).toHaveAttribute("href", "/clients/c1");
    expect(screen.getByTestId("issue-office_required")).toHaveTextContent("The agency has 2 active offices");
    expect(within(screen.getByTestId("issue-office_required")).getByRole("link", { name: "Open the shift" })).toHaveAttribute("href", "/schedule?shift=s1");
    expect(screen.getByTestId("issue-recipients_without_email")).toHaveTextContent("1 of 3 eligible caregivers have no email on file");
    expect(document.body.textContent).not.toMatch(/Winchester|92596/);
  });

  it("with nothing wrong says so plainly", async () => {
    renderAws("/coverage-readiness", SCHED, base([]), "scheduler");
    expect(await screen.findByText(/No problems found\. Every open shift in the alert window can alert caregivers/)).toBeInTheDocument();
    expect(screen.queryByTestId("count-blocking")).toBeNull();   // an all-clear is one sentence, not three zero cards
  });

  it("Check now runs the scan and reloads; a failed scan says so", async () => {
    let calls = 0;
    const { calls: log } = renderAws("/coverage-readiness", SCHED, base([issue({})], { "POST /v1/coverage-readiness/scan": () => { calls++; return calls === 1 ? json(200, { scan: { blocking: 1, warning: 0, shifts: 1 } }) : json(500, { error: { code: "server_error", message: "The check did not run." } }); } }), "scheduler");
    fireEvent.click(await screen.findByRole("button", { name: "Check now" }));
    expect(await screen.findByRole("status")).toHaveTextContent("Checked just now.");
    expect(log.filter((c) => c.method === "GET" && c.path === "/v1/coverage-readiness").length).toBeGreaterThanOrEqual(2);
    fireEvent.click(screen.getByRole("button", { name: "Check now" }));
    expect((await screen.findAllByRole("alert"))[0]).toHaveTextContent(/did not run/);
  });

  it("Settings: lists the daily reports with a CSV download; only the owner sees the email setting as a form", async () => {
    renderAws("/settings/coverage-report", SCHED, base([issue({})]), "scheduler");
    const row = await screen.findByTestId("report-row");
    expect(row).toHaveTextContent("2026-11-29"); expect(row).toHaveTextContent("2 alerts blocked, 1 note, 2 shifts");
    expect(within(row).getByRole("button", { name: "Download CSV" })).toBeInTheDocument();
    expect(screen.getByText(/Only the agency owner changes the email setting/)).toBeInTheDocument();
    expect(screen.queryByRole("checkbox")).not.toBeInTheDocument();
  });

  it("Settings: the owner turns the daily email on, with the hour, and is told who receives it", async () => {
    const { calls } = renderAws("/settings/coverage-report", OWNER, base([issue({})], { "POST /v1/coverage-readiness/settings": () => json(200, { settings: { digestEnabled: true, digestHour: 6 } }) }), "organization_owner");
    fireEvent.click(await screen.findByRole("checkbox", { name: /Email the daily report/ }));
    fireEvent.change(screen.getByRole("combobox"), { target: { value: "6" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    expect(await screen.findByRole("status")).toHaveTextContent("emailed to owners, managers and schedulers from 6:00");
    await waitFor(() => expect(calls.find((c) => c.path === "/v1/coverage-readiness/settings")?.body).toMatchObject({ digestEnabled: true, digestHour: 6 }));
  });

  it("a caregiver is sent to Verify Visit, and an agency without the switch gets a clear message", async () => {
    renderAws("/coverage-readiness", ["visits.read"], base([]), "caregiver");
    await waitFor(() => expect(within(screen.getByRole("navigation", { name: "Main" })).getByRole("link", { name: "Verify Visit" })).toHaveAttribute("aria-current", "page"), { timeout: 15000 });
    cleanup();
    renderAws("/coverage-readiness", SCHED, { "GET /v1/coverage-readiness": () => json(404, { error: { code: "not_available", message: "This is not available in this environment yet." } }) }, "scheduler");
    expect(await screen.findByRole("alert")).toHaveTextContent(/not available in this environment yet|not turned on/);
  });
});

describe("where it appears", () => {
  it("the Schedule page warns when alerts will not be sent, and links to the page", async () => {
    renderAws("/schedule", SCHED, { ...base([issue({}), issue({ issueId: "z", code: "office_required", shiftId: "s9" })]), "GET /v1/shifts": () => json(200, { shifts: [] }) }, "scheduler");
    const banner = await screen.findByTestId("coverage-banner");
    expect(banner).toHaveTextContent("2 open-shift alerts will not reach any caregiver until something is fixed");
    expect(within(banner).getByRole("link", { name: "See what to fix" })).toHaveAttribute("href", "/coverage-readiness");
  });
  it("an answer that is not a real coverage snapshot (an agency without the switch) shows no banner and no menu entry", async () => {
    renderAws("/schedule", SCHED, { "GET /v1/coverage-readiness": () => json(200, {}), "GET /v1/shifts": () => json(200, { shifts: [] }) }, "scheduler");
    await screen.findByRole("heading", { name: "Schedule" });
    expect(screen.queryByTestId("coverage-banner")).not.toBeInTheDocument();
    expect(screen.queryByRole("link", { name: /Coverage readiness/ })).not.toBeInTheDocument();
  });
  it("the menu shows Coverage readiness with the count only where the switch is on", async () => {
    renderAws("/schedule", SCHED, { ...base([issue({})]), "GET /v1/shifts": () => json(200, { shifts: [] }) }, "scheduler");
    expect((await screen.findAllByRole("link", { name: /Coverage readiness \(1\)/ })).length).toBeGreaterThan(0);
    cleanup();
    renderAws("/schedule", SCHED, { "GET /v1/shifts": () => json(200, { shifts: [] }) }, "scheduler");
    await screen.findByRole("heading", { name: "Schedule" });
    expect(screen.queryByRole("link", { name: /Coverage readiness/ })).not.toBeInTheDocument();
  });
});
