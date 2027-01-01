// Unsaved changes on the caregiver profile editors (B2, B5, B7; mockups C8 and C9). SYNTHETIC data only.
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { BrowserRouter, Route, Routes, useNavigate } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";
import { json, renderAws, type Handler } from "./test-support";
import { LeaveGuard } from "./unsaved-changes-ui";
import { useUnsavedChanges } from "./unsaved-changes";

afterEach(() => cleanup());
const CG = "abababab-0000-4000-8000-000000000009";
const caregiver = { caregiverRecordId: CG, caregiverCode: "CG-NEW00001", firstName: "Synthetic", lastName: "Reed", preferredName: null, status: "active", workStatus: "approved", readinessMet: 3, readinessTotal: 5, signedIn: true, hasContact: true,
  hasSignIn: true, signInStatus: "active", activeAssignments: 1, plannedAssignments: 0, openVisits: 0, invitationEmail: "reed.signin@example.invalid", invitedAt: null, invitationLastSentAt: null, invitationSendCount: 1, firstSignedInAt: null, hireType: "direct_hire", schedulingMode: "fixed" };
const handlers = (extra: Record<string, Handler> = {}): Record<string, Handler> => ({
  "GET /v1/caregivers": () => json(200, { caregivers: [caregiver] }),
  "GET /v1/staff": () => json(200, { staff: [{ caregiverRecordId: CG, contactEmail: "reed@example.invalid" }] }),
  ...extra,
});
const PERMS = ["caregivers.manage", "visits.manage", "visits.read", "staff.read", "readiness.read"];
async function editName(extra: Record<string, Handler> = {}) {
  const r = renderAws(`/care-team/${CG}?tab=overview`, PERMS, handlers(extra), "organization_owner");
  fireEvent.click(await screen.findByRole("button", { name: "Edit profile" }));
  const first = await screen.findByLabelText(/first name/i);
  const save = screen.getByRole("button", { name: "Save changes" });
  return { ...r, first, save };
}
const type = (el: HTMLElement, value: string) => fireEvent.change(el, { target: { value } });
const dialog = () => screen.queryByRole("alertdialog", { name: "Leave without saving?" });
const unload = () => { const e = new Event("beforeunload", { cancelable: true }); window.dispatchEvent(e); return e.defaultPrevented; };

describe("Save button and status", () => {
  it("is off until something changes, then shows Unsaved changes, and goes back off when the value is restored", async () => {
    const { first, save } = await editName();
    expect(save).toBeDisabled();
    expect(screen.queryByText("Unsaved changes")).not.toBeInTheDocument();
    type(first, "Changed");
    expect(save).toBeEnabled();
    expect(screen.getByText("Unsaved changes")).toBeInTheDocument();
    type(first, "Synthetic");
    expect(save).toBeDisabled();
    expect(screen.queryByText("Unsaved changes")).not.toBeInTheDocument();
  });

  it("keeps the entries and says so when the save fails", async () => {
    const { first, save } = await editName({ [`POST /v1/caregivers/${CG}/details`]: () => json(500, { error: { code: "internal", message: "Server is busy." } }) });
    type(first, "Changed");
    fireEvent.click(save);
    expect(await screen.findByRole("alert")).toHaveTextContent("Unable to save. Your entries are still here.");
    expect(first).toHaveValue("Changed");
    expect(save).toBeEnabled();
    expect(save).toHaveTextContent("Try again");
  });
});

describe("one Save changes for every changed field", () => {
  const full = (extra: Record<string, Handler> = {}) => ({
    [`GET /v1/caregivers/${CG}/readiness`]: () => json(200, { readiness: { caregiverRecordId: CG, status: "approved", approved: true, met: 3, total: 5, waitingOn: [], hireDate: "2026-11-01", graceDays: 30, cprTbDueDate: null, enforcementActive: false, items: [] } }),
    [`POST /v1/caregivers/${CG}/details`]: () => json(200, {}),
    [`POST /v1/caregivers/${CG}/employment`]: () => json(200, {}),
    [`POST /v1/caregivers/${CG}/hire-date`]: () => json(200, {}),
    [`POST /v1/caregivers/${CG}/contact`]: () => json(200, {}),
    ...extra,
  });
  const posted = (calls: { method: string; path: string }[]) => calls.filter((c) => c.method === "POST").map((c) => c.path.split("/").pop());

  it("calls only the endpoints whose fields changed, then returns to the saved record and says Changes saved", async () => {
    const { first, save, calls } = await editName(full());
    type(first, "Changed");
    type(screen.getByLabelText("Scheduling type"), "flexible");
    fireEvent.click(save);
    expect(await screen.findByText("Changes saved")).toBeInTheDocument();
    expect(posted(calls)).toEqual(["details", "employment"]);
    expect(screen.getByRole("button", { name: "Edit profile" })).toBeInTheDocument();
  });

  it("sends the version of the record it was editing, so a newer change is not overwritten", async () => {
    let sent: unknown;
    const { first, save } = await editName(full({
      "GET /v1/caregivers": () => json(200, { caregivers: [{ ...caregiver, updatedAt: "2026-12-01T10:00:00.000Z" }] }),
      [`POST /v1/caregivers/${CG}/details`]: (req) => { sent = req.body; return json(200, {}); },
    }));
    type(first, "Changed");
    fireEvent.click(save);
    expect(await screen.findByText("Changes saved")).toBeInTheDocument();
    expect(sent).toMatchObject({ firstName: "Changed", expectedUpdatedAt: "2026-12-01T10:00:00.000Z" });
  });

  it("says which part saved and which did not, keeps the unsaved entries and retries only those", async () => {
    let refuse = true;
    const { first, save, calls } = await editName(full({ [`POST /v1/caregivers/${CG}/hire-date`]: () => (refuse ? json(403, { error: { code: "forbidden", message: "Only an administrator can change a recorded hire date." } }) : json(200, {})) }));
    await waitFor(() => expect(screen.getByLabelText("Hire date")).toHaveValue("2026-11-01"));
    type(first, "Changed");
    type(screen.getByLabelText("Hire date"), "2026-11-15");
    type(screen.getByLabelText("Reason"), "Payroll record");
    fireEvent.click(save);
    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("Name saved. Hire date not saved. Your unsaved entries are still here. Hire date: Only an administrator can change a recorded hire date.");
    expect(screen.queryByText("Changes saved")).not.toBeInTheDocument();
    expect(screen.getByLabelText("Hire date")).toHaveValue("2026-11-15");
    expect(screen.getByLabelText("Reason")).toHaveValue("Payroll record");
    refuse = false;
    calls.length = 0;
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByText("Changes saved")).toBeInTheDocument();
    expect(posted(calls)).toEqual(["hire-date"]);
  });

  it("sends nothing while a changed field is incomplete: a new hire date needs a reason", async () => {
    const { first, save, calls } = await editName(full());
    await waitFor(() => expect(screen.getByLabelText("Hire date")).toHaveValue("2026-11-01"));
    type(first, "Changed");
    type(screen.getByLabelText("Hire date"), "2026-11-15");
    fireEvent.click(save);
    expect(screen.getByRole("alert")).toHaveTextContent("Nothing was saved. Give a reason for the hire date.");
    expect(posted(calls)).toEqual([]);
  });
});

describe("leaving with unsaved changes", () => {
  it("asks on a tab change: Keep editing stays with the entry, Discard changes leaves", async () => {
    const { first } = await editName();
    type(first, "Changed");
    fireEvent.click(screen.getByRole("tab", { name: "Documents" }));
    expect(dialog()).toHaveTextContent("Your changes to this profile have not been saved.");
    fireEvent.click(screen.getByRole("button", { name: "Keep editing" }));
    expect(dialog()).not.toBeInTheDocument();
    expect(screen.getByRole("tab", { name: "Overview" })).toHaveAttribute("aria-selected", "true");
    expect(first).toHaveValue("Changed");
    fireEvent.click(screen.getByRole("tab", { name: "Documents" }));
    fireEvent.click(screen.getByRole("button", { name: "Discard changes" }));
    await waitFor(() => expect(screen.getByRole("tab", { name: "Documents" })).toHaveAttribute("aria-selected", "true"));
  });

  it("asks on a link to another page", async () => {
    const { first } = await editName();
    type(first, "Changed");
    fireEvent.click(screen.getAllByRole("link", { name: "Caregivers" })[0]!);
    expect(dialog()).toBeInTheDocument();
    expect(first).toBeInTheDocument();
  });

  it("asks before Cancel closes the form, and does not ask when nothing changed", async () => {
    const { first } = await editName();
    type(first, "Changed");
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(dialog()).toBeInTheDocument();
    fireEvent.keyDown(document, { key: "Escape" });   // Escape keeps editing
    expect(first).toHaveValue("Changed");
    type(first, "Synthetic");
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(dialog()).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Save changes" })).not.toBeInTheDocument();
  });

  it("warns on reload or close only while something is unsaved", async () => {
    const { first } = await editName();
    expect(unload()).toBe(false);
    type(first, "Changed");
    expect(unload()).toBe(true);
  });

  it("holds browser Back until Discard changes is chosen", async () => {
    function Form() { useUnsavedChanges(true); return <><LeaveGuard /><p>the form</p></>; }
    function Start() { const navigate = useNavigate(); return <button type="button" onClick={() => navigate("/edit")}>open</button>; }
    window.history.replaceState(null, "", "/");
    render(<BrowserRouter><Routes><Route path="/" element={<Start />} /><Route path="/edit" element={<Form />} /></Routes></BrowserRouter>);
    fireEvent.click(screen.getByRole("button", { name: "open" }));
    const go = vi.spyOn(window.history, "go");
    window.history.back();
    await waitFor(() => expect(dialog()).toBeInTheDocument());
    await waitFor(() => expect(window.location.pathname).toBe("/edit"));
    expect(screen.getByText("the form")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Discard changes" }));
    await waitFor(() => expect(screen.getByRole("button", { name: "open" })).toBeInTheDocument());
    expect(go.mock.calls).toEqual([[1], [-1]]);
    go.mockRestore();
  });
});
