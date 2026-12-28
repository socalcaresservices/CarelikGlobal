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
    fireEvent.click(within(box).getByRole("button", { name: "Turn on" }));
    expect(await within(box).findByText(/Give a reason/)).toBeInTheDocument();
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
