// Availability requests (0130): the dashboard's Needs action row, the request page the notification opens, and the notification card. SYNTHETIC data only.
import { cleanup, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { json, renderAws, type Handler } from "./test-support";

afterEach(() => cleanup());
const REQ1 = "11111111-1111-4111-8111-111111111111";
const REQ2 = "22222222-2222-4222-8222-222222222222";
const REVIEWER = ["visits.read", "shifts.manage", "availability.read", "availability.review", "caregivers.manage", "clients.names.read"];
const issues = { asOf: new Date().toISOString(), matching: 0, limit: 50, offset: 0, counts: { total: 0, critical: 0, urgent: 0, routine: 0, actionNeeded: 0, byQueue: {} }, issues: [] };
const row = (id: string, code: string, name: string) => ({ requestId: id, caregiverRecordId: `c-${id.slice(0, 2)}`, caregiverCode: code, caregiverName: name, kind: "weekly", status: "pending", source: "caregiver", reason: "School schedule changed",
  effectiveFrom: "2026-12-07", effectiveUntil: null, windows: [{ weekday: 1, start_local: "10:00", end_local: "12:00" }], requestedAt: "2026-11-29T08:00:00Z", reviewedAt: null, reviewNote: null });
const preview = { preview: { current: [], proposed: [{ weekday: 1, start_local: "10:00", end_local: "12:00" }], affectedShifts: [], note: "Approving availability does not assign work or change booked shifts." } };

/** A tiny stateful server: the pending list, and the attention count derived from it, move together like the database. */
function server(initial: Array<ReturnType<typeof row>>, attention: "reviewer" | "none" = "reviewer") {
  const pending = [...initial]; const decided = new Map<string, { status: string; note: string | null }>();
  const handlers: Record<string, Handler> = {
    "GET /v1/attention": () => json(200, { summary: null, counts: null, availabilityRequests: attention === "reviewer" ? { pending: pending.length, oldestRequestedAt: pending.length ? "2026-11-29T08:00:00Z" : null } : null }),
    "GET /v1/action-issues": () => json(200, issues),
    "GET /v1/availability/requests": ({ url }) => json(200, { requests: url.searchParams.get("status") === "all"
      ? [...pending, ...[...decided].map(([id, d]) => ({ ...row(id, "CG-A", "Dana Sample"), status: d.status, reviewedAt: "2026-11-29T09:00:00Z", reviewNote: d.note }))] : pending }),
    [`GET /v1/availability/requests/${REQ1}`]: () => json(200, preview), [`GET /v1/availability/requests/${REQ2}`]: () => json(200, preview),
  };
  for (const id of [REQ1, REQ2]) handlers[`POST /v1/availability/requests/${id}/review`] = ({ body }) => {
    const i = pending.findIndex((r) => r.requestId === id); if (i >= 0) pending.splice(i, 1);
    decided.set(id, { status: body?.decision === "approve" ? "approved" : "declined", note: body?.note ?? null }); return json(200, { result: {} });
  };
  return { handlers, pending, decided };
}

describe("Needs action first: Availability requests", () => {
  it("shows the pending count and a link to the pending requests for a reviewer", async () => {
    renderAws("/", REVIEWER, server([row(REQ1, "CG-A", "Dana Sample"), row(REQ2, "CG-B", "Sam Example")]).handlers, "organization_owner");
    const r = await screen.findByTestId("availability-requests-row", {}, { timeout: 15000 });
    expect(within(r).getByTestId("availability-count")).toHaveTextContent("2");
    expect(r).toHaveTextContent("Availability requests · 2 pending");
    expect(within(r).getByRole("link", { name: "Review requests" })).toHaveAttribute("href", "/care-team/availability-requests");
  }, 30000);
  it("is a clear zero (not hidden) when nothing is pending, and is absent for a person who may not review", async () => {
    renderAws("/", REVIEWER, server([]).handlers, "organization_owner");
    const r = await screen.findByTestId("availability-requests-row", {}, { timeout: 15000 });
    expect(within(r).getByTestId("availability-count")).toHaveTextContent("0"); expect(r).toHaveTextContent("Clear");
    cleanup();
    renderAws("/", ["visits.read", "shifts.manage", "availability.read"], server([row(REQ1, "CG-A", "Dana Sample")], "none").handlers, "manager");
    await screen.findByTestId("top-issues", {}, { timeout: 15000 });
    expect(screen.queryByTestId("availability-requests-row")).not.toBeInTheDocument();
  }, 40000);
});

describe("the request page", () => {
  it("opens and highlights the exact request from the notification; the count falls when it is approved and again when another is declined", async () => {
    renderAws(`/care-team/availability-requests?request=${REQ2}`, REVIEWER, server([row(REQ1, "CG-A", "Dana Sample"), row(REQ2, "CG-B", "Sam Example")]).handlers, "organization_owner");
    const focused = await screen.findByTestId("focused-request");
    expect(focused).not.toHaveTextContent("CG-B"); expect(focused).toHaveTextContent("Sam Example");
    await waitFor(() => expect(screen.getByTestId("pending-count")).toHaveTextContent("2 pending"));
    expect(await within(focused).findByRole("button", { name: "Save: approve" })).toBeInTheDocument();   // its review panel is already open
    fireEvent.click(within(focused).getByRole("button", { name: "Save: approve" }));
    await waitFor(() => expect(screen.getByTestId("pending-count")).toHaveTextContent("1 pending"));
    expect(await screen.findByTestId("request-resolved")).toHaveTextContent(/already approved/);
    // the other request: decline it
    fireEvent.click(screen.getAllByRole("button", { name: "Review" })[0]!);
    fireEvent.click(await screen.findByRole("radio", { name: /Decline/ }));
    fireEvent.change(await screen.findByLabelText(/Note to the caregiver/), { target: { value: "Cannot cover that day" } });
    fireEvent.click(screen.getByRole("button", { name: "Save: decline" }));
    await waitFor(() => expect(screen.getByTestId("pending-count")).toHaveTextContent("0 pending"));
  }, 40000);
  it("a request that is no longer pending says what happened to it, and a bad id is ignored", async () => {
    const s = server([row(REQ1, "CG-A", "Dana Sample")]); s.decided.set(REQ2, { status: "withdrawn", note: null });
    renderAws(`/care-team/availability-requests?request=${REQ2}`, REVIEWER, s.handlers, "organization_owner");
    expect(await screen.findByTestId("request-resolved")).toHaveTextContent(/already withdrawn/);
    expect(screen.queryByTestId("focused-request")).not.toBeInTheDocument();
    cleanup();
    renderAws("/care-team/availability-requests?request=not-a-uuid", REVIEWER, server([row(REQ1, "CG-A", "Dana Sample")]).handlers, "organization_owner");
    await screen.findByText(/Dana Sample/); expect(screen.queryByTestId("focused-request")).not.toBeInTheDocument(); expect(screen.queryByTestId("request-resolved")).not.toBeInTheDocument();
  }, 40000);
  it("a caregiver is sent to Verify Visit instead of the availability requests page", async () => {
    renderAws("/care-team/availability-requests", ["visits.read"], server([]).handlers, "caregiver");
    await waitFor(() => expect(within(screen.getByRole("navigation", { name: "Main" })).getByRole("link", { name: "Verify Visit" })).toHaveAttribute("aria-current", "page"), { timeout: 15000 });
  });
});

describe("the notification", () => {
  it("is listed as an Availability request with a Review request link to the exact request, and the type filter offers it", async () => {
    const link = `/care-team/availability-requests?request=${REQ1}`;
    const item = { id: "n1", category: "availability_request", title: "Availability request to review", body: "Caregiver CG-A asked to change their weekly hours from Dec 7, 2026.", link, shiftId: null, createdAt: "2026-11-29T08:00:00Z", readAt: null, archivedAt: null, state: "unread" };
    renderAws("/notifications", REVIEWER, { "GET /v1/notification-center": () => json(200, { notifications: { asOf: new Date().toISOString(), unread: 1, items: [item] } }) , ...server([row(REQ1, "CG-A", "Dana Sample")]).handlers }, "organization_owner");
    const card = await screen.findByTestId("center-item");
    expect(card).toHaveTextContent("Availability request to review"); expect(card).toHaveTextContent("Caregiver CG-A asked to change their weekly hours");
    expect(within(card).getByRole("link", { name: "Review request" })).toHaveAttribute("href", link);
    expect(screen.getByRole("option", { name: "Availability requests" })).toBeInTheDocument();
  });
});

describe("Needs action first: the Availability chip", () => {
  const withIssue = (s: ReturnType<typeof server>) => ({ ...s.handlers, "GET /v1/action-issues": () => json(200, { ...issues, matching: 1, counts: { ...issues.counts, total: 1, urgent: 1, actionNeeded: 1 }, issues: [{ issueKey: "d1", kind: "document", reason: "document_overdue", queue: "documents_compliance", category: "documents", severity: "urgent", deadline: null, since: null, shiftId: null, visitId: null, entityId: "d1", caregiverRecordId: null, clientId: null, serviceId: null, clientCode: null, caregiverCode: "CG-A", serviceCode: null, status: "open", firstSeenAt: null, reopenCount: 0, action: "review_document", recommendedAction: "Review the document" }] }) });
  it("a reviewer gets an Availability chip with the pending count; choosing it shows only that row, the headline follows, and View all opens the requests", async () => {
    renderAws("/", REVIEWER, withIssue(server([row(REQ1, "CG-A", "Dana Sample"), row(REQ2, "CG-B", "Sam Example")])), "organization_owner");
    const queue = await screen.findByTestId("top-issues", {}, { timeout: 15000 });
    await waitFor(() => expect(within(queue).getByTestId("chip-count-availability")).toHaveTextContent("2"));
    expect(within(queue).getByTestId("availability-requests-row")).toBeInTheDocument();                       // All: the row is there with its own count
    fireEvent.click(within(queue).getByRole("button", { name: /^Documents\b/ }));
    expect(within(queue).queryByTestId("availability-requests-row")).toBeNull();                              // another group lists only its own rows
    fireEvent.click(within(queue).getByRole("button", { name: /^Availability\b/ }));
    expect(within(queue).getByTestId("availability-requests-row")).toBeInTheDocument();
    expect(within(queue).queryAllByTestId("top-issue")).toHaveLength(0);                                      // no issue rows under this chip
    expect(within(queue).getByTestId("headline-count")).toHaveTextContent("2");
    expect(within(queue).getByRole("link", { name: /^View all/ })).toHaveAttribute("href", "/care-team/availability-requests");
  }, 30000);
  it("the chip reads 0 (a clear state) when nothing is pending, and a person who may not review has no Availability chip", async () => {
    renderAws("/", REVIEWER, withIssue(server([])), "organization_owner");
    const queue = await screen.findByTestId("top-issues", {}, { timeout: 15000 });
    await waitFor(() => expect(within(queue).getByTestId("chip-count-availability")).toHaveTextContent("0"));
    cleanup();
    renderAws("/", REVIEWER.filter((p) => !p.startsWith("availability.review")), withIssue(server([row(REQ1, "CG-A", "Dana Sample")], "none")), "manager");
    const q2 = await screen.findByTestId("top-issues", {}, { timeout: 15000 });
    expect(within(q2).queryByRole("button", { name: /^Availability\b/ })).toBeNull();
  }, 30000);
});
