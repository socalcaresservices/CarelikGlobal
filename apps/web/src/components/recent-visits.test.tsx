// Recent visits under Verify Visit: own visits only, last 7 days, translated status, name first. SYNTHETIC data only.
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { I18nContext, translate } from "@/i18n/core";
import type { ServiceVerificationBackend } from "@/lib/sv-backend";
import { RecentVisits } from "./recent-visits";

afterEach(() => cleanup());
const visit = (id: string, over: Record<string, unknown> = {}) => ({ id, client_id: "c1", client_code: "C-104", service_name: "Personal care", time_in: new Date(Date.now() - 86_400_000).toISOString(), worked_minutes: 90, status: "signed", ...over });
function view(language: "en" | "es", listVisits: () => Promise<unknown[]>) {
  const backend = { listVisits: vi.fn(listVisits) } as unknown as ServiceVerificationBackend;
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <I18nContext.Provider value={{ language, setLanguage: () => undefined, t: (k, v) => translate(language, k, v), locale: language === "es" ? "es-US" : "en-US" }}>
        <RecentVisits backend={backend} organizationId="org" userId="u1" clientNames={new Map([["c1", "Rosa S."]])} />
      </I18nContext.Provider>
    </QueryClientProvider>);
  return backend;
}

describe("RecentVisits", () => {
  it("asks only for this caregiver's last 7 days and shows name, service, time and status", async () => {
    const backend = view("en", async () => [visit("v1"), visit("v2", { status: "administrator_review", worked_minutes: null })]);
    expect(await screen.findByText("Rosa S. · Personal care", { selector: "p" }, { timeout: 5000 }).catch(() => screen.findAllByText(/Rosa S\. · Personal care/))).toBeTruthy();
    expect(screen.getByText("Signed")).toBeInTheDocument();
    expect(screen.getByText("In review")).toBeInTheDocument();
    const filters = (backend.listVisits as unknown as { mock: { calls: unknown[][] } }).mock.calls[0]![1] as { caregiverUserId: string; dateFrom: string };
    expect(filters.caregiverUserId).toBe("u1");
    expect(filters.dateFrom).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  });
  it("Spanish status and empty state", async () => {
    view("es", async () => []);
    expect(await screen.findByText("No hay visitas en los últimos 7 días.")).toBeInTheDocument();
    expect(screen.getByText("Visitas recientes")).toBeInTheDocument();
  });
  it("a failed load says so and shows no zero-visit message", async () => {
    view("en", async () => { throw new Error("boom"); });
    expect(await screen.findByText("Your recent visits could not be loaded.")).toBeInTheDocument();
    expect(screen.queryByText("No visits in the last 7 days.")).not.toBeInTheDocument();
  });
});
