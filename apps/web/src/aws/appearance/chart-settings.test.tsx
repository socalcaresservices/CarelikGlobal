// Chart settings: one store for every chart, a preview that saves nothing, a Save button with confirmation, custom colours with contrast validation, and no silent fallbacks.
import { act, fireEvent, render, renderHook, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

let serverChart = "donut";
vi.mock("./appearance-hooks", async (importOriginal) => {
  const real = await importOriginal<typeof import("./appearance-hooks")>();
  return { ...real, useEffectiveAppearance: () => ({ chartType: serverChart }) };
});
import { Chart } from "../ui/chart";
import { allowedChartTypes, resolveChart } from "./appearance";
import { useDashboardAppearance } from "./appearance-hooks";
import { CHART_PALETTES, colorProblem, contrastOnWhite } from "./chart-palettes";
import { DashboardAppearanceControls } from "./dashboard-appearance";

const data = [{ label: "Respite", value: 10, display: "10 h" }, { label: "Personal care", value: 5, display: "5 h" }];
afterEach(() => { localStorage.clear(); serverChart = "donut"; });

describe("chart type resolution", () => {
  it("never ignores a choice silently: an unfitting type becomes bars with a reason", () => {
    expect(allowedChartTypes("series")).toEqual(["line", "bar"]);
    expect(resolveChart("line", "parts-of-whole")).toEqual({ kind: "bar", note: expect.stringMatching(/Line charts show change over time/) });
    expect(resolveChart("pie", "categories").note).toMatch(/parts of one whole/);
    expect(resolveChart("treemap", "series").note).toMatch(/treemap/i);
    expect(resolveChart("donut", "parts-of-whole")).toEqual({ kind: "donut", note: null });
  });
});

describe("palettes", () => {
  it("the new presets keep 3:1 contrast on white, and a pale custom colour is refused", () => {
    for (const k of ["professional", "teal", "indigo", "earth", "neutral", "dark"] as const) for (const c of CHART_PALETTES[k].colors) expect(contrastOnWhite(c), `${k} ${c}`).toBeGreaterThanOrEqual(3);
    expect(colorProblem("#FFFFFF")).toMatch(/Too light/);
    expect(colorProblem("zzz")).toMatch(/six-digit/);
    expect(colorProblem("#1D4ED8")).toBeNull();
  });
});

describe("one setting for every chart (the Bar defect)", () => {
  it("a saved Bar choice makes the shared Chart draw bars even when the agency default is Donut", () => {
    const { container, rerender } = render(<Chart title="Hours" data={data} shape="parts-of-whole" unit="hours" total="15" />);
    expect(container.querySelector("figure")).toHaveAttribute("data-chart-kind", "donut");   // nothing saved: the agency default applies
    const hook = renderHook(() => useDashboardAppearance());
    act(() => hook.result.current.chooseStyle("bar"));
    rerender(<Chart title="Hours" data={data} shape="parts-of-whole" unit="hours" total="15" />);
    expect(container.querySelector("figure")).toHaveAttribute("data-chart-kind", "bar");
    act(() => hook.result.current.chooseStyle("treemap"));
    rerender(<Chart title="Hours" data={data} shape="parts-of-whole" unit="hours" total="15" />);
    expect(container.querySelector("figure")).toHaveAttribute("data-chart-kind", "treemap");
  });
  it("a personal Pie is explained, not ignored, on data that are separate groups", () => {
    localStorage.setItem("ogevia.dashboard.chartStyle", "pie");
    const { container } = render(<Chart title="Hours" data={data} shape="categories" unit="hours" total="15" />);
    expect(container.querySelector("figure")).toHaveAttribute("data-chart-kind", "bar");
    expect(screen.getByTestId("chart-note")).toHaveTextContent(/parts of one whole/);
  });
});

describe("Chart settings screen", () => {
  it("previews without saving, saves with confirmation, and the choice survives a reload (new mount)", () => {
    const first = render(<DashboardAppearanceControls />);
    fireEvent.click(screen.getByRole("radio", { name: "Pie" }));
    fireEvent.click(screen.getByRole("radio", { name: "Teal and green" }));
    expect(screen.getByTestId("chart-preview").querySelector("[data-testid=pie]")).not.toBeNull();
    expect(localStorage.getItem("ogevia.dashboard.chartStyle")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Save Chart Settings" }));
    expect(screen.getByTestId("chart-save-message")).toHaveTextContent("Chart settings saved");
    first.unmount();
    render(<DashboardAppearanceControls />);
    expect((screen.getByRole("radio", { name: "Pie" }) as HTMLInputElement).checked).toBe(true);
    expect((screen.getByRole("radio", { name: "Teal and green" }) as HTMLInputElement).checked).toBe(true);
    expect(screen.getByRole("button", { name: "Save Chart Settings" })).toBeDisabled();   // nothing new to save
  });
  it("custom colors: a hex entry that is too light blocks Save and says why; a good one saves", () => {
    render(<DashboardAppearanceControls />);
    fireEvent.click(screen.getByRole("radio", { name: "Custom colors" }));
    fireEvent.change(screen.getByLabelText("Color 1 hex"), { target: { value: "#FFFFE0" } });
    expect(screen.getByTestId("custom-problem")).toHaveTextContent(/Too light/);
    expect(screen.getByRole("button", { name: "Save Chart Settings" })).toBeDisabled();
    fireEvent.change(screen.getByLabelText("Color 1 hex"), { target: { value: "#7F1D1D" } });
    fireEvent.click(screen.getByRole("button", { name: "Save Chart Settings" }));
    expect(JSON.parse(localStorage.getItem("ogevia.dashboard.customColors")!)[0]).toBe("#7F1D1D");
    expect(localStorage.getItem("ogevia.dashboard.palette")).toBe("custom");
  });
  it("Reset removes the personal choice so charts follow the agency default again", () => {
    localStorage.setItem("ogevia.dashboard.chartStyle", "bar");
    render(<DashboardAppearanceControls />);
    fireEvent.click(screen.getByRole("button", { name: "Reset to agency default" }));
    expect(localStorage.getItem("ogevia.dashboard.chartStyle")).toBeNull();
  });
});
