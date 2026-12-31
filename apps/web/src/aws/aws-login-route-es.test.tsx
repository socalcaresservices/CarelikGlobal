// The REAL route tree, signed out: the sign-in page must change language. A test that wraps the page in its own provider cannot catch a missing one. SYNTHETIC only.
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { CognitoAuthProvider, type CognitoAuthClient } from "@carelik/auth";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createAwsApiClient } from "@/lib/aws-api";
import { AwsRoutes } from "./aws-root";

beforeEach(() => localStorage.clear());
afterEach(() => cleanup());

function signedOut(path: string) {
  const signIn = vi.fn(async () => undefined);
  const auth = { subscribe: vi.fn(() => () => {}), getSession: vi.fn(async () => null), getAccessToken: vi.fn(async () => null), signIn, handleCallback: vi.fn(), startPasswordReset: vi.fn(), signOut: vi.fn() };
  const api = createAwsApiClient({ baseUrl: "https://api.example.test", getAccessToken: () => auth.getAccessToken(), fetch: vi.fn() as never });
  render(<MemoryRouter initialEntries={[path]}><QueryClientProvider client={new QueryClient()}><CognitoAuthProvider client={auth as unknown as CognitoAuthClient}><AwsRoutes api={api} publicApi={api} /></CognitoAuthProvider></QueryClientProvider></MemoryRouter>);
  return signIn;
}

describe("sign-in route language", () => {
  it("the Español switch changes the page and is handed to the hosted sign-in", async () => {
    const signIn = signedOut("/login");
    fireEvent.click(await screen.findByRole("radio", { name: "Español" }, { timeout: 15_000 }));
    expect(screen.getByRole("heading", { name: "¿Es tu primera vez?" })).toBeInTheDocument();
    const button = screen.getByRole("button", { name: "Iniciar sesión" });
    await vi.waitFor(() => expect(button).toBeEnabled());
    fireEvent.click(button);
    await vi.waitFor(() => expect(signIn).toHaveBeenLastCalledWith("/", { lang: "es" }));
  }, 30_000);
});
