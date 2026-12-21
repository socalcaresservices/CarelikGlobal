// Clients → Client Calendar: each client row links to the schedule already filtered to that client, for people who can open the schedule. SYNTHETIC data only.
import { cleanup, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { json, renderAws } from "./test-support";

afterEach(() => cleanup());
const c = (clientId: string, name: string) => ({ clientId, clientCode: `CL-${clientId}`, caregiverDisplayCode: null, status: "active", legalFirstName: "Synthetic", legalLastName: name, city: null, clientTypeId: null, clientTypeName: null, currentAuthorizations: 1, openVisits: 0 });
const handlers = { "GET /v1/clients": () => json(200, { clients: [c("c1", "Alpha"), c("c2", "Bravo")] }), "GET /v1/client-types": () => json(200, { clientTypes: [] }) };

describe("client calendar entry from the Clients list", () => {
  it("a scheduler sees a Calendar link per client that opens the schedule for that client", async () => {
    renderAws("/clients", ["clients.manage", "clients.names.manage", "clients.names.read", "visits.read", "shifts.manage"], handlers, "scheduler");
    const links = await screen.findAllByTestId("client-calendar-link", {}, { timeout: 15000 });
    expect(links.length).toBeGreaterThanOrEqual(2);
    expect(links.map((a) => a.getAttribute("href"))).toEqual(expect.arrayContaining(["/schedule?client=c1", "/schedule?client=c2"]));
  }, 30000);
  it("a person who cannot open the schedule sees no Calendar link", async () => {
    renderAws("/clients", ["clients.manage", "clients.names.manage", "clients.names.read", "visits.read"], handlers, "manager");
    await screen.findAllByText(/Alpha/, {}, { timeout: 15000 });
    expect(screen.queryAllByTestId("client-calendar-link")).toHaveLength(0);
  }, 30000);
});
