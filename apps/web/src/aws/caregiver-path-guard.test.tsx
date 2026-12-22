// A caregiver who opens an office page (old bookmark, shared link) lands on Verify Visit; office roles are not affected. SYNTHETIC data only.
import { cleanup, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { renderAws } from "./test-support";

afterEach(() => { cleanup(); vi.unstubAllGlobals(); });
const CG = ["availability.manage_own", "documents.manage_own", "visits.verify_own"];
const current = (nav: HTMLElement) => within(nav).queryAllByRole("link").filter((a) => a.getAttribute("aria-current") === "page").map((a) => a.textContent);

describe("caregiver path guard", () => {
  it("a caregiver opening an office page is sent to Verify Visit", async () => {
    renderAws("/care-team", CG, {}, "caregiver");
    const nav = await screen.findByRole("navigation", { name: "Main" }, { timeout: 15000 });
    await waitFor(() => expect(current(nav)).toEqual(["Verify Visit"]));
  }, 30000);
  it("a caregiver page is left alone", async () => {
    renderAws("/availability", CG, {}, "caregiver");
    const nav = await screen.findByRole("navigation", { name: "Main" }, { timeout: 15000 });
    await waitFor(() => expect(current(nav)).toEqual(["Availability"]));
  }, 30000);
  it("a manager is not redirected from an office page", async () => {
    renderAws("/clients", ["clients.names.read", "clients.read"], {}, "manager");
    const nav = await screen.findByRole("navigation", { name: "Main" }, { timeout: 15000 });
    await waitFor(() => expect(current(nav)).toEqual(["Clients"]));
  }, 30000);
});
