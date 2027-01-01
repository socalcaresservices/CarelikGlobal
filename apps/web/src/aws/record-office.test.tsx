import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { AwsApiContext } from "./aws-workspace";
import { RecordOffice } from "./record-office";
import { ClientCell } from "./report-cells";
import { chipFor } from "./readiness/readiness-chip";

vi.mock("@/providers/organization-provider", () => ({ useOrganization: () => ({ activeOrganizationId: "org", hasPermission: () => true }) }));

function show(names: string[]) {
  const get = vi.fn(async (path: string) => path === "/v1/offices"
    ? { offices: names.map((name, i) => ({ officeId: String(i), name, isActive: true, clientCount: 0 })) }
    : { facets: { clientOffices: [{ clientId: "c1", clientCode: "C-1", officeId: "0", isPrimary: true }] } });
  render(<QueryClientProvider client={new QueryClient()}><AwsApiContext.Provider value={{ get } as never}>
    <RecordOffice clientId="c1" /><RecordOffice code="C-1" /></AwsApiContext.Provider></QueryClientProvider>);
  return get;
}

describe("the office on a row", () => {
  it("is named, by client id or code, when there are several offices", async () => {
    show(["North", "South"]);
    await waitFor(() => expect(screen.getAllByText("North")).toHaveLength(2));
  });
  it("is left out with one office", async () => {
    const get = show(["North"]);
    await waitFor(() => expect(get).toHaveBeenCalled());
    await new Promise((r) => setTimeout(r, 20));
    expect(screen.queryByTestId("record-office")).not.toBeInTheDocument();
    expect(get).not.toHaveBeenCalledWith("/v1/people-facets", expect.anything());
  });
  it("sits under the name in the shared client cell, so every list that uses the cell shows it", async () => {
    const get = vi.fn(async (path: string) => path === "/v1/offices"
      ? { offices: ["North", "South"].map((name, i) => ({ officeId: String(i), name, isActive: true, clientCount: 0 })) }
      : { facets: { clientOffices: [{ clientId: "c1", clientCode: "C-1", officeId: "1", isPrimary: true }] } });
    render(<QueryClientProvider client={new QueryClient()}><AwsApiContext.Provider value={{ get } as never}><ClientCell name="Ada Example" code="C-1" /></AwsApiContext.Provider></QueryClientProvider>);
    await waitFor(() => expect(screen.getByTestId("client-cell")).toHaveTextContent("South"));
    expect(screen.getByTestId("client-cell")).toHaveTextContent("Ada Example");
  });
});

describe("status words from the rules sheet (C7)", () => {
  const bg = (detail: string | null) => chipFor({ requirement: "background", state: "unmet", detail, extra: {} } as never);
  it("a background check that did not pass or is not confirmed reads Not cleared, never Not approved", () => {
    expect(bg("Not approved")).toEqual({ label: "Not cleared", tone: "bad" });
    expect(bg(null)).toEqual({ label: "Not cleared", tone: "neutral" });
    expect(bg("Requested")).toMatchObject({ label: "Requested" });
  });
  it("an expired CPR or TB reads Overdue, never Expired; other requirements keep their own word", () => {
    const of = (requirement: string) => chipFor({ requirement, state: "problem", detail: "Expired", extra: {} } as never);
    expect(of("cpr")).toEqual({ label: "Overdue", tone: "warn", mark: "!" });
    expect(of("tb")).toEqual({ label: "Overdue", tone: "warn", mark: "!" });
    expect(of("training")).toMatchObject({ label: "Expired" });
  });
});

describe("Office on a printed report (G7)", () => {
  it("uses the client's office, then the chosen office, then the one office every row shares", async () => {
    const { printOfficeIdFor } = await import("./offices-data");
    const base = { clientOffices: undefined, hasClientFilter: false, officeFilter: "", rowOffices: [] as Array<string[] | undefined> };
    expect(printOfficeIdFor({ ...base, clientOffices: ["o1", "o2"], hasClientFilter: true, officeFilter: "o2" })).toBe("o1");
    expect(printOfficeIdFor({ ...base, hasClientFilter: true, officeFilter: "o2" })).toBeUndefined();   // a client with no office: the agency's address
    expect(printOfficeIdFor({ ...base, officeFilter: "o2" })).toBe("o2");
    expect(printOfficeIdFor({ ...base, officeFilter: "none", rowOffices: [["o1"]] })).toBeUndefined();
    expect(printOfficeIdFor({ ...base, rowOffices: [["o1"], ["o1", "o2"]] })).toBe("o1");            // several clients, all of one office
    expect(printOfficeIdFor({ ...base, rowOffices: [["o1"], ["o2"]] })).toBeUndefined();              // spans offices: the agency's address
    expect(printOfficeIdFor({ ...base, rowOffices: [["o1"], undefined] })).toBeUndefined();          // a client with no office among them
    expect(printOfficeIdFor(base)).toBeUndefined();
  });
});
