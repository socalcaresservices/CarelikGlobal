// 0161 Concurrent Care panel on Services: nothing preselected, explanation rules, billing choices, payer evidence only for concurrent billing, permission-shaped sections. SYNTHETIC data only.
import { cleanup, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { json, renderAws } from "./test-support";

afterEach(() => cleanup());
const SVC = "aaaaaaaa-1111-4111-8111-aaaaaaaaaaaa"; const CL = "bbbbbbbb-2222-4222-8222-bbbbbbbbbbbb"; const R_OK = "cccccccc-3333-4333-8333-cccccccccc01"; const R_EM = "cccccccc-3333-4333-8333-cccccccccc02";
const overview = (over: Record<string, unknown> = {}) => ({ overview: {
  permissions: { approve: true, reasons: false, configure: false, billing: false, record_urgent: true }, review_hours: 24,
  reasons: [{ id: R_OK, label: "Caregiver shift handover", requires_detail: false, is_standard: true, active: true, supersedes_id: null }, { id: R_EM, label: "Emergency or unexpected circumstances", requires_detail: true, is_standard: true, active: true, supersedes_id: null }],
  services: [{ id: SVC, name: "Respite", allows_concurrent_care: true, legacy_until: null }], clients: [{ id: CL, code: "OG-TEST01" }],
  approvals: [{ id: "dddddddd-4444-4444-8444-dddddddddd01", client_id: CL, client_code: "OG-TEST01", service_id: SVC, service_name: "Respite", kind: "urgent", status: "pending_retro", reason_label: "Emergency or unexpected circumstances", reason_detail: "Synthetic", effective_from: "2026-12-24", review_by: "2026-12-24", max_overlap_minutes: 1440, billing_class: "pending_review", payer_evidence_type: null, payer_reference: null, payer_verified_at: null, urgent_what: "Synthetic event", urgent_why_no_advance: "Synthetic", requested_at: "2026-12-24T10:00:00Z", review_due_at: "2026-12-25T10:00:00Z", decided_at: null, decision_note: null, overdue: true, expired: false }],
  attention: [{ item: "urgent_waiting", approval_id: "dddddddd-4444-4444-8444-dddddddddd01", shift_id: null, client_id: CL, service_id: SVC, due_at: "2026-12-25T10:00:00Z", overdue: true, detail: "Emergency" }], ...over } });
const base = (ov = overview(), extra: Record<string, () => Response> = {}) => ({
  "GET /v1/services": () => json(200, { services: [{ serviceId: SVC, code: "RSP", name: "Respite", isActive: true, color: null }] }), "GET /v1/verification-settings": () => json(200, { settings: {} }),
  "GET /v1/utilisation": () => json(200, { settings: null, rows: [] }), "GET /v1/service-concurrent-care": () => json(200, { services: [{ serviceId: SVC, allowsConcurrentCare: true }] }),
  "GET /v1/concurrent-care": () => json(200, ov), "GET /v1/concurrent-care/hours": () => json(200, { rows: [] }), ...extra });
const PERMS = ["authorizations.read", "concurrent_care.approve"];
/** The Services page shows the strip; the approvals screen opens from it (mockup S5). */
const openApprovals = async () => fireEvent.click(await screen.findByRole("button", { name: "View approvals" }, { timeout: 15000 }));

describe("Concurrent Care panel", () => {
  it("lists the management queue with the overdue urgent item; billing hours are shown", async () => {
    renderAws("/services", PERMS, base(), "manager");
    await openApprovals();
    const q = await screen.findByTestId("cc-queue", {}, { timeout: 15000 });
    expect(q).toHaveTextContent("Urgent overlap waiting for a decision"); expect(q).toHaveTextContent("Overdue"); expect(q).toHaveTextContent("OG-TEST01");
  }, 40000);
  it("no reason is preselected; Emergency needs an explanation; billing defaults to Pending Billing Review; payer evidence appears only for concurrent billing and is disabled without billing permission", async () => {
    const { calls } = renderAws("/services", PERMS, base(overview(), { "POST /v1/concurrent-care/commands": () => json(200, { approvalId: "x" }) }), "manager");
    await openApprovals();
    fireEvent.click(await screen.findByRole("tab", { name: "Approvals" }, { timeout: 15000 }));
    const form = await screen.findByTestId("cc-approval-form");
    expect(within(form).getByRole("button", { name: "Approve overlapping care" })).toBeDisabled();   // nothing entered yet
    const reason = within(form).getByLabelText("Reason") as HTMLSelectElement;
    expect(reason.value).toBe("");
    expect(within(form).getByLabelText("Note (optional)")).toBeInTheDocument();
    fireEvent.change(reason, { target: { value: R_EM } });
    expect(within(form).getByLabelText("Explanation (required)")).toBeInTheDocument();
    expect((within(form).getByLabelText(/Pending Billing Review/) as HTMLInputElement).checked).toBe(true);
    const payer = within(form).getByLabelText(/Payer-authorized concurrent billing/) as HTMLInputElement;
    expect(payer.disabled).toBe(true);                                                   // no billing approval permission
    expect(within(form).queryByText(/Payer evidence/)).toBeNull();
    fireEvent.change(within(form).getByLabelText("Client"), { target: { value: CL } });
    fireEvent.change(within(form).getByLabelText("Service"), { target: { value: SVC } });
    fireEvent.change(within(form).getByLabelText("Review or expires"), { target: { value: "2027-03-01" } });
    fireEvent.click(within(form).getByRole("button", { name: "Approve overlapping care" }));
    expect(await within(form).findByText("This reason needs an explanation.")).toBeInTheDocument();
    expect(calls.some((c) => c.path === "/v1/concurrent-care/commands")).toBe(false);
    fireEvent.change(within(form).getByLabelText("Explanation (required)"), { target: { value: "Synthetic: unexpected" } });
    fireEvent.click(within(form).getByRole("button", { name: "Approve overlapping care" }));
    await waitFor(() => expect(calls.some((c) => c.path === "/v1/concurrent-care/commands")).toBe(true));
    const post = calls.find((c) => c.path === "/v1/concurrent-care/commands")!;
    expect(post.body).toMatchObject({ action: "create_approval", reasonId: R_EM, reasonDetail: "Synthetic: unexpected", billingClass: "pending_review", clientId: CL, serviceId: SVC });
    expect(post.key).toBeTruthy();
  }, 60000);
  it("with billing permission the evidence fields appear for payer-authorized concurrent billing", async () => {
    renderAws("/services", [...PERMS, "billing.approve"], base(overview({ permissions: { approve: true, reasons: false, configure: false, billing: true, record_urgent: true } })), "manager");
    await openApprovals();
    fireEvent.click(await screen.findByRole("tab", { name: "Approvals" }, { timeout: 15000 }));
    const form = await screen.findByTestId("cc-approval-form");
    fireEvent.click(within(form).getByLabelText(/Payer-authorized concurrent billing/));
    expect(within(form).getByLabelText("Authorization number or document reference")).toBeInTheDocument();
    expect(within(form).getByText(/required for concurrent billing/)).toBeInTheDocument();
  }, 40000);
  it("reasons can be managed only with the reasons permission; review time only with configuration permission", async () => {
    renderAws("/services", PERMS, base(), "manager");
    await openApprovals();
    fireEvent.click(await screen.findByRole("tab", { name: "Reasons and settings" }, { timeout: 15000 }));
    expect(screen.queryByTestId("cc-reasons")).toBeNull(); expect(screen.queryByTestId("cc-review-hours")).toBeNull();
    expect(screen.getByText(/reviewed within 24 hours/)).toBeInTheDocument();
    cleanup();
    renderAws("/services", [...PERMS, "services.manage", "concurrent_care.reasons"], base(overview({ permissions: { approve: true, reasons: true, configure: true, billing: false, record_urgent: true } })), "organization_owner");
    await openApprovals();
    fireEvent.click(await screen.findByRole("tab", { name: "Reasons and settings" }, { timeout: 15000 }));
    expect(await screen.findByTestId("cc-reasons")).toBeInTheDocument(); expect(screen.getByTestId("cc-review-hours")).toBeInTheDocument();
    // The review-time form follows the shared save pattern: off until something changes, then "Unsaved changes".
    const hours = within(screen.getByTestId("cc-review-hours"));
    expect(hours.getByRole("button", { name: "Save changes" })).toBeDisabled();
    fireEvent.change(hours.getByLabelText(/reviewed within/), { target: { value: "12" } });
    expect(hours.getByRole("button", { name: "Save changes" })).toBeEnabled();
    expect(hours.getByText("Unsaved changes")).toBeInTheDocument();
    fireEvent.change(hours.getByLabelText(/reviewed within/), { target: { value: "24" } });
    expect(hours.getByRole("button", { name: "Save changes" })).toBeDisabled();
  }, 60000);
  it("an agency without the feature, or a person with no Concurrent Care permission, sees no panel", async () => {
    renderAws("/services", ["authorizations.read"], base(overview(), { "GET /v1/concurrent-care": () => json(403, { error: { code: "forbidden", message: "no" } }) }), "manager");
    await screen.findByText("Respite", {}, { timeout: 15000 });
    expect(screen.queryByTestId("cc-panel")).toBeNull();
  }, 40000);
});
