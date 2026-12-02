// The caregiver's side of "Change sign-in email" (0127). SYNTHETIC data only.
import { cleanup, fireEvent, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { json, renderAws } from "./test-support";

afterEach(() => { cleanup(); sessionStorage.clear(); });
const TOKEN = "ab".repeat(32);
const seed = (token = TOKEN, expires = Date.now() + 60_000) => sessionStorage.setItem("ogevia.signinEmailChange", JSON.stringify({ token, expires }));
const CAREGIVER = ["visits.read"];

describe("verify sign-in email page", () => {
  it("shows what will change, changes nothing until Confirm, then tells the caregiver to sign in with the new address", async () => {
    seed();
    const { calls } = renderAws("/verify-signin-email", CAREGIVER, {
      [`GET /v1/me/signin-email/${TOKEN}`]: () => json(200, { valid: true, agencyName: "Synthetic Care", newEmail: "new.login@example.invalid" }),
      [`POST /v1/me/signin-email/${TOKEN}/confirm`]: () => json(200, { changed: true }),
    }, "caregiver");
    expect(await screen.findByText(/Synthetic Care is changing your sign-in email to/)).toBeInTheDocument();
    expect(screen.getByText("new.login@example.invalid")).toBeInTheDocument();
    expect(calls.some((c) => c.method === "POST")).toBe(false);
    fireEvent.click(screen.getByRole("button", { name: "Confirm new email" }));
    expect(await screen.findByRole("status")).toHaveTextContent(/sign in with new\.login@example\.invalid/);
    expect(sessionStorage.getItem("ogevia.signinEmailChange")).toBeNull();
  });
  it("a link that is not valid for this account, or has expired, says so and offers no Confirm", async () => {
    seed();
    renderAws("/verify-signin-email", CAREGIVER, { [`GET /v1/me/signin-email/${TOKEN}`]: () => json(200, { valid: false }) }, "caregiver");
    expect(await screen.findByRole("alert")).toHaveTextContent(/not valid for the account you are signed in with, or it has expired or was already used/);
    expect(screen.queryByRole("button", { name: "Confirm new email" })).not.toBeInTheDocument();
  });
  it("with no stored link (expired or already used) it asks for a new one without calling the server", async () => {
    seed(TOKEN, Date.now() - 1);
    const { calls } = renderAws("/verify-signin-email", CAREGIVER, {}, "caregiver");
    expect(await screen.findByRole("alert")).toHaveTextContent(/expired or was already used/);
    expect(calls.filter((c) => c.path.includes("signin-email"))).toHaveLength(0);
  });
  it("a refused confirmation shows the server's reason and can be retried", async () => {
    seed();
    renderAws("/verify-signin-email", CAREGIVER, {
      [`GET /v1/me/signin-email/${TOKEN}`]: () => json(200, { valid: true, agencyName: "Synthetic Care", newEmail: "taken@example.invalid" }),
      [`POST /v1/me/signin-email/${TOKEN}/confirm`]: () => json(409, { error: { code: "conflict", message: "That email already belongs to another sign-in. Use a different address." } }),
    }, "caregiver");
    fireEvent.click(await screen.findByRole("button", { name: "Confirm new email" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(/already belongs to another sign-in/);
    await waitFor(() => expect(screen.getByRole("button", { name: "Confirm new email" })).toBeEnabled());
  });
});
