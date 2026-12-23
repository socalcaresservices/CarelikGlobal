import { describe, expect, it, vi } from "vitest";
import type { AwsApiClient } from "./aws-api";
import { createAwsServiceVerificationBackend } from "./sv-backend-aws";

describe("AWS Service Verification backend", () => {
  it("closes a missed clock-out through POST /v1/visits/{id}/close with the idempotency key", async () => {
    const post = vi.fn().mockResolvedValue({ visit: {} });
    const api = { get: vi.fn(), post } as unknown as AwsApiClient;
    const backend = createAwsServiceVerificationBackend(api, () => null);

    await backend.closeMissedVisit({
      visitId: "11111111-1111-4111-8111-111111111111",
      timeOut: "2026-10-02T23:00:00.000Z",
      reason: "Caregiver confirmed by phone",
      idempotencyKey: "22222222-2222-4222-8222-222222222222",
    });

    expect(post).toHaveBeenCalledWith(
      "/v1/visits/11111111-1111-4111-8111-111111111111/close",
      { timeOut: "2026-10-02T23:00:00.000Z", reason: "Caregiver confirmed by phone" },
      { idempotencyKey: "22222222-2222-4222-8222-222222222222" },
    );
  });

  it("approves billing through POST /v1/visits/{id}/billing-approval and voids through the approval route, with keys", async () => {
    const post = vi.fn().mockResolvedValueOnce({ billingApprovalId: "33333333-3333-4333-8333-333333333333" }).mockResolvedValueOnce({});
    const api = { get: vi.fn(), post } as unknown as AwsApiClient;
    const backend = createAwsServiceVerificationBackend(api, () => null);

    const id = await backend.approveVisitForBilling!({
      visitId: "11111111-1111-4111-8111-111111111111",
      approvedMinutes: 45,
      notes: null,
      idempotencyKey: "22222222-2222-4222-8222-222222222222",
    });
    expect(id).toBe("33333333-3333-4333-8333-333333333333");
    expect(post).toHaveBeenNthCalledWith(1,
      "/v1/visits/11111111-1111-4111-8111-111111111111/billing-approval",
      { approvedMinutes: 45, notes: null },
      { idempotencyKey: "22222222-2222-4222-8222-222222222222" },
    );
    await backend.voidBillingApproval!({ billingApprovalId: id, reason: "Wrong visit", idempotencyKey: "44444444-4444-4444-8444-444444444444" });
    expect(post).toHaveBeenNthCalledWith(2,
      "/v1/billing-approvals/33333333-3333-4333-8333-333333333333/void",
      { reason: "Wrong visit" },
      { idempotencyKey: "44444444-4444-4444-8444-444444444444" },
    );
  });

  describe("manual Start / End Service and the release switch", () => {
    const ORG = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa", SHIFT = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb", VISIT = "cccccccc-cccc-4ccc-8ccc-cccccccccccc", KEY = "dddddddd-dddd-4ddd-8ddd-dddddddddddd";
    const start = (b: ReturnType<typeof createAwsServiceVerificationBackend>, shift: string | null) =>
      b.startVisit({ organizationId: ORG, clientId: "c", serviceId: "s", scheduledShiftId: shift, unscheduledReason: shift ? null : "Not on the schedule", idempotencyKey: KEY });
    const switchOn = () => vi.fn().mockResolvedValue({});
    const switchOff = () => vi.fn().mockRejectedValue(Object.assign(new Error("forbidden"), { status: 403 }));

    it("switch ON: start goes through /v1/visit-punch as a manual arrival with the shift and the retry key", async () => {
      const post = vi.fn().mockResolvedValue({ result: { outcome: "saved", visitId: VISIT, savedAt: "2026-12-21T17:00:00Z" } });
      const b = createAwsServiceVerificationBackend({ get: switchOn(), post } as unknown as AwsApiClient, () => null);
      await expect(start(b, SHIFT)).resolves.toBe(VISIT);
      expect(post).toHaveBeenCalledTimes(1);
      const [path, body, opts] = post.mock.calls[0]!;
      expect(path).toBe("/v1/visit-punch");
      expect(body).toMatchObject({ organizationId: ORG, intent: "arrival", shiftId: SHIFT, channel: "manual" });
      expect(opts).toEqual({ idempotencyKey: KEY });
    });

    it("switch ON: a refused punch is shown and never falls back to the old /v1/visits path", async () => {
      const post = vi.fn().mockResolvedValue({ result: { outcome: "not_saved", reason: "unverified", message: "We couldn't verify this visit." } });
      const b = createAwsServiceVerificationBackend({ get: switchOn(), post } as unknown as AwsApiClient, () => null);
      await expect(start(b, SHIFT)).rejects.toThrow("We couldn't verify this visit.");
      expect(post.mock.calls.map((c) => c[0])).toEqual(["/v1/visit-punch"]);
    });

    it("switch ON: a failing request is an error, not a reason to use the old path", async () => {
      const post = vi.fn().mockRejectedValue(new Error("network down"));
      const b = createAwsServiceVerificationBackend({ get: switchOn(), post } as unknown as AwsApiClient, () => null);
      await expect(start(b, SHIFT)).rejects.toThrow("network down");
      expect(post.mock.calls.map((c) => c[0])).toEqual(["/v1/visit-punch"]);
    });

    it("an unreadable switch (network error) is surfaced, never read as OFF", async () => {
      const post = vi.fn();
      const get = vi.fn().mockRejectedValue(Object.assign(new Error("offline"), { status: 500 }));
      const b = createAwsServiceVerificationBackend({ get, post } as unknown as AwsApiClient, () => null);
      await expect(start(b, SHIFT)).rejects.toThrow("offline");
      expect(post).not.toHaveBeenCalled();
    });

    it("switch OFF: the existing /v1/visits path is unchanged", async () => {
      const post = vi.fn().mockResolvedValue({ visitId: VISIT });
      const b = createAwsServiceVerificationBackend({ get: switchOff(), post } as unknown as AwsApiClient, () => null);
      await expect(start(b, SHIFT)).resolves.toBe(VISIT);
      expect(post).toHaveBeenCalledWith("/v1/visits", { organizationId: ORG, clientId: "c", serviceId: "s" }, { idempotencyKey: KEY });
    });

    it("switch ON with no scheduled shift (0150): the provisional start goes through /v1/visit-punch/unscheduled with the reason, the client, the service and the retry key; it never uses /v1/visits", async () => {
      const post = vi.fn().mockResolvedValue({ result: { outcome: "saved", visitId: VISIT, savedAt: "2026-12-21T17:00:00Z", provisional: true } });
      const b = createAwsServiceVerificationBackend({ get: switchOn(), post } as unknown as AwsApiClient, () => null);
      await expect(start(b, null)).resolves.toBe(VISIT);
      expect(post).toHaveBeenCalledTimes(1);
      expect(post.mock.calls[0]![0]).toBe("/v1/visit-punch/unscheduled");
      expect(post.mock.calls[0]![1]).toMatchObject({ organizationId: ORG, clientId: "c", serviceId: "s", intent: "arrival", channel: "manual", unscheduledReason: "Not on the schedule" });
      expect(post.mock.calls[0]![2]).toEqual({ idempotencyKey: KEY });
    });

    it("switch ON with no scheduled shift: a refusal (for example a missing reason, or not assigned) is shown and nothing falls back to /v1/visits", async () => {
      const post = vi.fn().mockResolvedValue({ result: { outcome: "not_saved", message: "A reason is required.", visitId: null } });
      const b = createAwsServiceVerificationBackend({ get: switchOn(), post } as unknown as AwsApiClient, () => null);
      await expect(start(b, null)).rejects.toThrow("A reason is required.");
      expect(post.mock.calls.every((c) => c[0] === "/v1/visit-punch/unscheduled")).toBe(true);
    });

    it("switch OFF with no scheduled shift: the existing provisional start on /v1/visits is unchanged", async () => {
      const post = vi.fn().mockResolvedValue({ visitId: VISIT });
      const b = createAwsServiceVerificationBackend({ get: switchOff(), post } as unknown as AwsApiClient, () => null);
      await start(b, null);
      expect(post.mock.calls[0]![0]).toBe("/v1/visits");
      expect(post.mock.calls[0]![1]).toMatchObject({ unscheduledReason: "Not on the schedule" });
    });

    it("switch ON: End Service is a manual departure for that visit and returns the recorded times", async () => {
      const post = vi.fn().mockResolvedValue({ result: { outcome: "saved", visitId: VISIT, savedAt: "2026-12-21T18:00:00Z" } });
      const get = vi.fn().mockImplementation(async (path: string) => (path === "/v1/visits/active" ? { visit: { timeIn: "2026-12-21T17:00:00Z" } } : {}));
      const b = createAwsServiceVerificationBackend({ get, post } as unknown as AwsApiClient, () => null);
      await expect(b.endVisit(VISIT, ORG)).resolves.toEqual({ time_in: "2026-12-21T17:00:00Z", time_out: "2026-12-21T18:00:00Z", worked_minutes: 60 });
      expect(post.mock.calls[0]![0]).toBe("/v1/visit-punch");
      expect(post.mock.calls[0]![1]).toMatchObject({ intent: "departure", visitId: VISIT, channel: "manual" });
    });

    it("switch ON: an early end asks the caregiver, then resends with confirm; declining records nothing", async () => {
      const early = { result: { outcome: "needs_confirmation", message: "You are ending early. End the visit now?" } };
      const saved = { result: { outcome: "saved", visitId: VISIT, savedAt: "2026-12-21T17:30:00Z" } };
      const get = vi.fn().mockImplementation(async (path: string) => (path === "/v1/visits/active" ? { visit: { timeIn: "2026-12-21T17:00:00Z" } } : {}));
      const yes = vi.spyOn(window, "confirm").mockReturnValue(true);
      const post = vi.fn().mockResolvedValueOnce(early).mockResolvedValueOnce(saved);
      const b = createAwsServiceVerificationBackend({ get, post } as unknown as AwsApiClient, () => null);
      await expect(b.endVisit(VISIT, ORG)).resolves.toMatchObject({ worked_minutes: 30 });
      expect(post.mock.calls[1]![1]).toMatchObject({ confirm: true });
      yes.mockReturnValue(false);
      const post2 = vi.fn().mockResolvedValue(early);
      const b2 = createAwsServiceVerificationBackend({ get, post: post2 } as unknown as AwsApiClient, () => null);
      await expect(b2.endVisit(VISIT, ORG)).rejects.toThrow("ending early");
      expect(post2).toHaveBeenCalledTimes(1);
      yes.mockRestore();
    });

    it("switch OFF: End Service keeps /v1/visits/{id}/end", async () => {
      const post = vi.fn().mockResolvedValue({ visit: { timeIn: "a", timeOut: "b", workedMinutes: 5 } });
      const b = createAwsServiceVerificationBackend({ get: switchOff(), post } as unknown as AwsApiClient, () => null);
      await expect(b.endVisit(VISIT, ORG)).resolves.toEqual({ time_in: "a", time_out: "b", worked_minutes: 5 });
      expect(post.mock.calls[0]![0]).toBe(`/v1/visits/${VISIT}/end`);
    });

    // homeLabels is ON in TEST; serviceDelivery (migrations 0145-0154) is a separate switch, OFF by default. With it off, Start/End Service behave exactly as before this release.
    describe("homeLabels ON, serviceDelivery OFF (the TEST state after deploying with the new switch off)", () => {
      const labelsOnlyGet = () => vi.fn(async (path: string) => {
        if (path === "/v1/verification-settings") return {};
        if (path === "/v1/my-pickup-decisions") throw Object.assign(new Error("Not Found"), { status: 404 });
        throw new Error("unexpected GET " + path);
      });
      it("a scheduled start keeps /v1/visits and never calls the verified punch routes", async () => {
        const post = vi.fn().mockResolvedValue({ visitId: VISIT });
        const b = createAwsServiceVerificationBackend({ get: labelsOnlyGet(), post } as unknown as AwsApiClient, () => null);
        await expect(start(b, SHIFT)).resolves.toBe(VISIT);
        expect(post.mock.calls.map((c) => c[0])).toEqual(["/v1/visits"]);
      });
      it("an unscheduled start keeps the older provisional /v1/visits path and never calls /v1/visit-punch/unscheduled", async () => {
        const post = vi.fn().mockResolvedValue({ visitId: VISIT });
        const b = createAwsServiceVerificationBackend({ get: labelsOnlyGet(), post } as unknown as AwsApiClient, () => null);
        await expect(start(b, null)).resolves.toBe(VISIT);
        expect(post).toHaveBeenCalledWith("/v1/visits", { organizationId: ORG, clientId: "c", serviceId: "s", unscheduledReason: "Not on the schedule" }, { idempotencyKey: KEY });
        expect(post.mock.calls.some((c) => String(c[0]).includes("visit-punch"))).toBe(false);
      });
      it("End Service keeps /v1/visits/{id}/end", async () => {
        const post = vi.fn().mockResolvedValue({ visit: { timeIn: "a", timeOut: "b", workedMinutes: 5 } });
        const get = labelsOnlyGet();
        const b = createAwsServiceVerificationBackend({ get, post } as unknown as AwsApiClient, () => null);
        await expect(b.endVisit(VISIT, ORG)).resolves.toEqual({ time_in: "a", time_out: "b", worked_minutes: 5 });
        expect(post.mock.calls.map((c) => c[0])).toEqual([`/v1/visits/${VISIT}/end`]);
        expect(get.mock.calls.some((c) => c[0] === "/v1/visits/active")).toBe(false);
      });
      it("with BOTH switches on the verified punch path is used (the earlier ON tests)", async () => {
        const post = vi.fn().mockResolvedValue({ result: { outcome: "saved", visitId: VISIT, savedAt: "2026-12-21T17:00:00Z" } });
        const get = vi.fn().mockResolvedValue({});
        const b = createAwsServiceVerificationBackend({ get, post } as unknown as AwsApiClient, () => null);
        await expect(start(b, SHIFT)).resolves.toBe(VISIT);
        expect(get.mock.calls.map((c) => c[0])).toEqual(["/v1/verification-settings", "/v1/my-pickup-decisions"]);
      });
    });
  });
});
