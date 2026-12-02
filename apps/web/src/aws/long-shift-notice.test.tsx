// The long-shift rule shared by Add shift, Change time and repeating shifts. SYNTHETIC data only.
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { LongShiftNotice } from "./long-shift-notice";
import { isLongShift, shiftLengthMinutes } from "./shift-length";

afterEach(() => cleanup());

describe("shiftLengthMinutes", () => {
  it("an end at or before the start is the next day, the rule the server applies", () => {
    expect(shiftLengthMinutes("09:00", "11:00")).toBe(120);
    expect(shiftLengthMinutes("22:00", "01:00")).toBe(180);
    expect(shiftLengthMinutes("04:50", "03:00")).toBe(22 * 60 + 10);
    expect(shiftLengthMinutes("09:00", "09:00")).toBe(1440);
    expect(shiftLengthMinutes("", "11:00")).toBeNull();
  });
  it("only a shift longer than 12 hours is long (12 hours exactly is not)", () => {
    expect(isLongShift("08:00", "20:00")).toBe(false);
    expect(isLongShift("08:00", "20:01")).toBe(true);
    expect(isLongShift("", "")).toBe(false);
  });
});

describe("LongShiftNotice", () => {
  it("shows nothing for a normal shift", () => {
    render(<LongShiftNotice startTime="09:00" endTime="11:00" confirmed={false} onChange={() => {}} />);
    expect(screen.queryByTestId("long-shift")).toBeNull();
  });
  it("names the length, says it ends the next day, and reports the tick", () => {
    const onChange = vi.fn();
    render(<LongShiftNotice startTime="04:50" endTime="03:00" confirmed={false} onChange={onChange} />);
    expect(screen.getByTestId("long-shift")).toHaveTextContent("22 hr 10 min long and ends the next day");
    fireEvent.click(screen.getByRole("checkbox"));
    expect(onChange).toHaveBeenCalledWith(true);
  });
  it("a long shift within one day does not say it ends the next day", () => {
    render(<LongShiftNotice startTime="06:00" endTime="22:00" confirmed onChange={() => {}} />);
    expect(screen.getByTestId("long-shift")).toHaveTextContent("16 hr long");
    expect(screen.getByTestId("long-shift")).not.toHaveTextContent("next day");
    expect(screen.getByRole("checkbox")).toBeChecked();
  });
});
