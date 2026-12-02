import type { Pool } from "pg";

/**
 * Email bounce and complaint handling (0134). SES publishes BOUNCE, COMPLAINT and REJECT events for the Ogevia configuration set to an SNS topic; this Lambda is subscribed to that topic.
 * Only a notification from exactly the configured topic is accepted (the invoke permission also names that topic). One database call per recipient list records the event; the database decides
 * what suppresses an address (a PERMANENT bounce or a complaint). No address, subject or body is ever logged: one line with counts only. A malformed record is ignored (SNS would retry it forever);
 * a database failure is thrown so SNS retries the delivery.
 */
export interface EmailEventDeps {
  readonly db: Pick<Pool, "connect">;
  readonly dbSetRole: string | undefined;
  readonly topicArn: string;
  readonly log?: (record: Record<string, unknown>) => void;
}
export interface EmailEventResult { readonly processed: number; readonly suppressed: number; readonly ignored: number }

const SAFE_ROLE = /^[a-z_][a-z0-9_]{0,62}$/;
const KINDS = { Bounce: "bounce", Complaint: "complaint", Reject: "reject" } as const;

/** An SNS delivery to this Lambda: top-level Records whose source is SNS. An API Gateway request is wrapped in routeKey/requestContext, so an HTTP caller cannot produce this shape. */
export function isEmailEventNotification(event: unknown): boolean {
  const records = (event as { Records?: unknown } | null)?.Records;
  return Array.isArray(records) && records.length > 0 && records.every((r) => (r as { EventSource?: unknown })?.EventSource === "aws:sns");
}

interface Parsed { kind: "bounce" | "complaint" | "reject"; feedbackId: string; messageId: string | null; bounceType: string | null; addresses: string[]; occurred: string | null }

/** Reads one SES event (configuration-set event publishing format). Returns null for anything that is not a usable bounce, complaint or reject. */
export function parseSesEvent(message: unknown, snsMessageId: string): Parsed | null {
  if (typeof message !== "object" || message === null) return null;
  const m = message as Record<string, any>;
  const type = String(m.eventType ?? m.notificationType ?? "");
  const kind = KINDS[type as keyof typeof KINDS];
  if (!kind) return null;
  const messageId = typeof m.mail?.messageId === "string" ? m.mail.messageId.slice(0, 200) : null;
  const list = (v: unknown, key: string) => (Array.isArray(v) ? v.map((x) => (x as Record<string, unknown>)?.[key]).filter((a): a is string => typeof a === "string") : []);
  let addresses: string[]; let feedbackId: string | undefined; let bounceType: string | null = null; let occurred: string | null = null;
  if (kind === "bounce") {
    addresses = list(m.bounce?.bouncedRecipients, "emailAddress"); feedbackId = m.bounce?.feedbackId; bounceType = typeof m.bounce?.bounceType === "string" ? m.bounce.bounceType : null; occurred = m.bounce?.timestamp ?? null;
  } else if (kind === "complaint") {
    addresses = list(m.complaint?.complainedRecipients, "emailAddress"); feedbackId = m.complaint?.feedbackId; occurred = m.complaint?.timestamp ?? null;
  } else {
    addresses = Array.isArray(m.mail?.destination) ? m.mail.destination.filter((a: unknown): a is string => typeof a === "string") : []; feedbackId = undefined; occurred = m.mail?.timestamp ?? null;
  }
  addresses = addresses.slice(0, 50);
  if (addresses.length === 0) return null;
  const id = typeof feedbackId === "string" && feedbackId.length > 0 ? feedbackId.slice(0, 200) : `sns-${snsMessageId}`.slice(0, 200);   // a reject has no feedback id: the SNS message id identifies the delivery
  const when = typeof occurred === "string" && !Number.isNaN(Date.parse(occurred)) ? new Date(occurred).toISOString() : null;
  return { kind, feedbackId: id, messageId, bounceType, addresses, occurred: when };
}

export async function runEmailEvents(deps: EmailEventDeps, event: { Records: Array<{ EventSource?: string; Sns?: { TopicArn?: string; Message?: string; MessageId?: string } }> }): Promise<EmailEventResult> {
  const log = deps.log ?? ((record) => console.log(JSON.stringify(record)));
  if (deps.dbSetRole !== undefined && !SAFE_ROLE.test(deps.dbSetRole)) throw new Error("The database role is malformed.");
  let processed = 0, suppressed = 0, ignored = 0;
  for (const record of event.Records) {
    const sns = record.Sns;
    if (!sns || sns.TopicArn !== deps.topicArn || typeof sns.Message !== "string") { ignored++; continue; }
    let parsed: Parsed | null = null;
    try { parsed = parseSesEvent(JSON.parse(sns.Message), String(sns.MessageId ?? "")); } catch { parsed = null; }
    if (!parsed) { ignored++; continue; }
    const client = await deps.db.connect();
    let broken = false;
    try {
      await client.query("begin");
      try {
        if (deps.dbSetRole) await client.query(`set local role ${deps.dbSetRole}`);
        const r = await client.query("select ogevia_api.system_email_event($1,$2,$3,$4,$5::text[],$6::timestamptz) as r", [parsed.kind, parsed.feedbackId, parsed.messageId, parsed.bounceType, parsed.addresses, parsed.occurred]);
        await client.query("commit");
        const out = r.rows[0]?.r as { events?: number; suppressed?: number } | undefined;
        processed += out?.events ?? 0; suppressed += out?.suppressed ?? 0;
      } catch (error) { await client.query("rollback"); throw error; }
    } catch (error) {
      broken = !(error as { code?: unknown })?.code;
      log({ action: "email_event", outcome: "database_error", sqlState: typeof (error as { code?: unknown })?.code === "string" ? (error as { code: string }).code : undefined });
      throw error;
    } finally { client.release(broken ? true : undefined); }
  }
  log({ action: "email_event", records: event.Records.length, processed, suppressed, ignored });
  return { processed, suppressed, ignored };
}
