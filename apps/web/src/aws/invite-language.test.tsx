// The invitation language is chosen by the sender and sent only when chosen. SYNTHETIC data.
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AwsApiContext } from "./aws-workspace";
import { SendSignInLink } from "./readiness/send-signin-link";
import { inviteLanguageBody } from "./invite-language-model";

vi.mock("@/providers/organization-provider", () => ({ useOrganization: () => ({ activeOrganizationId: "org-1" }) }));
afterEach(cleanup);

function setup() {
  const post = vi.fn(async () => ({}));
  render(<MemoryRouter><QueryClientProvider client={new QueryClient()}><AwsApiContext.Provider value={{ post, get: vi.fn() } as never}>
    <SendSignInLink caregiverRecordId="cg-1" hasContact canManage lastSentAt={null} /></AwsApiContext.Provider></QueryClientProvider></MemoryRouter>);
  return post;
}
describe("invitation language", () => {
  it("nothing is sent for 'not chosen'; Spanish is sent when the sender picks it", async () => {
    expect(inviteLanguageBody("")).toEqual({}); expect(inviteLanguageBody("es")).toEqual({ language: "es" });
    const post = setup();
    fireEvent.click(screen.getByRole("button", { name: /send/i }));
    await waitFor(() => expect(post).toHaveBeenCalledWith("/v1/caregivers/cg-1/signin-link", { organizationId: "org-1" }));
    cleanup();
    const post2 = setup();
    fireEvent.change(screen.getByLabelText("Invitation language"), { target: { value: "es" } });
    fireEvent.click(screen.getByRole("button", { name: /send/i }));
    await waitFor(() => expect(post2).toHaveBeenCalledWith("/v1/caregivers/cg-1/signin-link", { organizationId: "org-1", language: "es" }));
  });
});
