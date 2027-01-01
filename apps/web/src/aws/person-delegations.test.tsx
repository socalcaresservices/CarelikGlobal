import { render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { describe, expect, it, vi } from "vitest";
import { PersonDelegations } from "./person-delegations";

const state = { can: true, enabledSeen: [] as boolean[] };
vi.mock("@/providers/organization-provider", () => ({ useOrganization: () => ({ hasPermission: (p: string) => state.can && p === "overrides.manage" }) }));
vi.mock("./operational-overrides-data", () => ({
  useOperationalOverrides: (enabled: boolean) => { state.enabledSeen.push(enabled); return { data: enabled ? { delegations: [{ family: "background_check", role: "manager" }] } : undefined }; },
}));
const show = (role: string | null) => render(<MemoryRouter><PersonDelegations systemRole={role} /></MemoryRouter>);

describe("document permissions in the person panel (F4)", () => {
  it("a Manager shows both document permissions, read only, as the role has them", () => {
    show("manager");
    const box = screen.getByTestId("person-delegations");
    expect(box).toHaveTextContent("Approve background checksAllowed");
    expect(box).toHaveTextContent("Extend CPR/TB datesNot allowed");
    expect(box.querySelector("input, select, button")).toBeNull();
    expect(box).not.toHaveTextContent(/schedul/i);
  });
  it("an Administrator shows only background checks; other roles and viewers without the permission see nothing", () => {
    const admin = show("organization_admin");
    expect(screen.getByTestId("person-delegations")).toHaveTextContent("Approve background checksNot allowed");
    expect(screen.getByTestId("person-delegations")).not.toHaveTextContent("Extend CPR/TB");
    admin.unmount();
    for (const role of ["scheduler", "caregiver", "organization_owner", null]) { const r = show(role); expect(screen.queryByTestId("person-delegations")).toBeNull(); r.unmount(); }
    state.can = false; state.enabledSeen = [];
    show("manager");
    expect(screen.queryByTestId("person-delegations")).toBeNull();
    expect(state.enabledSeen.every((e) => e === false)).toBe(true);   // no read is made for someone who may not see it
  });
});
