// The Caregiver holds page (compliance holds and the Owner exceptions of 0123) has its own menu entry under Caregivers for people who may read compliance, so it opens even when
// the action queue and the holds list are empty. SYNTHETIC data only.
import { cleanup, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { json, renderAws, type Handler } from "./test-support";

afterEach(() => cleanup());
const EMPTY_HOLDS = { holds: [], totals: { holds: 0, affectedShifts: 0, affectedAssignments: 0, inProgressVisits: 0 }, shiftsAtRisk: [] };
const handlers = (overrides = true): Record<string, Handler> => ({
  "GET /v1/compliance/holds": () => json(200, EMPTY_HOLDS),
  ...(overrides ? { "GET /v1/readiness-overrides": () => json(200, { overrides: [] }) } : {}),
});
const STAFF = ["visits.read", "visits.manage", "caregivers.manage", "readiness.read", "staff.read", "documents.read"];

describe("Caregiver holds menu entry", () => {
  it("is a tab of Caregivers for a user who may read compliance and opens the page with Owner exceptions, with no holds and an empty queue", async () => {
    renderAws("/", STAFF, handlers(), "organization_owner");
    const nav = await screen.findByRole("navigation", {}, { timeout: 15000 });
    fireEvent.click(within(nav).getByRole("link", { name: /^Caregivers/ }));
    const link = await within(await screen.findByRole("navigation", { name: "Caregivers pages" }, { timeout: 15000 })).findByRole("link", { name: "Caregiver holds" });
    expect(link).toHaveAttribute("href", "/compliance");
    fireEvent.click(link);
    expect(await screen.findByText("No caregiver is on a compliance hold.", undefined, { timeout: 15000 })).toBeInTheDocument();
    expect(await screen.findByTestId("overrides-report")).toHaveTextContent("Owner exceptions");
    expect(screen.getByTestId("overrides-report")).toHaveTextContent("None.");
  });

  it("is not listed for a user who may not read compliance", async () => {
    renderAws("/", ["visits.read", "visits.manage"], handlers(), "scheduler");
    const nav = await screen.findByRole("navigation", {}, { timeout: 15000 });
    const line = within(nav).getByRole("link", { name: /^Caregivers/ });
    fireEvent.click(line);
    await waitFor(() => expect(line).toHaveAttribute("aria-current", "page"));
    expect(screen.queryByRole("link", { name: "Caregiver holds" })).not.toBeInTheDocument();   // not a line and not a tab
  });
});
