// I7: a long caregiver list is drawn a page at a time; search still covers everyone. SYNTHETIC data only.
import { cleanup, fireEvent, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { json, renderAws } from "./test-support";

afterEach(() => cleanup());
const caregivers = Array.from({ length: 320 }, (_, i) => ({
  caregiverRecordId: `abababab-0000-4000-8000-${String(i).padStart(12, "0")}`, caregiverCode: `CG-${i}`, firstName: "Synthetic", lastName: `Person${String(i).padStart(3, "0")}`, preferredName: null,
  status: "active", workStatus: "approved", signedIn: true, hasSignIn: true, activeAssignments: 0, openVisits: 0,
}));

describe("caregiver list with 320 people", () => {
  it("draws 100 at a time and still finds anyone by search", async () => {
    renderAws("/care-team", ["caregivers.manage", "visits.manage", "visits.read"], { "GET /v1/caregivers": () => json(200, { caregivers }) }, "manager");
    const table = await screen.findByRole("table", { name: "Caregivers" });
    const drawn = () => within(table).getAllByTestId("row-no").length;
    expect(drawn()).toBe(100);
    fireEvent.click(screen.getByRole("button", { name: "Show more (220 left)" }));
    expect(drawn()).toBe(200);
    fireEvent.change(screen.getByLabelText("Search"), { target: { value: "Person319" } });
    expect(screen.getByText(/Person319/)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Show more/ })).not.toBeInTheDocument();
  });
});
