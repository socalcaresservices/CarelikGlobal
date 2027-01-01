// 0183: a caregiver asks the office for a change from My clients; the office decides in Action needed. SYNTHETIC data only.
import { cleanup, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { json, renderAws, type Handler } from "./test-support";

afterEach(() => { cleanup(); vi.unstubAllGlobals(); });
const CLIENT = "cccccccc-0000-4000-8000-000000000001", REQ = "dddddddd-0000-4000-8000-000000000001", CG = "eeeeeeee-0000-4000-8000-000000000001";
const caregiver = (requests: unknown[], available = true) => ({
  "GET /v1/my-shifts": () => json(200, { shifts: [] }), "GET /v1/open-shifts": () => json(200, { shifts: [] }), "GET /v1/me/language": () => json(200, { language: "en" }),
  "GET /v1/visits/active": () => json(200, { visit: null }),
  "GET /v1/clients/assigned": () => json(200, { clients: [{ clientId: CLIENT, clientCode: "CL-0001", clientName: "Rosa S.", displayLabel: "Rosa S.", nextScheduledStartsAt: null, nextScheduledEndsAt: null, activeServiceCount: 1 }] }),
  "GET /v1/assignment-change-requests": () => json(200, { available, office: false, requests }),
  "POST /v1/assignment-change-requests": () => json(200, { request: { requestId: REQ, status: "pending", urgent: false } }),
} satisfies Record<string, Handler>);
const CG_PERMS = ["availability.manage_own", "documents.manage_own", "visits.verify_own"];
const row = (over: Record<string, unknown> = {}) => ({ requestId: REQ, kind: "remove_client", status: "pending", urgent: false, clientId: CLIENT, clientCode: "CL-0001", clientName: "Rosa S.", requestedEffectiveDate: null,
  reason: "Synthetic: schedule conflict", createdAt: "2026-12-30T10:00:00Z", clarificationQuestion: null, clarificationReply: null, decisionNote: null, decidedEffectiveDate: null, decidedAt: null, ...over });

describe("caregiver: request a change under My clients", () => {
  it("offers the seven kinds, needs the client and a reason, and sends exactly what was entered", async () => {
    const api = renderAws("/service-verification", CG_PERMS, caregiver([]), "caregiver");
    fireEvent.click(await screen.findByRole("button", { name: "Request a change" }, { timeout: 15000 }));
    const kind = screen.getByLabelText("What are you asking for?");
    expect(within(kind).getAllByRole("option").map((o) => o.textContent)).toEqual(["Choose one", "Remove an assigned client", "Reassign a client to another caregiver", "An additional client",
      "A temporary assignment change", "A compatibility concern", "A safety concern", "Other"]);
    fireEvent.click(screen.getByRole("button", { name: "Submit request" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Choose what you are asking for.");
    fireEvent.change(kind, { target: { value: "additional_client" } });
    expect(screen.queryByLabelText("Client this is about")).not.toBeInTheDocument();                       // the office chooses: no client list to browse
    fireEvent.change(kind, { target: { value: "remove_client" } });
    fireEvent.click(screen.getByRole("button", { name: "Submit request" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Choose the client this is about.");
    expect(within(screen.getByLabelText("Client this is about")).getAllByRole("option")).toHaveLength(2);   // only their own assigned client
    fireEvent.change(screen.getByLabelText("Client this is about"), { target: { value: CLIENT } });
    fireEvent.change(screen.getByLabelText("Reason"), { target: { value: "Synthetic: schedule conflict" } });
    fireEvent.change(screen.getByLabelText("Confidential comments for the office (optional)"), { target: { value: "Synthetic private note" } });
    fireEvent.click(screen.getByRole("button", { name: "Submit request" }));
    expect(await screen.findByText("Request sent to the office.")).toBeInTheDocument();
    const post = api.calls.find((c) => c.method === "POST" && c.path === "/v1/assignment-change-requests")!;
    expect(post.body).toMatchObject({ kind: "remove_client", clientId: CLIENT, effectiveDate: null, reason: "Synthetic: schedule conflict", confidentialComments: "Synthetic private note" });
    expect(post.key).toBeTruthy();
  }, 40000);

  it("a safety concern says it is urgent and that an unsafe visit need not continue", async () => {
    renderAws("/service-verification", CG_PERMS, caregiver([]), "caregiver");
    fireEvent.click(await screen.findByRole("button", { name: "Request a change" }, { timeout: 15000 }));
    fireEvent.change(screen.getByLabelText("What are you asking for?"), { target: { value: "safety_concern" } });
    expect(screen.getByRole("note")).toHaveTextContent("You do not have to continue a visit that is unsafe.");
  }, 40000);

  it("shows the caregiver their requests with the office's decision, and lets them answer the office's question", async () => {
    const api = renderAws("/service-verification", CG_PERMS, caregiver([row({ status: "under_review", clarificationQuestion: "From which date?" }),
      row({ requestId: "dddddddd-0000-4000-8000-000000000002", kind: "other", clientId: null, clientName: null, clientCode: null, status: "declined", decisionNote: "Not possible this month" })]), "caregiver");
    const mine = await screen.findByRole("list", { name: "My requests" }, { timeout: 15000 });
    expect(within(mine).getByText("Under review")).toBeInTheDocument();
    expect(within(mine).getByText("The office asks: From which date?")).toBeInTheDocument();
    expect(within(mine).getByText("Declined")).toBeInTheDocument();
    expect(within(mine).getByText("From the office: Not possible this month")).toBeInTheDocument();
    fireEvent.change(within(mine).getByLabelText("Your answer"), { target: { value: "From next Monday" } });
    fireEvent.click(within(mine).getByRole("button", { name: "Send answer" }));
    await waitFor(() => expect(api.calls.find((c) => c.method === "POST" && c.path === "/v1/assignment-change-requests")?.body).toMatchObject({ requestId: REQ, reply: "From next Monday" }));
  }, 40000);

  it("shows nothing on a server that does not have the requests yet", async () => {
    renderAws("/service-verification", CG_PERMS, caregiver([], false), "caregiver");
    expect(await screen.findByRole("heading", { name: "My clients" }, { timeout: 15000 })).toBeInTheDocument();
    await waitFor(() => expect(screen.queryByTestId("change-requests")).not.toBeInTheDocument());
  }, 40000);
});

describe("office: caregiver requests in Action needed", () => {
  const OFFICE = ["assignments.manage", "visits.read", "visits.manage", "clients.names.read", "caregivers.manage"];
  const office = (requests: unknown[]) => ({
    "GET /v1/assignment-change-requests": () => json(200, { available: true, office: true, requests }),
    [`POST /v1/assignment-change-requests/${REQ}/decision`]: ({ body }: { body: Record<string, unknown> | null }) => json(200, { request: { requestId: REQ, status: body?.action === "approve" ? "approved" : "under_review" } }),
  } as Record<string, Handler>);
  const full = (over: Record<string, unknown> = {}) => row({ caregiverRecordId: CG, caregiverCode: "CG-1", caregiverName: "Synthetic Caregiver One", confidentialComments: "Synthetic private note", replacementCaregiverRecordId: null,
    replacementCaregiverName: null, futureShifts: 2, ...over });

  it("lists urgent first with the confidential comments and the shifts ahead, and sends an approval with what the screen showed", async () => {
    const api = renderAws("/action-needed", OFFICE, office([full({ requestId: "dddddddd-0000-4000-8000-000000000009", kind: "safety_concern", urgent: true }), full()]));
    const section = await screen.findByTestId("office-change-requests", {}, { timeout: 15000 });
    expect(within(section).getByRole("heading", { name: /Caregiver requests 2/ })).toBeInTheDocument();
    const items = within(section).getAllByRole("listitem");
    expect(items[0]).toHaveTextContent("Urgent"); expect(items[0]).toHaveTextContent("Safety concern");
    const item = items[1]!;
    expect(item).toHaveTextContent("Remove assigned client"); expect(item).toHaveTextContent("Confidential: Synthetic private note");
    expect(item).toHaveTextContent("2 scheduled shifts ahead with this client.");
    expect(within(item).getByRole("link", { name: "Review on the Schedule" })).toHaveAttribute("href", `/schedule?client=${CLIENT}`);
    fireEvent.click(within(item).getByRole("button", { name: "Decline" }));
    fireEvent.click(within(item).getByRole("button", { name: "Decline request" }));
    expect(await within(item).findByRole("alert")).toHaveTextContent("Give the caregiver a reason for declining.");
    fireEvent.click(within(item).getByRole("button", { name: "Approve" }));
    fireEvent.change(within(item).getByLabelText("Effective date (optional)"), { target: { value: "2027-01-15" } });
    fireEvent.click(within(item).getByRole("button", { name: "Approve request" }));
    await waitFor(() => expect(api.calls.find((c) => c.method === "POST" && c.path.endsWith("/decision"))?.body).toMatchObject({ action: "approve", effectiveDate: "2027-01-15", replacementCaregiverRecordId: null, expectedStatus: "pending" }));
  }, 40000);

  it("an approved request says the change is still to be made, links to the caregiver's assignments and can be marked completed", async () => {
    renderAws("/action-needed", OFFICE, office([full({ status: "approved", decidedEffectiveDate: "2027-01-15" })]));
    const item = within(await screen.findByTestId("office-change-requests", {}, { timeout: 15000 })).getByRole("listitem");
    expect(item).toHaveTextContent("The request changes nothing by itself");
    expect(within(item).getByRole("link", { name: "Open assignments" })).toHaveAttribute("href", `/care-team/${CG}?tab=assignments`);
    expect(within(item).getByRole("button", { name: "Mark completed" })).toBeInTheDocument();
    expect(within(item).queryByRole("button", { name: "Approve" })).not.toBeInTheDocument();
  }, 40000);

  it("shows no section when nothing is waiting", async () => {
    renderAws("/action-needed", OFFICE, office([]));
    expect(await screen.findByRole("heading", { name: "Action needed" }, { timeout: 15000 })).toBeInTheDocument();
    await waitFor(() => expect(screen.queryByTestId("office-change-requests")).not.toBeInTheDocument());
  }, 40000);
});
