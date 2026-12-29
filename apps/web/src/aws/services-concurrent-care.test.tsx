// 0154 control on the Services page: shown to the administrator only when the feature is on; needs a reason; sends one idempotent request. SYNTHETIC data only.
import { cleanup, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { json, renderAws } from "./test-support";

afterEach(() => cleanup());
const SVC = "aaaaaaaa-1111-4111-8111-aaaaaaaaaaaa";
const services = { services: [{ serviceId: SVC, code: "RSP", name: "Respite", isActive: true, color: null }] };
const base = (allowed: boolean, extra: Record<string, () => Response> = {}) => ({
  "GET /v1/services": () => json(200, services), "GET /v1/verification-settings": () => json(200, { settings: {} }), "GET /v1/utilisation": () => json(200, { settings: null, rows: [] }), 
  "GET /v1/service-concurrent-care": () => json(200, { services: [{ serviceId: SVC, allowsConcurrentCare: allowed }] }), ...extra });

describe("Services: two caregivers at once", () => {
  it("shows Not allowed by default; turning it on needs a reason and posts allowed=true once", async () => {
    const { calls } = renderAws("/services", ["authorizations.read", "services.manage"], base(false, { [`POST /v1/services/${SVC}/concurrent-care`]: () => json(200, { saved: true }) }), "organization_owner");
    expect(await screen.findByText("Not allowed", {}, { timeout: 15000 })).toBeInTheDocument();   // the table column
    fireEvent.click(screen.getByRole("button", { name: "Edit Respite" }));
    const box = await screen.findByTestId("concurrent-care", {}, { timeout: 15000 });
    expect(box).toHaveTextContent("Not allowed");
    fireEvent.click(within(box).getByRole("button", { name: "Turn on" }));
    expect(within(box).getByRole("button", { name: "Turn on" })).toBeDisabled();   // off until a reason is typed
    fireEvent.change(within(box).getByLabelText("Reason"), { target: { value: "ab" } });
    expect(within(box).getByText("Unsaved changes")).toBeInTheDocument();
    fireEvent.click(within(box).getByRole("button", { name: "Turn on" }));
    expect(await within(box).findByText(/Give a reason/)).toBeInTheDocument();
    expect(calls.some((c) => c.path === `/v1/services/${SVC}/concurrent-care`)).toBe(false);
    fireEvent.change(within(box).getByLabelText("Reason"), { target: { value: "Two-person transfers" } });
    fireEvent.click(within(box).getByRole("button", { name: "Turn on" }));
    await waitFor(() => expect(calls.some((c) => c.path === `/v1/services/${SVC}/concurrent-care`)).toBe(true));
    const post = calls.find((c) => c.path === `/v1/services/${SVC}/concurrent-care`)!;
    expect(post.body).toMatchObject({ allowed: true, reason: "Two-person transfers" });
    expect(post.key).toBeTruthy();
  }, 40000);
  it("a person who cannot manage services, or an agency without the feature, sees no control", async () => {
    renderAws("/services", ["authorizations.read"], base(true), "manager");
    await screen.findByText("Respite", {}, { timeout: 15000 });
    expect(screen.queryByRole("button", { name: "Edit Respite" })).toBeNull();
    expect(screen.queryByTestId("concurrent-care")).toBeNull();
    cleanup();
    renderAws("/services", ["authorizations.read", "services.manage"], { ...base(true), "GET /v1/verification-settings": () => json(403, { error: { code: "forbidden", message: "no" } }) }, "organization_owner");
    await screen.findByText("Respite", {}, { timeout: 15000 });
    fireEvent.click(screen.getByRole("button", { name: "Edit Respite" }));
    expect(screen.queryByTestId("concurrent-care")).toBeNull();
  }, 40000);
});

describe("Services: colors, offices, approved counts and the waiting message (screen S5)", () => {
  const SVC2 = "aaaaaaaa-2222-4222-8222-aaaaaaaaaaaa";
  const two = { services: [{ serviceId: SVC, code: "RSP", name: "Respite", isActive: true }, { serviceId: SVC2, code: "PCS", name: "Personal assistance", isActive: true }] };
  const item = (i: string) => ({ item: i, approval_id: null, shift_id: null, client_id: "c1", service_id: SVC, due_at: null, overdue: false, detail: "x" });
  const handlers = {
    ...base(true),
    "GET /v1/services": () => json(200, two),
    "GET /v1/office-profile": () => json(200, { profile: { defaultTravelRadiusMiles: 40, mainOfficeId: null, services: [{ serviceId: SVC, colorIndex: 0, officeIds: ["o1"] }, { serviceId: SVC2, colorIndex: 1, officeIds: [] }] } }),
    "GET /v1/offices": () => json(200, { offices: [{ officeId: "o1", name: "North", isActive: true, clientCount: 0 }, { officeId: "o2", name: "South", isActive: true, clientCount: 0 }] }),
    "GET /v1/caregivers": () => json(200, { caregivers: [{ caregiverRecordId: "a", status: "active" }, { caregiverRecordId: "b", status: "inactive" }] }),
    "GET /v1/caregiver-services": () => json(200, { approvals: [{ serviceId: SVC, caregiverRecordId: "a", state: "approved" }, { serviceId: SVC, caregiverRecordId: "b", state: "approved" }] }),
    "GET /v1/concurrent-care": () => json(200, { overview: { permissions: { approve: true, reasons: false, configure: false, billing: false, record_urgent: false }, review_hours: 24, reasons: null, services: null, approvals: [], clients: null, attention: [item("approval_needed"), item("approval_ending"), item("approval_expired")] } }),
    [`POST /v1/services/${SVC}/offices`]: () => json(200, { status: "set" }),
  };

  it("gives each service its own color beside its name, says where it is offered and counts only caregivers who can still work", async () => {
    const { calls } = renderAws("/services", ["authorizations.read", "services.manage", "visits.read", "caregiver_services.read"], handlers, "organization_owner");
    const table = await screen.findByRole("table", { name: "Services" }, { timeout: 15000 });
    const row = (name: string) => within(table).getByRole("rowheader", { name: new RegExp(name) }).closest("tr")!;
    await waitFor(() => expect(within(row("Respite")).getAllByRole("cell").slice(0, 2).map((c) => c.textContent)).toEqual(["North", "1"]));
    expect(within(row("Personal assistance")).getAllByRole("cell")[0]).toHaveTextContent("All offices");
    const colors = within(table).getAllByTestId("service-swatch").map((s) => s.getAttribute("data-color"));
    expect(new Set(colors).size).toBe(2);
    fireEvent.click(screen.getByRole("button", { name: "Edit Respite" }));
    const form = screen.getByRole("form", { name: "Offices offering Respite" });
    expect(within(form).getByRole("button", { name: "Save offices" })).toBeDisabled();
    fireEvent.click(within(form).getByLabelText("South"));
    fireEvent.click(within(form).getByRole("button", { name: "Save offices" }));
    await waitFor(() => expect(calls.find((c) => c.path === `/v1/services/${SVC}/offices`)?.body).toMatchObject({ officeIds: ["o1", "o2"] }));
  }, 40000);
  it("counts only undecided overlaps as waiting; an approval ending or ended is for review", async () => {
    renderAws("/services", ["authorizations.read", "services.manage"], handlers, "organization_owner");
    expect(await screen.findByText(/^1 waiting for approval\./, {}, { timeout: 15000 })).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Two caregivers at once" })).toBeInTheDocument();
  }, 40000);
});
