// Named trainings: the agency list and each caregiver's own rows. SYNTHETIC data only. The server owns every rule; these tests
// check what is shown and exactly what is sent.
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

const CG = "aaaaaaaa-1111-4111-8111-aaaaaaaaaaaa";
const ORG = "bbbbbbbb-2222-4222-8222-bbbbbbbbbbbb";
const api = { get: vi.fn(), post: vi.fn() };
let permissions = ["caregivers.manage", "readiness.read"];
vi.mock("../aws-workspace", () => ({ useAwsApi: () => api }));
vi.mock("@/providers/organization-provider", () => ({ useOrganization: () => ({ activeOrganizationId: ORG, hasPermission: (p: string) => permissions.includes(p) }) }));

import { CaregiverTrainings, TrainingList } from "./trainings";
import { trainingKey } from "./trainings-data";

const item = (key: string, label: string, over: Record<string, unknown> = {}) => ({ key, label, category: "training", required: true, state: "outstanding", detail: null, completedOn: null, expiresOn: null, note: null, expiringSoon: false, ...over });
const req = (requirementKey: string, label: string, over: Record<string, unknown> = {}) => ({ requirementKey, label, category: "training", documentRequirement: null, hireType: null, required: true, validityMonths: null, sortOrder: 20, isActive: true, ...over });
const show = (ui: React.ReactNode) => render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>{ui}</QueryClientProvider>);
afterEach(() => { cleanup(); vi.clearAllMocks(); permissions = ["caregivers.manage", "readiness.read"]; });

describe("a caregiver's trainings", () => {
  const items = [
    item("training", "Orientation", { state: "done", completedOn: "2026-11-03", expiresOn: "2027-11-03" }),
    item("training_first_aid", "First aid"),
    item("training_lifting", "Safe lifting", { required: false, state: "expired", completedOn: "2025-01-10", expiresOn: "2026-01-10" }),
    { ...item("background", "Background check"), category: "background_check" },
  ];

  it("lists each training by name with its own status and dates, and says truthfully what each one affects", async () => {
    api.get.mockResolvedValue({ onboarding: { items } });
    show(<CaregiverTrainings caregiverRecordId={CG} canManage />);
    const first = await screen.findByTestId("training-training");
    expect(first).toHaveTextContent("Orientation");
    expect(first).toHaveTextContent("Done");
    expect(first).toHaveTextContent("Completed 11/03/2026");
    expect(first).toHaveTextContent("Expires 11/03/2027");
    expect(first).toHaveTextContent("Needed for work approval");
    const aid = screen.getByTestId("training-training_first_aid");
    expect(aid).toHaveTextContent("Not recorded");
    expect(aid).toHaveTextContent("No restriction");
    expect(aid).toHaveTextContent("Needed to finish onboarding");
    expect(screen.getByTestId("training-training_lifting")).toHaveTextContent("Expired");
    expect(screen.getByTestId("training-training_lifting")).toHaveTextContent("Optional");
    expect(screen.queryByText("Background check")).not.toBeInTheDocument();   // only trainings are listed here
  });

  it("records one training with its own dates and sends nothing else", async () => {
    api.get.mockResolvedValue({ onboarding: { items } });
    api.post.mockResolvedValue({ onboarding: { items } });
    show(<CaregiverTrainings caregiverRecordId={CG} canManage />);
    fireEvent.click(await screen.findByRole("button", { name: "Record First aid" }));
    expect(api.post).not.toHaveBeenCalled();
    fireEvent.change(screen.getByLabelText("Completed on (blank = today)"), { target: { value: "2026-12-01" } });
    expect(screen.getByRole("status")).toHaveTextContent("Unsaved changes");
    fireEvent.change(screen.getByLabelText("Expires on (optional)"), { target: { value: "2027-12-01" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    expect(await screen.findByText("Changes saved.")).toBeInTheDocument();
    expect(api.post).toHaveBeenCalledTimes(1);
    expect(api.post.mock.calls[0]![0]).toBe(`/v1/caregivers/${CG}/onboarding/items`);
    expect(api.post.mock.calls[0]![1]).toEqual({ organizationId: ORG, requirementKey: "training_first_aid", action: "complete", completedOn: "2026-12-01", expiresOn: "2027-12-01" });
  });

  it("needs a reason to reopen and keeps the entry when the save fails", async () => {
    api.get.mockResolvedValue({ onboarding: { items } });
    api.post.mockRejectedValue(new Error("Try again"));
    show(<CaregiverTrainings caregiverRecordId={CG} canManage />);
    fireEvent.click(await screen.findByRole("button", { name: "Reopen Orientation" }));
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    expect(screen.getByRole("alert")).toHaveTextContent("Give a reason to reopen.");
    expect(api.post).not.toHaveBeenCalled();
    fireEvent.change(screen.getByLabelText(/Reason \(required\)/), { target: { value: "Recorded for the wrong person" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(screen.getByRole("alert")).toHaveTextContent("Try again"));
    expect(api.post.mock.calls[0]![1]).toEqual({ organizationId: ORG, requirementKey: "training", action: "reopen", reason: "Recorded for the wrong person" });
    expect(screen.getByLabelText(/Reason \(required\)/)).toHaveValue("Recorded for the wrong person");
  });

  it("shows no record buttons to someone who cannot manage caregivers", async () => {
    permissions = ["readiness.read"];
    api.get.mockResolvedValue({ onboarding: { items } });
    show(<CaregiverTrainings caregiverRecordId={CG} canManage={false} />);
    expect(await screen.findByTestId("training-training")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Record|Reopen|Renew/ })).not.toBeInTheDocument();
  });
});

describe("the agency's list of trainings", () => {
  const list = [req("training", "Required training completed"), req("training_first_aid", "First aid", { validityMonths: 24, hireType: "direct_hire" }), req("training_old", "Old course", { isActive: false }), { ...req("background", "Background check"), category: "background_check" }];

  it("makes a key the server accepts and never reuses one", () => {
    expect(trainingKey("CPR & First Aid (2027)", [])).toBe("training_cpr_first_aid_2027");
    expect(trainingKey("First aid", ["training_first_aid"])).toBe("training_first_aid_2");
    expect(trainingKey("!!!", [])).toBe("training_item");
    expect(trainingKey("A very long training name that goes on and on and on", [])).toMatch(/^[a-z][a-z0-9_]{1,40}$/);
  });

  it("adds a named training only after Save, with a reason", async () => {
    api.get.mockResolvedValue({ requirements: list });
    api.post.mockResolvedValue({ ok: true });
    show(<TrainingList />);
    fireEvent.click(await screen.findByRole("button", { name: "Manage" }));
    expect(screen.queryByText("Background check")).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Add training" }));
    const save = screen.getByRole("button", { name: "Save changes" });
    expect(save).toBeDisabled();
    fireEvent.change(screen.getByLabelText("Training name"), { target: { value: "Safe lifting" } });
    fireEvent.change(screen.getByLabelText(/Valid for/), { target: { value: "12" } });
    expect(save).toBeEnabled();
    fireEvent.click(save);
    expect(screen.getByRole("alert")).toHaveTextContent("Give the reason for the change.");
    expect(api.post).not.toHaveBeenCalled();
    fireEvent.change(screen.getByLabelText(/Reason for the change/), { target: { value: "New agency rule" } });
    fireEvent.click(save);
    expect(await screen.findByText("Changes saved.")).toBeInTheDocument();
    expect(api.post.mock.calls[0]![0]).toBe("/v1/onboarding/requirements");
    expect(api.post.mock.calls[0]![1]).toEqual({ organizationId: ORG, requirementKey: "training_safe_lifting", label: "Safe lifting", category: "training", required: true, validityMonths: 12, hireType: null, reason: "New agency rule" });
  });

  it("renames the first training but keeps it required, and keeps months and hire type on an edit", async () => {
    api.get.mockResolvedValue({ requirements: list });
    api.post.mockResolvedValue({ ok: true });
    show(<TrainingList />);
    fireEvent.click(await screen.findByRole("button", { name: "Manage" }));
    expect(screen.queryByRole("button", { name: "Stop using Required training completed" })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Edit Required training completed" }));
    expect(screen.getByRole("checkbox")).toBeDisabled();
    fireEvent.change(screen.getByLabelText("Training name"), { target: { value: "Orientation" } });
    fireEvent.change(screen.getByLabelText(/Reason for the change/), { target: { value: "Clearer name" } });
    fireEvent.click(screen.getByRole("button", { name: "Save changes" }));
    await screen.findByText("Changes saved.");
    expect(api.post.mock.calls[0]![1]).toMatchObject({ requirementKey: "training", label: "Orientation", required: true, validityMonths: null, hireType: null });
    fireEvent.click(screen.getByRole("button", { name: "Edit First aid" }));
    fireEvent.click(screen.getByRole("checkbox"));
    fireEvent.change(screen.getByLabelText(/Reason for the change/), { target: { value: "Now optional" } });
    fireEvent.click(screen.getByRole("button", { name: "Save changes" }));
    await waitFor(() => expect(api.post).toHaveBeenCalledTimes(2));
    expect(api.post.mock.calls[1]![1]).toMatchObject({ requirementKey: "training_first_aid", label: "First aid", required: false, validityMonths: 24, hireType: "direct_hire" });
  });

  it("stops using a training only with a reason, and refuses a duplicate name", async () => {
    api.get.mockResolvedValue({ requirements: list });
    api.post.mockResolvedValue({ ok: true });
    show(<TrainingList />);
    fireEvent.click(await screen.findByRole("button", { name: "Manage" }));
    fireEvent.click(screen.getByRole("button", { name: "Stop using First aid" }));
    const form = screen.getByRole("form", { name: "Stop using training" });
    expect(within(form).getByRole("button", { name: "Save changes" })).toBeDisabled();
    fireEvent.change(within(form).getByRole("textbox"), { target: { value: "No longer offered" } });
    fireEvent.click(within(form).getByRole("button", { name: "Save changes" }));
    await screen.findByText("Changes saved.");
    expect(api.post.mock.calls[0]![1]).toEqual({ organizationId: ORG, requirementKey: "training_first_aid", label: "First aid", required: true, validityMonths: 24, hireType: "direct_hire", isActive: false, reason: "No longer offered" });
    fireEvent.click(screen.getByRole("button", { name: "Add training" }));
    fireEvent.change(screen.getByLabelText("Training name"), { target: { value: "first aid" } });
    fireEvent.change(screen.getByLabelText(/Reason for the change/), { target: { value: "Again" } });
    fireEvent.click(screen.getByRole("button", { name: "Save changes" }));
    expect(screen.getByRole("alert")).toHaveTextContent("already on the list");
    expect(api.post).toHaveBeenCalledTimes(1);
  });

  it("is read-only without the permission to manage caregivers", async () => {
    permissions = ["readiness.read"];
    api.get.mockResolvedValue({ requirements: list });
    show(<TrainingList />);
    fireEvent.click(await screen.findByRole("button", { name: "View" }));
    expect(screen.getByText("First aid")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Edit|Add training|Stop using|Use .* again/ })).not.toBeInTheDocument();
  });
});
