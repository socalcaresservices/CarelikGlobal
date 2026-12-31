// The sign-in page before anyone is signed in: English by default, Spanish when the browser or the visitor chooses it. SYNTHETIC only.
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { LanguageProvider, LanguageSwitch } from "@/i18n";

const auth = vi.hoisted(() => ({ user: null as unknown, loading: false, signIn: vi.fn(async () => { throw new TypeError("Failed to fetch"); }), sessionExpired: true, error: null }));
vi.mock("@carelik/auth", () => ({ useAuth: () => auth }));
import { AwsLoginPage } from "./aws-auth-pages";

beforeEach(() => localStorage.clear());
afterEach(() => cleanup());
const page = () => render(<QueryClientProvider client={new QueryClient()}><LanguageProvider><MemoryRouter><AwsLoginPage /></MemoryRouter></LanguageProvider></QueryClientProvider>);

describe("sign-in page language", () => {
  it("the language chosen on this page is handed to the hosted sign-in (sign-in, MFA and reset pages), and English is passed as en", async () => {
    auth.signIn.mockClear();
    page();
    fireEvent.click(screen.getByRole("button", { name: "Sign in" }));
    await screen.findByText(/reach the server|connect/i).catch(() => undefined);
    expect(auth.signIn).toHaveBeenLastCalledWith("/", { lang: "en" });
    cleanup(); auth.signIn.mockClear();
    page();
    fireEvent.click(screen.getByRole("radio", { name: "Español" }));
    fireEvent.click(screen.getByRole("button", { name: "Iniciar sesión" }));
    await screen.findByText(/No pudimos comunicarnos/);
    expect(auth.signIn).toHaveBeenLastCalledWith("/", { lang: "es" });
  });
  it("English is unchanged", () => {
    page();
    expect(screen.getByRole("button", { name: "Sign in" })).toBeInTheDocument();
    expect(screen.getByText("Your session expired. Sign in again.")).toBeInTheDocument();
  });
  it("tells a person who never finished first sign-in to use the invitation, in both languages", () => {
    page();
    expect(screen.getByRole("heading", { name: "First time signing in?" })).toBeInTheDocument();
    expect(screen.getByText('Use the temporary password we emailed you, not "Forgot password." No email? Contact your office.')).toBeInTheDocument();
    fireEvent.click(screen.getByRole("radio", { name: "Español" }));
    expect(screen.getByRole("heading", { name: "¿Es tu primera vez?" })).toBeInTheDocument();
    expect(screen.getByText('Usa la contraseña temporal que te enviamos por correo, no "¿Olvidó su contraseña?". ¿No tienes el correo? Llama a tu oficina.')).toBeInTheDocument();
  });
  it("names the page with the logo", () => {
    page();
    expect(screen.getByRole("heading", { level: 1, name: "Ogevia" })).toBeInTheDocument();
    expect(screen.getByRole("img", { name: "Ogevia" })).toHaveAttribute("src", "/ogevia-logo.png");
  });
  it("only this page asks for the quiet language switch; the others keep the original", () => {
    render(<QueryClientProvider client={new QueryClient()}><LanguageProvider><LanguageSwitch /></LanguageProvider></QueryClientProvider>);
    expect(screen.getByRole("radiogroup").className).toContain("border-slate-300");
    expect(screen.getByRole("radio", { name: "English" }).className).toContain("bg-violet-800");
  });
  it("the visitor can choose Spanish; the page, the expired notice and a connection failure are Spanish", async () => {
    page();
    fireEvent.click(screen.getByRole("radio", { name: "Español" }));
    expect(screen.getByText("Tu sesión venció. Inicia sesión de nuevo.")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Iniciar sesión" }));
    expect(await screen.findByText(/No pudimos comunicarnos con el servidor/)).toBeInTheDocument();
    expect(screen.queryByText(/Failed to fetch/)).not.toBeInTheDocument();
  });
});
