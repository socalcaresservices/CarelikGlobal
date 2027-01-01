// Care Team -> caregiver profile -> Contact and sign-in (release switch caregiverSignIn, 0127). A stateful fake server stands in for the API so a save is followed by a real reload. SYNTHETIC data only.
import { cleanup, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { json, renderAws, type Handler } from "./test-support";

afterEach(() => { cleanup(); sessionStorage.clear(); });
const CG = "abababab-0000-4000-8000-000000000009";
type S = { contactEmail: string | null; signinEmail: string | null; signinState: "none" | "pending" | "active" | "removed"; pendingChangeEmail: string | null; pendingChangeExpiresAt: string | null };
const alertDestination = (s: S) => (s.contactEmail ? "contact" : s.signinEmail && s.signinState !== "none" ? "signin" : "none");
const caregiver = (s: S) => ({ caregiverRecordId: CG, caregiverCode: "CG-NEW00001", firstName: "Synthetic", lastName: "Reed", preferredName: null, status: recordStatus, workStatus: "approved", readinessMet: 3, readinessTotal: 5, signedIn: s.signinState === "active",
  hasSignIn: s.signinState !== "none", signInStatus: "active", activeAssignments: 1, plannedAssignments: 0, openVisits: 0, invitationEmail: s.signinEmail, invitedAt: "2026-11-02T00:00:00Z", invitationLastSentAt: null, invitationSendCount: 1, firstSignedInAt: s.signinState === "active" ? "2026-11-03T00:00:00Z" : null, hireType: "direct", schedulingMode: "fixed" });
const MANAGER = ["caregivers.manage", "visits.manage", "visits.read", "readiness.read", "readiness.manage"];   // NO staff.read: the roster would be unreadable
let s: S;
let recordStatus = "active";
beforeEach(() => { recordStatus = "active"; s = { contactEmail: "reed.contact@example.invalid", signinEmail: "reed.signin@example.invalid", signinState: "active", pendingChangeEmail: null, pendingChangeExpiresAt: null }; });
const server = (extra: Record<string, Handler> = {}): Record<string, Handler> => ({
  "GET /v1/caregivers": () => json(200, { caregivers: [caregiver(s)] }),
  [`GET /v1/caregivers/${CG}/readiness`]: () => json(200, { readiness: { caregiverRecordId: CG, status: "approved", approved: true, met: 3, total: 5, waitingOn: [], hireDate: null, graceDays: 30, cprTbDueDate: null, enforcementActive: false, items: [] } }),
  [`GET /v1/caregivers/${CG}/signin-summary`]: () => json(200, { summary: { ...s, firstSignedInAt: null, alertDestination: alertDestination(s) } }),
  [`POST /v1/caregivers/${CG}/contact`]: ({ body }) => { s.contactEmail = String(body?.email).toLowerCase(); return json(200, { result: { hasEmail: true } }); },
  [`POST /v1/caregivers/${CG}/contact/clear`]: () => { s.contactEmail = null; return json(200, { result: { cleared: true } }); },
  [`POST /v1/caregivers/${CG}/invitation/change`]: ({ body }) => { s.signinEmail = String(body?.email); s.signinState = "pending"; return json(200, { invitation: {}, oldInvitationWithdrawn: true }); },
  [`POST /v1/caregivers/${CG}/invitation/resend`]: () => json(200, { invitation: { sendCount: 2 } }),
  [`POST /v1/caregivers/${CG}/invitation/cancel`]: () => { s.signinEmail = null; s.signinState = "none"; return json(200, { cancelled: true, invitationWithdrawn: true }); },
  [`POST /v1/caregivers/${CG}/signin-email/request`]: ({ body }) => { s.pendingChangeEmail = String(body?.email); s.pendingChangeExpiresAt = "2026-12-01T00:00:00Z"; return json(201, { verification: { sent: true } }); },
  [`POST /v1/caregivers/${CG}/signin-email/cancel`]: () => { s.pendingChangeEmail = null; return json(200, { result: { cancelled: true } }); },
  [`POST /v1/caregivers/${CG}/app-access/remove`]: () => { s.signinState = "removed"; return json(200, { appAccess: { removed: true, signInSwitchedOff: true } }); },
  ...extra,
});
const open = async (handlers = server(), perms = MANAGER) => { const r = renderAws(`/care-team/${CG}?tab=overview`, perms, handlers, "manager"); await screen.findByTestId("row-contact-email"); return r; };
const rowOf = (id: string) => screen.getByTestId(id);

describe("Contact email", () => {
  it("a Manager without staff.read sees the saved contact, changes it, and still sees the new value after a reload", async () => {
    const { calls } = await open();
    await waitFor(() => expect(rowOf("row-contact-email")).toHaveTextContent("reed.contact@example.invalid"));
    expect(rowOf("row-contact-email")).not.toHaveTextContent(/cannot view/);
    fireEvent.click(screen.getByRole("button", { name: "Edit profile" }));
    fireEvent.change(await screen.findByLabelText("Contact email"), { target: { value: "New.Contact@example.invalid" } });
    fireEvent.click(screen.getByRole("button", { name: "Save changes" }));
    expect(await screen.findByText("Changes saved")).toBeInTheDocument();
    await waitFor(() => expect(rowOf("row-contact-email")).toHaveTextContent("new.contact@example.invalid"));
    expect(calls.some((c) => c.method === "POST" && c.path.endsWith("/contact") && c.body?.email === "New.Contact@example.invalid")).toBe(true);
    cleanup();
    await open();   // a fresh page load against the same server state
    await waitFor(() => expect(rowOf("row-contact-email")).toHaveTextContent("new.contact@example.invalid"));
  });

  it("explains where alerts go, and what happens when the contact is cleared (falls back to the sign-in, then to nothing)", async () => {
    await open();
    fireEvent.click(screen.getByRole("button", { name: "Edit profile" }));
    expect(await screen.findByTestId("alert-destination")).toHaveTextContent("Shift alerts and cancellations are emailed to reed.contact@example.invalid.");
    fireEvent.click(screen.getByRole("button", { name: "Clear contact email" }));
    expect(screen.getByRole("group", { name: "Confirm clearing the contact email" })).toHaveTextContent("Alerts will then go to the sign-in address (reed.signin@example.invalid)");
    fireEvent.click(screen.getByRole("button", { name: "Yes, clear it" }));
    expect(await screen.findByRole("status")).toHaveTextContent("Contact email cleared.");
    await waitFor(() => expect(screen.getByLabelText("Contact email")).toHaveValue(""));
    expect(screen.getByTestId("alert-destination")).toHaveTextContent("No contact email is saved, so shift alerts and cancellations are emailed to the sign-in address (reed.signin@example.invalid).");
    // add again
    fireEvent.change(screen.getByLabelText("Contact email"), { target: { value: "back@example.invalid" } });
    fireEvent.click(screen.getByRole("button", { name: "Save changes" }));
    await waitFor(() => expect(rowOf("row-contact-email")).toHaveTextContent("back@example.invalid"));
  });

  it("0134: tells staff when the saved contact address bounced, and says nothing when it did not", async () => {
    await open(server({ [`GET /v1/caregivers/${CG}/signin-summary`]: () => json(200, { summary: { ...s, firstSignedInAt: null, alertDestination: alertDestination(s) }, emailStatus: { contactEmail: { suppressed: true, reason: "hard_bounce" }, signinEmail: { suppressed: false, reason: null } } }) }));
    fireEvent.click(screen.getByRole("button", { name: "Edit profile" }));
    expect(await screen.findByTestId("contact-email-bounced")).toHaveTextContent(/bounced, so Ogevia has stopped emailing it/);
  });
  it("0134: no bounced notice when the server reports none", async () => {
    await open();
    fireEvent.click(screen.getByRole("button", { name: "Edit profile" }));
    await screen.findByTestId("alert-destination");
    expect(screen.queryByTestId("contact-email-bounced")).toBeNull();
  });

  it("with no contact and no sign-in it says plainly that email alerts cannot be sent", async () => {
    s = { contactEmail: null, signinEmail: null, signinState: "none", pendingChangeEmail: null, pendingChangeExpiresAt: null };
    await open();
    fireEvent.click(screen.getByRole("button", { name: "Edit profile" }));
    expect(await screen.findByTestId("alert-destination")).toHaveTextContent(/Ogevia cannot email shift alerts/);
    expect(screen.queryByRole("button", { name: "Clear contact email" })).not.toBeInTheDocument();
  });

  it("a refused address shows the server's reason and keeps the saved value", async () => {
    await open(server({ [`POST /v1/caregivers/${CG}/contact`]: () => json(409, { error: { code: "conflict", message: "That email is already used by someone else in this agency." } }) }));
    fireEvent.click(screen.getByRole("button", { name: "Edit profile" }));
    fireEvent.change(await screen.findByLabelText("Contact email"), { target: { value: "taken@example.invalid" } });
    fireEvent.click(screen.getByRole("button", { name: "Save changes" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(/already used by someone else/);
    expect(screen.getByLabelText("Contact email")).toHaveValue("taken@example.invalid");
  });
});

describe("Pending sign-in", () => {
  beforeEach(() => { s.signinState = "pending"; });
  const manage = async (handlers = server()) => { const r = await open(handlers); fireEvent.click(await within(rowOf("row-app-signin")).findByRole("button", { name: "Manage sign-in" })); await screen.findByTestId("signin-manager"); return r; };
  it("changes the invitation email for the same caregiver, and the profile shows the new address", async () => {
    const { calls } = await manage();
    expect(screen.getByTestId("signin-manager")).toHaveTextContent("Invited at reed.signin@example.invalid. They have not signed in yet.");
    expect(screen.getByRole("button", { name: "Change invitation email" })).toBeDisabled();   // off until an address is typed
    fireEvent.change(screen.getByLabelText(/New invitation email/), { target: { value: "right.address@example.invalid" } });
    expect(within(screen.getByTestId("signin-manager")).getByText("Unsaved changes")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Change invitation email" }));
    expect(await screen.findByRole("status")).toHaveTextContent("New invitation sent. The old invitation no longer works.");
    await waitFor(() => expect(rowOf("row-app-signin")).toHaveTextContent("right.address@example.invalid"));
    expect(calls.find((c) => c.path.endsWith("/invitation/change"))?.body).toMatchObject({ email: "right.address@example.invalid" });
  });
  it("will not submit the same address or an invalid one", async () => {
    await manage();
    const button = screen.getByRole("button", { name: "Change invitation email" });
    expect(button).toBeDisabled();
    fireEvent.change(screen.getByLabelText(/New invitation email/), { target: { value: "reed.signin@example.invalid" } }); expect(button).toBeDisabled();
    fireEvent.change(screen.getByLabelText(/New invitation email/), { target: { value: "nope" } }); expect(button).toBeDisabled();
  });
  it("resends, and cancels only after a confirmation; afterwards the profile offers to invite again", async () => {
    const { calls } = await manage();
    fireEvent.click(screen.getByRole("button", { name: "Resend invitation" }));
    expect(await screen.findByRole("status")).toHaveTextContent("Invitation sent again.");
    fireEvent.click(screen.getByRole("button", { name: "Cancel invitation" }));
    expect(calls.some((c) => c.path.endsWith("/invitation/cancel"))).toBe(false);
    fireEvent.click(screen.getByRole("button", { name: "Yes, cancel it" }));
    await waitFor(() => expect(calls.some((c) => c.path.endsWith("/invitation/cancel"))).toBe(true));
    await waitFor(() => expect(screen.getByTestId("signin-manager")).toHaveTextContent("no app sign-in yet"));
    expect(screen.getByRole("button", { name: "Send invitation" })).toBeInTheDocument();
  });
});

describe("Active sign-in", () => {
  const manage = async () => { const r = await open(); fireEvent.click(await within(rowOf("row-app-signin")).findByRole("button", { name: "Manage sign-in" })); await screen.findByTestId("signin-manager"); return r; };
  it("sends a verification to the NEW address, shows it as waiting, keeps the old sign-in until confirmed, and can cancel the pending change", async () => {
    const { calls } = await manage();
    fireEvent.change(screen.getByLabelText(/New sign-in email/), { target: { value: "new.login@example.invalid" } });
    fireEvent.click(screen.getByRole("button", { name: "Send verification to new address" }));
    expect(await screen.findByRole("status")).toHaveTextContent("A confirmation link was emailed to new.login@example.invalid.");
    expect(calls.find((c) => c.path.endsWith("/signin-email/request"))?.body).toMatchObject({ email: "new.login@example.invalid" });
    expect(await screen.findByTestId("pending-change")).toHaveTextContent("Waiting for the caregiver to confirm new.login@example.invalid");
    expect(rowOf("row-app-signin")).toHaveTextContent("reed.signin@example.invalid");   // not switched yet
    fireEvent.click(screen.getByRole("button", { name: "Cancel pending change" }));
    await waitFor(() => expect(screen.queryByTestId("pending-change")).not.toBeInTheDocument());
  });
  it("Remove app access needs a reason and a confirmation, and says what is kept", async () => {
    const { calls } = await manage();
    fireEvent.click(screen.getByRole("button", { name: "Remove app access" }));
    const group = screen.getByRole("group", { name: "Confirm removing app access" });
    expect(group).toHaveTextContent(/record, assignments, visits, documents and history are kept/);
    const yes = within(group).getByRole("button", { name: "Yes, remove access" });
    expect(yes).toBeDisabled();
    fireEvent.change(within(group).getByLabelText(/Reason/), { target: { value: "Left the agency" } });
    fireEvent.click(yes);
    await waitFor(() => expect(calls.find((c) => c.path.endsWith("/app-access/remove"))?.body).toMatchObject({ reason: "Left the agency" }));
    // approved for work, but the sign-in is off: the page says so and says who switches it on
    await waitFor(() => expect(screen.getByTestId("app-access-off")).toHaveTextContent("App access is off. This caregiver cannot sign in, even if they are approved for work."));
    expect(screen.getByTestId("signin-manager")).toHaveTextContent("an Administrator switches the account on again in Accounts");
    expect(screen.getByTestId("signin-manager")).not.toHaveTextContent("Approve for work to bring");
  });
});

describe("app access is off", () => {
  it("an inactive caregiver: the page points to Approve for work, and says the sign-in may still need an Administrator", async () => {
    recordStatus = "inactive"; s.signinState = "removed";
    await open();
    fireEvent.click(await within(rowOf("row-app-signin")).findByRole("button", { name: "Manage sign-in" }));
    const m = await screen.findByTestId("signin-manager");
    expect(m).toHaveTextContent("This caregiver is inactive, so they cannot sign in.");
    expect(m).toHaveTextContent("To bring them back, use Approve for work. If app access was also removed, their sign-in stays off after that until an Administrator switches the account on again in Accounts.");
    expect(screen.queryByTestId("app-access-off")).toBeNull();
  });
});

describe("a sign-in with no stored address (linked outside the invitation flow)", () => {
  it("is shown as signed in with the address held by the sign-in service, not as 'No sign-in yet', and the change can still be requested", async () => {
    s = { contactEmail: "reed.contact@example.invalid", signinEmail: null, signinState: "active", pendingChangeEmail: null, pendingChangeExpiresAt: null };
    const { calls } = await open();
    expect(rowOf("row-app-signin")).toHaveTextContent("Address held by the sign-in service"); expect(rowOf("row-app-signin")).not.toHaveTextContent("No sign-in yet");
    fireEvent.click(await within(rowOf("row-app-signin")).findByRole("button", { name: "Manage sign-in" }));
    expect(await screen.findByTestId("signin-current")).toHaveTextContent(/held by the sign-in service; Ogevia has no copy of it/);
    fireEvent.change(screen.getByLabelText(/New sign-in email/), { target: { value: "new.login@example.invalid" } });
    fireEvent.click(screen.getByRole("button", { name: "Send verification to new address" }));
    await waitFor(() => expect(calls.some((c) => c.path.endsWith("/signin-email/request"))).toBe(true));
  });
});

describe("when the environment has not switched this on", () => {
  it("keeps the earlier controls (Manage sign-in goes to Readiness) and never shows the new ones", async () => {
    const off = server({ [`GET /v1/caregivers/${CG}/signin-summary`]: () => json(404, { error: { code: "not_available", message: "This is not available in this environment yet." } }),
      "GET /v1/staff": () => json(200, { staff: [{ caregiverRecordId: CG, contactEmail: "reed.contact@example.invalid" }] }) });
    await open(off, [...MANAGER, "staff.read"]);
    await waitFor(() => expect(rowOf("row-contact-email")).toHaveTextContent("reed.contact@example.invalid"));
    fireEvent.click(screen.getByRole("button", { name: "Edit profile" }));
    expect(await screen.findByLabelText(/Caregiver contact email/)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Clear contact email" })).not.toBeInTheDocument();
    expect(within(rowOf("row-app-signin")).getByRole("button", { name: "Manage sign-in" })).toBeInTheDocument();
  });
});
