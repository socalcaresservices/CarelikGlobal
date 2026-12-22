// C4.4: Find caregivers on the client page. A suggestion list, never an assignment. SYNTHETIC data only.
import { cleanup, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { json, renderAws } from "./test-support";

afterEach(() => cleanup());
const CID = "cccccccc-0000-4000-8000-000000000001";
const client = { clientId: CID, clientCode: "CL-1", caregiverDisplayCode: null, status: "active", legalFirstName: "Synthetic", legalLastName: "Alpha", city: null, clientTypeId: null, clientTypeName: null, currentAuthorizationCount: 1 };
const cand = (id: string, name: string, eligibility: string, extra: Record<string, unknown> = {}) => ({
  caregiverRecordId: id, caregiverCode: `CG-${id}`, name, eligibility, coverage: { covered: 1, total: 1, uncoveredDates: [] }, blockedChecks: [], warnings: [], assignedToClient: false, scheduledMinutesThatWeek: 90,
  score: { ruleVersion: "v1", ruleStatus: "provisional", complete: true, label: null, total: 80, components: [] }, ...extra,
});
function setup(permissions: string[]) {
  const bodies: unknown[] = [];
  const handlers = {
    "GET /v1/clients": () => json(200, { clients: [client] }),
    [`GET /v1/clients/${CID}/readiness`]: () => json(200, { readiness: { clientId: CID, status: "active", stage: "active", stageNote: null, canSchedule: true, ready: true, services: [] } }),
    "GET /v1/action-issues": () => json(200, { asOf: new Date().toISOString(), matching: 0, limit: 50, offset: 0, counts: { total: 0, critical: 0, urgent: 0, routine: 0, actionNeeded: 0, byQueue: {} }, issues: [] }),
    "GET /v1/client-types": () => json(200, { clientTypes: [] }),
    [`GET /v1/clients/${CID}/authorizations`]: () => json(200, { authorizations: [] }),
    "GET /v1/reports/monthly-service-summary": () => json(200, { services: [] }),
    "GET /v1/verification-settings": () => json(200, { settings: {} }),
    "GET /v1/utilisation": () => json(200, { rows: [{ serviceId: "dddddddd-0000-4000-8000-000000000001", serviceName: "Personal care", authorizationLineageId: null, authorizedMinutes: 1200, verifiedDeliveredMinutes: 300, scheduledReservedMinutes: 240, availableMinutes: 660, hasPlannedTarget: false, plannedMinutes: 0 }] }),
    "GET /v1/assignments": () => json(200, { assignments: [] }),
    [`GET /v1/clients/${CID}/documents`]: () => json(200, { documents: [] }),
    [`GET /v1/clients/${CID}/issue-history`]: () => json(200, { history: { resolved: [] } }),
    "GET /v1/services": () => json(200, { services: [{ serviceId: "dddddddd-0000-4000-8000-000000000001", code: "PC", name: "Personal care" }] }),
    "POST /v1/matching/candidates": ({ body }: { body: unknown }) => {
      bodies.push(body);
      return json(200, { matches: { ruleVersion: "v1", ruleStatus: "provisional", rankedByScore: true, note: null, candidates: [
        cand("a", "Ada Eligible", "eligible", { assignedToClient: true }),
        cand("b", "Ben Blocked", "not_eligible", { blockedChecks: [{ check: "documents", message: "CPR has expired.", occurrences: 1 }] }),
      ] } });
    },
  };
  renderAws(`/clients/${CID}`, permissions, handlers as never);
  return bodies;
}
describe("Find caregivers (client page)", () => {
  it("lists eligible caregivers and why others are not available, and assigns nobody", async () => {
    const bodies = setup(["clients.manage", "clients.names.manage", "clients.names.read", "authorizations.read", "authorizations.update", "visits.read", "documents.read", "matching.read", "shifts.manage"]);
    const box = await screen.findByTestId("caregiver-finder", {}, { timeout: 15000 });
    fireEvent.click(screen.getByRole("button", { name: /Find caregivers/ }));
    expect(await within(box).findByText("Choose the service.")).toBeTruthy();
    await waitFor(() => expect(within(box).getAllByRole("option").length).toBe(2));
    fireEvent.change(screen.getByTestId("finder-service"), { target: { value: "dddddddd-0000-4000-8000-000000000001" } });
    fireEvent.change(screen.getByTestId("finder-date"), { target: { value: "2026-12-30" } });
    fireEvent.click(screen.getByRole("button", { name: /Find caregivers/ }));
    const eligible = await screen.findAllByTestId("finder-eligible");
    expect(eligible).toHaveLength(1);
    expect(eligible[0]!.textContent).toMatch(/Ada Eligible/);
    expect(eligible[0]!.textContent).toMatch(/Already works with this client/);
    expect(eligible[0]!.textContent).toMatch(/Scheduled that week: 1 h 30 min/);
    expect(screen.getByTestId("finder-blocked").textContent).toMatch(/CPR has expired\./);
    expect(bodies).toHaveLength(1);
    expect(bodies[0]).toMatchObject({ serviceId: "dddddddd-0000-4000-8000-000000000001", clientId: CID });
    expect(screen.getByRole("link", { name: /to assign/ }).getAttribute("href")).toBe(`/schedule?client=${CID}`);
  }, 60000);
  it("is not offered without matching.read", async () => {
    setup(["clients.manage", "clients.names.manage", "clients.names.read", "authorizations.read", "authorizations.update", "visits.read", "documents.read"]);
    await screen.findAllByText(/Alpha/, {}, { timeout: 15000 });
    expect(screen.queryByTestId("caregiver-finder")).toBeNull();
  }, 40000);
  it("once a date is chosen it shows the client's authorised hours from the same utilisation read, and never calls it before", async () => {
    setup(["clients.manage", "clients.names.manage", "clients.names.read", "authorizations.read", "authorizations.update", "visits.read", "documents.read", "matching.read", "shifts.manage"]);
    const box = await screen.findByTestId("caregiver-finder", {}, { timeout: 15000 });
    expect(within(box).queryByTestId("client-calendar-hours")).toBeNull();
    fireEvent.change(screen.getByTestId("finder-date"), { target: { value: "2026-12-30" } });
    await waitFor(() => expect(within(box).getByTestId("client-calendar-hours").textContent).toMatch(/Personal care/), { timeout: 15000 });
    expect(within(box).getByTestId("client-calendar-hours").textContent).toMatch(/Authorised/);
  }, 40000);
});
