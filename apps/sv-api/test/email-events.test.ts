import { describe, expect, it } from "vitest";
import { isEmailEventNotification, parseSesEvent, runEmailEvents } from "../src/email-events";

const TOPIC = "arn:aws:sns:us-west-2:123456789012:ogevia-email-events";
const sns = (message: unknown, topic = TOPIC) => ({ Records: [{ EventSource: "aws:sns", Sns: { TopicArn: topic, MessageId: "m-1", Message: typeof message === "string" ? message : JSON.stringify(message) } }] });
const bounce = (type: string) => ({ eventType: "Bounce", mail: { messageId: "ses-1" }, bounce: { bounceType: type, feedbackId: "fb-1", timestamp: "2026-12-02T10:00:00.000Z", bouncedRecipients: [{ emailAddress: "x@example.invalid" }] } });
function fakeDb(fail = false) {
  const calls: Array<[string, unknown[] | undefined]> = [];
  const client = { query: async (sql: string, params?: unknown[]) => { calls.push([sql, params]); if (fail && sql.includes("system_email_event")) throw Object.assign(new Error("boom"), { code: "XX000" }); return { rows: [{ r: { events: 1, suppressed: 1 } }] }; }, release: () => {} };
  return { db: { connect: async () => client } as never, calls };
}

describe("email events (0134)", () => {
  it("recognises an SNS delivery and not an API request", () => {
    expect(isEmailEventNotification(sns("{}"))).toBe(true);
    expect(isEmailEventNotification({ routeKey: "GET /x", requestContext: {} })).toBe(false);
    expect(isEmailEventNotification({ Records: [{ eventSource: "aws:s3" }] })).toBe(false);
  });
  it("parses bounce, complaint and reject; ignores other types and empty recipients", () => {
    expect(parseSesEvent(bounce("Permanent"), "s")).toMatchObject({ kind: "bounce", feedbackId: "fb-1", bounceType: "Permanent", addresses: ["x@example.invalid"], messageId: "ses-1" });
    expect(parseSesEvent({ eventType: "Complaint", mail: {}, complaint: { feedbackId: "c1", complainedRecipients: [{ emailAddress: "y@example.invalid" }] } }, "s")?.kind).toBe("complaint");
    expect(parseSesEvent({ eventType: "Reject", mail: { destination: ["z@example.invalid"] } }, "sns-id")).toMatchObject({ kind: "reject", feedbackId: "sns-sns-id" });
    expect(parseSesEvent({ eventType: "Delivery" }, "s")).toBeNull();
    expect(parseSesEvent({ eventType: "Bounce", bounce: { bouncedRecipients: [] } }, "s")).toBeNull();
  });
  it("records an event from the configured topic through the database function", async () => {
    const { db, calls } = fakeDb(); const logs: unknown[] = [];
    const r = await runEmailEvents({ db, dbSetRole: "ogevia_app", topicArn: TOPIC, log: (x) => logs.push(x) }, sns(bounce("Permanent")));
    expect(r).toEqual({ processed: 1, suppressed: 1, ignored: 0 });
    expect(calls.map((c) => c[0])).toEqual(["begin", "set local role ogevia_app", expect.stringContaining("system_email_event"), "commit"]);
    expect(JSON.stringify(logs)).not.toContain("example.invalid");   // never logs an address
  });
  it("ignores another topic and malformed messages without touching the database", async () => {
    const { db, calls } = fakeDb();
    expect(await runEmailEvents({ db, dbSetRole: undefined, topicArn: TOPIC, log: () => {} }, sns(bounce("Permanent"), "arn:aws:sns:us-west-2:123456789012:other"))).toMatchObject({ processed: 0, ignored: 1 });
    expect(await runEmailEvents({ db, dbSetRole: undefined, topicArn: TOPIC, log: () => {} }, sns("not json"))).toMatchObject({ ignored: 1 });
    expect(calls).toHaveLength(0);
  });
  it("throws on a database failure so SNS retries, after rolling back", async () => {
    const { db, calls } = fakeDb(true);
    await expect(runEmailEvents({ db, dbSetRole: undefined, topicArn: TOPIC, log: () => {} }, sns(bounce("Permanent")))).rejects.toThrow("boom");
    expect(calls.at(-1)?.[0]).toBe("rollback");
  });
  it("refuses a malformed role name", async () => {
    await expect(runEmailEvents({ db: fakeDb().db, dbSetRole: "x; drop", topicArn: TOPIC, log: () => {} }, sns(bounce("Permanent")))).rejects.toThrow();
  });
});
