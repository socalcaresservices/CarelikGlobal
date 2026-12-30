import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import type { VisitHours } from "@/lib/sv-backend";
import { EndByReminder, VisitHoursPanel } from "./visit-hours";
import { hoursNumber } from "./visit-hours-data";

vi.mock("@/i18n/core", () => ({ useI18n: () => ({ t: (k: string, v?: Record<string, string>) => `${k}${v ? ` ${Object.values(v).join(" ")}` : ""}` }) }));

const hours: VisitHours = { phase: "before", month: "2026-12", serviceName: "Respite", serviceCode: "862", authorizedMinutes: 1800, usedMinutes: 690, availableMinutes: 1110, canStart: true, endBy: null, remind: false };

describe("the caregiver's hours", () => {
  it("shows authorized, used and available for the service and month, and no limit words", () => {
    render(<VisitHoursPanel hours={hours} />);
    const panel = screen.getByTestId("visit-hours");
    for (const text of ["30", "11.5", "18.5", "Respite · 862", "December 2026"]) expect(panel).toHaveTextContent(text);
    expect(panel.textContent).not.toMatch(/daily|weekly|limit|overtime/i);
  });
  it("formats part hours, and never shows a negative number", () => {
    expect(hoursNumber(1430)).toBe("23.83");
    expect(hoursNumber(-30)).toBe("0");
  });
  it("reminds with a time only, and only when close", () => {
    const { rerender } = render(<EndByReminder hours={hours} />);
    expect(screen.queryByTestId("visit-end-by")).toBeNull();
    rerender(<EndByReminder hours={{ ...hours, remind: true, endBy: "2026-12-30T23:40:00Z" }} />);
    expect(screen.getByTestId("visit-end-by")).toHaveTextContent("cg.visit.hours.endBy");
  });
});
