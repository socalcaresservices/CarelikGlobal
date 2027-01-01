import type { ConnectionSource } from "./db";
import { runSmsSweep, type SmsSender } from "./sms";

/**
 * The scheduled notification run (0113). An EventBridge rule invokes the API Lambda with { "ogevia-task": "notify-sweep" }. Two jobs, both safe to repeat:
 *   1. for agencies with auto-notify on, create the cover-shift notifications for shifts that need cover inside their window (ogevia_api.system_cover_notify_*);
 *   2. when an email sender is wired, claim due deliveries, send each through the email Lambda and record the outcome (retry/failure rules live in the database).
 * Logging policy (same as the API): counts and error codes only. Never an address, name, subject or message body.
 */
export const NOTIFY_SWEEP_TASK = "notify-sweep";

export function isNotifySweepEvent(event: unknown): boolean {
  return typeof event === "object" && event !== null && (event as Record<string, unknown>)["ogevia-task"] === NOTIFY_SWEEP_TASK
    && !("routeKey" in event) && !("requestContext" in event);
}

export interface EmailMessage { readonly to: string; readonly subject: string; readonly text: string; readonly html: string; readonly deliveryId: string }
export type EmailResult = { readonly ok: true; readonly messageId: string } | { readonly ok: false; readonly error: string; readonly transient: boolean };
export type SendEmail = (message: EmailMessage) => Promise<EmailResult>;

export interface NotifyDeps {
  readonly db: ConnectionSource;
  readonly dbSetRole?: string | undefined;
  readonly sendEmail?: SendEmail | undefined;
  /** The text sender (the mock until the owner approves a live sender). When present, the run also escalates unfilled shifts and sends due texts. */
  readonly sms?: SmsSender | undefined;
  readonly appOrigin?: string | undefined;
  readonly log?: (record: Record<string, unknown>) => void;
}
export interface NotifyResult { readonly readinessIssues?: number; readonly digestSent?: number; readonly organizations: number; readonly shiftsNotified: number; readonly notifications: number; readonly blockedShifts: number; readonly claimed: number; readonly sent: number; readonly retried: number; readonly failed: number; readonly failedOrganizations: number; readonly escalated?: number; readonly smsSent?: number; readonly smsFailed?: number; readonly familySigningQueued?: number; readonly familySigningSent?: number }

const SAFE_ROLE = /^[a-z_][a-z0-9_]{0,62}$/;
const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

/** The message shown to the caregiver: the stored title and body, and one link back into the app. No client detail is ever in either. */
export function composeEmail(row: { to_email: string; subject: string; body: string; link: string | null; delivery_id: string }, appOrigin: string): EmailMessage {
  const url = row.link ? `${appOrigin}${row.link}` : appOrigin;
  const text = `${row.body}\n\nView shift: ${url}\n\nYou receive this because cover-shift emails are on for your agency. You can turn them off in Notifications > Preferences.`;
  const html = `<!doctype html><html lang="en"><body style="font-family:Arial,Helvetica,sans-serif;color:#1d2a2e;line-height:1.5"><p style="font-size:18px;font-weight:700">${esc(row.subject)}</p><p>${esc(row.body).replace(/\r?\n/g, "<br>")}</p><p><a href="${esc(url)}" style="display:inline-block;padding:12px 20px;background:#0f5f66;color:#ffffff;text-decoration:none;border-radius:6px">View shift</a></p><p style="font-size:12px;color:#4a5a5f">You receive this because cover-shift emails are on for your agency. You can turn them off in Notifications &gt; Preferences.</p></body></html>`;
  return { to: row.to_email, subject: row.subject, text, html, deliveryId: row.delivery_id };
}

/** Dates read 12/29/2026 in emails as in the app (OD-1229-02). */
const usDates = (s: string) => s.replace(/(\d{4})-(\d{2})-(\d{2})/g, "$2/$3/$1");

/** The daily coverage digest (0128): counts, client codes, dates and what to fix. No name, address, ZIP or contact. One link back to the Coverage Readiness page. */
export function composeCoverageDigest(row: { to_email: string; delivery_id: string; report_date: string | Date; blocking_count: number; warning_count: number; shifts_affected: number; rows: Array<Record<string, any>>; agency_name?: string }, appOrigin: string): EmailMessage {
  const date = usDates(typeof row.report_date === "string" ? row.report_date.slice(0, 10) : row.report_date.toISOString().slice(0, 10));
  const url = `${appOrigin}/coverage-readiness`;
  const lines = (row.rows ?? []).slice(0, 25).map((r) => `${r.severity === "blocking" ? "FIX" : "Note"} · ${usDates(String(r.startsAt ?? "all shifts")).replace("T", " ")} · ${r.clientCode ?? "agency"} · ${r.title}. ${r.fix}`);
  const more = (row.rows ?? []).length > 25 ? `\n…and ${(row.rows ?? []).length - 25} more in the app.` : "";
  const subject = `Coverage Readiness: ${row.blocking_count} problem${row.blocking_count === 1 ? "" : "s"} stop open-shift alerts (${date})`;
  const text = `${row.agency_name ?? "Your agency"}: ${row.blocking_count} problem${row.blocking_count === 1 ? "" : "s"} will stop open-shift alerts reaching caregivers, and ${row.warning_count} other note${row.warning_count === 1 ? "" : "s"}, across ${row.shifts_affected} shift${row.shifts_affected === 1 ? "" : "s"}.\n\n${lines.join("\n")}${more}\n\nFix them here: ${url}\n\nThis report is sent because the agency owner turned the daily coverage report on.`;
  const html = `<!doctype html><html lang="en"><body style="font-family:Arial,Helvetica,sans-serif;color:#1d2a2e;line-height:1.5"><p style="font-size:18px;font-weight:700">${esc(subject)}</p><p>${esc(text).replace(/\r?\n/g, "<br>")}</p></body></html>`;
  return { to: row.to_email, subject, text, html, deliveryId: row.delivery_id };
}

/** 0143 (R65): the email to a verified family signer. A count and one link to the portal sign-in; never a client name, caregiver, date, service or hours. */
export function composeFamilySigningEmail(row: { to_email: string; delivery_id: string; awaiting: number }, appOrigin: string, language: "en" | "es" = "en"): EmailMessage {
  const n = Math.max(1, Number(row.awaiting) || 1);
  const es = language === "es";
  const subject = es ? (n === 1 ? "Una visita espera su firma" : `${n} visitas esperan su firma`) : (n === 1 ? "A visit is waiting for your signature" : `${n} visits are waiting for your signature`);
  const url = `${appOrigin}/portal`;
  const line = es ? (n === 1 ? "Una visita espera su revisión y firma." : `${n} visitas esperan su revisión y firma.`) : (n === 1 ? "A visit is waiting for your review and signature." : `${n} visits are waiting for your review and signature.`);
  const cta = es ? "Inicie sesión para revisar" : "Sign in to review";
  const why = es ? "Recibe este mensaje porque su agencia lo autorizó a firmar visitas completadas." : "You receive this because your agency authorized you to sign completed visits.";
  const text = `${line}\n\n${cta}: ${url}\n\n${why}`;
  const html = `<!doctype html><html lang="${es ? "es-US" : "en"}"><body style="font-family:Arial,Helvetica,sans-serif;color:#1d2a2e;line-height:1.5"><p style="font-size:18px;font-weight:700">${esc(subject)}</p><p>${esc(line)}</p><p><a href="${esc(url)}">${esc(cta)}</a></p><p style="font-size:12px;color:#556">${esc(why)}</p></body></html>`;
  return { to: row.to_email, subject, text, html, deliveryId: row.delivery_id };
}

export async function runNotifySweep(deps: NotifyDeps): Promise<NotifyResult> {
  const log = deps.log ?? ((record) => console.log(JSON.stringify(record)));
  if (deps.dbSetRole !== undefined && !SAFE_ROLE.test(deps.dbSetRole)) throw new Error("The database role is malformed.");
  const inTx = async <T>(work: (query: (sql: string, params?: unknown[]) => Promise<{ rows: any[] }>) => Promise<T>): Promise<T> => {
    const client = await deps.db.connect();
    let broken = false;
    try {
      await client.query("begin");
      try {
        if (deps.dbSetRole) await client.query(`set local role ${deps.dbSetRole}`);
        const result = await work((sql, params) => client.query(sql, params));
        await client.query("commit");
        return result;
      } catch (error) { await client.query("rollback"); throw error; }
    } catch (error) {
      broken = !(error as { code?: unknown })?.code;
      throw error;
    } finally { client.release(broken ? true : undefined); }
  };
  const sqlState = (error: unknown) => { const c = (error as { code?: unknown })?.code; return typeof c === "string" && /^[0-9A-Z]{5}$/.test(c) ? { sqlState: c } : {}; };

  const orgs = await inTx(async (query) => (await query("select ogevia_api.system_cover_notify_orgs() as id")).rows.map((r) => r.id as string));
  let shifts = 0, notifications = 0, blockedShifts = 0, failedOrganizations = 0;
  for (const org of orgs) {
    try {
      const r = await inTx(async (query) => (await query("select ogevia_api.system_cover_notify_org($1) as r", [org])).rows[0]?.r as Record<string, any>);
      shifts += Number(r?.shifts ?? 0); notifications += Number(r?.notified ?? 0);
      // shifts left for a person: no office chosen, incomplete service address, or the office's alerts turned off (counts only)
      blockedShifts += Object.values((r?.blocked ?? {}) as Record<string, number>).reduce((n, v) => n + Number(v), 0);
    } catch (error) {
      failedOrganizations += 1;
      log({ level: "error", task: NOTIFY_SWEEP_TASK, status: "organization_failed", ...sqlState(error) });
    }
  }

  // 0128: Coverage Readiness. Check every open shift in the window and write the daily report. Only reads and records problems: it never sends, changes or blocks an alert. A database
  // without 0128 simply has no such function; that is not an error for the alert run.
  let readinessIssues = 0;
  try {
    const covOrgs = await inTx(async (query) => (await query("select ogevia_api.system_coverage_scan_orgs() as id")).rows.map((r) => r.id as string));
    for (const org of covOrgs) {
      try {
        const r = await inTx(async (query) => (await query("select ogevia_api.system_coverage_scan_org($1) as r", [org])).rows[0]?.r as Record<string, any>);
        readinessIssues += Number(r?.blocking ?? 0) + Number(r?.warning ?? 0);
      } catch (error) { log({ level: "error", task: NOTIFY_SWEEP_TASK, status: "coverage_scan_failed", ...sqlState(error) }); }
    }
  } catch (error) {
    if ((error as { code?: unknown })?.code !== "42883") log({ level: "error", task: NOTIFY_SWEEP_TASK, status: "coverage_scan_unavailable", ...sqlState(error) });
  }
  let digestSent = 0;
  if (deps.sendEmail && deps.appOrigin) {
    try {
      for (let batch = 0; batch < 2; batch++) {
        const due = await inTx(async (query) => (await query("select * from ogevia_api.system_coverage_digest_claim(10)")).rows);
        if (due.length === 0) break;
        for (const row of due) {
          let result: EmailResult;
          try { result = await deps.sendEmail(composeCoverageDigest(row, deps.appOrigin)); }
          catch { result = { ok: false, error: "send_failed", transient: true }; }
          try {
            const state = await inTx(async (query) => (await query("select ogevia_api.system_coverage_digest_record($1,$2,$3,$4) as s", [
              row.delivery_id, result.ok ? "sent" : result.transient ? "transient" : "permanent", result.ok ? result.messageId : null, result.ok ? null : result.error])).rows[0]?.s as string);
            if (state === "sent") digestSent += 1;
          } catch (error) { log({ level: "error", task: NOTIFY_SWEEP_TASK, status: "digest_record_failed", ...sqlState(error) }); }
        }
      }
    } catch (error) { if ((error as { code?: unknown })?.code !== "42883") log({ level: "error", task: NOTIFY_SWEEP_TASK, status: "digest_failed", ...sqlState(error) }); }
  }

  // 0143 (R65): missing-signature reminders for authorised family signers. The database writes the ledger (one row per visit, signer and stage) and queues at most one email per person;
  // a database without 0143 has no such function, which is not an error. Counts only in the log.
  let familySigningQueued = 0, familySigningSent = 0;
  try {
    familySigningQueued = Number((await inTx(async (query) => (await query("select ogevia_api.system_family_signing_run() as r")).rows[0]?.r as { queued?: number }))?.queued ?? 0);
    if (deps.sendEmail && deps.appOrigin) {
      for (let batch = 0; batch < 2; batch++) {
        const due = await inTx(async (query) => (await query("select * from ogevia_api.system_family_signing_email_claim(20)")).rows);
        if (due.length === 0) break;
        for (const row of due) {
          let result: EmailResult;
          // The person's own language (0144). Any failure to read it (function missing, database error) sends English rather than dropping or delaying the reminder.
          const language = await inTx(async (query) => (await query("select ogevia_api.system_family_signing_email_language($1) as l", [row.delivery_id])).rows[0]?.l as string).then((l) => (l === "es" ? "es" as const : "en" as const), () => "en" as const);
          try { result = await deps.sendEmail(composeFamilySigningEmail(row, deps.appOrigin, language)); }
          catch { result = { ok: false, error: "send_failed", transient: true }; }
          try {
            const state = await inTx(async (query) => (await query("select ogevia_api.system_family_signing_email_record($1,$2,$3,$4) as s", [
              row.delivery_id, result.ok ? "sent" : result.transient ? "transient" : "permanent", result.ok ? result.messageId : null, result.ok ? null : result.error])).rows[0]?.s as string);
            if (state === "sent") familySigningSent += 1;
          } catch (error) { log({ level: "error", task: NOTIFY_SWEEP_TASK, status: "family_signing_record_failed", ...sqlState(error) }); }
        }
      }
    }
  } catch (error) { if ((error as { code?: unknown })?.code !== "42883") log({ level: "error", task: NOTIFY_SWEEP_TASK, status: "family_signing_failed", ...sqlState(error) }); }

  let claimed = 0, sent = 0, retried = 0, failed = 0;
  if (deps.sendEmail && deps.appOrigin) {
    for (let batch = 0; batch < 3; batch++) {
      const due = await inTx(async (query) => (await query("select * from ogevia_api.system_email_claim(20)")).rows);
      if (due.length === 0) break;
      claimed += due.length;
      for (const row of due) {
        let result: EmailResult;
        try { result = await deps.sendEmail(composeEmail(row, deps.appOrigin)); }
        catch { result = { ok: false, error: "send_failed", transient: true }; }
        try {
          const state = await inTx(async (query) => (await query("select ogevia_api.system_email_record($1,$2,$3,$4) as s", [
            row.delivery_id, result.ok ? "sent" : result.transient ? "transient" : "permanent", result.ok ? result.messageId : null, result.ok ? null : result.error])).rows[0]?.s as string);
          if (state === "sent") sent += 1; else if (state === "retry") retried += 1; else if (state === "failed") failed += 1;
        } catch (error) {
          // The mail may have gone out but the result was not recorded: the stale-claim rule re-offers it after 10 minutes (at-least-once, never silently lost).
          log({ level: "error", task: NOTIFY_SWEEP_TASK, status: "record_failed", ...sqlState(error) });
        }
      }
    }
  }
  let escalated = 0, smsSent = 0, smsFailed = 0;
  if (deps.sms) {
    try { escalated = Number((await inTx(async (query) => (await query("select ogevia_api.system_sms_escalate_orgs() as n")).rows[0]?.n)) ?? 0); }
    catch (error) { log({ level: "error", task: NOTIFY_SWEEP_TASK, status: "escalation_failed", ...sqlState(error) }); }
    try { const r = await runSmsSweep({ db: deps.db, dbSetRole: deps.dbSetRole, sender: deps.sms, log }); smsSent = r.sent; smsFailed = r.failed; }
    catch (error) { log({ level: "error", task: NOTIFY_SWEEP_TASK, status: "sms_failed", ...sqlState(error) }); }
  }
  const result: NotifyResult = { readinessIssues, digestSent, organizations: orgs.length, shiftsNotified: shifts, notifications, blockedShifts, claimed, sent, retried, failed, failedOrganizations, escalated, smsSent, smsFailed, familySigningQueued, familySigningSent };
  log({ level: failedOrganizations > 0 ? "error" : "info", task: NOTIFY_SWEEP_TASK, ...result });
  if (failedOrganizations > 0) throw new Error(`The notification run failed for ${failedOrganizations} of ${orgs.length} agencies.`);
  return result;
}
