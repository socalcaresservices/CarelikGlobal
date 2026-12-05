// Visit kinds (one-time, recurring, on-demand, make-up) and the Hybrid client, derived from fields the server already returns. SYNTHETIC data only.
import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { hybridClientIds, visitKind } from "./visit-kind";
import { VisitKindChips } from "./visit-kind-chips";

const s = (clientId: string, extra: Partial<{ seriesId: string | null; fromCareRequest: boolean; makeupForShiftId: string | null }> = {}) => ({ clientId, fromCareRequest: false, ...extra });

describe("visit kinds", () => {
  it("a make-up wins over everything, a care request is on-demand, a series is recurring, the rest is one-time", () => {
    expect(visitKind(s("a"))).toBe("one_time");
    expect(visitKind(s("a", { seriesId: "x" }))).toBe("recurring");
    expect(visitKind(s("a", { fromCareRequest: true }))).toBe("on_demand");
    expect(visitKind(s("a", { seriesId: "x", makeupForShiftId: "m" }))).toBe("makeup");
  });
  it("a client is Hybrid only when a recurring visit sits beside another kind", () => {
    const list = [s("a", { seriesId: "x" }), s("a"), s("b", { seriesId: "x" }), s("b", { seriesId: "x" }), s("c"), s("c", { fromCareRequest: true }), s("d", { seriesId: "x" }), s("d", { fromCareRequest: true })];
    expect([...hybridClientIds(list)].sort()).toEqual(["a", "d"]);
  });
  it("shows the kind, and Hybrid beside it only when asked", () => {
    const { rerender } = render(<VisitKindChips shift={s("a", { seriesId: "x" })} hybrid={false} />);
    expect(screen.getByTestId("visit-kind")).toHaveTextContent("Recurring");
    expect(screen.queryByTestId("visit-hybrid")).toBeNull();
    rerender(<VisitKindChips shift={s("a", { fromCareRequest: true })} hybrid />);
    expect(screen.getByTestId("visit-kind")).toHaveTextContent("On-demand");
    expect(screen.getByTestId("visit-hybrid")).toHaveTextContent("Hybrid");
  });
});
