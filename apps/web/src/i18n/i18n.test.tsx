// R66: the shared framework. The Spanish catalogue is complete and uses the same placeholders; a missing string falls back to English; the choice persists and changes without signing out.
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { AwsApiClient } from "@/lib/aws-api";
import { en } from "./en";
import { es } from "./es";
import { LanguageProvider, LanguageSwitch } from "./index";
import { LANGUAGE_STORAGE, initialLanguage, translate, useI18n } from "./core";

const placeholders = (s: string) => [...s.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort().join(",");
beforeEach(() => localStorage.clear());
afterEach(cleanup);

describe("catalogues", () => {
  it("Spanish has exactly the English keys, the same placeholders, and no empty text", () => {
    expect(Object.keys(es).sort()).toEqual(Object.keys(en).sort());
    for (const [k, v] of Object.entries(en)) { expect(placeholders((es as Record<string, string>)[k]!), k).toBe(placeholders(v)); expect((es as Record<string, string>)[k]!.trim().length, k).toBeGreaterThan(0); }
  });
  it("every plural has both forms in both languages", () => {
    for (const cat of [en, es] as Array<Record<string, string>>) for (const k of Object.keys(cat).filter((x) => x.endsWith(".one"))) expect(cat[k.replace(/\.one$/, ".other")], k).toBeTruthy();
  });
  it("fills placeholders, picks plurals, and falls back to English then to the key", () => {
    expect(translate("es", "area.welcome", { name: "Ana" })).toBe("Bienvenido(a), Ana");
    expect(translate("en", "alert.awaiting", { n: 1 })).toBe("1 Visit Awaiting Your Signature"); expect(translate("en", "alert.awaiting", { n: 3 })).toBe("3 Visits Awaiting Your Signature");
    expect(translate("es", "alert.awaiting", { n: 1 })).toBe("1 visita espera su firma"); expect(translate("es", "alert.awaiting", { n: 2 })).toBe("2 visitas esperan su firma");
    expect(translate("es", "nope" as never)).toBe("nope");
  });
});

function Probe() { const { t, language } = useI18n(); return <p data-testid="p" lang={language}>{t("nav.home")}</p>; }
const fakeApi = (server: string | null) => {
  const posts: unknown[] = [];
  const api = { get: vi.fn(async () => ({ language: server })), post: vi.fn(async (_p: string, body: unknown) => { posts.push(body); return body; }) } as unknown as AwsApiClient;
  return { api, posts };
};
const mount = (api?: AwsApiClient) => render(<QueryClientProvider client={new QueryClient()}><LanguageProvider api={api}><Probe /><LanguageSwitch /></LanguageProvider></QueryClientProvider>);

describe("provider", () => {
  it("answers in English without a provider and by default", () => {
    render(<Probe />); expect(screen.getByTestId("p").textContent).toBe("Home");
    expect(initialLanguage()).toBe("en");
  });
  it("switches at once without signing out, remembers the choice in this browser, and saves it for the person", async () => {
    const { api, posts } = fakeApi(null); mount(api);
    fireEvent.click(screen.getByRole("radio", { name: "Español" }));
    expect(screen.getByTestId("p").textContent).toBe("Inicio"); expect(localStorage.getItem(LANGUAGE_STORAGE)).toBe("es"); expect(document.documentElement.lang).toBe("es-US");
    await waitFor(() => expect(posts).toContainEqual({ language: "es" }));
    fireEvent.click(screen.getByRole("radio", { name: "English" })); expect(screen.getByTestId("p").textContent).toBe("Home");
  });
  it("takes the server's saved language over this browser's, so it follows the person to another device", async () => {
    localStorage.setItem(LANGUAGE_STORAGE, "en"); const { api } = fakeApi("es"); mount(api);
    await waitFor(() => expect(screen.getByTestId("p").textContent).toBe("Inicio")); expect(localStorage.getItem(LANGUAGE_STORAGE)).toBe("es");
  });
  it("a refused or failing server never blocks the change on screen", async () => {
    const api = { get: vi.fn(async () => { throw new Error("404"); }), post: vi.fn(async () => { throw new Error("404"); }) } as unknown as AwsApiClient; mount(api);
    fireEvent.click(screen.getByRole("radio", { name: "Español" })); expect(screen.getByTestId("p").textContent).toBe("Inicio");
  });
});
