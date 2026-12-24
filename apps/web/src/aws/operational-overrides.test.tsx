// 0162-0164 web: care exceptions in Action Needed, the override panel on the schedule form, the caregiver care report page. SYNTHETIC data only.
import { cleanup, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { json, renderAws } from "./test-support";

afterEach(() => cleanup());
const CL = "bbbbbbbb-2222-4222-8222-bbbbbbbbbbbb"; const SV = "aaaaaaaa-1111-4111-8111-aaaaaaaaaaaa";
const ov = (over: Record<string, unknown> = {}) => ({
  families: ["schedule", "authorization_shortfall"], workHourPolicy: { applies: false, max_daily_minutes: null, max_weekly_minutes: null, version: null, basis: null }, delegations: [], requirementRules: [], requirementGaps: [],
  scheduling: { unreserved_shifts: [], decisions: [] },
  continuity: { flags: [{ id: "f1000000-0000-4000-8000-000000000001", visit_id: "v1000000-0000-4000-8000-000000000001", caregiver_record_id: null, kind: "caregiver_overlap", detail: "Synthetic overlap", created_at: "2026-12-24T10:00:00Z", client_id: CL, service_id: SV }],
    reports: [{ id: "r1000000-0000-4000-8000-000000000001", caregiver_record_id: null, client_id: CL, service_id: SV, reason_code: "authorization_missing", reason: "Synthetic: no authorization yet", notes: null, started_at: "2026-12-24T09:00:00Z", ended_at: "2026-12-24T11:00:00Z", time_source: "stated_by_caregiver", status: "submitted", created_at: "2026-12-24T11:00:00Z" }] },
  ...over });
const base = (extra: Record<string, () => Response> = {}) => ({
  "GET /v1/utilisation": () => json(200, { settings: null, rows: [] }), "GET /v1/verification-settings": () => json(200, { settings: {} }), "GET /v1/operational-overrides": () => json(200, ov()), ...extra });

describe("care exceptions in Action Needed", () => {
  it("shows care that continued and a caregiver's report; reviewing sends the decision and a note, and says it never authorizes or bills", async () => {
    const { calls } = renderAws("/action-needed", ["visits.manage", "concurrent_care.approve"], base({ "POST /v1/operational-overrides/commands": () => json(200, { saved: true }) }), "manager");
    const box = await screen.findByTestId("operational-exceptions", {}, { timeout: 15000 });
    expect(box).toHaveTextContent("Care was not stopped"); expect(box).toHaveTextContent("Caregiver has another visit at this time"); expect(box).toHaveTextContent("No authorization is on file");
    expect(box).toHaveTextContent("does not authorize future care or make anything billable");
    fireEvent.change(within(box).getAllByLabelText("Note")[1]!, { target: { value: "Synthetic review" } });
    fireEvent.click(within(box).getByRole("button", { name: "Save review" }));
    await waitFor(() => expect(calls.some((c) => c.path === "/v1/operational-overrides/commands")).toBe(true));
    expect(calls.find((c) => c.path === "/v1/operational-overrides/commands")!.body).toMatchObject({ action: "review_care_report", decision: "recorded_non_billable", note: "Synthetic review" });
  }, 40000);
  it("does not appear without the permission", async () => {
    renderAws("/action-needed", ["concurrent_care.approve"], base(), "manager");
    await screen.findByText(/How this list is built/, {}, { timeout: 15000 });
    expect(screen.queryByTestId("operational-exceptions")).toBeNull();
  }, 40000);
});

describe("caregiver care report", () => {
  it("lets a caregiver start a report with a reason; the server clock is used (no times sent) and the page says it approves nothing", async () => {
    const { calls } = renderAws("/record-care", ["visits.verify_own"], {
      "GET /v1/utilisation": () => json(200, { settings: null, rows: [] }), "GET /v1/verification-settings": () => json(200, { settings: {} }), "GET /v1/care-reports": () => json(200, { reports: [] }),
      "GET /v1/clients/assigned": () => json(200, { clients: [{ client_id: CL, client_code: "OG-TEST01", client_name: "Synthetic A" }] }), "GET /v1/services": () => json(200, { services: [{ id: SV, name: "Respite" }] }),
      "POST /v1/care-reports/commands": () => json(200, { reportId: "x" }) }, "caregiver");
    await screen.findByText(/does not approve future care or billing/, {}, { timeout: 15000 });
    fireEvent.change(await screen.findByLabelText("Client"), { target: { value: CL } });
    fireEvent.change(screen.getByLabelText("Service"), { target: { value: SV } });
    fireEvent.change(screen.getByLabelText("In a few words"), { target: { value: "Synthetic: no authorization on file" } });
    fireEvent.click(screen.getByRole("button", { name: "Start report" }));
    await waitFor(() => expect(calls.some((c) => c.path === "/v1/care-reports/commands")).toBe(true));
    const b = calls.find((c) => c.path === "/v1/care-reports/commands")!.body as Record<string, unknown>;
    expect(b).toMatchObject({ action: "start", clientId: CL, serviceId: SV, reasonCode: "workflow_unavailable" });
    expect(b.startedAt).toBeUndefined(); expect(b.idempotencyKey).toBeTruthy();
  }, 40000);
});
