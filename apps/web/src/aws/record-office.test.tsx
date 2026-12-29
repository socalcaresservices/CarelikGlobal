import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { AwsApiContext } from "./aws-workspace";
import { RecordOffice } from "./record-office";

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
});
