// Palette and chart style are shared: a change made in one component (the Appearance controls) reaches every other chart on the page at once, without a reload.
import { act, fireEvent, render, renderHook, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { DashboardAppearanceControls } from "./dashboard-appearance";
import { DASHBOARD_PALETTES, useDashboardAppearance } from "./appearance-hooks";

afterEach(() => localStorage.clear());

describe("dashboard chart appearance is one shared setting", () => {
  it("a palette chosen in one hook instance updates another instance immediately", () => {
    const chart = renderHook(() => useDashboardAppearance());
    const controls = renderHook(() => useDashboardAppearance());
    expect(chart.result.current.palette).toBe("care");
    act(() => controls.result.current.choosePalette("primary"));
    expect(chart.result.current.palette).toBe("primary");
    expect(chart.result.current.colors).toEqual(DASHBOARD_PALETTES.primary.colors);
  });
  it("a style chosen in one instance updates the other", () => {
    const a = renderHook(() => useDashboardAppearance());
    const b = renderHook(() => useDashboardAppearance());
    act(() => a.result.current.chooseStyle("bar"));
    expect(b.result.current.chartStyle).toBe("bar");
  });
  it("the Appearance controls change a chart rendered beside them only after Save Chart Settings", () => {
    function Swatch() { const { colors } = useDashboardAppearance(); return <i data-testid="swatch" data-first={colors[0]} />; }
    render(<><DashboardAppearanceControls /><Swatch /></>);
    expect(screen.getByTestId("swatch").dataset.first).toBe(DASHBOARD_PALETTES.care.colors[0]);
    fireEvent.click(screen.getByRole("radio", { name: "Primary colors" }));
    expect(screen.getByTestId("swatch").dataset.first).toBe(DASHBOARD_PALETTES.care.colors[0]);   // previewing saves nothing
    fireEvent.click(screen.getByRole("button", { name: "Save Chart Settings" }));
    expect(screen.getByTestId("swatch").dataset.first).toBe(DASHBOARD_PALETTES.primary.colors[0]);
    expect(screen.getByTestId("chart-save-message")).toHaveTextContent("Chart settings saved");
  });
  it("another browser tab's change arrives through the storage event", () => {
    const chart = renderHook(() => useDashboardAppearance());
    act(() => { localStorage.setItem("ogevia.dashboard.palette", "brand"); window.dispatchEvent(new StorageEvent("storage", { key: "ogevia.dashboard.palette", newValue: "brand" })); });
    expect(chart.result.current.palette).toBe("brand");
  });
});
