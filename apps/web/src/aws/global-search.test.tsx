// Global search in the office header: names before codes, grouped results, direct links, permissions, and honest empty/error states. SYNTHETIC data only.
import { cleanup, fireEvent, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { rankMatch } from "./global-search-model";
import { json, renderAws } from "./test-support";

afterEach(() => cleanup());
const CL = (id: string, first: string, last: string, code: string) => ({ clientId: id, clientCode: code, caregiverDisplayCode: null, status: "active", legalFirstName: first, legalLastName: last, city: null, clientTypeId: null, clientTypeName: null, currentAuthorizationCode: 0, duplicateName: false });
const CG = (id: string, first: string, last: string, code: string) => ({ caregiverRecordId: id, caregiverCode: code, firstName: first, lastName: last, legalFirstName: first, legalLastName: last, status: "active", duplicateName: false });
const quiet = { "GET /v1/action-issues": () => json(200, { asOf: new Date().toISOString(), matching: 0, limit: 50, offset: 0, counts: { total: 0, critical: 0, urgent: 0, routine: 0, actionNeeded: 0, byQueue: {} }, issues: [] }) };

describe("rankMatch", () => {
  it("ranks a name above a code, and prefix above contains", () => {
    expect(rankMatch("Ann Lee", "CL-1", "ann")).toBe(0);
    expect(rankMatch("Lee Ann", "CL-1", "ann")).toBe(1);
    expect(rankMatch("Joanne Lee", "CL-1", "ann")).toBe(2);
    expect(rankMatch("Zed", "ann-77", "ann")).toBe(3);
    expect(rankMatch("Zed", "CL-1", "ann")).toBeNull();
  });
});
describe("header global search", () => {
  it("groups clients, caregivers and staff, links to the record, and says when nothing matches", async () => {
    renderAws("/", ["visits.read", "clients.names.read", "staff.read", "shifts.manage"], { ...quiet,
      "GET /v1/clients": () => json(200, { clients: [CL("c1", "Ann", "Alder", "CL-9"), CL("c2", "Bo", "Brook", "CL-ann")] }),
      "GET /v1/caregivers": () => json(200, { caregivers: [CG("g1", "Annie", "Gray", "CG-1")] }),
      "GET /v1/staff": () => json(200, { staff: [{ staffKey: "s1", profileId: "p1", caregiverRecordId: null, userId: "u1", displayName: "Anna Office", staffTypeName: "Scheduler", contactEmail: null, status: "active", systemRole: "scheduler", accessStatus: "active", isSelf: false }] }) });
    const input = await screen.findByLabelText("Search clients, caregivers and staff", {}, { timeout: 20000 });
    fireEvent.change(input, { target: { value: "ann" } });
    const box = await screen.findByTestId("gs-results", {}, { timeout: 20000 });
    const clients = await within(box).findAllByTestId("gs-client");
    expect(clients[0]!.textContent).toMatch(/Ann Alder/);     // the name match comes before a code-only match
    expect(clients).toHaveLength(2);
    expect(within(box).getByTestId("gs-caregiver").getAttribute("href")).toBe("/care-team/g1");
    expect(within(box).getByTestId("gs-staff").getAttribute("href")).toBe("/staff?person=u1");
    expect(within(box).getAllByRole("link", { name: "Schedule" })[0]!.getAttribute("href")).toBe("/schedule?client=c1");
    fireEvent.change(input, { target: { value: "zzzz" } });
    expect(await screen.findByTestId("gs-none")).toBeInTheDocument();
  }, 60000);
  it("says a failed list is not 'no match' and hides staff from people without staff.read", async () => {
    renderAws("/", ["visits.read", "clients.names.read"], { ...quiet, "GET /v1/clients": () => json(500, { error: "x" }), "GET /v1/caregivers": () => json(200, { caregivers: [] }) });
    const input = await screen.findByLabelText("Search clients, caregivers and staff", {}, { timeout: 20000 });
    fireEvent.change(input, { target: { value: "ann" } });
    expect(await screen.findByTestId("gs-error", {}, { timeout: 20000 })).toBeInTheDocument();
    expect(screen.queryByTestId("gs-staff")).toBeNull();
  }, 60000);
});
