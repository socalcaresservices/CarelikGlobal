import zipCities from "./us-zip-cities.json";
import { createCipheriv, createDecipheriv, createHash, randomBytes, randomInt, randomUUID } from "node:crypto";
import type { Queryable } from "@carelik/auth/server";
import { ApiError, storageUnavailable } from "./errors";
import { selectOfficeForCreate } from "./office-access";
import { MAX_IMPORT_BYTES, parseImportFile, type ImportKind } from "./import-file";
import { assertExportSize, buildReportCsv, REPORT_KEYS, sha256Hex, type ExportParams, type ReportKey } from "./exports";
import { signatureObjectKey, validateSignaturePng, type EvidenceStore } from "./evidence";
import type { SendEmail } from "./notify";
import { composeSignatureEmail } from "./signature-email";
import { composeSigninEmail } from "./signin-email";
import { hashLabelToken, labelContext, LABEL_CODE, LABEL_TOKEN, newLabelBatch, openLabelToken, renderSignaturePng, rowsToCsv, validateStrokes } from "./home-labels";
import { clientDocumentObjectKey, documentObjectKey, lateFormObjectKey, logoObjectKey, MAX_DOCUMENT_BYTES, MAX_LOGO_BYTES, validateDocumentFile, validateLogoFile } from "./documents";
import type { HttpApiEvent } from "./http";
import { renderPortalAttestation, sanitizeOfficeLook, type OfficeLook } from "@carelik/shared";
import type { IdentityAdmin } from "./identity";
import {
  date,
  idempotencyKey,
  oneOf,
  optionalDate,
  optionalUuid,
  parseBody,
  text,
  timestamp,
  uuid,
} from "./validate";

/** The language the inviter chose for an invitation (en or es). Anything else, or no body, is "not chosen": the message is then English unless the person already has a saved language. */
function bodyLanguage(event: HttpApiEvent): "en" | "es" | undefined {
  try { const v = parseBody(event.body, event.isBase64Encoded).language; return v === "en" || v === "es" ? v : undefined; } catch { return undefined; }
}

export interface RouteContext {
  readonly event: HttpApiEvent;
  /** Runs work in ONE transaction bound to the verified caller (begin_request(sub)). */
  tx<T>(work: (db: Queryable) => Promise<T>): Promise<T>;
  readonly evidence: EvidenceStore;
  /** Creates caregiver sign-ins and resends invitations (0025); database checks run first. */
  readonly identity: IdentityAdmin;
  /** The verified caller's Cognito sub (never taken from the request), where there is one. */
  readonly callerSub?: string;
  /** Sends one email (signing links). Absent where the environment has no email function. */
  readonly email?: { readonly send: SendEmail; readonly appOrigin: string };
}

export interface Route {
  readonly status?: number;
  /** Public routes are protected by a 256-bit opaque portal/offer token instead of Cognito. */
  readonly public?: boolean;
  /** Mutating routes require an Idempotency-Key header when the route handler consumes one. */
  readonly mutating: boolean;
  handle(ctx: RouteContext): Promise<unknown>;
}

const SIGNER_ROLES = ["client", "parent", "guardian", "authorized_representative"] as const;
const FAMILY_RELATIONSHIPS = ["client_self", "mother", "father", "legal_guardian", "authorised_representative", "other"] as const;
/** 0141: how a family member is related to the client, and whether the agency lets them sign. The relationship never implies signing authority. */
const familyDetails = (rel: unknown, other: unknown, sign: unknown) => {
  const relationship = oneOf(rel, "relationship", FAMILY_RELATIONSHIPS);
  const relationshipOther = relationship === "other" ? text(other, "relationshipOther", 100, { required: true })! : null;
  const canSign = sign === undefined ? false : booleanValue(sign, "canSign");
  return { relationship, relationshipOther, canSign };
};
const METHODS = ["draw", "assisted_mark", "typed", "verbal", "unable_to_confirm"] as const;
const VISIT_STATUSES = ["draft", "awaiting_signature", "signed", "administrator_review", "corrected", "voided"] as const;
const CARE_REQUEST_STATUSES = ["requested", "offering", "accepted_pending_assignment", "assigned", "coverage_needed", "client_cancelled", "filled", "closed"] as const;
/** Care requests from a family link may not be longer than 8 hours (0135 enforces the same limit in the database). */
const MAX_REQUEST_MS = 8 * 3_600_000;
const MAX_REQUEST_MESSAGE = "Maximum request length is 8 hours.";
const OPAQUE_TOKEN = /^[0-9a-f]{64}$/i;
const opaqueToken = (value: unknown, name = "token") => {
  if (typeof value !== "string" || !OPAQUE_TOKEN.test(value)) throw new ApiError(400, "bad_request", `${name} is invalid.`);
  return value.toLowerCase();
};
const booleanValue = (value: unknown, name: string) => {
  if (typeof value !== "boolean") throw new ApiError(400, "bad_request", `${name} must be true or false.`);
  return value;
};
/** Wave 1 (0050): the wording the caregiver attests to is versioned; the server, not the browser, names the version. */
const ATTESTATION_VERSION = "attest-v1";
const newOpaqueToken = () => randomBytes(32).toString("hex");
const hashOpaqueToken = (token: string) => createHash("sha256").update(token, "hex").digest("hex");

/** The one-time code is bound to its link: SHA-256 of "<token hash>:<6 digits>". */
const confirmationCodeHash = (tokenHash: string, code: string) => createHash("sha256").update(`${tokenHash}:${code}`).digest("hex");
const confirmationCode = (value: unknown) => {
  if (typeof value !== "string" || !/^\d{6}$/.test(value)) throw new ApiError(400, "bad_request", "Enter the 6-digit code you were given by phone.");
  return value;
};
/** A UUID derived from a string, so a retried request reuses the same ids and object keys. */
const stableUuid = (seed: string) => {
  const h = createHash("sha256").update(seed).digest();
  h[6] = (h[6]! & 0x0f) | 0x40;
  h[8] = (h[8]! & 0x3f) | 0x80;
  const x = h.subarray(0, 16).toString("hex");
  return `${x.slice(0, 8)}-${x.slice(8, 12)}-${x.slice(12, 16)}-${x.slice(16, 20)}-${x.slice(20, 32)}`;
};
/** Maps a public confirmation status to the response the recipient sees; 'ok' passes through. */
const publicConfirmationOrThrow = (row: Record<string, unknown> | undefined) => {
  switch (row?.status) {
    case "ok":
      return row;
    case "wrong_code":
      throw new ApiError(422, "wrong_code", `That code is not correct. ${row.attemptsLeft ?? 0} attempts left.`);
    case "locked":
      throw new ApiError(423, "locked", "This link is locked after too many wrong codes. Ask the agency for a new link.");
    default:
      throw new ApiError(404, "not_found", "This link is not valid any more. Ask the agency for a new link.");
  }
};

const BACKGROUNDS = ["light", "white", "gray", "dark"] as const;
const ACCENTS = ["teal", "blue", "indigo", "plum", "rust"] as const;
const DENSITIES = ["comfortable", "compact"] as const;
const TEXT_SIZES = ["standard", "large"] as const;
const CHART_TYPES = ["bar", "line", "donut"] as const;
const LAYOUTS = ["standard", "minimal"] as const;
/** organizationId plus the six appearance choices; an absent or null choice means "follow the next level". */
function appearanceArgs(body: Record<string, unknown>) {
  const pick = <T extends string>(value: unknown, name: string, allowed: readonly T[]) => (value === undefined || value === null ? null : oneOf(value, name, allowed));
  return [
    uuid(body.organizationId, "organizationId"),
    pick(body.background, "background", BACKGROUNDS), pick(body.accent, "accent", ACCENTS), pick(body.density, "density", DENSITIES),
    pick(body.textSize, "textSize", TEXT_SIZES), pick(body.chartType, "chartType", CHART_TYPES), pick(body.layout, "layout", LAYOUTS),
  ];
}

const camel = (key: string) => key.replace(/_([a-z0-9])/g, (_, c: string) => c.toUpperCase());
/** snake_case DB row -> camelCase JSON. Values are passed through unchanged. */
export function toCamel(row: unknown): Record<string, unknown> {
  return Object.fromEntries(Object.entries(row as Record<string, unknown>).map(([k, v]) => [camel(k), v]));
}

/** The Wave 1 outcome fields (confirmed/billable minutes, authorization left, method, review reasons, rule used) added to a confirm result. */
async function withOutcome(db: Queryable, visit: string, result: Record<string, unknown> | undefined) {
  if (!result) return result;
  const [outcome] = await rows(db, "select * from ogevia_api.get_visit_outcome($1)", [visit]);
  return outcome ? { ...result, outcome } : result;
}

/**
 * 0133: a shift longer than 12 hours is accepted only when the request says so explicitly (`confirmLongShift: true`), the same confirmation the screens ask for. The flag is validated
 * before any work, and sets a transaction-local setting the database's length guard reads; without it the guard refuses the write (HTTP 422 `shift_too_long`).
 */
function longShiftTx(tx: RouteContext["tx"], body: Record<string, unknown>): RouteContext["tx"] {
  const flag = body.confirmLongShift;
  if (flag !== undefined && typeof flag !== "boolean") throw new ApiError(422, "validation_failed", "confirmLongShift must be true or false.");
  return (work) => tx(async (db) => { if (flag === true) await db.query("select set_config('ogevia.allow_long_shift', 'on', true)"); return work(db); });
}

async function rows(db: Queryable, sql: string, params: unknown[]) {
  return (await db.query(sql, params)).rows.map(toCamel);
}

/** Lower-case, single-spaced, accent-free name part so "  Ana  " and "ana" compare equal. */
const nameKey = (...parts: unknown[]) =>
  parts.filter((x): x is string => typeof x === "string" && x.trim() !== "").join(" ").normalize("NFKD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/\s+/g, " ").trim();

/** Ids whose normalized name (first+last, or preferred+last) is shared with another record in the same list. Names stay inside the API; only the boolean leaves. */
export function duplicateNameIds(people: ReadonlyArray<{ id: string; names: string[] }>): Set<string> {
  const owners = new Map<string, Set<string>>();
  for (const p of people) for (const k of new Set(p.names.filter(Boolean))) (owners.get(k) ?? owners.set(k, new Set()).get(k)!).add(p.id);
  const out = new Set<string>();
  for (const ids of owners.values()) if (ids.size > 1) for (const id of ids) out.add(id);
  return out;
}

/** Per-agency duplicate-name sets for clients (legal names; empty unless the caller may read names) and caregivers. Failure to read means no flag, never an error. */
async function duplicateNames(db: Queryable, org: string, which: { clients?: boolean; caregivers?: boolean }) {
  const safe = async (sql: string) => {
    await db.query("savepoint dup_names");
    try {
      const r = await rows(db, sql, [org]);
      await db.query("release savepoint dup_names");
      return r;
    } catch {
      await db.query("rollback to savepoint dup_names");
      return [];
    }
  };
  const clients = which.clients ? duplicateNameIds((await safe("select * from ogevia_api.list_clients($1)")).map((c) => ({ id: String(c.clientId), names: [nameKey(c.legalFirstName, c.legalLastName)] }))) : new Set<string>();
  const caregivers = which.caregivers ? duplicateNameIds((await safe("select * from ogevia_api.list_caregivers($1)")).map((c) => ({ id: String(c.caregiverRecordId), names: [nameKey(c.firstName, c.lastName), nameKey(c.preferredName, c.lastName)] }))) : new Set<string>();
  return { clients, caregivers };
}
/**
 * Names for administrator rows that carry only ids and codes (the issue list, shifts to reconcile). Built from the SAME permission-checked functions the
 * client directory and the care team use: a caller without clients.names.read gets no client names (the directory returns null), and a caller who may not
 * open the care team gets no caregiver names (the guard refuses and the savepoint turns that into "no names"). Nothing here widens who sees a name; rows
 * keep their codes. Look-ups are by id, or by the agency-unique code where the source row has no id.
 */
async function nameDirectory(db: Queryable, org: string) {
  const safe = async (sql: string) => {
    await db.query("savepoint name_dir");
    try {
      const r = await rows(db, sql, [org]);
      await db.query("release savepoint name_dir");
      return r;
    } catch {
      await db.query("rollback to savepoint name_dir");
      return [];
    }
  };
  const clientRows = await safe("select * from ogevia_api.list_client_directory($1)");
  const cgRows = await safe("select * from ogevia_api.list_caregivers($1)");
  const clientDup = duplicateNameIds(clientRows.map((c) => ({ id: String(c.clientId), names: [nameKey(c.legalFirstName, c.legalLastName)] })));
  const cgDup = duplicateNameIds(cgRows.map((c) => ({ id: String(c.caregiverRecordId), names: [nameKey(c.firstName, c.lastName), nameKey(c.preferredName, c.lastName)] })));
  type Named = { name: string; duplicate: boolean };
  const clientsById = new Map<string, Named>();
  const clientsByCode = new Map<string, Named>();
  const clientsByAlias = new Map<string, Named>();
  const aliasCount = new Map<string, number>();
  for (const c of clientRows) {
    const name = [c.legalFirstName, c.legalLastName].filter((x) => typeof x === "string" && x !== "").join(" ");
    if (!name) continue;
    const named = { name, duplicate: clientDup.has(String(c.clientId)) };
    clientsById.set(String(c.clientId), named);
    clientsByCode.set(String(c.clientCode), named);
    // Some rows carry the alias caregivers see (caregiver_display_code) in place of the real code; it identifies a client only when no other client shares it.
    if (typeof c.caregiverDisplayCode === "string" && c.caregiverDisplayCode) aliasCount.set(c.caregiverDisplayCode, (aliasCount.get(c.caregiverDisplayCode) ?? 0) + 1);
    if (typeof c.caregiverDisplayCode === "string" && c.caregiverDisplayCode) clientsByAlias.set(c.caregiverDisplayCode, named);
  }
  for (const [alias, n] of aliasCount) if (n > 1 || clientsByCode.has(alias)) clientsByAlias.delete(alias);
  const cgById = new Map<string, Named>();
  const cgByCode = new Map<string, Named>();
  for (const c of cgRows) {
    const name = `${c.firstName} ${c.lastName}${c.preferredName ? ` ("${c.preferredName}")` : ""}`;
    const named = { name, duplicate: cgDup.has(String(c.caregiverRecordId)) };
    cgById.set(String(c.caregiverRecordId), named);
    cgByCode.set(String(c.caregiverCode), named);
  }
  return {
    client: (id: unknown, code: unknown) => (typeof id === "string" && clientsById.get(id)) || (typeof code === "string" && (clientsByCode.get(code) ?? clientsByAlias.get(code))) || null,
    caregiver: (id: unknown, code: unknown) => (typeof id === "string" && cgById.get(id)) || (typeof code === "string" && cgByCode.get(code)) || null,
  };
}
/** Adds clientName / duplicateName / caregiverName / caregiverDuplicateName where the caller may see them; the codes stay on the row. */
function withNames<T extends Record<string, unknown>>(list: T[], dir: Awaited<ReturnType<typeof nameDirectory>>) {
  return list.map((r) => {
    const c = dir.client(r.clientId, r.clientCode);
    const g = dir.caregiver(r.caregiverRecordId, r.caregiverCode);
    return { ...r, ...(c ? { clientName: c.name, duplicateName: c.duplicate } : {}), ...(g ? { caregiverName: g.name, caregiverDuplicateName: g.duplicate } : {}) };
  });
}

/** Walks a response and adds clientName / duplicateName beside every object that carries a clientCode (or clientId), for administrator lists; the codes stay. */
export function withClientNames<T>(value: T, dir: Pick<Awaited<ReturnType<typeof nameDirectory>>, "client">): T {
  const walk = (v: unknown): unknown => {
    if (Array.isArray(v)) return v.map(walk);
    // A Date is an object but not a record: rebuilding it turned every timestamptz column into `{}`. It is returned as it is and serializes as an ISO string.
    if (v instanceof Date) return v;
    if (v && typeof v === "object") {
      const o = v as Record<string, unknown>;
      const out: Record<string, unknown> = {};
      for (const [k, x] of Object.entries(o)) out[k] = walk(x);
      if (typeof o.clientCode === "string" || typeof o.clientId === "string") {
        const c = dir.client(o.clientId, o.clientCode);
        if (c) { out.clientName = c.name; out.duplicateName = c.duplicate; }
      }
      return out;
    }
    return v;
  };
  return walk(value) as T;
}

/** Adds duplicateName (client) and caregiverDuplicateName to rows that show a name; ids come from the row. */
function flagDuplicates<T extends Record<string, unknown>>(list: T[], d: { clients: Set<string>; caregivers: Set<string> }, o: { client?: boolean; caregiver?: boolean }) {
  return list.map((r) => ({
    ...r,
    ...(o.client ? { duplicateName: r.clientName != null && typeof r.clientId === "string" && d.clients.has(r.clientId) } : {}),
    ...(o.caregiver ? { caregiverDuplicateName: r.caregiverName != null && typeof r.caregiverRecordId === "string" && d.caregivers.has(r.caregiverRecordId) } : {}),
  }));
}

/**
 * Runs a Family Portal (0135, pending) query. Where the migration is not applied yet the function does not exist (42883): the savepoint is rolled back and
 * null is returned so the caller keeps the earlier behaviour. Every other error, including an invalid link, is rethrown unchanged.
 */
async function ifFamilyPortalMigrated<T>(db: Queryable, run: () => Promise<T>): Promise<T | null> {
  await db.query("savepoint family_portal");
  try {
    const result = await run();
    await db.query("release savepoint family_portal");
    return result;
  } catch (error) {
    await db.query("rollback to savepoint family_portal");
    if ((error as { code?: string }).code === "42883") return null;
    throw error;
  }
}

/** The first row of a one-row result (a jsonb or uuid scalar), typed loosely because the database already shaped it. */
async function first(db: Queryable, sql: string, params: unknown[]): Promise<Record<string, any>> {
  return (await db.query(sql, params)).rows[0] as Record<string, any>;
}

const CLIENT_STATUSES = ["active", "inactive", "discharged"] as const;
/** 0054: Applicant, Interview, Offer, Onboarding, Pending documents, Approved ("ready"), Active, Inactive. */
const CAREGIVER_STATUSES = ["applicant", "interview", "offer", "onboarding", "pending_documents", "ready", "active", "inactive"] as const;
const NEW_CAREGIVER_STATUSES = ["applicant", "onboarding", "ready", "active"] as const;
/**
 * B8: a save never silently replaces someone else's change. The caller sends the updatedAt it was looking at; if the record has
 * moved on and does not already hold what is being saved (a retry of a save that did work), the save is refused.
 * The transaction lock makes two such saves of one record take turns.
 */
async function refuseIfChanged(db: Queryable, list: string, org: string, idKey: string, id: string, expected: string, alreadySaved: (current: Record<string, any>) => boolean) {
  await db.query("select pg_advisory_xact_lock(hashtextextended($1, 0))", [`record:${id}`]);
  const current = (await rows(db, list, [org])).find((r) => r[idKey] === id) as Record<string, any> | undefined;
  if (current && new Date(current.updatedAt).getTime() !== new Date(expected).getTime() && !alreadySaved(current))
    throw new ApiError(409, "conflict", "Someone else changed this record. Reload the page to see their change, then save again.");
}
/** B8 for sets that are replaced whole (offices, counties): refused when the stored set is neither what the screen started from nor already what it is saving. */
async function refuseIfSetChanged(db: Queryable, org: string, record: string, facet: "caregiverOffices" | "caregiverCounties" | "clientOffices", field: "officeId" | "county", expected: string[], saving: string[]) {
  await db.query("select pg_advisory_xact_lock(hashtextextended($1, 0))", [`record:${record}`]);
  const idKey = facet === "clientOffices" ? "clientId" : "caregiverRecordId";
  const facets = (await first(db, "select ogevia_api.list_people_facets($1) as f", [org])).f as Record<string, Record<string, string>[]>;
  const current = (facets[facet] ?? []).filter((r) => r[idKey] === record).map((r) => r[field]!);
  const same = (a: string[], b: string[]) => a.length === b.length && a.every((x) => b.includes(x));
  if (!same(current, expected) && !same(current, saving))
    throw new ApiError(409, "conflict", "Someone else changed this record. Reload the page to see their change, then save again.");
}
const changedElsewhere = () => new ApiError(409, "conflict", "Someone else changed this record. Reload the page to see their change, then save again.");
/**
 * B8 by value, for the parts of a caregiver profile that have no version of their own (contact email, hire date, home location,
 * travel preference): the screen sends what it started from; the save is refused when what is stored is neither that nor already
 * what is being saved (a retry of a save that worked). Nothing is sent by older screens, and then nothing is checked.
 */
/** 0181 is applied on this database (code is deployed before the migration). */
const hasReinstatement = async (db: Queryable) =>
  ((await db.query("select to_regprocedure('ogevia_api.record_caregiver_reinstatement(uuid,uuid,date,text[],text)') is not null as ok")).rows[0] as { ok: boolean }).ok;

async function refuseIfValueChanged<T>(db: Queryable, record: string, read: () => Promise<T | undefined>, expected: T, saving: T, same: (a: T, b: T) => boolean) {
  await db.query("select pg_advisory_xact_lock(hashtextextended($1, 0))", [`record:${record}`]);
  // The comparison is a read the caller may not be allowed to make (or that an older database does not have). Such a read must not
  // stop a save the caller IS allowed to make, so it is tried apart and, if it fails, the save goes on under its own checks as before.
  let now: T | undefined;
  await db.query("savepoint b8_read");
  try { now = await read(); await db.query("release savepoint b8_read"); } catch { await db.query("rollback to savepoint b8_read"); return; }
  if (now !== undefined && !same(now, expected) && !same(now, saving)) throw changedElsewhere();
}
const sameText = (a: string | null | undefined, b: string | null | undefined) => (a ?? "").trim().toLowerCase() === (b ?? "").trim().toLowerCase();
/** 0179: whether the signed-in caregiver visits without a shift or a reason. False until the database has the rule. */
/** 0182: a caregiver's own hire type on each of their own memberships, so the screen can land Direct Hire on My Schedule and EOR on My clients. Read only when the function exists. */
async function addOwnHireType(db: Queryable, memberships: Array<Record<string, unknown>>): Promise<void> {
  if ((await first(db, "select to_regprocedure('ogevia_api.my_hire_type(uuid)') is not null as ok", [])).ok !== true) return;
  for (const m of memberships) {
    if (m.role === "caregiver") m.hireType = (await first(db, "select ogevia_api.my_hire_type($1) as hire_type", [m.organizationId])).hire_type ?? null;
  }
}
async function scheduleFree(db: Queryable, org: string): Promise<boolean> {
  if ((await first(db, "select to_regprocedure('ogevia_api.is_schedule_free(uuid)') is not null as ok", [])).ok !== true) return false;
  return (await first(db, "select ogevia_api.is_schedule_free($1) as ok", [org])).ok === true;
}
/** The optional list a screen says it started from; absent means an older screen, accepted as before. */
function expectedList(value: unknown, name: string): string[] | null {
  if (value === undefined || value === null) return null;
  if (!Array.isArray(value) || value.length > 80) throw new ApiError(400, "bad_request", `${name} must be a short list`);
  return value.map((x) => text(x, name, 40, { required: true })!);
}
function caregiverNames(body: Record<string, unknown>) {
  return {
    first: text(body.firstName, "firstName", 80, { required: true }),
    last: text(body.lastName, "lastName", 80, { required: true }),
    preferred: text(body.preferredName, "preferredName", 80),
  };
}
function wholeNumber(value: unknown, name: string, min: number, max: number): number {
  if (typeof value !== "number" || !Number.isInteger(value) || value < min || value > max) {
    throw new ApiError(400, "bad_request", `${name} must be a whole number from ${min} to ${max}.`);
  }
  return value;
}
function clientDetails(body: Record<string, unknown>) {
  return {
    org: uuid(body.organizationId, "organizationId"),
    first: text(body.firstName, "firstName", 80, { required: true }),
    last: text(body.lastName, "lastName", 80, { required: true }),
    city: text(body.city, "city", 80),
    type: optionalUuid(body.clientTypeId, "clientTypeId"),
    label: text(body.caregiverLabel, "caregiverLabel", 40),
  };
}
function authorizationTerms(body: Record<string, unknown>) {
  return {
    payer: text(body.payer, "payer", 120, { required: true }),
    minutes: wholeNumber(body.monthlyAuthorizedMinutes, "monthlyAuthorizedMinutes", 1, 44640),
    start: date(body.periodStart, "periodStart"),
    end: date(body.periodEnd, "periodEnd"),
    number: text(body.authorizationNumber, "authorizationNumber", 80),
    received: optionalDate(body.receivedDate, "receivedDate"),
    source: text(body.sourceReference, "sourceReference", 200),
  };
}
function outageNumber(value: unknown): number {
  const n = typeof value === "string" ? Number(value.replace(/^OUT-/i, "")) : value;
  if (typeof n !== "number" || !Number.isInteger(n) || n < 1 || n > 99_999_999) {
    throw new ApiError(400, "bad_request", "outageNumber must be the number printed on the outage visit record.");
  }
  return n;
}

function clockTime(value: unknown, name: string): string {
  if (typeof value !== "string" || !/^([01]\d|2[0-3]):[0-5]\d$/.test(value)) throw new ApiError(400, "bad_request", `${name} must be a time like 09:30.`);
  return value;
}
const q = (event: HttpApiEvent) => event.queryStringParameters ?? {};

function exportFilename(report: ReportKey, p: ExportParams): string {
  const month = p.monthStart ? p.monthStart.slice(0, 7) : "";
  switch (report) {
    case "monthly_chain": return `monthly-chain-${month}.csv`;
    case "client_service_calendar": return `client-service-calendar-${month}.csv`;
    case "monthly_service_reconciliation": return `monthly-service-reconciliation-${month}.csv`;
    case "billing_review": return `billing-review-${month}.csv`;
    case "audit_report": return `audit-report-${p.dateFrom ?? ""}-to-${p.dateTo ?? ""}.csv`;
    default: return "correction-history.csv";
  }
}

const p = (event: HttpApiEvent) => event.pathParameters ?? {};
/** 0167: a list of shift ids for the bulk actions (1 to 200; the database checks the count again). */
const shiftIdList = (value: unknown) => {
  if (!Array.isArray(value) || value.length < 1 || value.length > 200) throw new ApiError(400, "bad_request", "Choose between 1 and 200 shifts.");
  return value.map((x) => uuid(x, "shiftIds"));
};
const orgParam = (event: HttpApiEvent) => uuid(q(event).organizationId, "organizationId");
/**
 * Release Train 2 (open-shift alerts): when ON (CDK sets COVER_ALERT_ADDRESS_RULES=on together with the notifications switch) a client's service address must have BOTH a city and a
 * 5-digit ZIP code, on creation and on every edit. The alert itself is also blocked in the database for a client that has neither, so older clients are completed on the client record.
 */
const addressRules = () => process.env.COVER_ALERT_ADDRESS_RULES === "on";
/** 0118: city, ZIP, county and coordinating office are edited together on the client profile; the Details edit no longer carries (or changes) the city. */
const serviceLocationOn = () => process.env.SERVICE_LOCATION === "on";
const serviceZip = (value: unknown, required: boolean) => {
  const z = text(value, "serviceZip", 5, { required });
  if (z !== null && z !== undefined && !/^[0-9]{5}$/.test(z)) throw new ApiError(400, "bad_request", "Enter a 5-digit ZIP code.");
  return z ?? null;
};
const requireCity = (city: string | null | undefined) => { if (!city || !city.trim()) throw new ApiError(400, "bad_request", "Enter the city of the service address."); return city; };
/**
 * Release Train 2 (0114): the caregiver's office look for the invitation email. Only when INVITATION_BRANDING=on (set by CDK together with the Cognito trigger), and it
 * can never block an invitation: any failure (for example 0114 not applied) means the company look.
 */
async function invitationLook(tx: (work: (db: Queryable) => Promise<unknown>) => Promise<unknown>, org: string, caregiverRecordId: string): Promise<OfficeLook | undefined> {
  if (process.env.INVITATION_BRANDING !== "on") return undefined;
  try {
    const raw = await tx(async (db) => (await first(db, "select ogevia_api.get_invitation_look($1,$2) as r", [org, caregiverRecordId])).r);
    const look = sanitizeOfficeLook(raw);
    return Object.keys(look).length > 0 ? look : undefined;
  } catch { return undefined; }
}


/** The fields every punch carries: what the person chose and what the phone reported. Times, status and agency are never taken from the caller. */
function punchFields(body: Record<string, unknown>) {
  const num = (v: unknown, name: string, limit: number) => {
    if (v === undefined || v === null) return null;
    if (typeof v !== "number" || !Number.isFinite(v) || Math.abs(v) > limit) throw new ApiError(400, "bad_request", `${name} is not valid.`);
    return v;
  };
  const lat = num(body.latitude, "latitude", 90), lng = num(body.longitude, "longitude", 180);
  if ((lat === null) !== (lng === null)) throw new ApiError(400, "bad_request", "Send both latitude and longitude, or neither.");
  const acc = body.accuracyM === undefined || body.accuracyM === null ? null : Math.round(Number(body.accuracyM));
  if (acc !== null && (!Number.isFinite(acc) || acc < 0 || acc > 1_000_000)) throw new ApiError(400, "bad_request", "accuracyM is not valid.");
  return { intent: oneOf(body.intent, "intent", ["arrival", "departure"] as const), shift: optionalUuid(body.shiftId, "shiftId"), visit: optionalUuid(body.visitId, "visitId"), lat, lng, acc, confirm: body.confirm === true,
    /** What the phone says it used (evidence only, never an input to any permission). */
    channel: body.channel === undefined || body.channel === null ? null : oneOf(body.channel, "channel", ["nfc", "qr", "manual"] as const) };
}

/** 0124 reports: the database function, its filters and the CSV columns (the same columns the screen shows; nothing sensitive exists in a row to omit). */
const VERIFICATION_REPORTS = {
  visit_exceptions: {
    sql: "select * from ogevia_api.list_visit_exceptions($1,$2,$3,$4,$5,$6,$7,$8,$9)",
    params: (org: string, c: unknown[], status: string | null, query: Record<string, string | undefined>) => [org, status, query.kind ?? null, c[0], c[1], c[2], c[3], c[4], c[5]],
    columns: [["Opened", "openedAt"], ["Age (hours)", "ageHours"], ["Kind", "kind"], ["Status", "status"], ["Caregiver", "caregiverName"], ["Client", "clientName"], ["Client code", "clientCode"], ["Service", "serviceName"],
      ["Scheduled start", "scheduledStart"], ["Scheduled end", "scheduledEnd"], ["Actual in", "actualTimeIn"], ["Actual out", "actualTimeOut"], ["Reviewer", "reviewerName"], ["Resolved", "resolvedAt"], ["Outcome", "resolutionCode"], ["Resolution", "resolution"]],
  },
  unsigned_checkouts: {
    sql: "select * from ogevia_api.list_unsigned_checkouts($1,$2,$3,$4,$5,$6,$7,$8)",
    params: (org: string, c: unknown[], _s: string | null, query: Record<string, string | undefined>) => [org, c[0], c[1], c[2], c[3], c[4], query.includeResolved === "true", c[5]],
    columns: [["Visit", "visitNumber"], ["Date", "serviceDate"], ["Caregiver", "caregiverName"], ["Client", "clientName"], ["Client code", "clientCode"], ["Service", "serviceName"], ["Checked out", "checkoutAt"], ["Pending since", "pendingSince"],
      ["Pending (hours)", "pendingHours"], ["State", "state"], ["Reason", "reason"], ["Direct signing required", "directRequired"], ["Last request", "lastRequestAt"], ["Last delivery", "lastDelivery"], ["Owner", "ownerName"], ["Resolved", "resolvedAt"]],
  },
  time_signature_register: {
    sql: "select * from ogevia_api.list_time_signature_register($1,$2,$3,$4,$5,$6,$7,$8)",
    params: (org: string, c: unknown[], status: string | null) => [org, c[0], c[1], c[2], c[3], c[4], status, c[5]],
    columns: [["Visit", "visitNumber"], ["Date", "serviceDate"], ["Caregiver", "caregiverName"], ["Client", "clientName"], ["Client code", "clientCode"], ["Service", "serviceName"], ["Scheduled start", "scheduledStart"], ["Scheduled end", "scheduledEnd"],
      ["Actual in", "actualTimeIn"], ["Actual out", "actualTimeOut"], ["Punch in", "punchInMethod"], ["Punch out", "punchOutMethod"], ["Expected start", "expectedStart"], ["Expected end", "expectedEnd"],
      ["Location in", "locationIn"], ["Location out", "locationOut"], ["Signature", "signatureStatus"], ["Signature method", "signatureMethod"], ["Signed", "signedAt"], ["Visit status", "visitStatus"]],
  },
  corrections_audit: {
    sql: "select * from ogevia_api.list_corrections_audit($1,$2,$3)",
    params: (org: string, c: unknown[]) => [org, c[0], c[1]],
    columns: [["When", "occurredAt"], ["Kind", "kind"], ["Subject", "subject"], ["Original", "original"], ["Revised", "revised"], ["Requester", "requester"], ["Approver", "approver"], ["Reason", "reason"], ["Re-sign required", "needsResigning"], ["Location decision", "locationDecision"]],
  },
  billing_review: {
    sql: "select * from ogevia_api.list_punch_billing_review($1,$2,$3,$4,$5,$6,$7)",
    params: (org: string, c: unknown[]) => [org, c[0], c[1], c[2], c[3], c[4], c[5]],
    columns: [["Visit", "visitNumber"], ["Date", "serviceDate"], ["Caregiver", "caregiverName"], ["Client", "clientName"], ["Client code", "clientCode"], ["Service", "serviceName"], ["Recorded (min)", "recordedMinutes"], ["Reviewed (min)", "reviewedMinutes"],
      ["Billable (min)", "billableMinutes"], ["Open exceptions", "openExceptions"], ["Signature", "signatureStatus"], ["Billing hold", "billingHold"], ["Hold reasons", "holdReasons"]],
  },
  label_inventory: {
    sql: "select * from ogevia_api.list_home_labels($1,$2,$3,1000,$4)",
    params: (org: string, c: unknown[], status: string | null) => [org, status, c[3], c[5]],
    columns: [["Sticker ID", "labelCode"], ["Status", "status"], ["Client code", "clientCode"], ["Location", "locationName"], ["City", "locationCity"], ["Installed", "installedAt"], ["Ended", "endedAt"],
      ["Replaced by", "replacedByCode"], ["Last used", "lastUsedAt"], ["Registered", "createdAt"]],
  },
} satisfies Record<string, { sql: string; params: (org: string, c: unknown[], status: string | null, query: Record<string, string | undefined>) => unknown[]; columns: Array<[string, string]> }>;

/**
 * Route table keyed by the API Gateway routeKey. Every route here MUST also be
 * declared (with the JWT authorizer) in infra/aws/lib/service-verification-api-stack.ts;
 * a test enforces that the two lists are identical.
 */

/** "1,3,5" or [1, 3, 5] → distinct weekdays 0 (Sunday)..6 (Saturday). */
function weekdayList(value: unknown): number[] {
  const list = Array.isArray(value) ? value : typeof value === "string" ? value.split(",").filter((x) => x.trim() !== "").map(Number) : null;
  if (!list || list.length < 1 || list.length > 7 || !list.every((d) => typeof d === "number" && Number.isInteger(d) && d >= 0 && d <= 6)
      || new Set(list).size !== list.length) {
    throw new ApiError(400, "bad_request", "weekdays must be 1 to 7 different days, 0 (Sunday) to 6 (Saturday).");
  }
  return list as number[];
}

/** A repeat pattern (0053): an object, or a JSON string of one in a query string. PostgreSQL validates every key and value. */
function patternValue(value: unknown): string | null {
  if (value === undefined || value === null || value === "") return null;
  let parsed: unknown = value;
  if (typeof value === "string") {
    try { parsed = JSON.parse(value); } catch { throw new ApiError(400, "bad_request", "pattern must be a JSON object."); }
  }
  if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed)) throw new ApiError(400, "bad_request", "pattern must be a JSON object.");
  return JSON.stringify(parsed);
}

/** A travel radius in whole miles, or null when not given (0172). The database checks the range too. */
function travelRadius(value: unknown): number | null {
  if (value === undefined || value === null || value === "") return null;
  if (typeof value !== "number" || !Number.isInteger(value) || value < 0 || value > 200) throw new ApiError(400, "bad_request", "Enter a travel radius from 0 to 200 miles.");
  return value;
}

const QR_TOKEN = /^[A-Za-z0-9_-]{43}$/;
const qrDigest = (token: string) => createHash("sha256").update(token).digest("hex");
function qrEncryptionKey() {
  const configured = process.env.OGEVIA_QR_ENCRYPTION_KEY ?? "";
  if (!/^[0-9a-f]{64}$/i.test(configured)) throw new ApiError(503, "unavailable", "QR card printing is unavailable.");
  return Buffer.from(configured, "hex");
}
function sealQrToken(token: string, context: string) {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", qrEncryptionKey(), iv).setAAD(Buffer.from(context));
  return Buffer.concat([iv, cipher.update(token, "utf8"), cipher.final(), cipher.getAuthTag()]).toString("base64url");
}
function openQrToken(sealed: string, context: string) {
  const payload = Buffer.from(sealed, "base64url");
  const decipher = createDecipheriv("aes-256-gcm", qrEncryptionKey(), payload.subarray(0, 12));
  decipher.setAAD(Buffer.from(context));
  decipher.setAuthTag(payload.subarray(-16));
  return Buffer.concat([decipher.update(payload.subarray(12, -16)), decipher.final()]).toString("utf8");
}
export const ROUTES: Record<string, Route> = {
  "GET /v1/me": {
    mutating: false,
    handle: async ({ tx }) =>
      tx(async (db) => {
        // The first successful call after the temporary password was changed marks first sign-in (0025).
        await db.query("select ogevia_api.note_my_sign_in()");
        const memberships = await rows(db, "select * from ogevia_api.get_my_context()", []);
        await addOwnHireType(db, memberships as Array<Record<string, unknown>>);
        const [profile] = await rows(db, "select display_name from ogevia_api.get_my_profile()", []);
        // Staff invitations waiting for this person's acceptance (0087). Read only when the function exists, so this route keeps working on a database that has not applied 0087.
        const hasInvitations = ((await db.query("select to_regprocedure('ogevia_api.list_my_staff_invitations()') is not null as ok")).rows[0] as { ok: boolean }).ok;
        const pendingInvitations = hasInvitations ? await rows(db, "select * from ogevia_api.list_my_staff_invitations()", []) : [];
        // displayName is null when the person has not set one; the UI says so instead of inventing a name.
        return { memberships, pendingInvitations, profile: { displayName: (profile?.displayName as string | null | undefined) ?? null } };
      }),
  },

  // The invited person accepts a staff invitation to an agency they were invited to (0087). Acts only on the signed-in person's own invitation.
  "POST /v1/me/staff-invitations/{organizationId}/accept": {
    mutating: true,
    handle: async ({ event, tx }) => {
      const org = uuid(p(event).organizationId, "organizationId");
      const role = await tx(async (db) => ((await db.query("select ogevia_api.accept_staff_invitation($1) as role", [org])).rows[0] as { role: string }).role);
      return { accepted: { organizationId: org, role } };
    },
  },

  "POST /v1/me/display-name": {
    mutating: true,
    handle: async ({ event, tx }) => {
      const body = parseBody(event.body, event.isBase64Encoded);
      const name = text(body.displayName, "displayName", 80, { required: true });
      const displayName = await tx(async (db) => {
        const r = await db.query("select ogevia_api.set_my_display_name($1) as name", [name]);
        return (r.rows[0] as { name: string }).name;
      });
      return { profile: { displayName } };
    },
  },

  // Agency name and accent colour (0020). Read: any member. Change: organization.update (owner).
  "GET /v1/branding": {
    mutating: false,
    handle: async ({ event, tx }) => {
      const org = orgParam(event);
      const [branding] = await tx((db) => rows(db, "select * from ogevia_api.get_organization_branding($1)", [org]));
      if (!branding) throw new ApiError(404, "not_found", "Organization not found.");
      return { branding };
    },
  },

  "POST /v1/branding": {
    mutating: true,
    handle: async ({ event, tx }) => {
      const body = parseBody(event.body, event.isBase64Encoded);
      const key = idempotencyKey(event.headers);
      const org = uuid(body.organizationId, "organizationId");
      const name = text(body.displayName, "displayName", 120, { required: true });
      const color = body.accentColor === null || body.accentColor === undefined ? null : text(body.accentColor, "accentColor", 7);
      const [branding] = await tx((db) =>
        rows(db, "select * from ogevia_api.set_organization_branding($1, $2, $3, $4)", [org, name, color, key]),
      );
      return { branding };
    },
  },

  // Print letterhead (0038): the agency's own legal name, address, phone and email for printed reports.
  // Read with GET /v1/branding (any member). Change: organization.update (the Administrator) for the agency
  // named in the request, enforced again in the database function. Agency business details only.
  "POST /v1/branding/letterhead": {
    mutating: true,
    handle: async ({ event, tx }) => {
      const body = parseBody(event.body, event.isBase64Encoded);
      const key = idempotencyKey(event.headers);
      const org = uuid(body.organizationId, "organizationId");
      const legalName = text(body.legalName, "legalName", 120);
      const street = text(body.addressStreet, "addressStreet", 120);
      const city = text(body.addressCity, "addressCity", 80);
      const state = text(body.addressState, "addressState", 2);
      const zip = text(body.addressZip, "addressZip", 10);
      const phone = text(body.contactPhone, "contactPhone", 25);
      const email = text(body.contactEmail, "contactEmail", 254);
      const [letterhead] = await tx((db) =>
        rows(db, "select * from ogevia_api.set_organization_letterhead($1, $2, $3, $4, $5, $6, $7, $8, $9)", [org, legalName, street, city, state, zip, phone, email, key]),
      );
      return { letterhead };
    },
  },

  // Agency logo (0020): owner sets it; any member of the agency reads it.
  "POST /v1/branding/logo": {
    mutating: true,
    handle: async ({ event, tx, evidence }) => {
      const body = parseBody(event.body, event.isBase64Encoded);
      const key = idempotencyKey(event.headers);
      const org = uuid(body.organizationId, "organizationId");
      const file = validateLogoFile(body.fileBase64, body.contentType);
      // Authority before storing: only holders of organization.update.
      const [me] = await tx((db) => rows(db, "select permissions from ogevia_api.get_my_context() where organization_id = $1", [org]));
      if (!me) throw new ApiError(404, "not_found", "Organization not found.");
      if (!(me.permissions as string[]).includes("organization.update")) throw new ApiError(403, "forbidden", "Only the agency Administrator can change the logo.");
      const logoId = randomUUID();
      const objectKey = logoObjectKey(org, logoId);
      let s3VersionId: string | null;
      try {
        ({ versionId: s3VersionId } = await evidence.put(objectKey, file.bytes, file.sha256, file.contentType));
      } catch (error) {
        throw storageUnavailable("The logo could not be stored. Nothing was changed; please try again.", error);
      }
      const sha256 = await tx(async (db) => {
        const r = await db.query("select ogevia_api.set_organization_logo($1, $2, $3, $4, $5, $6, $7, $8) as s", [
          org, logoId, objectKey, s3VersionId, file.contentType, file.bytes.length, file.sha256Hex, key,
        ]);
        return (r.rows[0] as { s: string }).s;
      });
      return { logoSha256: sha256 };
    },
  },

  "POST /v1/branding/logo/clear": {
    mutating: true,
    handle: async ({ event, tx }) => {
      const body = parseBody(event.body, event.isBase64Encoded);
      const org = uuid(body.organizationId, "organizationId");
      await tx((db) => db.query("select ogevia_api.clear_organization_logo($1)", [org]));
      return { logoSha256: null };
    },
  },

  "GET /v1/branding/logo": {
    mutating: false,
    handle: async ({ event, tx, evidence }) => {
      const org = orgParam(event);
      const [meta] = await tx((db) => rows(db, "select * from ogevia_api.get_organization_logo($1)", [org]));
      if (!meta) throw new ApiError(404, "not_found", "No logo.");
      const stored = await evidence.get(meta.objectKey as string, (meta.s3VersionId as string | null) ?? null, MAX_LOGO_BYTES);
      const digest = createHash("sha256").update(stored.bytes).digest("hex");
      if (digest !== meta.sha256) throw new ApiError(500, "integrity_error", "The stored logo failed its integrity check.");
      return { contentType: meta.contentType, fileBase64: stored.bytes.toString("base64"), sha256: digest };
    },
  },

  // Client directory (0020): codes for visits.read; legal names only with clients.names.read (never caregivers).
  "GET /v1/clients/directory": {
    mutating: false,
    handle: async ({ event, tx }) => ({
      clients: await tx(async (db) => {
        const list = await rows(db, "select * from ogevia_api.list_client_directory($1)", [orgParam(event)]);
        const dup = duplicateNameIds(list.map((c) => ({ id: String(c.clientId), names: [nameKey(c.legalFirstName, c.legalLastName)] })));
        return list.map((c) => ({ ...c, duplicateName: nameKey(c.legalFirstName, c.legalLastName) !== "" && dup.has(String(c.clientId)) }));
      }),
    }),
  },

  "POST /v1/clients/{clientId}/legal-name": {
    mutating: true,
    handle: async ({ event, tx }) => {
      const client = uuid(p(event).clientId, "clientId");
      const body = parseBody(event.body, event.isBase64Encoded);
      const key = idempotencyKey(event.headers);
      const org = uuid(body.organizationId, "organizationId");
      const first = text(body.firstName, "firstName", 80, { required: true });
      const last = text(body.lastName, "lastName", 80, { required: true });
      await tx((db) => db.query("select ogevia_api.set_client_legal_name($1, $2, $3, $4, $5)", [org, client, first, last, key]));
      return { ok: true };
    },
  },

  // Client and authorization administration (0022). Permissions are enforced in
  // PostgreSQL: clients.manage + clients.names.manage to change clients,
  // authorizations.update to add or amend, authorizations.rates.manage to set a
  // rate; names, city and rates are returned only to the roles that may see them.
  "GET /v1/client-types": {
    mutating: false,
    handle: async ({ event, tx }) => ({
      clientTypes: await tx((db) => rows(db, "select * from ogevia_api.list_client_types($1)", [orgParam(event)])),
    }),
  },

  "POST /v1/client-types": {
    status: 201,
    mutating: true,
    handle: async ({ event, tx }) => {
      const body = parseBody(event.body, event.isBase64Encoded);
      const key = idempotencyKey(event.headers);
      const org = uuid(body.organizationId, "organizationId");
      const name = text(body.name, "name", 60, { required: true });
      const clientTypeId = await tx(async (db) =>
        ((await db.query("select ogevia_api.create_client_type($1, $2, $3) as id", [org, name, key])).rows[0] as { id: string }).id);
      return { clientTypeId };
    },
  },

  "GET /v1/services": {
    mutating: false,
    handle: async ({ event, tx }) => ({
      services: await tx((db) => rows(db, "select * from ogevia_api.list_services($1)", [orgParam(event)])),
    }),
  },

  "GET /v1/clients": {
    mutating: false,
    handle: async ({ event, tx }) => ({
      clients: await tx(async (db) => {
        const list = await rows(db, "select * from ogevia_api.list_clients($1)", [orgParam(event)]);
        const dup = duplicateNameIds(list.map((c) => ({ id: String(c.clientId), names: [nameKey(c.legalFirstName, c.legalLastName)] })));
        return list.map((c) => ({ ...c, duplicateName: nameKey(c.legalFirstName, c.legalLastName) !== "" && dup.has(String(c.clientId)) }));
      }),
    }),
  },

  // One client with its current authorizations embedded (client.authorizations[]).
  // Read model only: no new database object. The same two functions the list and
  // history screens use, in one transaction, so permissions are unchanged (names
  // need clients.names.read; rates need billing.read; an actor without
  // authorizations.read gets an empty list). History stays on
  // GET /v1/clients/{clientId}/authorizations.
  "GET /v1/clients/{clientId}": {
    mutating: false,
    handle: async ({ event, tx }) => {
      const clientId = uuid(p(event).clientId, "clientId");
      const org = orgParam(event);
      const client = await tx(async (db) => {
        const found = (await rows(db, "select * from ogevia_api.list_clients($1)", [org])).find((c) => c.clientId === clientId);
        if (!found) return null;
        const versions = await rows(db, "select * from ogevia_api.list_client_authorizations($1, $2)", [org, clientId]);
        return { ...found, authorizations: versions.filter((a) => a.isCurrent === true) };
      });
      if (!client) throw new ApiError(404, "not_found", "Client not found.");
      return { client };
    },
  },

  "POST /v1/clients": {
    status: 201,
    mutating: true,
    handle: async ({ event, tx }) => {
      const body = parseBody(event.body, event.isBase64Encoded);
      const key = idempotencyKey(event.headers);
      const c = clientDetails(body);
      const rules = addressRules();
      if (rules) requireCity(c.city);
      const zip = serviceZip(body.serviceZip, rules);
      const office = optionalUuid(body.officeId, "officeId");
      // one transaction: a client is never created with an address the rules refuse, or (0177) without an office where one is required
      const [created] = await tx(async (db) => {
        if (office) await selectOfficeForCreate(db, office);
        const made = await rows(db, "select * from ogevia_api.create_client($1, $2, $3, $4, $5, $6, $7)", [c.org, c.first, c.last, c.city, c.type, c.label, key]);
        if (office && made[0]) await db.query("select ogevia_api.set_client_office($1,$2,$3)", [c.org, made[0].clientId, office]);
        if (rules && zip && made[0]) await db.query("select ogevia_api.set_client_service_zip($1,$2,$3,$4)", [c.org, made[0].clientId, zip, c.city]);
        return made;
      });
      return { client: created };
    },
  },

  "POST /v1/clients/{clientId}/details": {
    mutating: true,
    handle: async ({ event, tx }) => {
      const client = uuid(p(event).clientId, "clientId");
      const body = parseBody(event.body, event.isBase64Encoded);
      const key = idempotencyKey(event.headers);
      const c = clientDetails(body);
      const location = serviceLocationOn();   // 0118: the service location section owns the city and ZIP; this edit leaves them as they are
      const rules = addressRules() && !location;
      if (rules) requireCity(c.city);
      const zip = serviceZip(body.serviceZip, false);
      const expected = body.expectedUpdatedAt ? timestamp(body.expectedUpdatedAt, "expectedUpdatedAt") : null;
      await tx(async (db) => {
        if (expected) await refuseIfChanged(db, "select * from ogevia_api.list_clients($1)", c.org, "clientId", client, expected,
          (r) => r.legalFirstName === c.first && r.legalLastName === c.last && (r.clientTypeId ?? null) === (c.type ?? null) && (r.caregiverDisplayCode ?? null) === (c.label ?? null));
        if (location) c.city = ((await first(db, "select ogevia_api.get_client_service_location($1,$2) as r", [c.org, client])).r as { city: string | null }).city ?? null;   // the service city: the Details edit keeps it as it is
        // with the rules on, the service ZIP must exist after this edit: either sent now or already on the client record
        if (rules && !zip) {
          const { location } = await first(db, "select ogevia_api.get_matching_zip($1,$2,'client') as location", [c.org, client]);
          if (!location?.zip) throw new ApiError(400, "bad_request", "Enter the 5-digit ZIP code of the service address.");
        }
        await db.query("select ogevia_api.update_client($1, $2, $3, $4, $5, $6, $7, $8)", [c.org, client, c.first, c.last, c.city, c.type, c.label, key]);
        if (rules && zip) await db.query("select ogevia_api.set_client_service_zip($1,$2,$3,$4)", [c.org, client, zip, c.city]);
      });
      return { ok: true };
    },
  },

  // 0118: the client's service address, service county and coordinating office, read and saved together. OFF unless features.serviceLocation.
  "GET /v1/clients/{clientId}/service-location": {
    mutating: false,
    handle: async ({ event, tx }) => ({ location: await tx(async (db) => (await first(db, "select ogevia_api.get_client_service_location($1,$2) as r", [orgParam(event), uuid(p(event).clientId, "clientId")])).r) }),
  },
  "POST /v1/clients/{clientId}/service-location": {
    mutating: true,
    handle: async ({ event, tx }) => {
      const body = parseBody(event.body, event.isBase64Encoded);
      const city = requireCity(text(body.city, "city", 80));
      const zip = serviceZip(body.zip, true);
      return { location: await tx(async (db) => (await first(db, "select ogevia_api.set_client_service_location($1,$2,$3,$4,$5,$6) as r", [
        uuid(body.organizationId, "organizationId"), uuid(p(event).clientId, "clientId"), city, zip, text(body.county, "county", 40) ?? null, optionalUuid(body.officeId, "officeId") ?? null])).r) };
    },
  },

  "POST /v1/clients/{clientId}/status": {
    mutating: true,
    handle: async ({ event, tx }) => {
      const client = uuid(p(event).clientId, "clientId");
      const body = parseBody(event.body, event.isBase64Encoded);
      const key = idempotencyKey(event.headers);
      const org = uuid(body.organizationId, "organizationId");
      const status = oneOf(body.status, "status", CLIENT_STATUSES);
      const reason = text(body.reason, "reason", 500, { required: true });
      await tx((db) => db.query("select ogevia_api.set_client_status($1, $2, $3, $4, $5)", [org, client, status, reason, key]));
      return { ok: true };
    },
  },

  "GET /v1/clients/{clientId}/authorizations": {
    mutating: false,
    handle: async ({ event, tx }) => {
      const client = uuid(p(event).clientId, "clientId");
      return {
        authorizations: await tx((db) => rows(db, "select * from ogevia_api.list_client_authorizations($1, $2)", [orgParam(event), client])),
      };
    },
  },

  "POST /v1/clients/{clientId}/authorizations": {
    status: 201,
    mutating: true,
    handle: async ({ event, tx }) => {
      const client = uuid(p(event).clientId, "clientId");
      const body = parseBody(event.body, event.isBase64Encoded);
      const key = idempotencyKey(event.headers);
      const org = uuid(body.organizationId, "organizationId");
      const service = uuid(body.serviceId, "serviceId");
      const a = authorizationTerms(body);
      const rate = body.hourlyRateCents === undefined || body.hourlyRateCents === null
        ? null : wholeNumber(body.hourlyRateCents, "hourlyRateCents", 0, 100000);
      const authorizationId = await tx(async (db) =>
        ((await db.query(
          "select ogevia_api.create_client_authorization($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12) as id",
          [org, client, service, a.payer, a.minutes, a.start, a.end, a.number, a.received, a.source, rate, key],
        )).rows[0] as { id: string }).id);
      return { authorizationId };
    },
  },

  "POST /v1/authorizations/{authorizationId}/amend": {
    mutating: true,
    handle: async ({ event, tx }) => {
      const authorization = uuid(p(event).authorizationId, "authorizationId");
      const body = parseBody(event.body, event.isBase64Encoded);
      const key = idempotencyKey(event.headers);
      const a = authorizationTerms(body);
      const reason = text(body.reason, "reason", 500, { required: true });
      const impact = await tx((db) =>
        rows(db, "select * from ogevia_api.amend_client_authorization($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)",
          [authorization, a.minutes, a.start, a.end, a.payer, reason, a.number, a.received, a.source, key]));
      const first = impact[0] ?? {};
      return {
        newAuthorizationId: first.newAuthorizationId ?? null,
        newVersionNumber: first.newVersionNumber ?? null,
        affectedVisits: impact.filter((r) => r.affectedVisitId).map((r) => ({
          impactId: r.impactId, visitId: r.affectedVisitId, status: r.affectedVisitStatus, serviceDate: r.affectedServiceDate,
          workedMinutes: r.affectedWorkedMinutes, billableMinutes: r.affectedBillableMinutes, impact: r.impactKind,
        })),
        // 0068: reserved shifts that no longer fit the new terms. Reported and stored; nothing is released or moved.
        affectedShifts: impact.filter((r) => r.affectedShiftId).map((r) => ({
          impactId: r.impactId, shiftId: r.affectedShiftId, serviceDate: r.affectedServiceDate, reservedMinutes: r.impactMinutes, impact: r.impactKind,
        })),
      };
    },
  },

  // Stored amendment impacts (0068): authorizations.update or shifts.manage. Open ones by default.
  // 0071: an authorization decrease sent this unapproved Billing Ready visit back to review. Reading needs visits.read; lifting it needs visits.manage and a note.
  "GET /v1/visits/{visitId}/authorization-review": {
    mutating: false,
    handle: async ({ event, tx }) => {
      const visit = uuid(p(event).visitId, "visitId");
      return { review: await tx(async (db) => ((await db.query("select ogevia_api.get_visit_authorization_review($1) as r", [visit])).rows[0] as { r: unknown }).r) };
    },
  },

  "POST /v1/visits/{visitId}/authorization-review/resolve": {
    mutating: true,
    handle: async ({ event, tx }) => {
      const visit = uuid(p(event).visitId, "visitId");
      const body = parseBody(event.body, event.isBase64Encoded);
      const key = idempotencyKey(event.headers);
      const note = text(body.note, "note", 1000, { required: true });
      const result = await tx(async (db) => ((await db.query("select ogevia_api.resolve_visit_authorization_review($1, $2, $3) as r", [visit, note, key])).rows[0] as { r: unknown }).r);
      return { resolution: result };
    },
  },

  // 0074: client documents (upload is not approval), readiness stages, service holds, the client's audit timeline, issue history and the duplicate-name check.
  "GET /v1/client-document-types": {
    mutating: false,
    handle: async ({ event, tx }) => ({ types: await tx((db) => rows(db, "select * from ogevia_api.list_client_document_types($1)", [orgParam(event)])) }),
  },

  "POST /v1/client-document-types": {
    status: 201,
    mutating: true,
    handle: async ({ event, tx }) => {
      const body = parseBody(event.body, event.isBase64Encoded);
      const key = idempotencyKey(event.headers);
      const org = uuid(body.organizationId, "organizationId");
      const category = oneOf(body.category, "category", ["consent", "authorization", "assessment", "insurance", "identity", "other"] as const);
      const active = body.active === undefined ? true : booleanValue(body.active, "active");
      const documentTypeId = await tx(async (db) =>
        ((await db.query("select ogevia_api.save_client_document_type($1,$2,$3,$4,$5,$6) as id", [org, text(body.name, "name", 80, { required: true }), category, booleanValue(body.requiresExpiry, "requiresExpiry"), active, key])).rows[0] as { id: string }).id);
      return { documentTypeId };
    },
  },

  "POST /v1/client-document-requirements": {
    mutating: true,
    handle: async ({ event, tx }) => {
      const body = parseBody(event.body, event.isBase64Encoded);
      const key = idempotencyKey(event.headers);
      const required = await tx(async (db) =>
        ((await db.query("select ogevia_api.set_client_document_requirement($1,$2,$3,$4,$5) as r", [uuid(body.organizationId, "organizationId"), uuid(body.serviceId, "serviceId"), uuid(body.documentTypeId, "documentTypeId"), booleanValue(body.required, "required"), key])).rows[0] as { r: boolean }).r);
      return { required };
    },
  },

  "GET /v1/clients/{clientId}/documents": {
    mutating: false,
    handle: async ({ event, tx }) => ({ documents: await tx((db) => rows(db, "select * from ogevia_api.list_client_documents($1,$2)", [orgParam(event), uuid(p(event).clientId, "clientId")])) }),
  },

  "POST /v1/clients/{clientId}/documents/{documentTypeId}/versions": {
    status: 201,
    mutating: true,
    handle: async ({ event, tx, evidence }) => {
      const clientId = uuid(p(event).clientId, "clientId");
      const typeId = uuid(p(event).documentTypeId, "documentTypeId");
      const body = parseBody(event.body, event.isBase64Encoded, 5_600_000);
      const key = idempotencyKey(event.headers);
      const org = uuid(body.organizationId, "organizationId");
      const issuedOn = optionalDate(body.issuedOn, "issuedOn");
      const expiresOn = optionalDate(body.expiresOn, "expiresOn");
      const file = validateDocumentFile(body.fileBase64, body.contentType);
      if (issuedOn && expiresOn && expiresOn <= issuedOn) throw new ApiError(422, "validation_failed", "The expiry date must be after the issue date.");
      // authority first (creates the empty document record only for someone who may upload), then a retry check, then the file, then the version
      const documentId = await tx(async (db) => ((await db.query("select ogevia_api.ensure_client_document($1,$2,$3) as id", [org, clientId, typeId])).rows[0] as { id: string }).id);
      const [prior] = await tx((db) => rows(db, "select * from ogevia_api.get_client_document_upload_replay($1,$2)", [documentId, key]));
      if (prior) return { version: prior };
      const versionId = randomUUID();
      const objectKey = clientDocumentObjectKey(org, documentId, versionId);
      let s3VersionId: string | null;
      try {
        ({ versionId: s3VersionId } = await evidence.put(objectKey, file.bytes, file.sha256, file.contentType));
      } catch (error) {
        throw storageUnavailable("The file could not be stored. Nothing was saved; please try again.", error);
      }
      const [version] = await tx((db) =>
        rows(db, "select * from ogevia_api.register_client_document_version($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)", [documentId, versionId, objectKey, s3VersionId, file.contentType, file.bytes.length, file.sha256Hex, issuedOn, expiresOn, key]));
      return { version };
    },
  },

  "POST /v1/client-document-versions/{versionId}/review": {
    mutating: true,
    handle: async ({ event, tx }) => {
      const versionId = uuid(p(event).versionId, "versionId");
      const body = parseBody(event.body, event.isBase64Encoded);
      const key = idempotencyKey(event.headers);
      const decision = oneOf(body.decision, "decision", ["verified", "rejected"] as const);
      const reason = text(body.reason, "reason", 1000);
      const result = await tx(async (db) => ((await db.query("select ogevia_api.review_client_document_version($1,$2,$3,$4) as d", [versionId, decision, reason, key])).rows[0] as { d: string }).d);
      return { decision: result };
    },
  },

  "GET /v1/client-document-versions/{versionId}/file": {
    mutating: false,
    handle: async ({ event, tx, evidence }) => {
      const versionId = uuid(p(event).versionId, "versionId");
      const [meta] = await tx((db) => rows(db, "select * from ogevia_api.open_client_document_version($1)", [versionId]));
      if (!meta) throw new ApiError(404, "not_found", "Document not found.");
      const stored = await evidence.get(meta.objectKey as string, (meta.s3VersionId as string | null) ?? null, MAX_DOCUMENT_BYTES);
      const digest = createHash("sha256").update(stored.bytes).digest("hex");
      if (digest !== meta.sha256) throw new ApiError(500, "integrity_error", "The stored file failed its integrity check.");
      return { contentType: meta.contentType, fileBase64: stored.bytes.toString("base64"), sha256: digest };
    },
  },

  "GET /v1/clients/{clientId}/readiness": {
    mutating: false,
    handle: async ({ event, tx }) => ({ readiness: await tx(async (db) => ((await db.query("select ogevia_api.get_client_readiness($1,$2) as r", [orgParam(event), uuid(p(event).clientId, "clientId")])).rows[0] as { r: unknown }).r) }),
  },

  "POST /v1/clients/{clientId}/stage": {
    mutating: true,
    handle: async ({ event, tx }) => {
      const body = parseBody(event.body, event.isBase64Encoded);
      const key = idempotencyKey(event.headers);
      const stage = oneOf(body.stage, "stage", ["draft", "pending", "active"] as const);
      return { stage: await tx(async (db) => ((await db.query("select ogevia_api.set_client_preparation($1,$2,$3,$4,$5) as r", [uuid(body.organizationId, "organizationId"), uuid(p(event).clientId, "clientId"), stage, text(body.note, "note", 500), key])).rows[0] as { r: unknown }).r) };
    },
  },

  "POST /v1/clients/{clientId}/service-holds": {
    status: 201,
    mutating: true,
    handle: async ({ event, tx }) => {
      const body = parseBody(event.body, event.isBase64Encoded);
      const key = idempotencyKey(event.headers);
      const holdId = await tx(async (db) =>
        ((await db.query("select ogevia_api.open_client_service_hold($1,$2,$3,$4,$5) as id", [uuid(body.organizationId, "organizationId"), uuid(p(event).clientId, "clientId"), uuid(body.serviceId, "serviceId"), text(body.reason, "reason", 500, { required: true }), key])).rows[0] as { id: string }).id);
      return { holdId };
    },
  },

  "POST /v1/client-service-holds/{holdId}/release": {
    mutating: true,
    handle: async ({ event, tx }) => {
      const body = parseBody(event.body, event.isBase64Encoded);
      const key = idempotencyKey(event.headers);
      const holdId = await tx(async (db) =>
        ((await db.query("select ogevia_api.release_client_service_hold($1,$2,$3,$4) as id", [uuid(body.organizationId, "organizationId"), uuid(p(event).holdId, "holdId"), text(body.note, "note", 500, { required: true }), key])).rows[0] as { id: string }).id);
      return { holdId };
    },
  },

  "GET /v1/clients/{clientId}/audit": {
    mutating: false,
    handle: async ({ event, tx }) => ({ events: await tx((db) => rows(db, "select * from ogevia_api.list_client_audit($1,$2,100)", [orgParam(event), uuid(p(event).clientId, "clientId")])) }),
  },

  "GET /v1/clients/{clientId}/issue-history": {
    mutating: false,
    handle: async ({ event, tx }) => ({ history: await tx(async (db) => ((await db.query("select ogevia_api.get_client_issue_history($1,$2) as r", [orgParam(event), uuid(p(event).clientId, "clientId")])).rows[0] as { r: unknown }).r) }),
  },

  "GET /v1/client-duplicates": {
    mutating: false,
    handle: async ({ event, tx }) => {
      const query = q(event);
      return { matches: await tx((db) => rows(db, "select * from ogevia_api.find_possible_duplicate_clients($1,$2,$3,$4)", [orgParam(event), text(query.firstName, "firstName", 80), text(query.lastName, "lastName", 80), optionalUuid(query.excludeClientId, "excludeClientId")])) };
    },
  },

  // 0073: the one issue list (filters, paging, stable keys), its history, and the agency's shorter deadlines.
  "GET /v1/action-issues": {
    mutating: false,
    handle: async ({ event, tx }) => {
      const query = q(event);
      return tx(async (db) => {
        const result = ((await db.query("select ogevia_api.list_action_issues($1,$2,$3,$4,$5,$6,$7,$8,$9) as r", [
          orgParam(event), query.queue ?? null, query.category ?? null, query.severity ?? null,
          optionalUuid(query.clientId, "clientId"), optionalUuid(query.caregiverRecordId, "caregiverRecordId"), optionalUuid(query.serviceId, "serviceId"),
          query.limit ? Math.min(200, Math.max(1, Number.parseInt(query.limit, 10) || 50)) : 50, query.offset ? Math.max(0, Number.parseInt(query.offset, 10) || 0) : 0,
        ])).rows[0] as { r: Record<string, unknown> }).r;
        // Names-first for administrators (F01/I07): added beside the codes, only what this caller may already see.
        const issues = result.issues;
        if (!Array.isArray(issues) || issues.length === 0) return result;
        return { ...result, issues: withNames(issues as Array<Record<string, unknown>>, await nameDirectory(db, orgParam(event))) };
      });
    },
  },

  "GET /v1/action-issues/history": {
    mutating: false,
    handle: async ({ event, tx }) => {
      const key = text(q(event).issueKey, "issueKey", 200, { required: true });
      return { history: await tx(async (db) => ((await db.query("select ogevia_api.get_action_issue_history($1,$2) as r", [orgParam(event), key])).rows[0] as { r: unknown }).r) };
    },
  },

  "GET /v1/attention-settings": {
    mutating: false,
    handle: async ({ event, tx }) => ({ settings: await tx(async (db) => ((await db.query("select ogevia_api.get_attention_settings($1) as r", [orgParam(event)])).rows[0] as { r: unknown }).r) }),
  },

  "POST /v1/attention-settings": {
    mutating: true,
    handle: async ({ event, tx }) => {
      const body = parseBody(event.body, event.isBase64Encoded);
      const org = uuid(body.organizationId, "organizationId");
      const hours = (value: unknown, name: string) => (value === null || value === undefined ? null : Number.isInteger(value) ? (value as number) : (() => { throw new ApiError(400, "bad_request", `${name} must be a whole number of hours or empty.`); })());
      const reason = text(body.reason, "reason", 1000, { required: true });
      return { settings: await tx(async (db) =>
        ((await db.query("select ogevia_api.set_attention_settings($1,$2,$3,$4,$5) as r", [org, hours(body.confirmationOverdueHours, "confirmationOverdueHours"), hours(body.reviewOverdueHours, "reviewOverdueHours"), hours(body.documentReviewOverdueHours, "documentReviewOverdueHours"), reason])).rows[0] as { r: unknown }).r) };
    },
  },

  // 0077: the caller's own in-app notifications (Critical always, Urgent per agency setting, never Routine). Listing brings them up to date with the caller's own view.
  "GET /v1/notifications": {
    mutating: false,
    handle: async ({ event, tx }) => {
      const params = q(event);
      const limit = params.limit === undefined || params.limit === "" ? 30 : wholeNumber(Number(params.limit), "limit", 1, 100);
      return { notifications: await tx(async (db) => ((await db.query("select ogevia_api.list_my_notifications($1,$2,$3) as r", [orgParam(event), params.includeRead === "true", limit])).rows[0] as { r: unknown }).r) };
    },
  },

  "POST /v1/notifications/read": {
    mutating: true,
    handle: async ({ event, tx }) => {
      const body = parseBody(event.body, event.isBase64Encoded);
      const org = uuid(body.organizationId, "organizationId");
      const ids = body.ids === undefined || body.ids === null ? null : Array.isArray(body.ids) && body.ids.length <= 100 ? body.ids.map((id) => uuid(id, "ids")) : (() => { throw new ApiError(400, "bad_request", "ids must be a list of up to 100 notification ids."); })();
      return { marked: await tx(async (db) => ((await db.query("select ogevia_api.mark_notifications_read($1,$2::uuid[]) as n", [org, ids])).rows[0] as { n: number }).n) };
    },
  },

  "GET /v1/notification-settings": {
    mutating: false,
    handle: async ({ event, tx }) => ({ settings: await tx(async (db) => ((await db.query("select ogevia_api.get_notification_settings($1) as r", [orgParam(event)])).rows[0] as { r: unknown }).r) }),
  },

  "POST /v1/notification-settings": {
    mutating: true,
    handle: async ({ event, tx }) => {
      const body = parseBody(event.body, event.isBase64Encoded);
      const org = uuid(body.organizationId, "organizationId");
      if (typeof body.urgentInApp !== "boolean") throw new ApiError(400, "bad_request", "urgentInApp must be true or false.");
      const reason = text(body.reason, "reason", 1000, { required: true });
      return { settings: await tx(async (db) => ((await db.query("select ogevia_api.set_notification_settings($1,$2,$3) as r", [org, body.urgentInApp, reason])).rows[0] as { r: unknown }).r) };
    },
  },

  "GET /v1/authorization-impacts": {
    mutating: false,
    handle: async ({ event, tx }) => {
      const all = (event.queryStringParameters ?? {}).includeAcknowledged === "true";
      return { impacts: await tx(async (db) => {
        const list = await rows(db, "select * from ogevia_api.list_authorization_amendment_impacts($1, $2)", [orgParam(event), all]);
        return list.length === 0 ? list : withClientNames(list, await nameDirectory(db, orgParam(event)));
      }) };
    },
  },

  "POST /v1/authorization-impacts/{impactId}/acknowledge": {
    mutating: true,
    handle: async ({ event, tx }) => {
      const impact = uuid(p(event).impactId, "impactId");
      const body = parseBody(event.body, event.isBase64Encoded);
      const org = uuid(body.organizationId, "organizationId");
      const note = text(body.note, "note", 1000, { required: true });
      const result = await tx(async (db) =>
        ((await db.query("select ogevia_api.acknowledge_authorization_amendment_impact($1, $2, $3) as r", [org, impact, note])).rows[0] as { r: unknown }).r);
      return { acknowledgement: result };
    },
  },

  // Care Team and services (0023): caregivers.manage (Administrator, manager);
  // services.manage (Administrator). Enforced in PostgreSQL.
  "GET /v1/caregivers": {
    mutating: false,
    handle: async ({ event, tx }) => ({
      caregivers: await tx(async (db) => {
        const list = await rows(db, "select * from ogevia_api.list_caregivers($1)", [orgParam(event)]);
        const dup = duplicateNameIds(list.map((c) => ({ id: String(c.caregiverRecordId), names: [nameKey(c.firstName, c.lastName), nameKey(c.preferredName, c.lastName)] })));
        // 0170: who the scheduling rules hold right now. Absent (not false) before 0170 or without compliance access, so no screen reads "not on hold" from silence.
        const has0170 = ((await db.query("select to_regprocedure('ogevia_api.list_caregivers_on_hold(uuid)') is not null as ok")).rows[0] as { ok: boolean }).ok;
        const held = has0170 ? (await first(db, "select ogevia_api.list_caregivers_on_hold($1) as ids", [orgParam(event)])).ids as string[] | null : null;
        return list.map((c) => ({ ...c, duplicateName: dup.has(String(c.caregiverRecordId)), ...(held ? { onHold: held.includes(String(c.caregiverRecordId)) } : {}) }));
      }),
    }),
  },

  "POST /v1/caregivers": {
    status: 201,
    mutating: true,
    handle: async ({ event, tx }) => {
      const body = parseBody(event.body, event.isBase64Encoded);
      const key = idempotencyKey(event.headers);
      const org = uuid(body.organizationId, "organizationId");
      const n = caregiverNames(body);
      const status = oneOf(body.status ?? "onboarding", "status", NEW_CAREGIVER_STATUSES);
      const zip = text(body.zip, "zip", 5);
      const city = text(body.city, "city", 100);
      if (city && !zip) throw new ApiError(400, "bad_request", "Enter a ZIP code with the city.");
      const created = await tx(async (db) => {
        const [caregiver] = await rows(db, "select * from ogevia_api.create_caregiver($1, $2, $3, $4, $5, $6)",
          [org, n.first, n.last, n.preferred, status, key]);
        if (zip && caregiver) {
          const { location } = await first(db, "select ogevia_api.get_matching_zip($1,$2,'caregiver') as location", [org, caregiver.caregiverRecordId]);
          if (!location?.zip) await db.query("select ogevia_api.set_caregiver_zip($1,$2,$3,$4)", [org, caregiver.caregiverRecordId, zip, city]);
        }
        return caregiver;
      });
      return { caregiver: created };
    },
  },

  "POST /v1/caregivers/{caregiverRecordId}/details": {
    mutating: true,
    handle: async ({ event, tx }) => {
      const record = uuid(p(event).caregiverRecordId, "caregiverRecordId");
      const body = parseBody(event.body, event.isBase64Encoded);
      const key = idempotencyKey(event.headers);
      const org = uuid(body.organizationId, "organizationId");
      const n = caregiverNames(body);
      const expected = body.expectedUpdatedAt ? timestamp(body.expectedUpdatedAt, "expectedUpdatedAt") : null;
      await tx(async (db) => {
        if (expected) await refuseIfChanged(db, "select * from ogevia_api.list_caregivers($1)", org, "caregiverRecordId", record, expected,
          (r) => r.firstName === n.first && r.lastName === n.last && (r.preferredName ?? null) === (n.preferred ?? null));
        await db.query("select ogevia_api.update_caregiver($1, $2, $3, $4, $5, $6)", [org, record, n.first, n.last, n.preferred, key]);
      });
      return { ok: true };
    },
  },

  // 0166: employment status (Active, Inactive, On leave, Resigned, Terminated) with last day worked and effective date. The older /status call stays for the onboarding stages.
  "GET /v1/caregiver-employment": {
    mutating: false,   // lists; the database also applies any change whose effective date has arrived
    handle: async ({ event, tx }) => ({ employment: await tx((db) => rows(db, "select * from ogevia_api.list_caregiver_employment($1)", [orgParam(event)])) }),
  },
  "GET /v1/caregivers/{caregiverRecordId}/employment-status": {
    mutating: false,
    handle: async ({ event, tx }) => {
      const org = orgParam(event); const record = uuid(p(event).caregiverRecordId, "caregiverRecordId");
      return tx(async (db) => {
        const [r] = await rows(db, "select ogevia_api.get_caregiver_employment($1,$2) as j", [org, record]);
        // 0181: what a resigned or terminated caregiver needs before coming back (null when the rule does not apply, or before 0181 is applied).
        const reinstatement = (await hasReinstatement(db)) ? (await first(db, "select ogevia_api.get_caregiver_reinstatement($1,$2) as j", [org, record])).j : null;
        return { employment: { ...((r as { j: Record<string, unknown> }).j), reinstatement } };
      });
    },
  },
  "POST /v1/caregivers/{caregiverRecordId}/employment-status": {
    mutating: true,
    handle: async ({ event, tx }) => {
      const body = parseBody(event.body, event.isBase64Encoded);
      const org = uuid(body.organizationId, "organizationId");
      const record = uuid(p(event).caregiverRecordId, "caregiverRecordId");
      const next = oneOf(body.employmentStatus, "employmentStatus", ["active", "inactive", "on_leave", "resigned", "terminated"] as const);
      const params = [org, record, next, text(body.reason, "reason", 500, { required: true }), optionalDate(body.lastDayWorked, "lastDayWorked"), optionalDate(body.effectiveDate, "effectiveDate"), idempotencyKey(event.headers)];
      // B8: the status and scheduled change the screen started from. A retry of a save that worked already shows the new value.
      const expected = text(body.expectedStatus, "expectedStatus", 20);
      const expectedPending = text(body.expectedPending, "expectedPending", 20);
      const [result] = await tx(async (db) => {
        if (expected) {
          await db.query("select pg_advisory_xact_lock(hashtextextended($1, 0))", [`record:${record}`]);
          const now = (await first(db, "select ogevia_api.get_caregiver_employment($1,$2) as j", [org, record])).j as { employmentStatus: string; pending?: { employmentStatus: string } | null };
          const moved = now.employmentStatus !== expected || (now.pending?.employmentStatus ?? null) !== (expectedPending ?? null);
          if (moved && now.employmentStatus !== next && now.pending?.employmentStatus !== next) throw changedElsewhere();
        }
        // 0181: a resigned or terminated caregiver comes back with the signed form on file (and, after 30 days, a new hire date and everything checked off again).
        // Recorded in THIS transaction: if the reactivation below is refused, nothing of it stays. The database refuses the reactivation without it.
        if (next === "active" && (await hasReinstatement(db))) {
          const rechecked = Array.isArray(body.recheckedRequirements) ? body.recheckedRequirements.filter((x): x is string => typeof x === "string").slice(0, 200) : [];
          const hire = typeof body.newHireDate === "string" && /^\d{4}-\d{2}-\d{2}$/.test(body.newHireDate) ? body.newHireDate : null;   // an unusable date is "not entered": the database says so
          await db.query("select ogevia_api.record_caregiver_reinstatement($1,$2,$3::date,$4::text[],$5)", [org, record, hire, rechecked, params[3]]);
        }
        return rows(db, "select * from ogevia_api.set_caregiver_employment_status($1,$2,$3,$4,$5,$6,$7)", params);
      });
      return { result };
    },
  },

  "POST /v1/caregivers/{caregiverRecordId}/status": {
    mutating: true,
    handle: async ({ event, tx }) => {
      const record = uuid(p(event).caregiverRecordId, "caregiverRecordId");
      const body = parseBody(event.body, event.isBase64Encoded);
      const key = idempotencyKey(event.headers);
      const org = uuid(body.organizationId, "organizationId");
      const status = oneOf(body.status, "status", CAREGIVER_STATUSES);
      const reason = text(body.reason, "reason", 500, { required: true });
      const [result] = await tx((db) =>
        rows(db, "select * from ogevia_api.set_caregiver_status($1, $2, $3, $4, $5)", [org, record, status, reason, key]));
      return { result };
    },
  },

  // Invitations (0025). The database decides first (caregivers.manage, own agency,
  // caregiver role only); then the sign-in is created; then the database links it.
  // The temporary password is generated and emailed by Cognito; it never passes here.
  "POST /v1/caregivers/{caregiverRecordId}/invitation": {
    status: 201,
    mutating: true,
    handle: async ({ event, tx, identity }) => {
      const record = uuid(p(event).caregiverRecordId, "caregiverRecordId");
      const body = parseBody(event.body, event.isBase64Encoded);
      const org = uuid(body.organizationId, "organizationId");
      const email = text(body.email, "email", 254, { required: true })!;
      const normalized = await tx(async (db) =>
        ((await db.query("select ogevia_api.begin_caregiver_invitation($1, $2, $3) as email", [org, record, email])).rows[0] as { email: string }).email);
      const signIn = await identity.invite(normalized, await invitationLook(tx, org, record), bodyLanguage(event));
      const [invitation] = await tx((db) =>
        rows(db, "select * from ogevia_api.complete_caregiver_invitation($1, $2, $3, $4, $5)", [org, record, normalized, signIn.sub, signIn.existingAccount]));
      return { invitation };
    },
  },

  "POST /v1/caregivers/{caregiverRecordId}/invitation/resend": {
    mutating: true,
    handle: async ({ event, tx, identity }) => {
      const record = uuid(p(event).caregiverRecordId, "caregiverRecordId");
      const body = parseBody(event.body, event.isBase64Encoded);
      const org = uuid(body.organizationId, "organizationId");
      const email = await tx(async (db) =>
        ((await db.query("select ogevia_api.begin_invitation_resend($1, $2) as email", [org, record])).rows[0] as { email: string }).email);
      await identity.resend(email, await invitationLook(tx, org, record), bodyLanguage(event));
      const sendCount = await tx(async (db) =>
        ((await db.query("select ogevia_api.record_invitation_resent($1, $2) as n", [org, record])).rows[0] as { n: number }).n);
      return { invitation: { sendCount } };
    },
  },

  // Sign-in accounts (0048): plain-language status, and Admin disable/enable. The database decides first (accounts.manage =
  // organization owner only, own agency only, never yourself); passwords are never read, set or returned; no email or Cognito
  // identifier is returned. DISABLE is database-first (the person is blocked in Ogevia at once; the Cognito switch-off follows and a retry
  // is safe). ENABLE switches the Cognito sign-in on first, then restores access in the database.
  "GET /v1/accounts": {
    mutating: false,
    handle: async ({ event, tx }) => {
      const org = orgParam(event);
      return { accounts: await tx((db) => rows(db, "select * from ogevia_api.list_accounts($1)", [org])) };
    },
  },

  "POST /v1/accounts/{userId}/disable": {
    mutating: true,
    handle: async ({ event, tx, identity }) => {
      const userId = uuid(p(event).userId, "userId");
      const body = parseBody(event.body, event.isBase64Encoded);
      const org = uuid(body.organizationId, "organizationId");
      const reason = text(body.reason, "reason", 500, { required: true })!;
      const [result] = await tx((db) => rows(db, "select * from ogevia_api.disable_account($1, $2, $3)", [org, userId, reason]));
      const signInOff = result?.disableSignIn === true && typeof result.cognitoSub === "string";
      if (signInOff) {
        try {
          await identity.setEnabled(result!.cognitoSub as string, false);
        } catch {
          throw new ApiError(502, "identity_unavailable", "Access is blocked in Ogevia, but the sign-in service did not confirm the change. Choose Disable again to finish it.");
        }
      }
      return { account: { userId, accountStatus: "disabled", signInSwitchedOff: signInOff } };
    },
  },

  "POST /v1/accounts/{userId}/enable": {
    mutating: true,
    handle: async ({ event, tx, identity }) => {
      const userId = uuid(p(event).userId, "userId");
      const body = parseBody(event.body, event.isBase64Encoded);
      const org = uuid(body.organizationId, "organizationId");
      const reason = text(body.reason, "reason", 500, { required: true })!;
      const [prep] = await tx((db) => rows(db, "select * from ogevia_api.prepare_account_enable($1, $2)", [org, userId]));
      // Cognito first: if it cannot be switched on, nothing has changed in Ogevia and the Admin can retry.
      if (prep?.signInDisabled === true && typeof prep.cognitoSub === "string") await identity.setEnabled(prep.cognitoSub, true);
      await tx((db) => db.query("select ogevia_api.enable_account($1, $2, $3)", [org, userId, reason]));
      return { account: { userId, accountStatus: "active" } };
    },
  },

  // Staff management (0086). The database decides first: staff.read / staff.manage are held by the organization owner only, and only for the caller's own
  // agency. A staff TYPE is a label that carries no authority; the system role is a separate, audited change. Invitations use the same identity function as
  // caregivers (create the sign-in, then the database links it). No password, email or Cognito identifier is returned.
  "GET /v1/staff-types": {
    mutating: false,
    handle: async ({ event, tx }) => {
      const org = orgParam(event);
      return { staffTypes: await tx((db) => rows(db, "select * from ogevia_api.list_staff_types($1)", [org])) };
    },
  },

  "POST /v1/staff-types": {
    status: 201,
    mutating: true,
    handle: async ({ event, tx }) => {
      const body = parseBody(event.body, event.isBase64Encoded);
      const org = uuid(body.organizationId, "organizationId");
      const name = text(body.name, "name", 60, { required: true })!;
      const id = await tx(async (db) => ((await db.query("select ogevia_api.create_staff_type($1, $2) as id", [org, name])).rows[0] as { id: string }).id);
      return { staffType: { id } };
    },
  },

  "POST /v1/staff-types/{staffTypeId}/rename": {
    mutating: true,
    handle: async ({ event, tx }) => {
      const id = uuid(p(event).staffTypeId, "staffTypeId");
      const body = parseBody(event.body, event.isBase64Encoded);
      const org = uuid(body.organizationId, "organizationId");
      const name = text(body.name, "name", 60, { required: true })!;
      await tx((db) => db.query("select ogevia_api.rename_staff_type($1, $2, $3)", [org, id, name]));
      return { staffType: { id } };
    },
  },

  "POST /v1/staff-types/{staffTypeId}/active": {
    mutating: true,
    handle: async ({ event, tx }) => {
      const id = uuid(p(event).staffTypeId, "staffTypeId");
      const body = parseBody(event.body, event.isBase64Encoded);
      const org = uuid(body.organizationId, "organizationId");
      const active = booleanValue(body.active, "active");
      await tx((db) => db.query("select ogevia_api.set_staff_type_active($1, $2, $3)", [org, id, active]));
      return { staffType: { id, isActive: active } };
    },
  },

  "GET /v1/staff": {
    mutating: false,
    handle: async ({ event, tx }) => {
      const org = orgParam(event);
      return { staff: await tx((db) => rows(db, "select * from ogevia_api.list_staff($1)", [org])) };
    },
  },

  "POST /v1/staff": {
    status: 201,
    mutating: true,
    handle: async ({ event, tx }) => {
      const body = parseBody(event.body, event.isBase64Encoded);
      const org = uuid(body.organizationId, "organizationId");
      const name = text(body.displayName, "displayName", 120, { required: true })!;
      const type = uuid(body.staffTypeId, "staffTypeId");
      const email = text(body.contactEmail, "contactEmail", 254);
      const phone = text(body.phone, "phone", 40);
      const id = await tx(async (db) => ((await db.query("select ogevia_api.create_staff($1, $2, $3, $4, $5) as id", [org, name, type, email, phone])).rows[0] as { id: string }).id);
      return { staff: { id } };
    },
  },

  "POST /v1/staff/{profileId}": {
    mutating: true,
    handle: async ({ event, tx }) => {
      const id = uuid(p(event).profileId, "profileId");
      const body = parseBody(event.body, event.isBase64Encoded);
      const org = uuid(body.organizationId, "organizationId");
      const name = text(body.displayName, "displayName", 120, { required: true })!;
      const type = uuid(body.staffTypeId, "staffTypeId");
      const email = text(body.contactEmail, "contactEmail", 254);
      const phone = text(body.phone, "phone", 40);
      const status = oneOf(body.status, "status", ["active", "inactive"] as const);
      await tx((db) => db.query("select ogevia_api.update_staff($1, $2, $3, $4, $5, $6, $7)", [org, id, name, type, email, phone, status]));
      return { staff: { id } };
    },
  },

  "POST /v1/staff-members/{userId}/profile": {
    status: 201,
    mutating: true,
    handle: async ({ event, tx }) => {
      const userId = uuid(p(event).userId, "userId");
      const body = parseBody(event.body, event.isBase64Encoded);
      const org = uuid(body.organizationId, "organizationId");
      const type = uuid(body.staffTypeId, "staffTypeId");
      const id = await tx(async (db) => ((await db.query("select ogevia_api.add_member_to_staff($1, $2, $3) as id", [org, userId, type])).rows[0] as { id: string }).id);
      return { staff: { id } };
    },
  },

  "POST /v1/staff/{profileId}/invitation": {
    status: 201,
    mutating: true,
    handle: async ({ event, tx, identity }) => {
      const id = uuid(p(event).profileId, "profileId");
      const body = parseBody(event.body, event.isBase64Encoded);
      const org = uuid(body.organizationId, "organizationId");
      const email = text(body.email, "email", 254, { required: true })!;
      const role = text(body.role, "role", 40, { required: true })!;
      const normalized = await tx(async (db) =>
        ((await db.query("select ogevia_api.begin_staff_invitation($1, $2, $3, $4) as email", [org, id, email, role])).rows[0] as { email: string }).email);
      const signIn = await identity.invite(normalized, undefined, bodyLanguage(event));
      // The reply names only the profile: it never says whether the e-mail already had a sign-in or whether it was disabled (0087, L-1).
      const [invitation] = await tx((db) =>
        rows(db, "select * from ogevia_api.complete_staff_invitation($1, $2, $3, $4, $5, $6)", [org, id, normalized, signIn.sub, signIn.existingAccount, role]));
      return { invitation };
    },
  },

  "POST /v1/staff/{profileId}/invitation/resend": {
    mutating: true,
    handle: async ({ event, tx, identity }) => {
      const id = uuid(p(event).profileId, "profileId");
      const body = parseBody(event.body, event.isBase64Encoded);
      const org = uuid(body.organizationId, "organizationId");
      const email = await tx(async (db) =>
        ((await db.query("select ogevia_api.begin_staff_invitation_resend($1, $2) as email", [org, id])).rows[0] as { email: string }).email);
      await identity.resend(email, undefined, bodyLanguage(event));
      const sendCount = await tx(async (db) =>
        ((await db.query("select ogevia_api.record_staff_invitation_resent($1, $2) as n", [org, id])).rows[0] as { n: number }).n);
      return { invitation: { sendCount } };
    },
  },

  "POST /v1/staff-roles/{userId}": {
    mutating: true,
    handle: async ({ event, tx }) => {
      const userId = uuid(p(event).userId, "userId");
      const body = parseBody(event.body, event.isBase64Encoded);
      const org = uuid(body.organizationId, "organizationId");
      const role = text(body.role, "role", 40, { required: true })!;
      const reason = text(body.reason, "reason", 500, { required: true })!;
      const [result] = await tx((db) => rows(db, "select ogevia_api.set_staff_role($1, $2, $3, $4) as role", [org, userId, role, reason]));
      return { staff: { userId, role: result?.role } };
    },
  },

  "GET /v1/role-permissions": {
    mutating: false,
    handle: async ({ event, tx }) => {
      const org = orgParam(event);
      return { roles: await tx((db) => rows(db, "select * from ogevia_api.list_role_permissions($1)", [org])) };
    },
  },

  "GET /v1/staff-audit": {
    mutating: false,
    handle: async ({ event, tx }) => {
      const org = orgParam(event);
      const profile = optionalUuid(q(event).profileId, "profileId");
      return { events: await tx((db) => rows(db, "select * from ogevia_api.list_staff_audit($1, $2)", [org, profile])) };
    },
  },

  "POST /v1/services": {
    status: 201,
    mutating: true,
    handle: async ({ event, tx }) => {
      const body = parseBody(event.body, event.isBase64Encoded);
      const key = idempotencyKey(event.headers);
      const org = uuid(body.organizationId, "organizationId");
      const code = text(body.code, "code", 20, { required: true });
      const name = text(body.name, "name", 80, { required: true });
      const serviceId = await tx(async (db) =>
        ((await db.query("select ogevia_api.create_service($1, $2, $3, $4) as id", [org, code, name, key])).rows[0] as { id: string }).id);
      return { serviceId };
    },
  },

  "POST /v1/services/{serviceId}/name": {
    mutating: true,
    handle: async ({ event, tx }) => {
      const service = uuid(p(event).serviceId, "serviceId");
      const body = parseBody(event.body, event.isBase64Encoded);
      const key = idempotencyKey(event.headers);
      const org = uuid(body.organizationId, "organizationId");
      const name = text(body.name, "name", 80, { required: true });
      await tx((db) => db.query("select ogevia_api.rename_service($1, $2, $3, $4)", [org, service, name, key]));
      return { ok: true };
    },
  },

  "POST /v1/services/{serviceId}/status": {
    mutating: true,
    handle: async ({ event, tx }) => {
      const service = uuid(p(event).serviceId, "serviceId");
      const body = parseBody(event.body, event.isBase64Encoded);
      const key = idempotencyKey(event.headers);
      const org = uuid(body.organizationId, "organizationId");
      const active = booleanValue(body.active, "active");
      const reason = text(body.reason, "reason", 500, { required: true });
      await tx((db) => db.query("select ogevia_api.set_service_active($1, $2, $3, $4, $5)", [org, service, active, reason, key]));
      return { ok: true };
    },
  },

  // Schedule (0026): shifts.manage (Administrator, manager, scheduler); caregivers: own shifts only.
  "GET /v1/business-documents": {
    mutating: false,
    handle: async ({ event, tx, evidence }) => {
      const org = orgParam(event);
      const fileId = optionalUuid(q(event).fileId, "fileId");
      if (fileId) {
        const [meta] = await tx((db) => rows(db, "select * from ogevia_api.open_business_document_file($1,$2)", [org, fileId]));
        if (!meta) throw new ApiError(404, "not_found", "Attachment not found.");
        const stored = await evidence.get(meta.objectKey as string, (meta.storageVersion as string | null) ?? null, MAX_DOCUMENT_BYTES);
        if (createHash("sha256").update(stored.bytes).digest("hex") !== meta.sha256) {
          throw new ApiError(500, "integrity_error", "The stored file failed its integrity check.");
        }
        return { contentType: meta.contentType, fileBase64: stored.bytes.toString("base64") };
      }
      return await tx(async (db) => {
        const documents = await rows(db, "select * from ogevia_api.list_business_documents($1)", [org]);
        const files = await rows(db, "select * from ogevia_api.list_business_document_files($1)", [org]);
        return { documents: documents.map((doc) => ({ ...doc, files: files.filter((file) => file.documentId === doc.id) })) };
      });
    },
  },
  "POST /v1/business-documents": {
    mutating: true,
    handle: async ({ event, tx, evidence }) => {
      const body = parseBody(event.body, event.isBase64Encoded, 5_600_000);
      const org = uuid(body.organizationId, "organizationId");
      if (body.operation === "upload") {
        const docId = uuid(body.id, "id");
        const file = validateDocumentFile(body.fileBase64, body.contentType);
        const key = idempotencyKey(event.headers);
        const id = key ? stableUuid(`business-doc:${org}:${docId}:${key}`) : randomUUID();
        const [doc] = await tx((db) => rows(db, "select id from ogevia_api.list_business_documents($1) where id=$2", [org, docId]));
        if (!doc) throw new ApiError(404, "not_found", "Document not found.");
        const [prior] = await tx((db) => rows(db, "select * from ogevia_api.open_business_document_file($1,$2)", [org, id]));
        if (prior) {
          if (prior.sha256 !== file.sha256Hex || prior.contentType !== file.contentType) throw new ApiError(409, "conflict", "This upload was already used for a different file.");
          return { id };
        }
        const objectKey = documentObjectKey(org, docId, id);
        let versionId: string | null;
        try { ({ versionId } = await evidence.put(objectKey, file.bytes, file.sha256, file.contentType)); }
        catch (error) { throw storageUnavailable("The attachment could not be stored. Try again.", error); }
        return await tx((db) => first(db, "select ogevia_api.register_business_document_file($1,$2,$3,$4,$5,$6,$7) as id",
          [org, docId, id, objectKey, versionId, file.sha256Hex, file.contentType]));
      }
      const args = [org, optionalUuid(body.id, "id"),
        text(body.name, "name", 120, { required: true }), text(body.responsiblePerson, "responsiblePerson", 120),
        optionalDate(body.dueOn, "dueOn"), text(body.notes, "notes", 2000),
        body.updatedAt ? timestamp(body.updatedAt, "updatedAt") : null, body.review === true];
      return await tx((db) => first(db, "select ogevia_api.save_business_document($1,$2,$3,$4,$5,$6,$7,$8) as id", args));
    },
  },
  "GET /v1/reports/missing-visits": {
    mutating: false,
    handle: async ({ event, tx }) => {
      const query = q(event);
      if (query.reasonLabels === "true") return { reasonLabels: await tx((db) => rows(db, "select * from ogevia_api.list_missing_visit_reason_labels($1)", [orgParam(event)])) };
      return { missingVisits: await tx(async (db) => {
        const list = await rows(db,
          "select * from ogevia_api.list_missing_scheduled_visits($1,$2,$3,$4,$5,$6)",
          [orgParam(event), optionalDate(query.from, "from"), optionalDate(query.to, "to"), optionalUuid(query.clientId, "clientId"), optionalUuid(query.serviceId, "serviceId"), optionalUuid(query.caregiverUserId, "caregiverUserId")]);
        return list.length === 0 ? list : withClientNames(list, await nameDirectory(db, orgParam(event)));
      }) };
    },
  },
  "POST /v1/shifts/{shiftId}/missing-visit": {
    status: 201,
    mutating: true,
    handle: async ({ event, tx }) => {
      const body = parseBody(event.body, event.isBase64Encoded);
      const args = [uuid(body.organizationId, "organizationId"), uuid(p(event).shiftId, "shiftId"), timestamp(body.timeIn, "timeIn"), timestamp(body.timeOut, "timeOut"), text(body.reason, "reason", 1000, { required: true }), idempotencyKey(event.headers), text(body.reasonLabel, "reasonLabel", 80)];
      const result = await tx((db) => db.query("select ogevia_api.record_missing_scheduled_visit($1,$2,$3,$4,$5,$6,$7) as id", args));
      return { visitId: (result.rows[0] as { id: string }).id };
    },
  },
  "GET /v1/shifts": {
    mutating: false,
    handle: async ({ event, tx }) => {
      const query = q(event);
      const from = date(query.from, "from");
      const to = date(query.to, "to");
      const client = optionalUuid(query.clientId, "clientId");
      return {
        shifts: await tx(async (db) => {
          const org = orgParam(event);
          const list = await rows(db, "select * from ogevia_api.list_shifts($1, $2, $3, $4)", [org, from, to, client]);
          return flagDuplicates(list, await duplicateNames(db, org, { clients: true, caregivers: true }), { client: true, caregiver: true });
        }),
      };
    },
  },

  "POST /v1/shifts": {
    status: 201,
    mutating: true,
    handle: async ({ event, tx }) => {
      const body = parseBody(event.body, event.isBase64Encoded);
      const key = idempotencyKey(event.headers);
      const org = uuid(body.organizationId, "organizationId");
      const client = uuid(body.clientId, "clientId");
      const service = uuid(body.serviceId, "serviceId");
      const day = date(body.date, "date");
      const start = clockTime(body.startTime, "startTime");
      const end = clockTime(body.endTime, "endTime");
      const caregiver = optionalUuid(body.caregiverRecordId, "caregiverRecordId");
      const [shift] = await longShiftTx(tx, body)((db) =>
        rows(db, "select * from ogevia_api.create_shift($1, $2, $3, $4, $5::time, $6::time, $7, $8)", [org, client, service, day, start, end, caregiver, key]));
      return { shift };
    },
  },

  // Recruiting and onboarding (0054). Every rule (the checklist, the approval gate, the assignment gate) runs in PostgreSQL.
  "GET /v1/onboarding/overview": {
    mutating: false,
    handle: async ({ event, tx }) => ({
      caregivers: await tx((db) => rows(db, "select *, next_expiry::text as next_expiry from ogevia_api.list_onboarding_overview($1)", [orgParam(event)])),
    }),
  },

  "GET /v1/onboarding/requirements": {
    mutating: false,
    handle: async ({ event, tx }) => ({
      requirements: await tx((db) => rows(db, "select * from ogevia_api.list_onboarding_requirements($1)", [orgParam(event)])),
    }),
  },

  "POST /v1/onboarding/requirements": {
    mutating: true,
    handle: async ({ event, tx }) => {
      const body = parseBody(event.body, event.isBase64Encoded);
      const org = uuid(body.organizationId, "organizationId");
      const key = text(body.requirementKey, "requirementKey", 41, { required: true });
      const label = text(body.label, "label", 80);
      const category = body.category === undefined || body.category === null ? null : oneOf(body.category, "category", ["background_check", "training", "clearance", "other"]);
      const required = body.required === undefined ? null : booleanValue(body.required, "required");
      const validity = body.validityMonths === undefined || body.validityMonths === null ? null : wholeNumber(body.validityMonths, "validityMonths", 1, 120);
      const hireType = body.hireType === undefined || body.hireType === null ? null : oneOf(body.hireType, "hireType", ["direct_hire", "eor"]);
      const active = body.isActive === undefined ? null : booleanValue(body.isActive, "isActive");
      const reason = text(body.reason, "reason", 500, { required: true });
      await tx((db) => db.query("select ogevia_api.set_onboarding_requirement($1, $2, $3, $4, $5, $6, $7, $8, $9)", [org, key, label, category, required, validity, hireType, active, reason]));
      return { ok: true };
    },
  },

  "GET /v1/caregivers/{caregiverRecordId}/onboarding": {
    mutating: false,
    handle: async ({ event, tx }) => {
      const record = uuid(p(event).caregiverRecordId, "caregiverRecordId");
      const org = orgParam(event);
      return { onboarding: (await tx((db) => first(db, "select ogevia_api.get_onboarding($1, $2) as o", [org, record]))).o };
    },
  },

  "POST /v1/caregivers/{caregiverRecordId}/onboarding/start": {
    mutating: true,
    handle: async ({ event, tx }) => {
      const record = uuid(p(event).caregiverRecordId, "caregiverRecordId");
      const org = uuid(parseBody(event.body, event.isBase64Encoded).organizationId, "organizationId");
      await tx((db) => db.query("select ogevia_api.start_onboarding($1, $2)", [org, record]));
      return { onboarding: (await tx((db) => first(db, "select ogevia_api.get_onboarding($1, $2) as o", [org, record]))).o };
    },
  },

  "POST /v1/caregivers/{caregiverRecordId}/onboarding/items": {
    mutating: true,
    handle: async ({ event, tx }) => {
      const record = uuid(p(event).caregiverRecordId, "caregiverRecordId");
      const body = parseBody(event.body, event.isBase64Encoded);
      const org = uuid(body.organizationId, "organizationId");
      const key = text(body.requirementKey, "requirementKey", 41, { required: true });
      const action = oneOf(body.action, "action", ["complete", "waive", "reopen"]);
      const completedOn = optionalDate(body.completedOn, "completedOn");
      const expiresOn = optionalDate(body.expiresOn, "expiresOn");
      const note = text(body.note, "note", 200);
      const reason = text(body.reason, "reason", 500);
      return { onboarding: (await tx((db) => first(db,
        "select ogevia_api.record_onboarding_item($1, $2, $3, $4, $5, $6, $7, $8) as o", [org, record, key, action, completedOn, expiresOn, note, reason]))).o };
    },
  },

  // Recurring shifts (0034). Occurrences are ordinary shifts; every check runs in PostgreSQL.
  "GET /v1/shift-series/preview": {
    mutating: false,
    handle: async ({ event, tx }) => {
      const query = q(event);
      const org = orgParam(event);
      const client = uuid(query.clientId, "clientId");
      const service = uuid(query.serviceId, "serviceId");
      const caregiver = optionalUuid(query.caregiverRecordId, "caregiverRecordId");
      const days = weekdayList(query.weekdays);
      const start = clockTime(query.startTime, "startTime");
      const end = clockTime(query.endTime, "endTime");
      const startsOn = date(query.startsOn, "startsOn");
      const endsOn = optionalDate(query.endsOn, "endsOn");
      const pattern = patternValue(query.pattern);
      return {
        occurrences: await tx((db) => rows(db,
          "select *, local_date::text as local_date, month_start::text as month_start from ogevia_api.preview_shift_series($1, $2, $3, $4, $5::smallint[], $6::time, $7::time, $8, $9, $10::jsonb)",
          [org, client, service, caregiver, days, start, end, startsOn, endsOn, pattern])),
      };
    },
  },

  "GET /v1/shift-series": {
    mutating: false,
    handle: async ({ event, tx }) => ({
      series: await tx((db) => rows(db, "select * from ogevia_api.list_shift_series($1)", [orgParam(event)])),
    }),
  },

  // 0061: saves every date that fits and returns `rejected`, every other date with its reason. When no date fits, `series` has seriesId null and
  // created 0 (nothing is saved); the status stays 201, so a caller must read `created`.
  "POST /v1/shift-series": {
    status: 201,
    mutating: true,
    handle: async ({ event, tx }) => {
      const body = parseBody(event.body, event.isBase64Encoded);
      const key = idempotencyKey(event.headers);
      const org = uuid(body.organizationId, "organizationId");
      const client = uuid(body.clientId, "clientId");
      const service = uuid(body.serviceId, "serviceId");
      const caregiver = optionalUuid(body.caregiverRecordId, "caregiverRecordId");
      const days = weekdayList(body.weekdays);
      const start = clockTime(body.startTime, "startTime");
      const end = clockTime(body.endTime, "endTime");
      const startsOn = date(body.startsOn, "startsOn");
      const endsOn = optionalDate(body.endsOn, "endsOn");
      const onConflict = oneOf(body.onConflict ?? "save_valid", "onConflict", ["save_valid", "refuse", "skip_flagged"]);
      const pattern = patternValue(body.pattern);
      const [series] = await longShiftTx(tx, body)((db) => rows(db,
        "select * from ogevia_api.create_shift_series($1, $2, $3, $4, $5::smallint[], $6::time, $7::time, $8, $9, $10, $11, $12::jsonb)",
        [org, client, service, caregiver, days, start, end, startsOn, endsOn, onConflict, key, pattern]));
      return { series };
    },
  },

  // 0131 (pending, behind the seriesDecisions release switch): repeating shifts need an explicit decision for each date outside the caregiver's approved availability. The database decides who may choose
  // what (an override needs availability.override and a reason; the other checks stay hard stops) and applies all the choices or none.
  "GET /v1/shift-series/decisions": {
    mutating: false,
    handle: async ({ event, tx }) => ({
      dates: await tx((db) => rows(db, "select * from ogevia_api.list_series_date_decisions($1, $2)", [orgParam(event), optionalUuid(q(event).seriesId, "seriesId")])),
    }),
  },

  "POST /v1/shift-series/{seriesId}/decisions": {
    mutating: true,
    handle: async ({ event, tx }) => {
      const series = uuid(p(event).seriesId, "seriesId");
      const body = parseBody(event.body, event.isBase64Encoded);
      const org = uuid(body.organizationId, "organizationId");
      if (!Array.isArray(body.decisions) || body.decisions.length < 1 || body.decisions.length > 62) throw new ApiError(400, "bad_request", "Choose what to do with each date.");
      const decisions = body.decisions.map((d: unknown) => {
        const o = (d && typeof d === "object" ? d : {}) as Record<string, unknown>;
        return { localDate: date(o.localDate, "localDate"), decision: oneOf(o.decision, "decision", ["unassigned", "override", "skip"] as const), reason: text(o.reason, "reason", 500) };
      });
      const result = await tx(async (db) => (await first(db, "select ogevia_api.decide_series_dates($1, $2, $3::jsonb, $4) as r", [org, series, JSON.stringify(decisions), idempotencyKey(event.headers)])).r);
      return { result };
    },
  },

  "POST /v1/shift-series/{seriesId}/change": {
    mutating: true,
    handle: async ({ event, tx }) => {
      const series = uuid(p(event).seriesId, "seriesId");
      const body = parseBody(event.body, event.isBase64Encoded);
      const key = idempotencyKey(event.headers);
      const org = uuid(body.organizationId, "organizationId");
      const from = date(body.fromDate, "fromDate");
      const caregiver = optionalUuid(body.caregiverRecordId, "caregiverRecordId");
      const days = weekdayList(body.weekdays);
      const start = clockTime(body.startTime, "startTime");
      const end = clockTime(body.endTime, "endTime");
      const endsOn = optionalDate(body.endsOn, "endsOn");
      const onConflict = oneOf(body.onConflict ?? "save_valid", "onConflict", ["save_valid", "refuse", "skip_flagged"]);
      const reason = text(body.reason, "reason", 500, { required: true });
      const pattern = patternValue(body.pattern);
      const clearPattern = body.clearPattern === undefined ? false : booleanValue(body.clearPattern, "clearPattern");
      const [result] = await longShiftTx(tx, body)((db) => rows(db,
        "select * from ogevia_api.change_shift_series_from($1, $2, $3, $4, $5::smallint[], $6::time, $7::time, $8, $9, $10, $11, $12::jsonb, $13)",
        [org, series, from, caregiver, days, start, end, endsOn, onConflict, reason, key, pattern, clearPattern]));
      return { result };
    },
  },

  "POST /v1/shift-series/{seriesId}/end": {
    mutating: true,
    handle: async ({ event, tx }) => {
      const series = uuid(p(event).seriesId, "seriesId");
      const body = parseBody(event.body, event.isBase64Encoded);
      const key = idempotencyKey(event.headers);
      const org = uuid(body.organizationId, "organizationId");
      const from = date(body.fromDate, "fromDate");
      const reason = text(body.reason, "reason", 500, { required: true });
      const [result] = await tx((db) => rows(db, "select * from ogevia_api.end_shift_series($1, $2, $3, $4, $5)", [org, series, from, reason, key]));
      return { result };
    },
  },

  "POST /v1/shift-series/{seriesId}/extend": {
    mutating: true,
    handle: async ({ event, tx }) => {
      const series = uuid(p(event).seriesId, "seriesId");
      const body = parseBody(event.body, event.isBase64Encoded);
      const key = idempotencyKey(event.headers);
      const org = uuid(body.organizationId, "organizationId");
      const through = date(body.through, "through");
      const onConflict = oneOf(body.onConflict ?? "save_valid", "onConflict", ["save_valid", "refuse", "skip_flagged"]);
      const [result] = await tx((db) => rows(db, "select * from ogevia_api.extend_shift_series($1, $2, $3, $4, $5)", [org, series, through, onConflict, key]));
      return { result };
    },
  },

  // Caregiver hour limits, caregiver load and make-up visits (0053).
  "GET /v1/hour-limits": {
    mutating: false,
    handle: async ({ event, tx }) => ({
      limits: await tx((db) => rows(db, "select * from ogevia_api.list_hour_limits($1)", [orgParam(event)])),
    }),
  },

  // The agency's fixed work-hour policy (0060): read-only; nothing in the API can change it.
  "GET /v1/work-hour-policy": {
    mutating: false,
    handle: async ({ event, tx }) => {
      const [policy] = await tx((db) => rows(db, "select * from ogevia_api.get_work_hour_policy($1)", [orgParam(event)]));
      return { policy: policy ?? { applies: false } };
    },
  },

  "POST /v1/hour-limits": {
    mutating: true,
    handle: async ({ event, tx }) => {
      const body = parseBody(event.body, event.isBase64Encoded);
      const org = uuid(body.organizationId, "organizationId");
      const caregiver = optionalUuid(body.caregiverRecordId, "caregiverRecordId");
      const daily = body.maxDailyMinutes === null || body.maxDailyMinutes === undefined ? null : wholeNumber(body.maxDailyMinutes, "maxDailyMinutes", 60, 1440);
      const weekly = body.maxWeeklyMinutes === null || body.maxWeeklyMinutes === undefined ? null : wholeNumber(body.maxWeeklyMinutes, "maxWeeklyMinutes", 60, 10080);
      const mode = oneOf(body.mode ?? "report", "mode", ["report", "block"]);
      const reason = text(body.reason, "reason", 500, { required: true });
      await tx((db) => db.query("select ogevia_api.set_hour_limit($1, $2, $3, $4, $5, $6)", [org, caregiver, daily, weekly, mode, reason]));
      return { ok: true };
    },
  },

  "GET /v1/caregiver-load": {
    mutating: false,
    handle: async ({ event, tx }) => {
      const query = q(event);
      const org = orgParam(event);
      const from = date(query.from, "from");
      const to = date(query.to, "to");
      return {
        load: await tx((db) => rows(db,
          "select *, week_start::text as week_start, busiest_day::text as busiest_day from ogevia_api.list_caregiver_load($1, $2, $3)", [org, from, to])),
      };
    },
  },

  "POST /v1/shifts/{shiftId}/makeup": {
    status: 201,
    mutating: true,
    handle: async ({ event, tx }) => {
      const shift = uuid(p(event).shiftId, "shiftId");
      const body = parseBody(event.body, event.isBase64Encoded);
      const key = idempotencyKey(event.headers);
      const org = uuid(body.organizationId, "organizationId");
      const day = date(body.localDate, "localDate");
      const start = clockTime(body.startTime, "startTime");
      const end = clockTime(body.endTime, "endTime");
      const caregiver = optionalUuid(body.caregiverRecordId, "caregiverRecordId");
      const [makeup] = await longShiftTx(tx, body)((db) => rows(db,
        "select * from ogevia_api.schedule_makeup_shift($1, $2, $3, $4::time, $5::time, $6, $7)", [org, shift, day, start, end, caregiver, key]));
      return { makeup };
    },
  },

  "POST /v1/shifts/{shiftId}/reschedule": {
    mutating: true,
    handle: async ({ event, tx }) => {
      const shift = uuid(p(event).shiftId, "shiftId");
      const body = parseBody(event.body, event.isBase64Encoded);
      const key = idempotencyKey(event.headers);
      const org = uuid(body.organizationId, "organizationId");
      const day = date(body.date, "date");
      const start = clockTime(body.startTime, "startTime");
      const end = clockTime(body.endTime, "endTime");
      const reason = text(body.reason, "reason", 500, { required: true });
      const [result] = await longShiftTx(tx, body)((db) => rows(db, "select * from ogevia_api.reschedule_shift($1, $2, $3, $4::time, $5::time, $6, $7)", [org, shift, day, start, end, reason, key]));
      return { shift: result };
    },
  },

  "POST /v1/shifts/{shiftId}/callout": {
    mutating: true,
    handle: async ({ event, tx }) => {
      const shift = uuid(p(event).shiftId, "shiftId");
      const body = parseBody(event.body, event.isBase64Encoded);
      const key = idempotencyKey(event.headers);
      const org = uuid(body.organizationId, "organizationId");
      const reason = text(body.reason, "reason", 500, { required: true });
      const state = await tx(async (db) =>
        ((await db.query("select ogevia_api.record_shift_callout($1, $2, $3, $4) as s", [org, shift, reason, key])).rows[0] as { s: string }).s);
      return { coverageState: state };
    },
  },

  "POST /v1/shifts/{shiftId}/caregiver": {
    mutating: true,
    handle: async ({ event, tx }) => {
      const shift = uuid(p(event).shiftId, "shiftId");
      const body = parseBody(event.body, event.isBase64Encoded);
      const key = idempotencyKey(event.headers);
      const org = uuid(body.organizationId, "organizationId");
      const caregiver = uuid(body.caregiverRecordId, "caregiverRecordId");
      const reason = text(body.reason, "reason", 500);
      const state = await tx(async (db) =>
        ((await db.query("select ogevia_api.assign_shift_caregiver($1, $2, $3, $4, $5) as s", [org, shift, caregiver, reason, key])).rows[0] as { s: string }).s);
      return { coverageState: state };
    },
  },

  // 0186: swap caregivers between two to eight scheduled shifts in one action (a trade, a triangle, or a move onto an open shift). All of it saves or none does.
  "POST /v1/shift-swaps": {
    mutating: true,
    handle: async ({ event, tx }) => {
      const body = parseBody(event.body, event.isBase64Encoded);
      const org = uuid(body.organizationId, "organizationId");
      if (!Array.isArray(body.moves) || body.moves.length < 2 || body.moves.length > 8) throw new ApiError(400, "bad_request", "A swap takes 2 to 8 shifts.");
      const moves = body.moves.map((m) => {
        const move = (m ?? {}) as Record<string, unknown>;
        return { shiftId: uuid(move.shiftId, "shiftId"), caregiverRecordId: uuid(move.caregiverRecordId, "caregiverRecordId") };
      });
      const reason = text(body.reason, "reason", 500, { required: true });
      return { swap: await tx(async (db) => (await first(db, "select ogevia_api.swap_shift_caregivers($1,$2::jsonb,$3) as j", [org, JSON.stringify(moves), reason])).j) };
    },
  },

  "POST /v1/shifts/{shiftId}/cancel": {
    mutating: true,
    handle: async ({ event, tx }) => {
      const shift = uuid(p(event).shiftId, "shiftId");
      const body = parseBody(event.body, event.isBase64Encoded);
      const key = idempotencyKey(event.headers);
      const org = uuid(body.organizationId, "organizationId");
      const reason = text(body.reason, "reason", 500, { required: true });
      const released = await tx(async (db) =>
        ((await db.query("select ogevia_api.cancel_shift($1, $2, $3, $4) as n", [org, shift, reason, key])).rows[0] as { n: number }).n);
      return { releasedMinutes: released };
    },
  },

  "GET /v1/shifts/{shiftId}/coverage": {
    mutating: false,
    handle: async ({ event, tx }) => {
      const shift = uuid(p(event).shiftId, "shiftId");
      return { events: await tx((db) => rows(db, "select * from ogevia_api.list_shift_coverage($1, $2)", [orgParam(event), shift])) };
    },
  },

  "GET /v1/my-shifts": {
    mutating: false,
    handle: async ({ event, tx }) => ({ shifts: await tx((db) => rows(db, "select a.*, ogevia_api.caregiver_visible_client_name($1,a.shift_id, 'shift') as client_name from ogevia_api.list_my_shifts($1) a", [orgParam(event)])) }),
  },

  "POST /v1/my-shifts/{shiftId}/callout": {
    mutating: true,
    handle: async ({ event, tx }) => {
      const shift = uuid(p(event).shiftId, "shiftId");
      const body = parseBody(event.body, event.isBase64Encoded);
      const key = idempotencyKey(event.headers);
      const org = uuid(body.organizationId, "organizationId");
      const reason = text(body.reason, "reason", 500, { required: true });
      const state = await tx(async (db) =>
        ((await db.query("select ogevia_api.call_out_my_shift($1, $2, $3, $4) as s", [org, shift, reason, key])).rows[0] as { s: string }).s);
      return { coverageState: state };
    },
  },

  // Open shifts (0051, Wave 1): a caregiver sees the open shifts they are assigned to and picks one up. One person wins;
  // a retry is the same answer; readiness, overlap and authorization are re-checked in the database.
  // 0151: what happened to the caller's own recent pickup requests (status and shift time only; never the office's reason, the client or anyone else's request).
  "GET /v1/my-pickup-decisions": {
    mutating: false,
    handle: async ({ event, tx }) => ({ decisions: await tx((db) => rows(db, "select * from ogevia_api.list_my_pickup_decisions($1)", [orgParam(event)])) }),
  },

  "GET /v1/open-shifts": {
    mutating: false,
    handle: async ({ event, tx }) => {
      const query = q(event);
      // 0120: with ?shiftId= the answer also says what happened to the one shift an alert pointed at (status, service city, time); same rule as the board, no client detail
      const alertShift = query.shiftId === undefined ? undefined : uuid(query.shiftId, "shiftId");
      return {
        shifts: await tx((db) => rows(db, "select * from ogevia_api.list_open_shifts($1)", [orgParam(event)])),
        ...(alertShift === undefined ? {} : await (async () => {
          const r = await tx(async (db) => (await first(db, "select ogevia_api.get_cover_shift($1,$2) as r", [orgParam(event), alertShift])).r) as { status?: string } | null;
          // a shift the caller has no connection to (or that does not exist) is answered exactly like no shift: the key is simply absent, so nothing can be learned from the difference
          return r && r.status !== "unavailable" ? { alertShift: r } : {};
        })()),
      };
    },
  },

  // 0063: asking for an open shift only records a request; the shift is not assigned until an administrator confirms (confirm below).
  "POST /v1/shifts/{shiftId}/pickup": {
    mutating: true,
    handle: async ({ event, tx }) => {
      const shift = uuid(p(event).shiftId, "shiftId");
      const body = parseBody(event.body, event.isBase64Encoded);
      const key = idempotencyKey(event.headers);
      const org = uuid(body.organizationId, "organizationId");
      const state = await tx(async (db) =>
        ((await db.query("select ogevia_api.pickup_open_shift($1, $2, $3) as s", [org, shift, key])).rows[0] as { s: string }).s);
      return { pickupState: state };
    },
  },

  "POST /v1/shifts/{shiftId}/pickup/withdraw": {
    mutating: true,
    handle: async ({ event, tx }) => {
      const shift = uuid(p(event).shiftId, "shiftId");
      const body = parseBody(event.body, event.isBase64Encoded);
      const org = uuid(body.organizationId, "organizationId");
      const state = await tx(async (db) =>
        ((await db.query("select ogevia_api.withdraw_my_shift_pickup($1, $2) as s", [org, shift])).rows[0] as { s: string }).s);
      return { pickupState: state };
    },
  },

  // The administrator's queue (shifts.manage): each waiting request with what would block it now.
  "GET /v1/shift-pickups": {
    mutating: false,
    handle: async ({ event, tx }) => ({
      requests: await tx(async (db) => {
        const list = await rows(db, "select * from ogevia_api.list_shift_pickup_requests($1)", [orgParam(event)]);
        return list.length === 0 ? list : withClientNames(list, await nameDirectory(db, orgParam(event)));
      }),
    }),
  },

  "POST /v1/shift-pickups/{requestId}/confirm": {
    mutating: true,
    handle: async ({ event, tx }) => {
      const request = uuid(p(event).requestId, "requestId");
      const body = parseBody(event.body, event.isBase64Encoded);
      const key = idempotencyKey(event.headers);
      const org = uuid(body.organizationId, "organizationId");
      const state = await tx(async (db) =>
        ((await db.query("select ogevia_api.confirm_shift_pickup($1, $2, $3) as s", [org, request, key])).rows[0] as { s: string }).s);
      return { coverageState: state };
    },
  },

  "POST /v1/shift-pickups/{requestId}/decline": {
    mutating: true,
    handle: async ({ event, tx }) => {
      const request = uuid(p(event).requestId, "requestId");
      const body = parseBody(event.body, event.isBase64Encoded);
      const key = idempotencyKey(event.headers);
      const org = uuid(body.organizationId, "organizationId");
      const reason = text(body.reason, "reason", 500, { required: true });
      const state = await tx(async (db) =>
        ((await db.query("select ogevia_api.decline_shift_pickup($1, $2, $3, $4) as s", [org, request, reason, key])).rows[0] as { s: string }).s);
      return { pickupState: state };
    },
  },

  // Shifts that ended with no visit record and still hold a reservation (0067). Nothing is released automatically: a person records an outcome.
  "GET /v1/shifts-to-reconcile": {
    mutating: false,
    handle: async ({ event, tx }) => ({
      shifts: await tx(async (db) => {
        const list = await rows(db, "select * from ogevia_api.list_shifts_to_reconcile($1)", [orgParam(event)]);
        return list.length === 0 ? list : withNames(list, await nameDirectory(db, orgParam(event)));
      }),
    }),
  },

  "POST /v1/shifts/{shiftId}/reconcile": {
    mutating: true,
    handle: async ({ event, tx }) => {
      const shift = uuid(p(event).shiftId, "shiftId");
      const body = parseBody(event.body, event.isBase64Encoded);
      const key = idempotencyKey(event.headers);
      const org = uuid(body.organizationId, "organizationId");
      const outcome = text(body.outcome, "outcome", 40, { required: true });
      const note = text(body.note, "note", 1000, { required: true });
      const result = await tx(async (db) =>
        ((await db.query("select ogevia_api.reconcile_ended_shift($1, $2, $3, $4, $5) as r", [org, shift, outcome, note, key])).rows[0] as { r: unknown }).r);
      return { reconciliation: result };
    },
  },

  // Agency visit rules (0050, Wave 1): the schedule-variance rule is versioned and effective-dated; reading needs
  // visits.read, changing needs organization.update (the Administrator).
  "GET /v1/visit-rules": {
    mutating: false,
    handle: async ({ event, tx }) => ({ rules: await tx((db) => rows(db, "select * from ogevia_api.list_visit_rules($1)", [orgParam(event)])) }),
  },

  "POST /v1/visit-rules": {
    status: 201,
    mutating: true,
    handle: async ({ event, tx }) => {
      const body = parseBody(event.body, event.isBase64Encoded);
      const key = idempotencyKey(event.headers);
      const org = uuid(body.organizationId, "organizationId");
      if (typeof body.minutes !== "number" || !Number.isInteger(body.minutes)) throw new ApiError(400, "bad_request", "minutes must be a whole number.");
      const effectiveFrom = optionalDate(body.effectiveFrom, "effectiveFrom");
      const reason = text(body.reason, "reason", 500);
      const [created] = await tx((db) =>
        rows(db, "select ogevia_api.set_visit_rule($1, $2, $3, $4, $5) as version", [org, body.minutes, effectiveFrom, reason, key]));
      return { version: created?.version };
    },
  },

  // Assignments (0024): assignments.manage (Administrator, manager); list with visits.read.
  "GET /v1/assignments": {
    mutating: false,
    handle: async ({ event, tx }) => {
      const query = q(event);
      const client = optionalUuid(query.clientId, "clientId");
      const caregiver = optionalUuid(query.caregiverRecordId, "caregiverRecordId");
      return {
        assignments: await tx(async (db) => {
          const org = orgParam(event);
          const list = await rows(db, "select * from ogevia_api.list_assignments($1, $2, $3)", [org, client, caregiver]);
          return flagDuplicates(list, await duplicateNames(db, org, { clients: true, caregivers: true }), { client: true, caregiver: true });
        }),
      };
    },
  },

  "POST /v1/assignments": {
    status: 201,
    mutating: true,
    handle: async ({ event, tx }) => {
      const body = parseBody(event.body, event.isBase64Encoded);
      const key = idempotencyKey(event.headers);
      const org = uuid(body.organizationId, "organizationId");
      const caregiver = uuid(body.caregiverRecordId, "caregiverRecordId");
      const client = uuid(body.clientId, "clientId");
      const service = uuid(body.serviceId, "serviceId");
      const start = date(body.effectiveStart, "effectiveStart");
      const end = optionalDate(body.effectiveEnd, "effectiveEnd");
      const [created] = await tx((db) =>
        rows(db, "select * from ogevia_api.create_assignment($1, $2, $3, $4, $5, $6, $7)", [org, caregiver, client, service, start, end, key]));
      return { assignment: created };
    },
  },

  "POST /v1/assignments/{assignmentId}/end": {
    mutating: true,
    handle: async ({ event, tx }) => {
      const assignment = uuid(p(event).assignmentId, "assignmentId");
      const body = parseBody(event.body, event.isBase64Encoded);
      const key = idempotencyKey(event.headers);
      const org = uuid(body.organizationId, "organizationId");
      const end = optionalDate(body.lastDay, "lastDay");
      const reason = text(body.reason, "reason", 500, { required: true });
      const outcome = await tx(async (db) =>
        ((await db.query("select ogevia_api.end_assignment($1, $2, $3, $4, $5) as outcome", [org, assignment, end, reason, key])).rows[0] as { outcome: string }).outcome);
      return { outcome };
    },
  },

  // Assignment change requests (0183). A request changes nothing by itself: the office uses Unassign / Reassign / Assign and marks it completed.
  // One list for two readers: the office sees the requests it may see; a caregiver sees only their own, without the office-only fields.
  "GET /v1/assignment-change-requests": {
    mutating: false,
    handle: async ({ event, tx }) => {
      const org = orgParam(event);
      return tx(async (db) => {
        // A database that has not applied 0183 answers with an empty list and no data.
        if ((await first(db, "select to_regprocedure('ogevia_api.list_assignment_change_requests(uuid)') is not null as ok", [])).ok !== true) return { available: false, office: false, requests: [] };
        const j = (await first(db, "select ogevia_api.list_assignment_change_requests($1) as j", [org])).j as { office: boolean; requests: Array<Record<string, unknown>> };
        const requests = j.office ? flagDuplicates(j.requests, await duplicateNames(db, org, { clients: true, caregivers: true }), { client: true, caregiver: true }) : j.requests;
        return { available: true, office: j.office, requests };
      });
    },
  },

  // The caregiver sends a request, or (with requestId) answers the office's question on their own request.
  "POST /v1/assignment-change-requests": {
    mutating: true,
    handle: async ({ event, tx }) => {
      const body = parseBody(event.body, event.isBase64Encoded);
      const key = idempotencyKey(event.headers);
      const org = uuid(body.organizationId, "organizationId");
      if (body.requestId !== undefined && body.requestId !== null) {
        const request = uuid(body.requestId, "requestId");
        const reply = text(body.reply, "reply", 500, { required: true });
        return { request: await tx(async (db) => (await first(db, "select ogevia_api.reply_assignment_change_request($1,$2,$3) as j", [org, request, reply])).j) };
      }
      const kind = oneOf(body.kind, "kind", ["remove_client", "reassignment", "additional_client", "temporary_change", "compatibility_concern", "safety_concern", "other"] as const);
      const client = optionalUuid(body.clientId, "clientId");
      const date = optionalDate(body.effectiveDate, "effectiveDate");
      const reason = text(body.reason, "reason", 500, { required: true });
      const comments = text(body.confidentialComments, "confidentialComments", 1000);
      return { request: await tx(async (db) => (await first(db, "select ogevia_api.submit_assignment_change_request($1,$2,$3,$4,$5,$6,$7) as j", [org, kind, client, date, reason, comments, key])).j) };
    },
  },

  "POST /v1/assignment-change-requests/{requestId}/decision": {
    mutating: true,
    handle: async ({ event, tx }) => {
      const request = uuid(p(event).requestId, "requestId");
      const body = parseBody(event.body, event.isBase64Encoded);
      const org = uuid(body.organizationId, "organizationId");
      const action = oneOf(body.action, "action", ["review", "clarify", "approve", "decline", "complete"] as const);
      const note = text(body.note, "note", 500);
      const replacement = optionalUuid(body.replacementCaregiverRecordId, "replacementCaregiverRecordId");
      const date = optionalDate(body.effectiveDate, "effectiveDate");
      const expected = body.expectedStatus === undefined || body.expectedStatus === null ? null : oneOf(body.expectedStatus, "expectedStatus", ["pending", "under_review", "approved", "declined", "completed"] as const);
      return { request: await tx(async (db) => (await first(db, "select ogevia_api.decide_assignment_change_request($1,$2,$3,$4,$5,$6,$7) as j", [org, request, action, note, replacement, date, expected])).j) };
    },
  },

  // NEEDS ATTENTION counts (0020): visits.read; the billing count only with billing.visits.read.
  "GET /v1/attention": {
    mutating: false,
    handle: async ({ event, tx }) => {
      const org = orgParam(event);
      const [summary] = await tx((db) => rows(db, "select * from ogevia_api.get_attention_summary($1, 12, 2880)", [org]));
      // 0055: caregivers on a compliance hold (shifts to cover, visits in progress). null when the viewer may not see it, never a false zero.
      const compliance = await tx(async (db) => (await first(db, "select ogevia_api.get_compliance_attention($1) as a", [org])).a ?? null);
      // 0080: the badge numbers (Needs attention, Needs action, Scheduling, Caregivers, Approvals exceptions, Ready for Approval), each computed by the database from the same rows as the issue list.
      // null when this person may see none of them. The web shows these; it never recomputes them.
      const counts = await tx(async (db) => (await first(db, "select ogevia_api.get_attention_counts($1) as c", [org])).c ?? null);
      // 0130: pending availability requests, for people who may review them (null for everyone else, never a false zero). Read only when the function exists, so this route keeps working on a database without 0130.
      const availabilityRequests = await tx(async (db) => {
        if (!((await db.query("select to_regprocedure('ogevia_api.get_availability_attention(uuid)') is not null as ok")).rows[0] as { ok: boolean }).ok) return null;
        return (await first(db, "select ogevia_api.get_availability_attention($1) as a", [org])).a ?? null;
      });
      return { summary: summary ? { ...summary, complianceHolds: compliance } : null, counts, availabilityRequests };
    },
  },

  // Attention by purpose (0054): needs attention now / upcoming staffing / documents & compliance / visit review. One read-only classification
  // of the same records; a section is null when the viewer may not see it. The urgent window is 48 hours (owner decision D10;
  // default 48; 1 to 168 accepted so a filter such as 24 or 72 hours can be tried).
  "GET /v1/attention/overview": {
    mutating: false,
    handle: async ({ event, tx }) => {
      const raw = q(event).urgentHours;
      const hours = raw === undefined || raw === "" ? 48 : wholeNumber(Number(raw), "urgentHours", 1, 168);
      return { overview: await tx(async (db) => {
        const o = (await first(db, "select ogevia_api.get_attention_overview($1,$2) as o", [orgParam(event), hours])).o;
        return o && typeof o === "object" ? withClientNames(o, await nameDirectory(db, orgParam(event))) : o;
      }) };
    },
  },

  // Release Train 2 (behind the `operationsReadiness` release switch): the operations readiness view in ONE call. It only COMPOSES existing database functions (the attention overview, expiring
  // authorization hours, the compliance summary), each in its own transaction and each under that function's own permission check. A part that fails or is not allowed comes back as null and is
  // named in `unavailable`: the page then says so instead of showing zero.
  "GET /v1/operations-readiness": {
    mutating: false,
    handle: async ({ event, tx }) => {
      const org = orgParam(event);
      const unavailable: string[] = [];
      const part = async <T>(name: string, work: () => Promise<T>): Promise<T | null> => { try { return await work(); } catch { unavailable.push(name); return null; } };
      // The caller's permissions in THIS agency (the same source as /v1/me). A part the caller may not see is named as unavailable, never composed as empty.
      const context = await tx((db) => rows(db, "select * from ogevia_api.get_my_context()", []));
      const mine = context.find((m) => m.organizationId === org);
      const perms = new Set<string>(Array.isArray(mine?.permissions) ? (mine!.permissions as string[]) : []);
      const may = (...any: string[]) => any.some((x) => perms.has(x));
      const overview = await part("overview", () => tx(async (db) => {
        if (!may("visits.read", "shifts.manage", "documents.read", "readiness.read")) throw new ApiError(403, "forbidden", "Not allowed.");
        const o = (await first(db, "select ogevia_api.get_attention_overview($1,$2) as o", [org, 48])).o;
        return o && typeof o === "object" ? withClientNames(o, await nameDirectory(db, org)) : o;
      }));
      const expiring = await part("expiring", async () => { if (!may("visits.read")) throw new ApiError(403, "forbidden", "Not allowed."); return tx((db) => rows(db, "select * from ogevia_api.list_expiring_authorization_hours($1)", [org])); });
      const compliance = await part("compliance", async () => { if (!may("readiness.read")) throw new ApiError(403, "forbidden", "Not allowed."); return tx(async (db) => (await first(db, "select ogevia_api.get_compliance_summary($1) as c", [org])).c); });
      if (overview === null && expiring === null && compliance === null) throw new ApiError(403, "forbidden", "You do not have permission to see operations readiness.");
      return { readiness: { asOf: new Date().toISOString(), overview, expiring, compliance, unavailable } };
    },
  },

  // Appearance (0054): agency defaults (organization.update) and each person's own choices. A null value means "follow the next level".
  "GET /v1/appearance": {
    mutating: false,
    handle: async ({ event, tx }) => ({ appearance: await tx(async (db) => (await first(db, "select ogevia_api.get_appearance($1) as a", [orgParam(event)])).a) }),
  },

  "POST /v1/appearance/organization": {
    mutating: true,
    handle: async ({ event, tx }) => {
      const body = parseBody(event.body, event.isBase64Encoded);
      return { appearance: await tx(async (db) => (await first(db, "select ogevia_api.set_organization_appearance($1,$2,$3,$4,$5,$6,$7) as a", appearanceArgs(body))).a) };
    },
  },

  "POST /v1/appearance/me": {
    mutating: true,
    handle: async ({ event, tx }) => {
      const body = parseBody(event.body, event.isBase64Encoded);
      return { appearance: await tx(async (db) => (await first(db, "select ogevia_api.set_my_appearance($1,$2,$3,$4,$5,$6,$7) as a", appearanceArgs(body))).a) };
    },
  },

  // The authorizations whose rate is missing, so a month's dollar figures leave their hours out (administrator only).
  "GET /v1/authorizations/missing-rate": {
    mutating: false,
    handle: async ({ event, tx }) => ({
      authorizations: await tx((db) => rows(db, "select * from ogevia_api.list_authorizations_missing_rate($1, $2::date)", [orgParam(event), date(q(event).monthStart, "monthStart")])),
    }),
  },

  // Hire type, scheduling and family relationship (0030): separate facts; none relaxes any visit rule.
  "POST /v1/caregivers/{caregiverRecordId}/employment": {
    mutating: true,
    handle: async ({ event, tx }) => {
      const body = parseBody(event.body, event.isBase64Encoded);
      const key = idempotencyKey(event.headers);
      const hire = body.hireType === null || body.hireType === undefined || body.hireType === "" ? null : oneOf(body.hireType, "hireType", ["direct_hire", "eor"] as const);
      const mode = oneOf(body.schedulingMode, "schedulingMode", ["fixed", "flexible"] as const);
      const org = uuid(body.organizationId, "organizationId");
      const record = uuid(p(event).caregiverRecordId, "caregiverRecordId");
      const params = [org, record, hire, mode, text(body.reason, "reason", 500), key];
      // B8: by value, not by updatedAt, because one profile save also writes the name first.
      const expectedMode = text(body.expectedSchedulingMode, "expectedSchedulingMode", 20);
      const expectedHire = text(body.expectedHireType, "expectedHireType", 20);
      const [result] = await tx(async (db) => {
        if (expectedMode) {
          await db.query("select pg_advisory_xact_lock(hashtextextended($1, 0))", [`record:${record}`]);
          const now = (await rows(db, "select * from ogevia_api.list_caregivers($1)", [org])).find((r) => (r as Record<string, unknown>).caregiverRecordId === record) as Record<string, unknown> | undefined;
          const holds = (h: string | null, m: string) => !!now && (now.hireType ?? null) === h && (now.schedulingMode ?? "fixed") === m;
          if (now && !holds(expectedHire, expectedMode) && !holds(hire, mode)) throw changedElsewhere();
        }
        return rows(db, "select * from ogevia_api.set_caregiver_employment($1, $2, $3, $4, $5, $6)", params);
      });
      return { result };
    },
  },

  // Caregiver compliance (0055): OWNER-DEFINED rules (approved background clearance; CPR/TB within 14 days of the hire date).
  // Every decision is made in PostgreSQL; these routes only validate input and shape output. Not stated as legal requirements.
  "GET /v1/caregivers/{caregiverRecordId}/compliance": {
    mutating: false,
    handle: async ({ event, tx }) => ({
      compliance: await tx(async (db) => (await first(db, "select ogevia_api.get_caregiver_compliance($1,$2) as c", [orgParam(event), uuid(p(event).caregiverRecordId, "caregiverRecordId")])).c),
    }),
  },

  // Caregiver readiness (0086): ONE server-side source for the page, both lists and the assignment gates. Approval, extensions and the
  // due-days setting are decided in the database; nothing here trusts the browser for eligibility.
  "GET /v1/caregivers/{caregiverRecordId}/readiness": {
    mutating: false,
    handle: async ({ event, tx }) => ({
      readiness: await tx(async (db) => (await first(db, "select ogevia_api.get_caregiver_readiness($1,$2) as r", [orgParam(event), uuid(p(event).caregiverRecordId, "caregiverRecordId")])).r),
    }),
  },

  "POST /v1/caregivers/{caregiverRecordId}/approve": {
    mutating: true,
    handle: async ({ event, tx }) => {
      const body = parseBody(event.body, event.isBase64Encoded);
      const key = idempotencyKey(event.headers);
      return {
        readiness: await tx(async (db) => (await first(db, "select ogevia_api.approve_caregiver_for_work($1,$2,$3) as r", [
          uuid(body.organizationId, "organizationId"), uuid(p(event).caregiverRecordId, "caregiverRecordId"), key])).r),
      };
    },
  },

  // 0090 (pending, behind the signInOverride release switch): an administrator approves a caregiver for work before their first app sign-in, with a reason.
  // The background check is never waived (the function refuses); the badge list tells the schedule and the Care Team who carries "Approved by override: not signed in".
  "POST /v1/caregivers/{caregiverRecordId}/signin-override": {
    mutating: true,
    status: 201,
    handle: async ({ event, tx }) => {
      const body = parseBody(event.body, event.isBase64Encoded);
      const reason = text(body.reason, "reason", 500, { required: true })!;
      return {
        readiness: await tx(async (db) => (await first(db, "select ogevia_api.approve_signin_override($1,$2,$3) as r", [
          uuid(body.organizationId, "organizationId"), uuid(p(event).caregiverRecordId, "caregiverRecordId"), reason])).r),
      };
    },
  },

  // 0123 (pending, behind the readinessOverrides release switch): an administrator lifts ONE caregiver-readiness block (a CPR or TB document that is missing, waiting for review, rejected or
  // expired) for one caregiver and one exact issue, with a reason; revoking restores the block. The server recomputes the issue and refuses a stale or different one, so the browser only
  // names what the administrator reviewed. The document's status is never changed; the original work approval and every override are kept.
  "POST /v1/caregivers/{caregiverRecordId}/readiness-override": {
    mutating: true,
    status: 201,
    handle: async ({ event, tx }) => {
      const body = parseBody(event.body, event.isBase64Encoded);
      const key = idempotencyKey(event.headers);
      return {
        override: await tx(async (db) => (await first(db, "select ogevia_api.approve_readiness_override($1,$2,$3,$4,$5,$6) as r", [
          uuid(body.organizationId, "organizationId"), uuid(p(event).caregiverRecordId, "caregiverRecordId"),
          oneOf(body.requirement, "requirement", ["cpr", "tb"] as const), text(body.issueKey, "issueKey", 200, { required: true }),
          text(body.reason, "reason", 500, { required: true }), key])).r),
      };
    },
  },
  "POST /v1/readiness-overrides/{overrideId}/revoke": {
    mutating: true,
    handle: async ({ event, tx }) => {
      const body = parseBody(event.body, event.isBase64Encoded);
      const key = idempotencyKey(event.headers);
      return {
        override: await tx(async (db) => (await first(db, "select ogevia_api.revoke_readiness_override($1,$2,$3,$4) as r", [
          uuid(body.organizationId, "organizationId"), uuid(p(event).overrideId, "overrideId"), text(body.reason, "reason", 500, { required: true }), key])).r),
      };
    },
  },
  "GET /v1/readiness-overrides": {
    mutating: false,
    handle: async ({ event, tx }) => {
      const query = q(event);
      return {
        overrides: await tx(async (db) => (await first(db, "select ogevia_api.list_readiness_overrides($1,$2,$3) as r", [
          orgParam(event), optionalUuid(query.caregiverRecordId, "caregiverRecordId"), query.activeOnly === "true"])).r),
      };
    },
  },

  // 0173 (pending, behind the shiftExceptions release switch): the Owner's one-shift exception. The database decides who may (the Owner only), which shifts qualify, what is covered and
  // records it immutably; the browser names the shift, the reason and the blocks it was shown.
  "GET /v1/caregivers/{caregiverRecordId}/shift-exceptions": {
    mutating: false,
    handle: async ({ event, tx }) => ({
      shiftExceptions: await tx(async (db) => (await first(db, "select ogevia_api.list_shift_exceptions($1,$2) as r", [orgParam(event), uuid(p(event).caregiverRecordId, "caregiverRecordId")])).r),
    }),
  },
  "POST /v1/caregivers/{caregiverRecordId}/shift-exceptions": {
    mutating: true,
    status: 201,
    handle: async ({ event, tx }) => {
      const body = parseBody(event.body, event.isBase64Encoded);
      const key = idempotencyKey(event.headers);
      const covers = Array.isArray(body.covers) && body.covers.length > 0 && body.covers.length <= 10 ? body.covers.map((c) => text(c, "covers", 60, { required: true })) : null;
      if (!covers) throw new ApiError(400, "bad_request", "covers is required.");
      return {
        shiftException: await tx(async (db) => (await first(db, "select ogevia_api.record_shift_exception($1,$2,$3,$4,$5,$6) as r", [
          uuid(body.organizationId, "organizationId"), uuid(p(event).caregiverRecordId, "caregiverRecordId"), uuid(body.shiftId, "shiftId"), text(body.reason, "reason", 1000, { required: true }), covers, key])).r),
      };
    },
  },
  "POST /v1/shift-exceptions/{exceptionId}/revoke": {
    mutating: true,
    handle: async ({ event, tx }) => {
      const body = parseBody(event.body, event.isBase64Encoded);
      await tx(async (db) => db.query("select ogevia_api.revoke_shift_exception($1,$2,$3)", [uuid(body.organizationId, "organizationId"), uuid(p(event).exceptionId, "exceptionId"), text(body.reason, "reason", 1000, { required: true })]));
      return { saved: true };
    },
  },

  // 0176 (pending, behind the shiftExceptions release switch): the Owner override inside the shift save. One capability answer, one preview and one atomic save. The database
  // decides who may (the Owner only), works out the blocks itself and saves the shift with its approvals or nothing; the browser only says which blocks it showed.
  "GET /v1/shift-override": {
    mutating: false,
    handle: async ({ event, tx }) => ({
      available: await tx(async (db) => {
        const org = orgParam(event);
        // switch on but migration not applied: answer no, so the screen shows no control at all
        if (!(await first(db, "select to_regproc('ogevia_api.save_shift_with_override') is not null as ok", [])).ok) return false;
        return (await first(db, "select ogevia_api.shift_override_available($1) as ok", [org])).ok;
      }),
    }),
  },
  "POST /v1/shift-override/preview": {
    mutating: false,
    handle: async ({ event, tx }) => {
      const body = parseBody(event.body, event.isBase64Encoded);
      return { preview: await tx(async (db) => (await first(db, "select ogevia_api.preview_shift_override($1,$2,$3,$4,$5,$6::date,$7::time,$8::time,$9) as r", [
        uuid(body.organizationId, "organizationId"), oneOf(body.action, "action", ["create", "assign", "reschedule"] as const), optionalUuid(body.shiftId, "shiftId"),
        optionalUuid(body.clientId, "clientId"), optionalUuid(body.serviceId, "serviceId"), optionalDate(body.date, "date"),
        body.startTime === undefined || body.startTime === null ? null : clockTime(body.startTime, "startTime"), body.endTime === undefined || body.endTime === null ? null : clockTime(body.endTime, "endTime"),
        optionalUuid(body.caregiverRecordId, "caregiverRecordId")])).r) };
    },
  },
  "POST /v1/shift-override": {
    mutating: true,
    handle: async ({ event, tx }) => {
      const body = parseBody(event.body, event.isBase64Encoded);
      const key = idempotencyKey(event.headers);
      const expected = Array.isArray(body.expected) && body.expected.length <= 20 ? body.expected.map((c) => text(c, "expected", 100, { required: true })) : null;
      if (!expected) throw new ApiError(400, "bad_request", "expected is required.");
      return {
        saved: await longShiftTx(tx, body)(async (db) => (await first(db, "select ogevia_api.save_shift_with_override($1,$2,$3,$4,$5,$6::date,$7::time,$8::time,$9,$10,$11,$12,$13) as r", [
          uuid(body.organizationId, "organizationId"), oneOf(body.action, "action", ["create", "assign", "reschedule"] as const), optionalUuid(body.shiftId, "shiftId"),
          optionalUuid(body.clientId, "clientId"), optionalUuid(body.serviceId, "serviceId"), optionalDate(body.date, "date"),
          body.startTime === undefined || body.startTime === null ? null : clockTime(body.startTime, "startTime"), body.endTime === undefined || body.endTime === null ? null : clockTime(body.endTime, "endTime"),
          optionalUuid(body.caregiverRecordId, "caregiverRecordId"), text(body.reason, "reason", 1000, { required: true }), text(body.changeReason, "changeReason", 500), expected, key])).r),
      };
    },
  },

  // 0092 (pending, behind the bulkImport release switch): R11 bulk import of people or clients from a CSV/XLSX file. The file is parsed here, the rows are
  // validated and created by ogevia_api.import_rows in ONE transaction (preview first, then confirm). The organization comes from the signed-in session via
  // the database guards; the file never names a tenant. The file content and the row values are never logged.
  "POST /v1/imports/{kind}": {
    mutating: true,
    handle: async ({ event, tx }) => {
      const kind = p(event).kind;
      if (kind !== "people" && kind !== "clients") throw new ApiError(404, "not_found", "Unknown import type.");
      const body = parseBody(event.body, event.isBase64Encoded, Math.ceil(MAX_IMPORT_BYTES * 1.4));
      const org = uuid(body.organizationId, "organizationId");
      const fileName = text(body.fileName, "fileName", 200, { required: true })!;
      const content = typeof body.contentBase64 === "string" ? body.contentBase64 : "";
      if (!/^[A-Za-z0-9+/]+={0,2}$/.test(content)) throw new ApiError(400, "bad_request", "The file content is missing or not valid.");
      const bytes = Buffer.from(content, "base64");
      const confirm = body.confirm === undefined ? false : booleanValue(body.confirm, "confirm");
      const parsed = await parseImportFile(kind as ImportKind, fileName, bytes);
      const sha = createHash("sha256").update(bytes).digest("hex");
      const office = kind === "clients" ? optionalUuid(q(event).officeScope, "officeScope") : undefined;
      const result = await tx(async (db) => {
        if (office) await selectOfficeForCreate(db, office);
        return (await first(db, "select ogevia_api.import_rows($1,$2,$3::jsonb,$4,$5,$6) as r", [org, kind, JSON.stringify(parsed.rows), sha, fileName, confirm])).r;
      });
      return { import: result, ignoredColumns: parsed.ignoredColumns };
    },
  },

  // 0115 (pending, behind the importRollback release switch): the import history and rollback of one import (all or nothing; records become Inactive, nothing is deleted).
  "GET /v1/imports": {
    mutating: false,
    handle: async ({ event, tx }) => ({ imports: await tx((db) => rows(db, "select * from ogevia_api.list_import_batches($1,50)", [orgParam(event)])) }),
  },

  "POST /v1/imports/{batchId}/rollback": {
    mutating: true,
    handle: async ({ event, tx }) => {
      const body = parseBody(event.body, event.isBase64Encoded);
      return { result: await tx(async (db) => (await first(db, "select ogevia_api.rollback_import_batch($1,$2,$3) as r", [
        uuid(body.organizationId, "organizationId"), uuid(p(event).batchId, "batchId"), text(body.reason, "reason", 500, { required: true })])).r) };
    },
  },

  // 0093 (pending, behind the staffDuplicates release switch): R6. The report is read-only; the merge marks a duplicate staff profile inactive and linked (never deletes),
  // refuses unless the two records really match, and refuses a record that has a sign-in or invitation.
  "GET /v1/staff/duplicates": {
    mutating: false,
    handle: async ({ event, tx }) => ({
      duplicates: await tx((db) => rows(db, "select * from ogevia_api.list_possible_duplicate_staff($1)", [orgParam(event)])),
    }),
  },

  // 0116 (same staffDuplicates switch; apply 0116 with 0106): the wizard's preview, the merge with explicit choices for conflicting fields, the merge history and the guarded undo.
  "GET /v1/staff/merge-preview": {
    mutating: false,
    handle: async ({ event, tx }) => {
      const query = q(event);
      return { preview: await tx(async (db) => (await first(db, "select ogevia_api.preview_staff_merge($1,$2,$3) as r", [orgParam(event), uuid(query.keepProfileId, "keepProfileId"), uuid(query.duplicateProfileId, "duplicateProfileId")])).r) };
    },
  },

  "POST /v1/staff/{profileId}/merge": {
    mutating: true,
    handle: async ({ event, tx }) => {
      const body = parseBody(event.body, event.isBase64Encoded);
      const reason = text(body.reason, "reason", 500, { required: true })!;
      const resolutions = body.resolutions === undefined || body.resolutions === null ? {}
        : typeof body.resolutions === "object" && !Array.isArray(body.resolutions) && Object.values(body.resolutions as Record<string, unknown>).every((v) => v === "keep" || v === "duplicate") ? body.resolutions
        : (() => { throw new ApiError(400, "bad_request", "resolutions must choose keep or duplicate for each field."); })();
      // `result` stays the plain state string ("merged" / "already_merged") as in 0106; the link id (for the undo) is additive.
      const r = await tx(async (db) => (await first(db, "select ogevia_api.merge_staff_profiles_v2($1,$2,$3,$4,$5::jsonb) as r", [
        uuid(body.organizationId, "organizationId"), uuid(p(event).profileId, "profileId"), uuid(body.duplicateProfileId, "duplicateProfileId"), reason, JSON.stringify(resolutions)])).r) as { state: string; linkId?: string };
      return { result: r.state, linkId: r.linkId ?? null };
    },
  },

  "GET /v1/staff-merges": {
    mutating: false,
    handle: async ({ event, tx }) => ({ merges: await tx((db) => rows(db, "select * from ogevia_api.list_staff_merges($1,50)", [orgParam(event)])) }),
  },

  "POST /v1/staff-merges/{linkId}/undo": {
    mutating: true,
    handle: async ({ event, tx }) => {
      const body = parseBody(event.body, event.isBase64Encoded);
      return { result: await tx(async (db) => (await first(db, "select ogevia_api.unmerge_staff_profiles($1,$2,$3) as r", [
        uuid(body.organizationId, "organizationId"), uuid(p(event).linkId, "linkId"), text(body.reason, "reason", 500, { required: true })])).r) };
    },
  },

  "GET /v1/signin-overrides": {
    mutating: false,
    handle: async ({ event, tx }) => ({
      overrides: await tx((db) => rows(db, "select * from ogevia_api.list_signin_overrides($1)", [orgParam(event)])),
    }),
  },

  "POST /v1/caregivers/{caregiverRecordId}/cpr-tb/extend": {
    mutating: true,
    handle: async ({ event, tx }) => {
      const body = parseBody(event.body, event.isBase64Encoded);
      const key = idempotencyKey(event.headers);
      // 0180: the same route stops an extension ("stop": true), so no new API route is added.
      if (body.stop === true) return {
        readiness: await tx(async (db) => {
          if ((await first(db, "select to_regprocedure('ogevia_api.stop_cpr_tb_extension(uuid,uuid,text,text,uuid)') is not null as ok", [])).ok !== true) throw new ApiError(409, "conflict", "Stopping an extension is not available yet.");
          return (await first(db, "select ogevia_api.stop_cpr_tb_extension($1,$2,$3,$4,$5) as r", [
            uuid(body.organizationId, "organizationId"), uuid(p(event).caregiverRecordId, "caregiverRecordId"),
            oneOf(body.requirement, "requirement", ["cpr", "tb"] as const), text(body.reason, "reason", 500, { required: true }), key])).r;
        }),
      };
      return {
        readiness: await tx(async (db) => (await first(db, "select ogevia_api.extend_cpr_tb_due_date($1,$2,$3,$4::date,$5,$6) as r", [
          uuid(body.organizationId, "organizationId"), uuid(p(event).caregiverRecordId, "caregiverRecordId"),
          oneOf(body.requirement, "requirement", ["cpr", "tb"] as const), date(body.newDueDate, "newDueDate"),
          text(body.reason, "reason", 500, { required: true }), key])).r),
      };
    },
  },

  // 0170: a CPR or TB document came in but is not uploaded yet. OFF unless features.cprTbReceived (needs migration 0170).
  "POST /v1/caregivers/{caregiverRecordId}/cpr-tb/received": {
    mutating: true,
    handle: async ({ event, tx }) => {
      const body = parseBody(event.body, event.isBase64Encoded);
      const key = idempotencyKey(event.headers);
      return {
        receipt: await tx(async (db) => (await first(db, "select ogevia_api.mark_cpr_tb_received($1,$2,$3,$4,$5) as r", [
          uuid(body.organizationId, "organizationId"), uuid(p(event).caregiverRecordId, "caregiverRecordId"),
          oneOf(body.requirement, "requirement", ["cpr", "tb"] as const), text(body.note, "note", 500), key])).r),
      };
    },
  },

  "GET /v1/caregivers/{caregiverRecordId}/cpr-tb/extensions": {
    mutating: false,
    handle: async ({ event, tx }) => ({
      extensions: await tx((db) => rows(db, "select * from ogevia_api.list_cpr_tb_extensions($1,$2)", [orgParam(event), uuid(p(event).caregiverRecordId, "caregiverRecordId")])),
    }),
  },

  "GET /v1/compliance/settings": {
    mutating: false,
    handle: async ({ event, tx }) => ({
      settings: await tx(async (db) => (await first(db, "select ogevia_api.get_compliance_settings($1) as s", [orgParam(event)])).s),
    }),
  },

  "POST /v1/compliance/settings": {
    mutating: true,
    handle: async ({ event, tx }) => {
      const body = parseBody(event.body, event.isBase64Encoded);
      const key = idempotencyKey(event.headers);
      const days = Number(body.cprTbDueDays);
      if (!Number.isInteger(days)) throw new ApiError(400, "validation", "Enter a whole number of days");
      return {
        settings: await tx(async (db) => (await first(db, "select ogevia_api.set_cpr_tb_due_days($1,$2,$3,$4) as s", [
          uuid(body.organizationId, "organizationId"), days, text(body.reason, "reason", 500, { required: true }), key])).s),
      };
    },
  },

  // Contact details are written here and read only by the server when it sends a sign-in link; no list returns them.
  "POST /v1/caregivers/{caregiverRecordId}/contact": {
    mutating: true,
    handle: async ({ event, tx }) => {
      const body = parseBody(event.body, event.isBase64Encoded);
      const key = idempotencyKey(event.headers);
      const org = uuid(body.organizationId, "organizationId");
      const record = uuid(p(event).caregiverRecordId, "caregiverRecordId");
      const email = text(body.email, "email", 254);
      const checked = "expectedEmail" in body;
      const expected = checked ? text(body.expectedEmail, "expectedEmail", 254) : null;
      return {
        contact: await tx(async (db) => {
          if (checked) await refuseIfValueChanged<string | null>(db, record,
            async () => ((await rows(db, "select * from ogevia_api.get_caregiver_signin_summary($1, $2)", [org, record]))[0] as { contactEmail?: string | null } | undefined)?.contactEmail ?? null,
            expected, email, sameText);
          return (await first(db, "select ogevia_api.set_caregiver_contact($1,$2,$3,$4,$5) as c", [org, record, email, text(body.phone, "phone", 30), key])).c;
        }),
      };
    },
  },

  // One "Send sign-in link" for the page and both lists: first invite when no invitation exists, otherwise a resend (rate-limited in the
  // database). Email only, through the Cognito invitation; the temporary password is generated and mailed by Cognito and never passes here.
  "POST /v1/caregivers/{caregiverRecordId}/signin-link": {
    mutating: true,
    handle: async ({ event, tx, identity }) => {
      const record = uuid(p(event).caregiverRecordId, "caregiverRecordId");
      const body = parseBody(event.body, event.isBase64Encoded);
      const org = uuid(body.organizationId, "organizationId");
      // A link cannot bring back a sign-in that is switched off: say what does, in place of "they can reset their sign-in from the sign-in page".
      // The summary comes with 0127 and may not be readable by this caller; then this check is skipped and the route answers as before.
      const off = await tx(async (db) => {
        await db.query("savepoint signin_state");
        try { const [s] = await rows(db, "select * from ogevia_api.get_caregiver_signin_summary($1, $2)", [org, record]); await db.query("release savepoint signin_state"); return (s as { signinState?: string } | undefined)?.signinState === "removed"; }
        catch { await db.query("rollback to savepoint signin_state"); return false; }
      });
      if (off) throw new ApiError(409, "conflict", "This caregiver's app access is off, so a sign-in link will not work. An inactive caregiver is brought back with Approve for work; a removed sign-in is switched on again by an Administrator in Accounts.");
      const { email, invited } = await tx(async (db) => (await db.query("select * from ogevia_api.get_signin_contact($1, $2)", [org, record])).rows[0] as { email: string; invited: boolean });
      if (!invited) {
        const normalized = await tx(async (db) =>
          ((await db.query("select ogevia_api.begin_caregiver_invitation($1, $2, $3) as email", [org, record, email])).rows[0] as { email: string }).email);
        const signIn = await identity.invite(normalized, await invitationLook(tx, org, record), bodyLanguage(event));
        const [invitation] = await tx((db) =>
          rows(db, "select * from ogevia_api.complete_caregiver_invitation($1, $2, $3, $4, $5)", [org, record, normalized, signIn.sub, signIn.existingAccount]));
        return { invitation };
      }
      const resendTo = await tx(async (db) => ((await db.query("select ogevia_api.begin_invitation_resend($1, $2) as email", [org, record])).rows[0] as { email: string }).email);
      await identity.resend(resendTo, await invitationLook(tx, org, record), bodyLanguage(event));
      const sendCount = await tx(async (db) => ((await db.query("select ogevia_api.record_invitation_resent($1, $2) as n", [org, record])).rows[0] as { n: number }).n);
      return { invitation: { sendCount } };
    },
  },

  "POST /v1/caregivers/{caregiverRecordId}/hire-date": {
    mutating: true,
    handle: async ({ event, tx }) => {
      const body = parseBody(event.body, event.isBase64Encoded);
      const key = idempotencyKey(event.headers);
      const org = uuid(body.organizationId, "organizationId");
      const record = uuid(p(event).caregiverRecordId, "caregiverRecordId");
      const hireDate = date(body.hireDate, "hireDate");
      const checked = "expectedHireDate" in body;
      const expected = checked && body.expectedHireDate ? date(body.expectedHireDate, "expectedHireDate") : null;
      const day = (v: string | null | undefined) => (v ?? "").slice(0, 10);
      return {
        compliance: await tx(async (db) => {
          if (checked) await refuseIfValueChanged<string | null>(db, record,
            async () => ((await first(db, "select ogevia_api.get_caregiver_readiness($1,$2) as r", [org, record])).r as { hireDate?: string | null } | null)?.hireDate ?? null,
            expected, hireDate, (a, b) => day(a) === day(b));
          return (await first(db, "select ogevia_api.set_caregiver_hire_date($1,$2,$3::date,$4,$5) as c", [org, record, hireDate, text(body.reason, "reason", 500, { required: true }), key])).c;
        }),
      };
    },
  },

  "POST /v1/caregivers/{caregiverRecordId}/background-check/status": {
    mutating: true,
    handle: async ({ event, tx }) => {
      const body = parseBody(event.body, event.isBase64Encoded);
      const key = idempotencyKey(event.headers);
      return {
        compliance: await tx(async (db) => (await first(db, "select ogevia_api.set_background_check_status($1,$2,$3,$4,$5) as c", [
          uuid(body.organizationId, "organizationId"), uuid(p(event).caregiverRecordId, "caregiverRecordId"),
          oneOf(body.status, "status", ["not_started", "requested", "submitted", "pending", "completed", "needs_attention"] as const),
          text(body.note, "note", 500), key])).c),
      };
    },
  },

  "POST /v1/caregivers/{caregiverRecordId}/background-check/verify": {
    mutating: true,
    handle: async ({ event, tx }) => {
      const body = parseBody(event.body, event.isBase64Encoded);
      const key = idempotencyKey(event.headers);
      return {
        compliance: await tx(async (db) => (await first(db, "select ogevia_api.verify_background_check($1,$2,$3,$4,$5) as c", [
          uuid(body.organizationId, "organizationId"), uuid(p(event).caregiverRecordId, "caregiverRecordId"),
          oneOf(body.result, "result", ["approved", "not_approved"] as const), text(body.evidenceNote, "evidenceNote", 500, { required: true }), key])).c),
      };
    },
  },

  "GET /v1/compliance/holds": {
    mutating: false,
    handle: async ({ event, tx }) => ({
      ...(await tx(async (db) => {
        const h = (await first(db, "select ogevia_api.list_compliance_holds($1) as h", [orgParam(event)])).h;
        return h && typeof h === "object" ? withClientNames(h, await nameDirectory(db, orgParam(event))) : h;
      })),
    }),
  },

  // "Check now": re-evaluates this agency once. The scheduled run does the same for every agency.
  "POST /v1/compliance/sweep": {
    mutating: true,
    handle: async ({ event, tx }) => {
      const body = parseBody(event.body, event.isBase64Encoded);
      return { result: await tx(async (db) => (await first(db, "select ogevia_api.run_compliance_sweep($1) as r", [uuid(body.organizationId, "organizationId")])).r) };
    },
  },

  "POST /v1/assignments/{assignmentId}/family-relationship": {
    mutating: true,
    handle: async ({ event, tx }) => {
      const body = parseBody(event.body, event.isBase64Encoded);
      const key = idempotencyKey(event.headers);
      const rel = body.relationship === null || body.relationship === undefined || body.relationship === "" ? null
        : oneOf(body.relationship, "relationship", ["none", "parent", "spouse_partner", "child", "sibling", "grandparent", "grandchild", "other_relative"] as const);
      const [result] = await tx((db) => rows(db, "select * from ogevia_api.set_assignment_family_relationship($1, $2, $3, $4)",
        [uuid(body.organizationId, "organizationId"), uuid(p(event).assignmentId, "assignmentId"), rel, key]));
      return { result };
    },
  },

  // Continuity pack (0027): continuity.export (Administrator, manager). The agency is checked
  // server-side from the caller's membership; the pack is returned, never stored or logged here.
  "POST /v1/continuity/pack": {
    mutating: true,
    handle: async ({ event, tx }) => {
      const body = parseBody(event.body, event.isBase64Encoded);
      const key = idempotencyKey(event.headers);
      const org = uuid(body.organizationId, "organizationId");
      const [row] = await tx((db) => rows(db, "select ogevia_api.create_continuity_pack($1, $2) as pack", [org, key]));
      return { pack: row?.pack ?? null };
    },
  },

  "GET /v1/continuity/status": {
    mutating: false,
    handle: async ({ event, tx }) => {
      const [status] = await tx((db) => rows(db, "select * from ogevia_api.get_continuity_status($1)", [orgParam(event)]));
      return { status: status ?? null };
    },
  },

  // Outage visit records (0028): visits.manage. Each numbered paper record is entered once and
  // becomes a locked visit in administrator review with 0 billable minutes.
  "POST /v1/outage-visits": {
    status: 201,
    mutating: true,
    handle: async ({ event, tx }) => {
      const body = parseBody(event.body, event.isBase64Encoded);
      const key = idempotencyKey(event.headers);
      const org = uuid(body.organizationId, "organizationId");
      const n = outageNumber(body.outageNumber);
      const params = [
        org, n, uuid(body.clientId, "clientId"), uuid(body.serviceId, "serviceId"), uuid(body.caregiverRecordId, "caregiverRecordId"),
        date(body.date, "date"), clockTime(body.timeIn, "timeIn"), clockTime(body.timeOut, "timeOut"),
        oneOf(body.paperConfirmation, "paperConfirmation", ["signature_on_form", "verbal", "unable_to_confirm", "declined"] as const),
        text(body.signerName, "signerName", 120), text(body.notes, "notes", 1000), key,
      ];
      const [visit] = await tx((db) => rows(db,
        "select * from ogevia_api.record_outage_visit($1, $2, $3, $4, $5, $6, $7::time, $8::time, $9, $10, $11, $12)", params));
      return { visit };
    },
  },

  "POST /v1/outage-visits/not-used": {
    mutating: true,
    handle: async ({ event, tx }) => {
      const body = parseBody(event.body, event.isBase64Encoded);
      const key = idempotencyKey(event.headers);
      const org = uuid(body.organizationId, "organizationId");
      const reason = text(body.reason, "reason", 500, { required: true });
      const [row] = await tx((db) => rows(db, "select * from ogevia_api.mark_outage_number_unused($1, $2, $3, $4)", [org, outageNumber(body.outageNumber), reason, key]));
      return { outageNumber: row?.outageNumber ?? null, state: row?.state ?? null };
    },
  },

  "GET /v1/outage-visits/reconciliation": {
    mutating: false,
    handle: async ({ event, tx }) => {
      const openOnly = q(event).openOnly === "true";
      return { records: await tx((db) => rows(db, "select * from ogevia_api.list_outage_reconciliation($1, $2)", [orgParam(event), openOnly])) };
    },
  },

  // Monthly utilisation per service (0020): visits.read; dollar values only with billing.read (owner).
  "GET /v1/reports/utilisation": {
    mutating: false,
    handle: async ({ event, tx }) => {
      const org = orgParam(event);
      if (q(event).expiring === "true") {
        return { expiring: await tx(async (db) => {
          const list = await rows(db, "select * from ogevia_api.list_expiring_authorization_hours($1)", [org]);
          return list.length === 0 ? list : withClientNames(list, await nameDirectory(db, org));   // C3.6
        }) };
      }
      const month = date(q(event).monthStart, "monthStart");
      // 0132: an optional location. `officeId=<uuid>` keeps clients whose primary office it is (0177); `office=none` keeps clients with no office. Without either, the
      // two-argument function is called exactly as before, so this route also works on a database that does not have 0132 yet.
      const officeId = optionalUuid(q(event).officeId, "officeId");
      const noOffice = q(event).office === "none";
      if (officeId && noOffice) throw new ApiError(422, "validation_failed", "Choose an office or 'no office', not both.");
      if (!officeId && !noOffice) return { services: await tx((db) => rows(db, "select * from ogevia_api.get_utilisation_overview($1, $2)", [org, month])) };
      return { services: await tx((db) => rows(db, "select * from ogevia_api.get_utilisation_overview($1, $2, $3, $4)", [org, month, officeId ?? null, noOffice])) };
    },
  },

  // Utilisation and planned usage (0147). Advisory only: nothing here creates shifts, changes authorizations, contacts families or touches billing. Permission and tenant checks are in the
  // database functions (visits.read to read; clients.manage for a planned target; organization.update for the settings). Names are added only for callers who may see them.
  "GET /v1/utilisation": {
    mutating: false,
    handle: async ({ event, tx }) => {
      const org = orgParam(event);
      const monthStart = date(q(event).monthStart, "monthStart");
      const asOf = q(event).asOf ? date(q(event).asOf, "asOf") : null;
      const clientId = optionalUuid(q(event).clientId, "clientId") ?? null;
      const serviceId = optionalUuid(q(event).serviceId, "serviceId") ?? null;
      return tx(async (db) => {
        const [settings] = await rows(db, "select * from ogevia_api.get_utilisation_settings($1)", [org]);
        const list = await rows(db, "select * from ogevia_api.get_monthly_utilisation($1, $2, $3, $4, $5)", [org, monthStart, asOf, clientId, serviceId]);
        return { settings: settings ?? null, rows: list.length === 0 ? list : withClientNames(list, await nameDirectory(db, org)) };
      });
    },
  },

  "POST /v1/utilisation/settings": {
    mutating: true,
    handle: async ({ event, tx }) => {
      const body = parseBody(event.body, event.isBase64Encoded);
      if (!Array.isArray(body.checkpointDays) || body.checkpointDays.length < 1 || body.checkpointDays.length > 6) throw new ApiError(400, "bad_request", "Choose 1 to 6 checkpoint days.");
      const days = body.checkpointDays.map((d) => wholeNumber(d, "checkpointDays", 1, 31));
      const risk = wholeNumber(body.atRiskPercent, "atRiskPercent", 1, 100);
      const behind = wholeNumber(body.behindPacePercent, "behindPacePercent", 1, 100);
      await tx((db) => db.query("select ogevia_api.save_utilisation_settings($1,$2,$3,$4)", [uuid(body.organizationId, "organizationId"), days, risk, behind]));
      return { saved: true };
    },
  },

  // A planned usage target for one client and service (null or 0 clears it). The authorization is the maximum allowance; the target is what the client plans to use.
  "POST /v1/utilisation/plans": {
    mutating: true,
    handle: async ({ event, tx }) => {
      const body = parseBody(event.body, event.isBase64Encoded);
      const minutes = body.plannedMinutes === null || body.plannedMinutes === undefined ? null : wholeNumber(body.plannedMinutes, "plannedMinutes", 0, 100000);
      const pattern = body.pattern === undefined ? "even" : body.pattern;
      if (pattern !== "even" && pattern !== "scheduled") throw new ApiError(400, "bad_request", "The pattern must be even or scheduled.");
      await tx((db) => db.query("select ogevia_api.save_utilisation_plan($1,$2,$3,$4,$5)", [uuid(body.organizationId, "organizationId"), uuid(body.clientId, "clientId"), uuid(body.serviceId, "serviceId"), minutes, pattern]));
      return { saved: true };
    },
  },

  // Service delivery (0145) and same-day time changes (0146). Read-only classification of each scheduled shift (visits.read); the note records WHY the times differ from the schedule and changes neither the
  // schedule nor the visit times (visits.manage, or the caregiver on that visit). Names are added only for callers who may see them.
  "GET /v1/service-delivery": {
    mutating: false,
    handle: async ({ event, tx }) => {
      const org = orgParam(event);
      const from = date(q(event).from, "from"), to = date(q(event).to, "to");
      if (from > to) throw new ApiError(400, "bad_request", "The start date is after the end date.");
      const status = q(event).status ? oneOf(q(event).status, "status", ["completed", "completed_time_changed", "partial_service", "in_progress", "unverified", "cancelled", "needs_review_multiple_matches", "reviewed_not_delivered", "delivered_unverified", "held_review", "confirmed_missed", "called_out", "upcoming", "start_not_verified", "overdue_start", "possible_missed"] as const) : null;
      const clientId = optionalUuid(q(event).clientId, "clientId") ?? null;
      const serviceId = optionalUuid(q(event).serviceId, "serviceId") ?? null;
      return tx(async (db) => {
        const list = await rows(db, "select * from ogevia_api.list_service_delivery($1, $2, $3, $4, $5, null, $6, $7)", [org, from, to, clientId, serviceId, status, q(event).attentionOnly === "true"]);
        return { rows: list.length === 0 ? list : withClientNames(list, await nameDirectory(db, org)) };
      });
    },
  },

  "POST /v1/visits/{visitId}/time-change": {
    mutating: true,
    handle: async ({ event, tx }) => {
      const body = parseBody(event.body, event.isBase64Encoded);
      const key = idempotencyKey(event.headers);
      const reason = text(body.reason, "reason", 500, { required: true })!;
      const clientRequested = body.clientRequested === undefined ? true : booleanValue(body.clientRequested, "clientRequested");
      return { noteId: await tx(async (db) => (await first(db, "select ogevia_api.record_visit_time_change($1,$2,$3,$4,$5) as id", [uuid(body.organizationId, "organizationId"), uuid(p(event).visitId, "visitId"), reason, clientRequested, key])).id) };
    },
  },

  "GET /v1/visits/{visitId}/time-changes": {
    mutating: false,
    handle: async ({ event, tx }) => ({ notes: await tx((db) => rows(db, "select * from ogevia_api.list_visit_time_change_history($1, $2)", [orgParam(event), uuid(p(event).visitId, "visitId")])) }),
  },

  "GET /v1/visits/active": {
    mutating: false,
    handle: async ({ event, tx }) => {
      const org = orgParam(event);
      // 0079: the caregiver's Left to record, computed by the database from the same records as the office figure (additive field); one transaction.
      const [visit, balance] = await tx(async (db) => {
        const [v] = await rows(db, "select a.*, ogevia_api.caregiver_visible_client_name($1,a.visit_id, 'visit') as client_name from ogevia_api.get_active_service_visit($1) a", [org]);
        const [b] = v ? await rows(db, "select * from ogevia_api.get_active_visit_balance($1)", [org]) : [];
        return [v, b];
      });
      // 0178: the caregiver's Authorized / Used / Available, asked for one client and service, or for one visit. Nothing until the database has the function.
      const wanted = q(event);
      const by = wanted.visitId ? [null, null, uuid(wanted.visitId, "visitId")]
        : wanted.clientId && wanted.serviceId ? [uuid(wanted.clientId, "clientId"), uuid(wanted.serviceId, "serviceId"), null] : null;
      const hours = by ? await tx(async (db) => {
        const there = (await first(db, "select to_regprocedure('ogevia_api.get_visit_hours(uuid,uuid,uuid,uuid)') is not null as ok", [])).ok === true;
        return there ? { ...(await first(db, "select ogevia_api.get_visit_hours($1,$2,$3,$4) as h", [org, ...by])).h, scheduleFree: await scheduleFree(db, org) } : null;
      }) : undefined;
      return { visit: visit ? { ...visit, leftToRecordMinutes: balance?.leftToRecordMinutes ?? null } : null, ...(hours !== undefined ? { hours } : {}) };
    },
  },

  "GET /v1/clients/assigned": {
    mutating: false,
    handle: async ({ event, tx }) => {
      const org = orgParam(event);
      return { clients: await tx(async (db) => {
        const clients = await rows(db, "select a.*, ogevia_api.caregiver_visible_client_name($1,a.client_id, 'client') as client_name from ogevia_api.list_assigned_visit_clients($1) a", [org]);
        // 0179: an EOR Flexible caregiver is not asked for a reason, so the screen must not say one is needed.
        return (await scheduleFree(db, org)) ? clients.map((c) => ({ ...(c as object), scheduleFree: true })) : clients;
      }) };
    },
  },

  "GET /v1/clients/{clientId}/services": {
    mutating: false,
    handle: async ({ event, tx }) => {
      const org = orgParam(event);
      const client = uuid(p(event).clientId, "clientId");
      // 0079: Left to record (caregiver), Hours left (office) and the Pending/Reserved time the office also deducts; computed by the database (additive fields); one transaction.
      const [services, balances] = await tx(async (db) => [
        await rows(db, "select * from ogevia_api.list_authorized_services_for_client($1, $2)", [org, client]),
        await rows(db, "select * from ogevia_api.list_caregiver_hours_balances($1, $2)", [org, client]),
      ]);
      const byService = new Map(balances.map((b) => [String(b.serviceId), b]));
      return {
        services: services.map((svc) => {
          const b = byService.get(String(svc.serviceId));
          return { ...svc, leftToRecordMinutes: b?.leftToRecordMinutes ?? null, hoursLeftMinutes: b?.hoursLeftMinutes ?? null, officePendingMinutes: b?.officePendingMinutes ?? null, officeReservedMinutes: b?.officeReservedMinutes ?? null };
        }),
      };
    },
  },

  "POST /v1/clients/{clientId}/qr-card": {
    mutating: true,
    handle: async ({ event, tx }) => {
      const body = parseBody(event.body, event.isBase64Encoded);
      const org = uuid(body.organizationId, "organizationId");
      const client = uuid(p(event).clientId, "clientId");
      const action = oneOf(body.action, "action", ["status", "generate", "revoke", "regenerate", "reprint"] as const);
      const context = `${org}:${client}`;
      const token = action === "generate" || action === "regenerate" ? randomBytes(32).toString("base64url") : null;
      return tx(async (db) => {
        const { card } = await first(db, "select ogevia_api.manage_client_qr($1,$2,$3,$4,$5) as card",
          [org, client, action, token ? qrDigest(token) : null, token ? sealQrToken(token, context) : null]);
        return { active: card.active, exists: card.exists ?? true, ...(action === "reprint" && card.encryptedToken ? { token: openQrToken(card.encryptedToken, context) } : {}) };
      });
    },
  },

  "POST /v1/checkin": {
    mutating: true,
    handle: async ({ event, tx }) => {
      const body = parseBody(event.body, event.isBase64Encoded);
      if (typeof body.token !== "string" || !QR_TOKEN.test(body.token)) return { state: "unavailable" };
      const shift = body.shiftId === undefined ? null : uuid(body.shiftId, "shiftId");
      const end = body.visitId === undefined ? null : uuid(body.visitId, "visitId");
      if (shift && end) throw new ApiError(400, "bad_request", "Choose one visit action.");
      // Start and end go through the same punch workflow as a label or the visit screen: they need a retry key and carry the phone location (if any).
      const key = shift || end ? idempotencyKey(event.headers) : null;
      if ((shift || end) && !key) throw new ApiError(400, "bad_request", "Retry key is required.");
      const fix = shift || end ? punchFields({ ...body, intent: shift ? "arrival" : "departure" }) : null;
      return tx(async (db) => (await first(db, "select ogevia_api.client_qr_checkin($1,$2,$3,$4,$5,$6,$7,$8) as result",
        [qrDigest(body.token as string), shift, key, end, fix?.lat ?? null, fix?.lng ?? null, fix?.acc ?? null, fix?.confirm ?? false])).result);
    },
  },
  "POST /v1/visits": {
    status: 201,
    mutating: true,
    handle: async ({ event, tx }) => {
      const body = parseBody(event.body, event.isBase64Encoded);
      const key = idempotencyKey(event.headers);
      const org = uuid(body.organizationId, "organizationId");
      const client = uuid(body.clientId, "clientId");
      const service = uuid(body.serviceId, "serviceId");
      // Wave 1 (0050): a visit that matches no scheduled shift is provisional and needs a reason (the database refuses
      // it without one). A reason sent with a visit that DOES match a shift is ignored by the database.
      const unscheduledReason = text(body.unscheduledReason, "unscheduledReason", 500);
      // No time, duration or caregiver parameter exists: the server records
      // time_in and the caregiver from the verified identity.
      const visitId = await tx(async (db) => {
        const r = await db.query("select ogevia_api.start_ad_hoc_service_visit($1, $2, $3, '{}', null, $4, $5) as id", [org, client, service, key, unscheduledReason]);
        return (r.rows[0] as { id: string }).id;
      });
      return { visitId };
    },
  },

  "POST /v1/visits/{visitId}/end": {
    mutating: false,
    handle: async ({ event, tx }) => {
      const visit = uuid(p(event).visitId, "visitId");
      const [ended] = await tx((db) => rows(db, "select * from ogevia_api.end_service_visit($1)", [visit]));
      return { visit: ended };
    },
  },

  // Manager close-out of a missed clock-out (0015): enters the actual Time
  // Out; the visit goes back to the caregiver for client confirmation.
  //
  // 0085 (D10): `outcome` separates a visit that never happened from actual work with a missing clock-out. "no_service" voids the visit (zero worked, zero billable, audited
  // with service_delivered=false; a repeat is a no-op) and needs no Time Out; the default "worked" is the behaviour above and keeps the real worked time. It rides on this route
  // so the API Gateway route set is unchanged.
  "POST /v1/visits/{visitId}/close": {
    mutating: true,
    handle: async ({ event, tx }) => {
      const visit = uuid(p(event).visitId, "visitId");
      const body = parseBody(event.body, event.isBase64Encoded);
      const key = idempotencyKey(event.headers);
      const outcome = oneOf(body.outcome ?? "worked", "outcome", ["worked", "no_service"] as const);
      const reason = text(body.reason, "reason", 1000, { required: true });
      if (outcome === "no_service") {
        await tx((db) => rows(db, "select ogevia_api.void_service_visit($1, $2)", [visit, reason]));
        return { visit: { visitId: visit, serviceDelivered: false, workedMinutes: 0 } };
      }
      const timeOut = timestamp(body.timeOut, "timeOut");
      const [closed] = await tx((db) =>
        rows(db, "select * from ogevia_api.close_missed_service_visit($1, $2, $3, $4)", [visit, timeOut, reason, key]),
      );
      return { visit: closed };
    },
  },

  "POST /v1/visits/{visitId}/confirm": {
    mutating: true,
    handle: async ({ event, tx, evidence }) => {
      const visit = uuid(p(event).visitId, "visitId");
      const body = parseBody(event.body, event.isBase64Encoded);
      const key = idempotencyKey(event.headers);
      const signerRole = oneOf(body.signerRole, "signerRole", SIGNER_ROLES);
      const method = oneOf(body.method, "method", METHODS);
      const typedName = text(body.typedSignerName, "typedSignerName", 200);
      const relationship = text(body.signerRelationship, "signerRelationship", 100);
      const reason = text(body.reason, "reason", 1000);
      // Wave 1 (0050): the caregiver's attestation. The version is fixed by the server, never taken from the client.
      // Absent or false is stored as "not recorded" so an older app version keeps working during a staged release.
      const attestationVersion = body.attested === true ? ATTESTATION_VERSION : null;
      const needsImage = method === "draw" || method === "assisted_mark";
      if (!needsImage && body.signaturePng !== undefined && body.signaturePng !== null) {
        throw new ApiError(422, "validation_failed", "A signature image is only accepted for drawn signatures or marks.");
      }

      const confirm = async (db: Queryable, evidenceId: string | null) => {
        const [result] = await rows(db, "select * from ogevia_api.confirm_service_visit($1, $2, $3, $4, $5, $6, $7, $8, $9)", [
          visit, signerRole, method, evidenceId, typedName, relationship, reason, key, attestationVersion,
        ]);
        return [await withOutcome(db, visit, result)];
      };
      // The stored result of a retried request, with the same extra fields the first answer carried.
      const withStoredOutcome = async (stored: Record<string, unknown> | undefined) =>
        stored ? tx((db) => withOutcome(db, visit, stored)) : stored;

      if (!needsImage) {
        const [result] = await tx((db) => confirm(db, null));
        return { result };
      }

      const signature = validateSignaturePng(body.signaturePng);
      const org = uuid(body.organizationId, "organizationId");
      const replay = () => tx((db) => rows(db, "select * from ogevia_api.get_confirmation_replay($1, $2)", [visit, key]));

      // 1. Retry of a request that already committed: return the stored result, no new upload.
      const [prior] = await replay();
      if (prior) return { result: await withStoredOutcome(prior) };

      // 2. Authority check BEFORE writing to S3: the visit must be the caller's
      //    own visit in this organization, waiting for a signature.
      const waiting = await tx(async (db) => {
        const r = await db.query("select visit_id, visit_status from ogevia_api.get_active_service_visit($1)", [org]);
        const mine = (r.rows as Array<{ visit_id: string; visit_status: string }>).find((v) => v.visit_id === visit);
        return !!mine && mine.visit_status === "awaiting_signature";
      });
      if (!waiting) {
        // A duplicate of this same request may have committed between the
        // replay check above and this check: return its stored result.
        const [committed] = await replay();
        if (committed) return { result: await withStoredOutcome(committed) };
        // One response for "not yours", "already locked" and "still running":
        // it reveals nothing about visits the caller does not own.
        throw new ApiError(409, "conflict", "This visit is not waiting for a confirmation.");
      }

      // 3. Private, KMS-encrypted, checksummed write. Key = UUIDs only.
      const objectKey = signatureObjectKey(org, visit);
      let versionId: string | null;
      try {
        ({ versionId } = await evidence.put(objectKey, signature.bytes, signature.sha256));
      } catch {
        throw new ApiError(503, "evidence_unavailable", "The signature could not be saved. Please try again.");
      }

      // 4. Register the exact object version and lock the visit in ONE transaction.
      try {
        const [result] = await tx(async (db) => {
          const r = await db.query("select ogevia_api.register_visit_evidence($1, $2, $3, 'image/png', $4, $5, $6) as id", [
            visit, objectKey, versionId, signature.bytes.length, signature.sha256Hex, key,
          ]);
          return confirm(db, (r.rows[0] as { id: string }).id);
        });
        return { result };
      } catch (error) {
        // A concurrent duplicate may have committed first with another object version.
        if ((error as { code?: string }).code === "OGI09" || (error as { code?: string }).code === "OGC09") {
          const [committed] = await replay();
          if (committed) return { result: await withStoredOutcome(committed) };
        }
        throw error;
      }
    },
  },

  "GET /v1/visits": {
    mutating: false,
    handle: async ({ event, tx }) => {
      const query = q(event);
      const org = orgParam(event);
      const status = query.status ? oneOf(query.status, "status", VISIT_STATUSES) : null;
      const params = [
        org,
        optionalUuid(query.clientId, "clientId"),
        optionalUuid(query.caregiverUserId, "caregiverUserId"),
        optionalUuid(query.serviceId, "serviceId"),
        optionalDate(query.dateFrom, "dateFrom"),
        optionalDate(query.dateTo, "dateTo"),
        status,
      ];
      return { visits: await tx((db) => rows(db, "select * from ogevia_api.list_service_visits($1, $2, $3, $4, $5, $6, $7)", params)) };
    },
  },

  "GET /v1/visits/{visitId}/corrections": {
    mutating: false,
    handle: async ({ event, tx }) => {
      const visit = uuid(p(event).visitId, "visitId");
      return { corrections: await tx((db) => rows(db, "select * from ogevia_api.list_visit_corrections($1)", [visit])) };
    },
  },

  "POST /v1/visits/{visitId}/corrections": {
    status: 201,
    mutating: true,
    handle: async ({ event, tx }) => {
      const visit = uuid(p(event).visitId, "visitId");
      const body = parseBody(event.body, event.isBase64Encoded);
      const key = idempotencyKey(event.headers);
      const timeIn = timestamp(body.timeIn, "timeIn");
      const timeOut = timestamp(body.timeOut, "timeOut");
      const reason = text(body.reason, "reason", 1000, { required: true });
      const correctedVisitId = await tx(async (db) => {
        const r = await db.query("select ogevia_api.correct_service_visit($1, $2, $3, $4, $5) as id", [visit, timeIn, timeOut, reason, key]);
        return (r.rows[0] as { id: string }).id;
      });
      return { correctedVisitId };
    },
  },

  "GET /v1/visits/{visitId}/signature": {
    mutating: false,
    handle: async ({ event, tx, evidence }) => {
      const visit = uuid(p(event).visitId, "visitId");
      // Permission check + audit row commit first; only then is the object read.
      const [ref] = await tx((db) => rows(db, "select * from ogevia_api.get_visit_signature_evidence($1)", [visit]));
      const meta = ref as { objectKey: string; objectVersionId: string | null; sha256Hex: string };
      let object;
      try {
        object = await evidence.get(meta.objectKey, meta.objectVersionId);
      } catch {
        throw new ApiError(503, "evidence_unavailable", "The signature could not be loaded. Please try again.");
      }
      const { createHash } = await import("node:crypto");
      if (createHash("sha256").update(object.bytes).digest("hex") !== meta.sha256Hex) {
        // Integrity failure: never serve bytes that differ from what was registered.
        throw new ApiError(500, "evidence_integrity_failure", "The stored signature failed an integrity check.");
      }
      return { contentType: "image/png", sha256: meta.sha256Hex, pngBase64: object.bytes.toString("base64") };
    },
  },

  // 0030: approved minutes per authorization lineage (minutes only, never money).
  "GET /v1/reports/monthly-approval-summary": {
    mutating: false,
    handle: async ({ event, tx }) => {
      const query = q(event);
      const org = orgParam(event);
      const client = optionalUuid(query.clientId, "clientId");
      const monthStart = date(query.monthStart, "monthStart");
      return {
        lineages: await tx((db) =>
          rows(db, "select * from ogevia_api.list_monthly_approval_summary($1, $2, $3)", [org, monthStart, client]),
        ),
      };
    },
  },

  "GET /v1/reports/monthly-service-summary": {
    mutating: false,
    handle: async ({ event, tx }) => {
      const query = q(event);
      const org = orgParam(event);
      const client = optionalUuid(query.clientId, "clientId");
      const monthStart = date(query.monthStart, "monthStart");
      return {
        services: await tx((db) =>
          rows(db, "select * from ogevia_api.list_monthly_service_summary($1, $2, $3)", [
            org,
            monthStart,
            client,
          ]),
        ),
      };
    },
  },

  // Full-chain monthly report (0070): visits.read; billing-state columns need billing.visits.read.
  "GET /v1/reports/monthly-chain": {
    mutating: false,
    handle: async ({ event, tx }) => {
      const query = q(event);
      const client = optionalUuid(query.clientId, "clientId");
      const monthStart = date(query.monthStart, "monthStart");
      return { rows: await tx(async (db) => {
        const list = await rows(db, "select * from ogevia_api.get_monthly_chain_report($1, $2, $3)", [orgParam(event), monthStart, client]);
        return list.length === 0 ? list : withClientNames(list, await nameDirectory(db, orgParam(event)));
      }) };
    },
  },

  // 0076: agency performance (counts; no missed-visits metric) and the general audit report (owner only).
  "GET /v1/reports/agency-performance": {
    mutating: false,
    handle: async ({ event, tx }) => ({ performance: await tx(async (db) => ((await db.query("select ogevia_api.get_agency_performance($1,$2) as r", [orgParam(event), date(q(event).monthStart, "monthStart")])).rows[0] as { r: unknown }).r) }),
  },

  "GET /v1/reports/audit": {
    mutating: false,
    handle: async ({ event, tx }) => {
      const query = q(event);
      const prefix = query.actionPrefix ?? null;
      return { report: await tx(async (db) => ((await db.query("select ogevia_api.list_audit_report($1,$2,$3,$4,$5,$6) as r", [
        orgParam(event), date(query.dateFrom, "dateFrom"), date(query.dateTo, "dateTo"), prefix,
        query.limit ? Math.min(500, Math.max(1, Number.parseInt(query.limit, 10) || 100)) : 100, query.offset ? Math.max(0, Number.parseInt(query.offset, 10) || 0) : 0])).rows[0] as { r: unknown }).r) };
    },
  },

  // Server-generated exports (0072). 1) the server checks reports.export and records the REQUEST; 2) it builds the file from the report functions the caller may read;
  // 3) it records GENERATED (rows, bytes, SHA-256) and only then returns the file. If building fails it records FAILED and returns nothing. Delivery to the device is not recorded.
  "POST /v1/exports": {
    mutating: true,
    handle: async ({ event, tx }) => {
      const body = parseBody(event.body, event.isBase64Encoded);
      const org = uuid(body.organizationId, "organizationId");
      const report = oneOf(body.report, "report", REPORT_KEYS) as ReportKey;
      const raw = (typeof body.params === "object" && body.params !== null ? body.params : {}) as Record<string, unknown>;
      const params: ExportParams = {
        ...(raw.monthStart !== undefined ? { monthStart: date(raw.monthStart, "monthStart") } : {}),
        clientId: optionalUuid(raw.clientId, "clientId"),
        dateFrom: optionalDate(raw.dateFrom, "dateFrom"), dateTo: optionalDate(raw.dateTo, "dateTo"),
        serviceId: optionalUuid(raw.serviceId, "serviceId"),
        caregiverUserId: optionalUuid(raw.caregiverUserId, "caregiverUserId"), correctedByUserId: optionalUuid(raw.correctedByUserId, "correctedByUserId"),
        status: raw.status ? oneOf(raw.status, "status", VISIT_STATUSES) : null,
        actionPrefix: typeof raw.actionPrefix === "string" && /^[a-z_.]{1,60}$/.test(raw.actionPrefix) ? raw.actionPrefix : null,
      };
      if (report !== "correction_history" && report !== "audit_report" && !params.monthStart) throw new ApiError(400, "bad_request", "monthStart is required for this report.");
      if (report === "audit_report" && (!params.dateFrom || !params.dateTo)) throw new ApiError(400, "bad_request", "dateFrom and dateTo are required for the audit report.");
      if (params.dateFrom && params.dateTo && params.dateFrom > params.dateTo) throw new ApiError(400, "bad_request", "dateFrom must not be after dateTo.");
      if (report === "client_service_calendar" && !params.clientId) throw new ApiError(400, "bad_request", "clientId is required for the client service calendar.");
      const requested = await tx(async (db) =>
        ((await db.query("select ogevia_api.request_report_export($1, $2, $3::jsonb) as r", [org, report, JSON.stringify(params)])).rows[0] as { r: { exportId: string; requestedAt: string } }).r);
      let built;
      try {
        built = await tx((db) => buildReportCsv(db, org, report, params));
        assertExportSize(Buffer.byteLength(built.csv, "utf8"));
      } catch (cause) {
        const code = cause instanceof ApiError ? cause.code : (cause as { code?: string }).code ?? "generation_failed";
        await tx((db) => db.query("select ogevia_api.fail_report_export($1, $2, $3)", [org, requested.exportId, String(code)])).catch(() => undefined);
        throw cause;
      }
      const bytes = Buffer.byteLength(built.csv, "utf8");
      // Fail closed: the file is returned only after the ledger has recorded that the server generated it.
      const done = await tx(async (db) =>
        ((await db.query("select ogevia_api.complete_report_export($1, $2, $3, $4, $5) as r", [org, requested.exportId, built.rowCount, bytes, sha256Hex(built.csv)])).rows[0] as { r: { generatedAt: string } }).r);
      return {
        exportId: requested.exportId, requestedAt: requested.requestedAt, generatedAt: done.generatedAt, rowCount: built.rowCount, byteCount: bytes,
        filename: exportFilename(report, params), csv: built.csv,
      };
    },
  },

  "GET /v1/exports": {
    mutating: false,
    handle: async ({ event, tx }) => ({ exports: await tx((db) => rows(db, "select * from ogevia_api.list_report_exports($1, 100)", [orgParam(event)])) }),
  },

  "GET /v1/reports/correction-history": {
    mutating: false,
    handle: async ({ event, tx }) => {
      const query = q(event);
      const org = orgParam(event);
      const from = optionalDate(query.dateFrom, "dateFrom");
      const to = optionalDate(query.dateTo, "dateTo");
      if (from && to && from > to) {
        throw new ApiError(400, "bad_request", "dateFrom must not be after dateTo.");
      }
      return {
        corrections: await tx((db) =>
          rows(db, "select * from ogevia_api.list_correction_history_report($1, $2, $3, $4, $5, $6, $7, $8)", [
            org,
            from,
            to,
            optionalUuid(query.clientId, "clientId"),
            optionalUuid(query.serviceId, "serviceId"),
            optionalUuid(query.caregiverUserId, "caregiverUserId"),
            optionalUuid(query.correctedByUserId, "correctedByUserId"),
            query.status ? oneOf(query.status, "status", VISIT_STATUSES) : null,
          ]),
        ),
      };
    },
  },

  "GET /v1/billing-review": {
    mutating: false,
    handle: async ({ event, tx }) => {
      const query = q(event);
      const org = orgParam(event);
      const from = date(query.dateFrom, "dateFrom");
      const to = date(query.dateTo, "dateTo");
      if (from > to) throw new ApiError(400, "bad_request", "dateFrom must not be after dateTo.");
      // 0168: scheduled time, short/long flags, the saved proposal and any manual adjustment, beside each visit (older databases without it return the plain list).
      return {
        visits: await tx((db) => rows(db, "select * from ogevia_api.list_billing_review_visits($1, $2, $3)", [org, from, to])),
        adjustments: await tx((db) => rows(db, "select * from ogevia_api.list_billing_adjustment_context($1, $2, $3)", [org, from, to])).catch((error: { code?: string }) => { if (error?.code === "42883") return []; throw error; }),
      };
    },
  },

  // Human billing approval (0019). Managers and owners approve the billable
  // minutes of a Billing Ready visit; dollar amounts are returned only to
  // holders of billing.read (owner). Approval is not payer submission.
  "GET /v1/billing-approvals": {
    mutating: false,
    handle: async ({ event, tx }) => {
      const query = q(event);
      const org = orgParam(event);
      const from = date(query.dateFrom, "dateFrom");
      const to = date(query.dateTo, "dateTo");
      if (from > to) throw new ApiError(400, "bad_request", "dateFrom must not be after dateTo.");
      return { approvals: await tx((db) => rows(db, "select * from ogevia_api.list_billing_approvals($1, $2, $3)", [org, from, to])) };
    },
  },

  // Visit review (0031): why a visit needs review, the no-signer reason, and an explicit, audited
  // decision. Opening a visit changes nothing; nothing here creates a signature or a billing approval.
  "GET /v1/visits/{visitId}/review": {
    mutating: false,
    handle: async ({ event, tx }) => {
      const visit = uuid(p(event).visitId, "visitId");
      const found = await tx((db) => rows(db, "select * from ogevia_api.get_visit_review($1)", [visit]));
      if (found.length === 0) throw new ApiError(404, "not_found", "Visit not found.");
      const [outcome] = await tx((db) => rows(db, "select * from ogevia_api.get_visit_outcome($1)", [visit]));
      return { visit: { ...found[0], ...(outcome ? { unscheduledReason: outcome.unscheduledReason, ruleVersion: outcome.ruleVersion, ruleMinutes: outcome.ruleMinutes, ruleSource: outcome.ruleSource, ruleOutcome: outcome.ruleOutcome, attestationVersion: outcome.attestationVersion } : {}) } };
    },
  },

  "POST /v1/visits/{visitId}/review-decision": {
    status: 201,
    mutating: true,
    handle: async ({ event, tx }) => {
      const visit = uuid(p(event).visitId, "visitId");
      const body = parseBody(event.body, event.isBase64Encoded);
      const key = idempotencyKey(event.headers);
      const decision = oneOf(body.decision, "decision", ["accept_capped_billable", "close_not_billable"]);
      const reason = text(body.reason, "reason", 1000);
      const decisionId = await tx(async (db) => {
        const r = await db.query("select ogevia_api.decide_visit_review($1, $2, $3, $4) as id", [visit, decision, reason, key]);
        return (r.rows[0] as { id: string }).id;
      });
      return { decisionId };
    },
  },

  "POST /v1/visit-review-decisions/{decisionId}/revoke": {
    mutating: true,
    handle: async ({ event, tx }) => {
      const decision = uuid(p(event).decisionId, "decisionId");
      const body = parseBody(event.body, event.isBase64Encoded);
      const key = idempotencyKey(event.headers);
      const reason = text(body.reason, "reason", 1000);
      await tx((db) => db.query("select ogevia_api.revoke_visit_review_decision($1, $2, $3)", [decision, reason, key]));
      return { decisionId: decision, revoked: true };
    },
  },

  // Missing-signature recovery (0036): a staff-copied secure link plus a one-time code that staff
  // give by phone to a recipient they verified, or a paper form. Responses are reviewed by a person;
  // acceptance makes the visit eligible for the separate human billing approval, never approved.
  "POST /v1/visits/{visitId}/confirmation-requests": {
    status: 201,
    mutating: true,
    handle: async ({ event, tx }) => {
      const visit = uuid(p(event).visitId, "visitId");
      const body = parseBody(event.body, event.isBase64Encoded);
      const key = idempotencyKey(event.headers);
      const channel = oneOf(body.channel, "channel", ["link", "paper"] as const);
      const recipientName = text(body.recipientName, "recipientName", 200, { required: true });
      const recipientRole = oneOf(body.recipientRole, "recipientRole", ["client", "parent", "guardian", "authorized_representative"] as const);
      const identityCheck = text(body.identityCheck, "identityCheck", 500);
      const days = body.expiresInDays;
      if (typeof days !== "number" || !Number.isInteger(days) || days < 1 || days > 30) {
        throw new ApiError(400, "bad_request", "expiresInDays must be a whole number from 1 to 30.");
      }
      // The token and code exist only in this response; the database keeps their hashes.
      const token = channel === "link" ? newOpaqueToken() : null;
      const code = channel === "link" ? String(randomInt(0, 1_000_000)).padStart(6, "0") : null;
      const tokenHash = token ? hashOpaqueToken(token) : null;
      const codeHash = token && code ? confirmationCodeHash(tokenHash!, code) : null;
      const [made] = await tx((db) =>
        rows(db, "select * from ogevia_api.create_visit_confirmation_request($1, $2, $3, $4, $5, $6, $7, $8, $9)", [
          visit, channel, recipientName, recipientRole, identityCheck, tokenHash, codeHash, days, key,
        ]),
      );
      const request = made as { requestId: string; expiresAt: string; isNew: boolean };
      // A retried request returns the one already made; its link cannot be shown again.
      return request.isNew
        ? { requestId: request.requestId, expiresAt: request.expiresAt, token, code }
        : { requestId: request.requestId, expiresAt: request.expiresAt, token: null, code: null, linkAlreadyShown: channel === "link" };
    },
  },

  "GET /v1/visits/{visitId}/confirmation-requests": {
    mutating: false,
    handle: async ({ event, tx }) => {
      const visit = uuid(p(event).visitId, "visitId");
      return { requests: await tx((db) => rows(db, "select * from ogevia_api.list_visit_confirmation_requests($1)", [visit])) };
    },
  },

  "POST /v1/visit-confirmation-requests/{requestId}/revoke": {
    mutating: true,
    handle: async ({ event, tx }) => {
      const requestId = uuid(p(event).requestId, "requestId");
      const body = parseBody(event.body, event.isBase64Encoded);
      const key = idempotencyKey(event.headers);
      const reason = text(body.reason, "reason", 500, { required: true });
      await tx((db) => db.query("select ogevia_api.revoke_visit_confirmation_request($1, $2, $3)", [requestId, reason, key]));
      return { requestId, revoked: true };
    },
  },

  "POST /v1/visit-confirmation-requests/{requestId}/paper": {
    status: 201,
    mutating: true,
    handle: async ({ event, tx, evidence }) => {
      const requestId = uuid(p(event).requestId, "requestId");
      const body = parseBody(event.body, event.isBase64Encoded, 5_600_000);
      const key = idempotencyKey(event.headers);
      const org = uuid(body.organizationId, "organizationId");
      const signerName = text(body.signerName, "signerName", 200, { required: true });
      const signerRole = oneOf(body.signerRole, "signerRole", ["client", "parent", "guardian", "authorized_representative"] as const);
      const signedOn = date(body.signedOn, "signedOn");
      const file = validateDocumentFile(body.fileBase64, body.contentType);
      // Authority and the request's state are checked BEFORE anything is stored.
      await tx((db) => db.query("select ogevia_api.check_paper_confirmation_upload($1, $2)", [requestId, org]));
      // A retry with the same key uses the same id, so it stores the same object and returns the same record.
      const lateId = key ? stableUuid(`paper:${requestId}:${key}`) : randomUUID();
      const objectKey = lateFormObjectKey(org, lateId);
      let s3VersionId: string | null;
      try {
        ({ versionId: s3VersionId } = await evidence.put(objectKey, file.bytes, file.sha256, file.contentType));
      } catch (error) {
        throw storageUnavailable("The form could not be stored. Nothing was saved; please try again.", error);
      }
      const id = await tx(async (db) => {
        const r = await db.query("select ogevia_api.record_paper_visit_confirmation($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11) as id", [
          requestId, lateId, signerName, signerRole, signedOn, objectKey, s3VersionId, file.contentType, file.bytes.length, file.sha256Hex, key,
        ]);
        return (r.rows[0] as { id: string }).id;
      });
      return { lateConfirmationId: id };
    },
  },

  "POST /v1/late-confirmations/{lateConfirmationId}/review": {
    mutating: true,
    handle: async ({ event, tx }) => {
      const lateId = uuid(p(event).lateConfirmationId, "lateConfirmationId");
      const body = parseBody(event.body, event.isBase64Encoded);
      const key = idempotencyKey(event.headers);
      const outcome = oneOf(body.outcome, "outcome", ["accepted", "rejected"] as const);
      const reason = text(body.reason, "reason", 1000, { required: true });
      const [result] = await tx((db) => rows(db, "select * from ogevia_api.review_late_visit_confirmation($1, $2, $3, $4)", [lateId, outcome, reason, key]));
      return { review: result };
    },
  },

  "GET /v1/late-confirmations/{lateConfirmationId}/evidence": {
    mutating: false,
    handle: async ({ event, tx, evidence }) => {
      const lateId = uuid(p(event).lateConfirmationId, "lateConfirmationId");
      const [meta] = await tx((db) => rows(db, "select * from ogevia_api.get_late_confirmation_evidence($1)", [lateId]));
      if (!meta) throw new ApiError(404, "not_found", "No signature or form is stored for this response.");
      let stored;
      try {
        stored = await evidence.get(meta.objectKey as string, (meta.versionId as string | null) ?? null, MAX_DOCUMENT_BYTES);
      } catch {
        throw new ApiError(503, "evidence_unavailable", "The file could not be loaded. Please try again.");
      }
      const digest = createHash("sha256").update(stored.bytes).digest("hex");
      if (digest !== meta.sha256) throw new ApiError(500, "integrity_error", "The stored file failed its integrity check.");
      return { contentType: meta.contentType, fileBase64: stored.bytes.toString("base64") };
    },
  },

  "POST /v1/visits/{visitId}/billing-approval": {
    status: 201,
    mutating: true,
    handle: async ({ event, tx }) => {
      const visit = uuid(p(event).visitId, "visitId");
      const body = parseBody(event.body, event.isBase64Encoded);
      const key = idempotencyKey(event.headers);
      // 0168: a reviewed billing time. `basis` selects the adjusted path; without it the request is the plain approval of whole minutes, as before.
      if (body.basis !== undefined && body.basis !== null) {
        const basis = body.basis;
        if (basis !== "manual" && basis !== "scheduled_duration") throw new ApiError(400, "bad_request", "basis must be manual or scheduled_duration.");
        const optMinutes = body.proposedMinutes === undefined || body.proposedMinutes === null ? null : body.proposedMinutes;
        if (optMinutes !== null && (typeof optMinutes !== "number" || !Number.isInteger(optMinutes) || optMinutes < 1 || optMinutes > 1440)) {
          throw new ApiError(400, "bad_request", "proposedMinutes must be a whole number of minutes from 1 to 1440.");
        }
        const start = body.proposedStart ? timestamp(body.proposedStart, "proposedStart") : null;
        const end = body.proposedEnd ? timestamp(body.proposedEnd, "proposedEnd") : null;
        if ((start === null) !== (end === null)) throw new ApiError(400, "bad_request", "Give both the billing start and the billing end, or neither.");
        const reason = text(body.reason, "reason", 1000);
        const saveOnly = body.saveOnly === true;
        const id = await tx(async (db) => {
          const r = saveOnly
            ? await db.query("select ogevia_api.save_visit_billing_proposal($1,$2,$3::timestamptz,$4::timestamptz,$5,$6,$7) as id", [visit, optMinutes, start, end, basis, reason, key])
            : await db.query("select ogevia_api.approve_visit_billing_adjusted($1,$2,$3::timestamptz,$4::timestamptz,$5,$6,$7) as id", [visit, optMinutes, start, end, basis, reason, key]);
          return (r.rows[0] as { id: string }).id;
        });
        return saveOnly ? { proposalId: id } : { billingApprovalId: id };
      }
      const minutes = body.approvedMinutes;
      if (typeof minutes !== "number" || !Number.isInteger(minutes) || minutes < 0 || minutes > 1440) {
        throw new ApiError(400, "bad_request", "approvedMinutes must be a whole number of minutes.");
      }
      const notes = text(body.notes, "notes", 1000);
      const billingApprovalId = await tx(async (db) => {
        const r = await db.query("select ogevia_api.approve_visit_for_billing($1, $2, $3, $4) as id", [visit, minutes, notes, key]);
        return (r.rows[0] as { id: string }).id;
      });
      return { billingApprovalId };
    },
  },

  // Billing rounding (0029). Policies: Administrator only (billing.rounding.manage), each change a new
  // dated version that records the payer rule. Adjustments: billing.approve, computed by the server,
  // separate from the visit approval; clock times, worked and billable minutes are never changed.
  "GET /v1/billing-rounding/policies": {
    mutating: false,
    handle: async ({ event, tx }) => ({ policies: await tx((db) => rows(db, "select * from ogevia_api.list_billing_rounding_policies($1)", [orgParam(event)])) }),
  },

  "POST /v1/billing-rounding/policies": {
    status: 201,
    mutating: true,
    handle: async ({ event, tx }) => {
      const body = parseBody(event.body, event.isBase64Encoded);
      const key = idempotencyKey(event.headers);
      const method = oneOf(body.method, "method", ["none", "nearest", "up", "down"] as const);
      const inc = body.incrementMinutes === null || body.incrementMinutes === undefined ? null : body.incrementMinutes;
      if (inc !== null && (typeof inc !== "number" || !Number.isInteger(inc))) throw new ApiError(400, "bad_request", "incrementMinutes must be a whole number of minutes.");
      const basis = method === "none" ? null : oneOf(body.basis, "basis", ["per_visit", "daily_total"] as const);
      const [policy] = await tx((db) => rows(db,
        "select * from ogevia_api.set_billing_rounding_policy($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)",
        [uuid(body.organizationId, "organizationId"), text(body.payer, "payer", 200, { required: true }), uuid(body.serviceId, "serviceId"), method, inc, basis,
         text(body.payerRuleReference, "payerRuleReference", 500), optionalDate(body.payerRuleDate, "payerRuleDate"),
         date(body.effectiveFrom, "effectiveFrom"), text(body.reason, "reason", 1000, { required: true }), key]));
      return { policy };
    },
  },

  "GET /v1/billing-rounding/preview": {
    mutating: false,
    handle: async ({ event, tx }) => {
      const query = q(event);
      return { units: await tx(async (db) => {
        const list = await rows(db, "select * from ogevia_api.list_billing_rounding_preview($1, $2, $3)", [orgParam(event), date(query.from, "from"), date(query.to, "to")]);
        return list.length === 0 ? list : withClientNames(list, await nameDirectory(db, orgParam(event)));
      }) };
    },
  },

  "POST /v1/billing-rounding/adjustments": {
    status: 201,
    mutating: true,
    handle: async ({ event, tx }) => {
      const body = parseBody(event.body, event.isBase64Encoded);
      const key = idempotencyKey(event.headers);
      const visit = optionalUuid(body.visitId, "visitId");
      const lineage = optionalUuid(body.authorizationLineageId, "authorizationLineageId");
      const day = optionalDate(body.serviceDate, "serviceDate");
      if (!visit && !(lineage && day)) throw new ApiError(400, "bad_request", "Give visitId, or authorizationLineageId and serviceDate for a daily total.");
      const [adjustment] = await tx((db) => rows(db,
        "select * from ogevia_api.approve_billing_rounding_adjustment($1, $2, $3, $4, $5, $6)",
        [uuid(body.organizationId, "organizationId"), visit, visit ? null : lineage, visit ? null : day, text(body.notes, "notes", 1000), key]));
      return { adjustment };
    },
  },

  "POST /v1/billing-rounding/adjustments/{adjustmentId}/void": {
    mutating: true,
    handle: async ({ event, tx }) => {
      const id = uuid(p(event).adjustmentId, "adjustmentId");
      const body = parseBody(event.body, event.isBase64Encoded);
      const key = idempotencyKey(event.headers);
      const reason = text(body.reason, "reason", 1000, { required: true });
      const adjustmentId = await tx(async (db) => ((await db.query("select ogevia_api.void_billing_rounding_adjustment($1, $2, $3) as id", [id, reason, key])).rows[0] as { id: string }).id);
      return { adjustmentId };
    },
  },

  "POST /v1/billing-approvals/{approvalId}/void": {
    mutating: true,
    handle: async ({ event, tx }) => {
      const approval = uuid(p(event).approvalId, "approvalId");
      const body = parseBody(event.body, event.isBase64Encoded);
      const key = idempotencyKey(event.headers);
      const reason = text(body.reason, "reason", 1000, { required: true });
      const billingApprovalId = await tx(async (db) => {
        const r = await db.query("select ogevia_api.void_billing_approval($1, $2, $3) as id", [approval, reason, key]);
        return (r.rows[0] as { id: string }).id;
      });
      return { billingApprovalId };
    },
  },

  // Staff documents (0021): request -> upload -> review. Files live in the
  // private evidence bucket under {org}/documents/{document}/{version};
  // the database authorizes every read and write.
  "GET /v1/document-types": {
    mutating: false,
    handle: async ({ event, tx }) => ({
      types: await tx((db) => rows(db, "select * from ogevia_api.list_document_types($1)", [orgParam(event)])),
    }),
  },

  // 0033: reminder thresholds (days before expiry) for the agency (documentTypeId null) or one
  // document type (days null = use the agency default). Screens only; nothing is emailed.
  "POST /v1/document-reminder-days": {
    mutating: true,
    handle: async ({ event, tx }) => {
      const body = parseBody(event.body, event.isBase64Encoded);
      const key = idempotencyKey(event.headers);
      const org = uuid(body.organizationId, "organizationId");
      const type = body.documentTypeId === null || body.documentTypeId === undefined ? null : uuid(body.documentTypeId, "documentTypeId");
      let days: number[] | null = null;
      if (body.days !== null && body.days !== undefined) {
        if (!Array.isArray(body.days) || body.days.length === 0 || body.days.length > 8
          || !body.days.every((d) => typeof d === "number" && Number.isInteger(d) && d >= 1 && d <= 365)) {
          throw new ApiError(400, "bad_request", "days must be 1 to 8 whole numbers from 1 to 365.");
        }
        days = body.days as number[];
      }
      const saved = await tx(async (db) => {
        const r = await db.query("select ogevia_api.set_document_reminder_days($1, $2, $3::integer[], $4) as d", [org, type, days, key]);
        return (r.rows[0] as { d: number[] | null }).d;
      });
      return { days: saved };
    },
  },

  "POST /v1/document-types": {
    status: 201,
    mutating: true,
    handle: async ({ event, tx }) => {
      const body = parseBody(event.body, event.isBase64Encoded);
      const key = idempotencyKey(event.headers);
      const org = uuid(body.organizationId, "organizationId");
      const name = text(body.name, "name", 80, { required: true });
      const requiresExpiry = booleanValue(body.requiresExpiry, "requiresExpiry");
      const documentTypeId = await tx(async (db) => {
        const r = await db.query("select ogevia_api.create_document_type($1, $2, $3, $4) as id", [org, name, requiresExpiry, key]);
        return (r.rows[0] as { id: string }).id;
      });
      return { documentTypeId };
    },
  },

  "GET /v1/documents/people": {
    mutating: false,
    handle: async ({ event, tx }) => ({
      people: await tx((db) => rows(db, "select * from ogevia_api.list_document_people($1)", [orgParam(event)])),
    }),
  },

  "GET /v1/documents": {
    mutating: false,
    handle: async ({ event, tx }) => ({
      documents: await tx((db) => rows(db, "select * from ogevia_api.list_staff_documents($1)", [orgParam(event)])),
    }),
  },

  "GET /v1/documents/alerts": {
    mutating: false,
    handle: async ({ event, tx }) => {
      const [alerts] = await tx((db) => rows(db, "select * from ogevia_api.get_document_alerts($1)", [orgParam(event)]));
      return { alerts: alerts ?? null };
    },
  },

  "POST /v1/documents/requests": {
    status: 201,
    mutating: true,
    handle: async ({ event, tx }) => {
      const body = parseBody(event.body, event.isBase64Encoded);
      const key = idempotencyKey(event.headers);
      const org = uuid(body.organizationId, "organizationId");
      const person = uuid(body.caregiverRecordId, "caregiverRecordId");
      const type = uuid(body.documentTypeId, "documentTypeId");
      const dueOn = optionalDate(body.dueOn, "dueOn");
      const documentId = await tx(async (db) => {
        const r = await db.query("select ogevia_api.request_staff_document($1, $2, $3, $4, $5) as id", [org, person, type, dueOn, key]);
        return (r.rows[0] as { id: string }).id;
      });
      return { documentId };
    },
  },

  // 0109 (pending, behind the requestCleanup release switch): cancel a document request that has no upload yet (reason required, audited, nothing deleted).
  "POST /v1/documents/{documentId}/cancel": {
    mutating: true,
    handle: async ({ event, tx }) => {
      const body = parseBody(event.body, event.isBase64Encoded);
      const reason = text(body.reason, "reason", 500, { required: true })!;
      const key = idempotencyKey(event.headers);
      return { status: await tx(async (db) => (await first(db, "select ogevia_api.cancel_staff_document_request($1,$2,$3,$4) as r", [
        uuid(body.organizationId, "organizationId"), uuid(p(event).documentId, "documentId"), reason, key])).r) };
    },
  },

  // 0109: retire a document type (no longer requestable). Refused for the CPR/TB requirement type and while it has open requests.
  "POST /v1/document-types/{documentTypeId}/retire": {
    mutating: true,
    handle: async ({ event, tx }) => {
      const body = parseBody(event.body, event.isBase64Encoded);
      const reason = text(body.reason, "reason", 500, { required: true })!;
      return { status: await tx(async (db) => (await first(db, "select ogevia_api.retire_document_type($1,$2,$3) as r", [
        uuid(body.organizationId, "organizationId"), uuid(p(event).documentTypeId, "documentTypeId"), reason])).r) };
    },
  },

  "POST /v1/documents/{documentId}/versions": {
    status: 201,
    mutating: true,
    handle: async ({ event, tx, evidence }) => {
      const documentId = uuid(p(event).documentId, "documentId");
      // 4 MB as base64 (+33%) plus the JSON fields; under the 6 MB Lambda payload limit.
      const body = parseBody(event.body, event.isBase64Encoded, 5_600_000);
      const key = idempotencyKey(event.headers);
      const org = uuid(body.organizationId, "organizationId");
      const issuedOn = optionalDate(body.issuedOn, "issuedOn");
      const expiresOn = optionalDate(body.expiresOn, "expiresOn");
      const file = validateDocumentFile(body.fileBase64, body.contentType);

      // 1. Retry of a request that already committed: return it, store nothing again.
      const replay = () => tx((db) => rows(db, "select * from ogevia_api.get_document_upload_replay($1, $2)", [documentId, key]));
      const [prior] = await replay();
      if (prior) return { version: prior };

      // 2. Authority and the cheap checks BEFORE writing to S3.
      const [doc] = await tx((db) =>
        rows(db, "select * from ogevia_api.list_staff_documents($1) where document_id = $2", [org, documentId]),
      );
      if (!doc) throw new ApiError(404, "not_found", "Document not found.");
      if (doc.requiresExpiry && !expiresOn) throw new ApiError(422, "validation_failed", "This document type needs its expiry date.");
      if (issuedOn && expiresOn && expiresOn <= issuedOn) throw new ApiError(422, "validation_failed", "The expiry date must be after the issue date.");

      // 3. Store the file (SSE-KMS, checksum enforced), then record it.
      const versionId = randomUUID();
      const objectKey = documentObjectKey(org, documentId, versionId);
      let s3VersionId: string | null;
      try {
        ({ versionId: s3VersionId } = await evidence.put(objectKey, file.bytes, file.sha256, file.contentType));
      } catch (error) {
        throw storageUnavailable("The file could not be stored. Nothing was saved; please try again.", error);
      }
      const [version] = await tx((db) =>
        rows(db, "select * from ogevia_api.register_document_version($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)", [
          documentId, versionId, objectKey, s3VersionId, file.contentType, file.bytes.length, file.sha256Hex, issuedOn, expiresOn, key,
        ]),
      );
      return { version };
    },
  },

  "POST /v1/document-versions/{versionId}/review": {
    mutating: true,
    handle: async ({ event, tx }) => {
      const versionId = uuid(p(event).versionId, "versionId");
      const body = parseBody(event.body, event.isBase64Encoded);
      const key = idempotencyKey(event.headers);
      const decision = oneOf(body.decision, "decision", ["verified", "rejected"] as const);
      const reason = text(body.reason, "reason", 1000);
      const result = await tx(async (db) => {
        const r = await db.query("select ogevia_api.review_document_version($1, $2, $3, $4) as d", [versionId, decision, reason, key]);
        return (r.rows[0] as { d: string }).d;
      });
      return { decision: result };
    },
  },

  "GET /v1/document-versions/{versionId}/file": {
    mutating: false,
    handle: async ({ event, tx, evidence }) => {
      const versionId = uuid(p(event).versionId, "versionId");
      // Authorized and audited in the database before any S3 read.
      const [meta] = await tx((db) => rows(db, "select * from ogevia_api.open_document_version($1)", [versionId]));
      if (!meta) throw new ApiError(404, "not_found", "Document not found.");
      const stored = await evidence.get(meta.objectKey as string, (meta.s3VersionId as string | null) ?? null, MAX_DOCUMENT_BYTES);
      const digest = createHash("sha256").update(stored.bytes).digest("hex");
      if (digest !== meta.sha256) throw new ApiError(500, "integrity_error", "The stored file failed its integrity check.");
      return { contentType: meta.contentType, fileBase64: stored.bytes.toString("base64"), sha256: digest };
    },
  },

  // Public visit confirmation (0036). The caller holds the link token AND the one-time code given by
  // phone. A wrong code is counted (5 lock the link) in a committed transaction, then refused.
  "POST /v1/public/visit-confirmations/{token}/open": {
    public: true,
    mutating: true,
    handle: async ({ event, tx }) => {
      const tokenHash = hashOpaqueToken(opaqueToken(p(event).token));
      const code = confirmationCode(parseBody(event.body, event.isBase64Encoded).code);
      const [found] = await tx((db) => rows(db, "select * from ogevia_api.public_open_visit_confirmation($1, $2)", [tokenHash, confirmationCodeHash(tokenHash, code)]));
      const visit = publicConfirmationOrThrow(found);
      const { organizationId: _org, status: _status, ...shown } = visit;
      return { visit: shown };
    },
  },

  "POST /v1/public/visit-confirmations/{token}/respond": {
    public: true,
    status: 201,
    mutating: true,
    handle: async ({ event, tx, evidence }) => {
      const tokenHash = hashOpaqueToken(opaqueToken(p(event).token));
      const body = parseBody(event.body, event.isBase64Encoded, 2_000_000);
      const codeHash = confirmationCodeHash(tokenHash, confirmationCode(body.code));
      const outcome = oneOf(body.outcome, "outcome", ["confirmed", "disputed"] as const);
      const method = outcome === "confirmed" ? oneOf(body.method, "method", ["draw", "typed"] as const) : null;
      const signerName = text(body.signerName, "signerName", 200, { required: true });
      const disputeReason = outcome === "disputed" ? text(body.disputeReason, "disputeReason", 1000, { required: true }) : null;
      const attested = body.attested === true;
      const responseKey = uuid(body.responseKey, "responseKey");
      // The drawn signature arrives as STROKES, never as a picture: an image, a data URL or a file is refused, and the server draws the PNG itself from validated strokes
      // (the same rule as signing on the caregiver's phone). The link is single-use, expires, needs the code and is bound to the visit as it was when the link was made.
      for (const forbidden of ["signaturePng", "image", "dataUrl", "file", "png"]) {
        if (body[forbidden] !== undefined && body[forbidden] !== null) throw new ApiError(422, "validation_failed", "A signature image cannot be accepted. Sign on the screen.");
      }
      if (method !== "draw" && body.strokes !== undefined && body.strokes !== null) throw new ApiError(422, "validation_failed", "Signature strokes are only accepted for a drawn signature.");
      const signature = method === "draw" ? validateSignaturePng(renderSignaturePng(validateStrokes(body.strokes)).toString("base64")) : null;
      // Check the link and code (a wrong code is counted and committed) before storing anything.
      const [found] = await tx((db) => rows(db, "select * from ogevia_api.public_open_visit_confirmation($1, $2)", [tokenHash, codeHash]));
      // A retry after the response was recorded: the link is answered, so look the response up by its key.
      const lateId = stableUuid(`late:${tokenHash}:${responseKey}`);
      let objectKey: string | null = null;
      let s3VersionId: string | null = null;
      if (found?.status === "ok" && signature) {
        objectKey = signatureObjectKey(found.organizationId as string, lateId);
        try {
          ({ versionId: s3VersionId } = await evidence.put(objectKey, signature.bytes, signature.sha256));
        } catch {
          throw new ApiError(503, "evidence_unavailable", "The signature could not be saved. Nothing was recorded; please try again.");
        }
      } else if (found?.status !== "ok" && found?.status !== "unavailable") {
        publicConfirmationOrThrow(found);
      }
      const [result] = await tx((db) =>
        rows(db, "select * from ogevia_api.public_respond_visit_confirmation($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13)", [
          tokenHash, codeHash, lateId, outcome, method, signerName, disputeReason, attested,
          objectKey, s3VersionId, signature ? signature.bytes.length : null, signature ? signature.sha256Hex : null, responseKey,
        ]),
      );
      publicConfirmationOrThrow(result);
      return { received: true, outcome };
    },
  },

  // ---------------------------------------------------------------------------------------------------------------------------------------------------------------
  // 0140 (pending migration): individual family / authorised-representative access. Signed-in (Cognito) routes behind features.familyAccess, OFF until the owner releases 0140.
  // A representative has NO agency membership, so no staff route works for them; every route below is decided by the database (ogevia.family_guard / care_requests.manage).
  // The client in the path is only a request: the database refuses any client the signed-in person was not granted, with one generic answer.
  // ---------------------------------------------------------------------------------------------------------------------------------------------------------------
  "GET /v1/family/me": {
    mutating: false,
    handle: async ({ tx }) => {
      const list = await tx((db) => rows(db, "select * from ogevia_api.family_me()", []));
      return { representative: list.length ? { id: list[0]!.representativeId, displayName: list[0]!.displayName, organizationName: list[0]!.organizationName } : null,
        clients: list.map((r) => ({ clientId: r.clientId, firstName: r.clientFirstName, canViewHours: r.canViewHours, relationship: r.relationship ?? null, relationshipOther: r.relationshipOther ?? null, canSign: r.canSign === true })) };
    },
  },

  // A tap on the shared sticker by a signed-in family member. The answer is the client's id or one generic 404: never whether the sticker exists, who owns it, or why it was refused.
  "POST /v1/family/sticker": {
    mutating: false,
    handle: async ({ event, tx }) => {
      const body = parseBody(event.body, event.isBase64Encoded);
      if (typeof body.token !== "string" || !LABEL_TOKEN.test(body.token)) throw new ApiError(404, "not_found", "Not available.");
      const [hit] = await tx((db) => rows(db, "select * from ogevia_api.family_resolve_sticker($1)", [hashLabelToken(body.token as string)]));
      if (!hit) throw new ApiError(404, "not_found", "Not available.");
      return { clientId: hit.clientId };
    },
  },

  "GET /v1/family/clients/{clientId}/home": {
    mutating: false,
    handle: async ({ event, tx }) => {
      const client = uuid(p(event).clientId, "clientId");
      return tx(async (db) => {
        const [home] = await rows(db, "select * from ogevia_api.family_home($1)", [client]);
        const upcoming = await rows(db, "select * from ogevia_api.family_schedule($1,'upcoming')", [client]);
        const requests = await rows(db, "select * from ogevia_api.family_list_requests($1)", [client]);
        const hours = home!.canViewHours ? await rows(db, "select * from ogevia_api.family_hours($1)", [client]) : null;
        return { home, nextVisits: upcoming.slice(0, 3), openRequests: requests.filter((r) => ["reviewing", "finding"].includes(r.stage as string)).length, hours };
      });
    },
  },

  "GET /v1/family/clients/{clientId}/schedule": {
    mutating: false,
    handle: async ({ event, tx }) => {
      const scope = oneOf(q(event).scope ?? "upcoming", "scope", ["upcoming", "past", "cancelled"] as const);
      return { visits: await tx((db) => rows(db, "select * from ogevia_api.family_schedule($1,$2)", [uuid(p(event).clientId, "clientId"), scope])) };
    },
  },

  "GET /v1/family/clients/{clientId}/requests": {
    mutating: false,
    handle: async ({ event, tx }) => {
      const client = uuid(p(event).clientId, "clientId");
      return tx(async (db) => ({
        requests: await rows(db, "select * from ogevia_api.family_list_requests($1)", [client]),
        services: await rows(db, "select * from ogevia_api.family_services($1)", [client]),
      }));
    },
  },

  "POST /v1/family/clients/{clientId}/requests/check": {
    mutating: false,
    handle: async ({ event, tx }) => {
      const body = parseBody(event.body, event.isBase64Encoded);
      const params = [uuid(p(event).clientId, "clientId"), uuid(body.serviceId, "serviceId"), timestamp(body.startsAt, "startsAt"), timestamp(body.endsAt, "endsAt")];
      return { overlap: (await tx((db) => first(db, "select ogevia_api.family_check_request($1,$2,$3,$4) as r", params))).r };
    },
  },

  "POST /v1/family/clients/{clientId}/requests": {
    status: 201,
    mutating: true,
    handle: async ({ event, tx }) => {
      const body = parseBody(event.body, event.isBase64Encoded);
      const startsAt = timestamp(body.startsAt, "startsAt");
      const endsAt = timestamp(body.endsAt, "endsAt");
      if (new Date(endsAt).getTime() - new Date(startsAt).getTime() > MAX_REQUEST_MS) throw new ApiError(422, "validation_failed", MAX_REQUEST_MESSAGE);
      const params = [uuid(p(event).clientId, "clientId"), uuid(body.serviceId, "serviceId"), startsAt, endsAt, text(body.note, "note", 1000), uuid(body.requestKey, "requestKey")];
      const [request] = await tx((db) => rows(db, "select * from ogevia_api.family_create_request($1,$2,$3,$4,$5,$6)", params));
      return { request };
    },
  },

  "POST /v1/family/clients/{clientId}/requests/{requestId}/cancel": {
    mutating: true,
    handle: async ({ event, tx }) => {
      const params = [uuid(p(event).clientId, "clientId"), uuid(p(event).requestId, "requestId"), text(parseBody(event.body, event.isBase64Encoded).reason, "reason", 500)];
      return { status: (await tx((db) => first(db, "select ogevia_api.family_cancel_request($1,$2,$3) as s", params))).s };
    },
  },

  "GET /v1/family/clients/{clientId}/visits": {
    mutating: false,
    handle: async ({ event, tx }) => ({ visits: await tx((db) => rows(db, "select * from ogevia_api.family_visit_history($1)", [uuid(p(event).clientId, "clientId")])) }),
  },

  // 0142 (switch familySigning): review and sign a completed visit in the portal. The signer's identity, relationship and authority come from the database; the drawn signature arrives as
  // STROKES and the server draws the PNG (the rule of the secure-link route). The records written are the existing late-confirmation records; the office still reviews the response.
  "GET /v1/family/clients/{clientId}/visits/{visitId}/signing": {
    mutating: false,
    handle: async ({ event, tx }) => {
      const [found] = await tx((db) => rows(db, "select * from ogevia_api.family_visit_for_signing($1,$2)", [uuid(p(event).clientId, "clientId"), uuid(p(event).visitId, "visitId")]));
      const { organizationId: _org, ...shown } = found!;
      return { visit: shown };
    },
  },

  "POST /v1/family/clients/{clientId}/visits/{visitId}/sign": {
    status: 201,
    mutating: true,
    handle: async ({ event, tx, evidence }) => {
      const client = uuid(p(event).clientId, "clientId");
      const visit = uuid(p(event).visitId, "visitId");
      const body = parseBody(event.body, event.isBase64Encoded, 2_000_000);
      const outcome = oneOf(body.outcome, "outcome", ["confirmed", "disputed"] as const);
      const method = outcome === "confirmed" ? oneOf(body.method, "method", ["draw", "typed"] as const) : null;
      const signerName = text(body.signerName, "signerName", 200, { required: true });
      const disputeReason = outcome === "disputed" ? text(body.disputeReason, "disputeReason", 1000, { required: true }) : null;
      const attested = body.attested === true;
      const responseKey = uuid(body.responseKey, "responseKey");
      const revisionHash = text(body.revisionHash, "revisionHash", 64, { required: true });
      const language = body.language === undefined ? "en" : oneOf(body.language, "language", ["en", "es"] as const);
      for (const forbidden of ["signaturePng", "image", "dataUrl", "file", "png"]) {
        if (body[forbidden] !== undefined && body[forbidden] !== null) throw new ApiError(422, "validation_failed", "A signature image cannot be accepted. Sign on the screen.");
      }
      if (method !== "draw" && body.strokes !== undefined && body.strokes !== null) throw new ApiError(422, "validation_failed", "Signature strokes are only accepted for a drawn signature.");
      const signature = method === "draw" ? validateSignaturePng(renderSignaturePng(validateStrokes(body.strokes)).toString("base64")) : null;
      // Check the person may sign this visit BEFORE anything is stored. A visit already answered (a retry) skips the upload: the database then returns the first answer for the same key.
      if (outcome === "confirmed" && !attested) throw new ApiError(422, "validation_failed", "Confirm that the visit took place as shown.");
      let org: string | null = null;
      let attestationText: string | null = null;
      try {
        const [found] = await tx((db) => rows(db, "select * from ogevia_api.family_visit_for_signing($1,$2)", [client, visit]));
        org = found!.organizationId as string;
        // The exact words accepted, rendered here from the visit's own record in the signer's language and stored with the signature (the screen renders the same function).
        if (outcome === "confirmed") attestationText = renderPortalAttestation(language, { caregiverName: (found!.caregiverName as string | null) ?? null, serviceName: String(found!.serviceName), timeIn: new Date(found!.timeIn as string | Date).toISOString(), timeOut: found!.timeOut ? new Date(found!.timeOut as string | Date).toISOString() : null, timezone: String(found!.timezone) });
        if (found!.revisionHash !== revisionHash) throw new ApiError(409, "conflict", "The visit changed after you opened it. Open it again and review the new details before signing.");
      } catch (error) {
        if ((error as { code?: string }).code !== "OGC09") throw error;      // "not waiting for a signature": a retry, which the database answers with the first answer for the same key
      }
      const lateId = stableUuid(`family-late:${client}:${visit}:${responseKey}`);
      let objectKey: string | null = null;
      let s3VersionId: string | null = null;
      if (org && signature) {
        objectKey = signatureObjectKey(org, lateId);
        try {
          ({ versionId: s3VersionId } = await evidence.put(objectKey, signature.bytes, signature.sha256));
        } catch {
          throw new ApiError(503, "evidence_unavailable", "The signature could not be saved. Nothing was recorded; please try again.");
        }
      }
      const [result] = await tx((db) =>
        rows(db, "select * from ogevia_api.family_sign_visit($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16)", [
          client, visit, outcome, method, signerName, disputeReason, attested, revisionHash, lateId,
          objectKey, s3VersionId, signature ? signature.bytes.length : null, signature ? signature.sha256Hex : null, responseKey, language, attestationText,
        ]),
      );
      return { received: true, outcome: result!.outcome };
    },
  },

  // 0143 (switch familySigning, R65): what a signer sees is derived from the visit's state, so it stops by itself when the visit is signed, reported, cancelled or the person is revoked.
  "GET /v1/family/clients/{clientId}/signature-summary": {
    mutating: false,
    handle: async ({ event, tx }) => {
      const [r] = await tx((db) => rows(db, "select * from ogevia_api.family_signature_summary($1)", [uuid(p(event).clientId, "clientId")]));
      return { awaiting: Number(r?.awaiting ?? 0), oldestTimeOut: r?.oldestTimeOut ?? null, canSign: r?.canSign === true };
    },
  },

  // Agency: reminder intervals and the "Checked out without signature" list (Visits & EVV). Permissions are checked by the database.
  "GET /v1/family-signing/settings": {
    mutating: false,
    handle: async ({ event, tx }) => ({ settings: (await tx((db) => rows(db, "select * from ogevia_api.get_family_signing_settings($1)", [orgParam(event)])))[0] }),
  },

  "POST /v1/family-signing/settings": {
    mutating: true,
    handle: async ({ event, tx }) => {
      const body = parseBody(event.body, event.isBase64Encoded);
      const org = uuid(body.organizationId, "organizationId");
      const first = wholeNumber(body.firstReminderHours, "firstReminderHours", 1, 720);
      const second = wholeNumber(body.secondReminderHours, "secondReminderHours", 1, 720);
      if (second <= first) throw new ApiError(422, "validation_failed", "The second reminder must come after the first.");
      await tx((db) => db.query("select ogevia_api.set_family_signing_settings($1,$2,$3,$4)", [org, first, second, booleanValue(body.emailEnabled, "emailEnabled")]));
      return { saved: true };
    },
  },

  "GET /v1/family-signing/unsigned": {
    mutating: false,
    handle: async ({ event, tx }) => ({ visits: await tx(async (db) => {
      const list = await rows(db, "select * from ogevia_api.list_checked_out_without_signature($1)", [orgParam(event)]);
      return list.length === 0 ? list : withClientNames(list, await nameDirectory(db, orgParam(event)));
    }) }),
  },

  // 0157 (Owner/Management "Parent Portal" section): organization-wide, read-only views over data that already exists. The permission is checked in the database; every route names the organization. Names are added here, as on the other administrator lists.
  "GET /v1/family-office/parents": {
    mutating: false,
    handle: async ({ event, tx }) => ({ parents: await tx(async (db) => {
      const list = await rows(db, "select * from ogevia_api.list_family_parents($1)", [orgParam(event)]);
      return list.length === 0 ? list : withClientNames(list, await nameDirectory(db, orgParam(event)));
    }) }),
  },
  "GET /v1/family-office/responses": {
    mutating: false,
    handle: async ({ event, tx }) => ({ responses: await tx(async (db) => {
      const list = await rows(db, "select * from ogevia_api.list_family_responses($1, 200)", [orgParam(event)]);
      return list.length === 0 ? list : withClientNames(list, await nameDirectory(db, orgParam(event)));
    }) }),
  },
  "GET /v1/family-office/activity": {
    mutating: false,
    handle: async ({ event, tx }) => ({ activity: await tx(async (db) => {
      const list = await rows(db, "select * from ogevia_api.list_family_activity($1, 100)", [orgParam(event)]);
      return list.length === 0 ? list : withClientNames(list, await nameDirectory(db, orgParam(event)));
    }) }),
  },

  // 0144 (switch language, R66): a person reads and sets only their own language preference. A display preference: it changes no record, permission or stored signature wording.
  "GET /v1/me/language": {
    mutating: false,
    handle: async ({ tx }) => ({ language: (await tx((db) => first(db, "select ogevia_api.get_my_language() as l", []))).l ?? null }),
  },

  "POST /v1/me/language": {
    mutating: true,
    handle: async ({ event, tx, identity, callerSub }) => {
      const body = parseBody(event.body, event.isBase64Encoded);
      const language = oneOf(body.language, "language", ["en", "es"] as const);
      const saved = (await tx((db) => first(db, "select ogevia_api.set_my_language($1) as l", [language]))).l;
      // Saved on their sign-in as well, so account emails (password reset) arrive in the same language. A display preference: if the sign-in service is unavailable the choice is still saved and nothing is shown to the person.
      if (callerSub) { try { await identity.setLanguage(callerSub, language); } catch { /* the saved preference stands; the sign-in copy catches up on the next change */ } }
      return { language: saved };
    },
  },

  "GET /v1/family/clients/{clientId}/notifications": {
    mutating: false,
    handle: async ({ event, tx }) => {
      const items = await tx((db) => rows(db, "select * from ogevia_api.family_notifications($1)", [uuid(p(event).clientId, "clientId")]));
      return { notifications: items, unread: items.filter((i) => i.unread === true).length };
    },
  },

  "POST /v1/family/clients/{clientId}/notifications/read": {
    mutating: true,
    handle: async ({ event, tx }) => ({ marked: (await tx((db) => first(db, "select ogevia_api.family_mark_notifications_read($1) as n", [uuid(p(event).clientId, "clientId")]))).n }),
  },

  // Agency side: who may see this client. Invite, resend, hours permission, revoke. Permission care_requests.manage is checked by the database.
  "GET /v1/clients/{clientId}/family-access": {
    mutating: false,
    handle: async ({ event, tx }) => ({ people: await tx((db) => rows(db, "select * from ogevia_api.list_family_access($1,$2)", [orgParam(event), uuid(p(event).clientId, "clientId")])) }),
  },

  "POST /v1/clients/{clientId}/family-access": {
    status: 201,
    mutating: true,
    handle: async ({ event, tx, identity }) => {
      const client = uuid(p(event).clientId, "clientId");
      const body = parseBody(event.body, event.isBase64Encoded);
      const org = uuid(body.organizationId, "organizationId");
      const email = text(body.email, "email", 254, { required: true })!;
      const name = text(body.displayName, "displayName", 120);
      const hours = body.canViewHours === true;
      // 0141: the relationship is required and signing authority is separate; both are checked here BEFORE any sign-in is created or any email sent.
      const { relationship, relationshipOther, canSign } = familyDetails(body.relationship, body.relationshipOther, body.canSign);
      const normalized = await tx(async (db) => (await first(db, "select ogevia_api.begin_family_invitation($1,$2,$3) as e", [org, client, email])).e as string);
      const signIn = await identity.invite(normalized, undefined, bodyLanguage(event));
      const [access] = await tx(async (db) => {
        const made = await rows(db, "select * from ogevia_api.complete_family_invitation($1,$2,$3,$4,$5,$6)", [org, client, normalized, signIn.sub, name, hours]);
        await db.query("select ogevia_api.set_family_access_details($1,$2,$3,$4,$5,$6)", [org, made[0]!.entitlementId, relationship, relationshipOther, canSign, hours]);
        return made;
      });
      // A person invited again after a revocation had their sign-in switched off; the agency has now chosen to let them back in.
      await identity.setEnabled(signIn.sub, true);
      return { access: { representativeId: access!.representativeId, entitlementId: access!.entitlementId } };
    },
  },

  "POST /v1/family-access/{representativeId}/resend": {
    mutating: true,
    handle: async ({ event, tx, identity }) => {
      const id = uuid(p(event).representativeId, "representativeId");
      const org = uuid(parseBody(event.body, event.isBase64Encoded).organizationId, "organizationId");
      const email = await tx(async (db) => (await first(db, "select ogevia_api.begin_family_resend($1,$2) as e", [org, id])).e as string);
      await identity.resend(email, undefined, bodyLanguage(event));
      return { sendCount: (await tx((db) => first(db, "select ogevia_api.record_family_invitation_resent($1,$2) as n", [org, id]))).n };
    },
  },

  "POST /v1/family-access/entitlements/{entitlementId}/hours": {
    mutating: true,
    handle: async ({ event, tx }) => {
      const body = parseBody(event.body, event.isBase64Encoded);
      await tx((db) => db.query("select ogevia_api.set_family_hours_access($1,$2,$3)", [uuid(body.organizationId, "organizationId"), uuid(p(event).entitlementId, "entitlementId"), booleanValue(body.canViewHours, "canViewHours")]));
      return { updated: true };
    },
  },

  // 0141: relationship, signing authority and hours visibility for one person and one client, changed together and audited with before and after.
  "POST /v1/family-access/entitlements/{entitlementId}/details": {
    mutating: true,
    handle: async ({ event, tx }) => {
      const body = parseBody(event.body, event.isBase64Encoded);
      const { relationship, relationshipOther, canSign } = familyDetails(body.relationship, body.relationshipOther, body.canSign);
      await tx((db) => db.query("select ogevia_api.set_family_access_details($1,$2,$3,$4,$5,$6)", [uuid(body.organizationId, "organizationId"), uuid(p(event).entitlementId, "entitlementId"), relationship, relationshipOther, canSign, booleanValue(body.canViewHours, "canViewHours")]));
      return { updated: true };
    },
  },

  "POST /v1/family-access/entitlements/{entitlementId}/revoke": {
    mutating: true,
    handle: async ({ event, tx, identity }) => {
      const org = uuid(parseBody(event.body, event.isBase64Encoded).organizationId, "organizationId");
      const [result] = await tx((db) => rows(db, "select * from ogevia_api.revoke_family_access($1,$2)", [org, uuid(p(event).entitlementId, "entitlementId")]));
      // The database has already ended their access. Switching the sign-in off is the second lock; a failure here is reported, not hidden.
      if (result?.disableSignIn === true && typeof result.cognitoSub === "string") await identity.setEnabled(result.cognitoSub, false);
      return { revoked: true };
    },
  },

  /**
   * The Family Portal's one load: services the family may request, plus (0135) the agency and client name and the upcoming schedule with coverage.
   * Where 0135 is not applied yet the family fields are null and the page falls back to the request form alone.
   */
  "GET /v1/public/care-portals/{token}": {
    public: true,
    mutating: false,
    handle: async ({ event, tx }) => {
      const hash = hashOpaqueToken(opaqueToken(p(event).token));
      return tx(async (db) => {
        const services = await rows(db, "select * from ogevia_api.get_public_care_portal($1)", [hash]);
        const family = await ifFamilyPortalMigrated(db, async () => {
          const [header] = await rows(db, "select * from ogevia_api.get_family_header($1)", [hash]);
          const schedule = await rows(db, "select * from ogevia_api.get_family_schedule($1)", [hash]);
          return { ...header, schedule };
        });
        return { services, family };
      });
    },
  },

  /** Upcoming requests made through THIS link, so a family can return to check status or cancel. */
  "GET /v1/public/care-portals/{token}/requests": {
    public: true,
    mutating: false,
    handle: async ({ event, tx }) => {
      const token = opaqueToken(p(event).token);
      return { requests: await tx((db) => rows(db, "select * from ogevia_api.public_list_care_requests($1)", [hashOpaqueToken(token)])) };
    },
  },

  "POST /v1/public/care-portals/{token}/requests": {
    public: true,
    status: 201,
    mutating: true,
    handle: async ({ event, tx }) => {
      const token = opaqueToken(p(event).token);
      const body = parseBody(event.body, event.isBase64Encoded);
      const startsAt = timestamp(body.startsAt, "startsAt");
      const endsAt = timestamp(body.endsAt, "endsAt");
      // Hard 8-hour maximum, refused before any database work (the database enforces the same rule).
      if (new Date(endsAt).getTime() - new Date(startsAt).getTime() > MAX_REQUEST_MS) throw new ApiError(422, "validation_failed", MAX_REQUEST_MESSAGE);
      const params = [
        hashOpaqueToken(token),
        uuid(body.serviceId, "serviceId"),
        startsAt,
        endsAt,
        text(body.note, "note", 1000),
        uuid(body.requestKey, "requestKey"),
      ];
      const [request] = await tx((db) => rows(db, "select * from ogevia_api.public_create_care_request($1,$2,$3,$4,$5,$6)", params));
      return { request };
    },
  },

  "GET /v1/public/care-portals/{token}/requests/{requestId}": {
    public: true,
    mutating: false,
    handle: async ({ event, tx }) => {
      const token = opaqueToken(p(event).token);
      const requestId = uuid(p(event).requestId, "requestId");
      const [request] = await tx((db) => rows(db, "select * from ogevia_api.public_get_care_request($1,$2)", [hashOpaqueToken(token), requestId]));
      if (!request) throw new ApiError(404, "not_found", "Care request not found.");
      return { request };
    },
  },

  "POST /v1/public/care-portals/{token}/requests/{requestId}/cancel": {
    public: true,
    mutating: true,
    handle: async ({ event, tx }) => {
      // Validate everything before touching the database (anonymous route).
      const params = [hashOpaqueToken(opaqueToken(p(event).token)), uuid(p(event).requestId, "requestId"), text(parseBody(event.body, event.isBase64Encoded).reason, "reason", 500)];
      const result = await tx(async (db) => {
        const row = await db.query("select ogevia_api.public_cancel_care_request($1,$2,$3) status", params);
        return toCamel(row.rows[0]);
      });
      return result;
    },
  },

  "GET /v1/public/care-offers/{token}": {
    public: true,
    mutating: false,
    handle: async ({ event, tx }) => {
      const tokenHash = hashOpaqueToken(opaqueToken(p(event).token));
      const [offer] = await tx((db) => rows(db, "select * from ogevia_api.public_get_care_offer($1)", [tokenHash]));
      if (!offer) throw new ApiError(404, "not_found", "Care opportunity not found.");
      return { offer };
    },
  },

  "POST /v1/public/care-offers/{token}/respond": {
    public: true,
    mutating: true,
    handle: async ({ event, tx }) => {
      const body = parseBody(event.body, event.isBase64Encoded);
      const params = [hashOpaqueToken(opaqueToken(p(event).token)), booleanValue(body.available, "available"), text(body.note, "note", 500)];
      const result = await tx(async (db) => {
        const row = await db.query("select ogevia_api.public_respond_care_offer($1,$2,$3) status", params);
        return toCamel(row.rows[0]);
      });
      return result;
    },
  },

  "POST /v1/public/care-offers/{token}/cancel-assignment": {
    public: true,
    mutating: true,
    handle: async ({ event, tx }) => {
      const body = parseBody(event.body, event.isBase64Encoded);
      const params = [hashOpaqueToken(opaqueToken(p(event).token)), text(body.reason, "reason", 500, { required: true })];
      const result = await tx(async (db) => {
        const row = await db.query("select ogevia_api.public_cancel_assigned_offer($1,$2) status", params);
        return toCamel(row.rows[0]);
      });
      return result;
    },
  },

  "GET /v1/care-requests": {
    mutating: false,
    handle: async ({ event, tx }) => {
      const query = q(event);
      const status = query.status ? oneOf(query.status, "status", CARE_REQUEST_STATUSES) : null;
      return { requests: await tx(async (db) => {
        const list = await rows(db, "select * from ogevia_api.list_care_requests($1,$2)", [orgParam(event), status]);
        return list.length === 0 ? list : withClientNames(list, await nameDirectory(db, orgParam(event)));
      }) };
    },
  },

  "GET /v1/care-requests/{requestId}/candidates": {
    mutating: false,
    handle: async ({ event, tx }) => ({
      caregivers: await tx((db) => rows(db, "select * from ogevia_api.list_available_caregivers($1,$2)", [
        orgParam(event), uuid(p(event).requestId, "requestId"),
      ])),
    }),
  },

  "GET /v1/care-requests/{requestId}/offers": {
    mutating: false,
    handle: async ({ event, tx }) => ({
      offers: await tx((db) => rows(db, "select * from ogevia_api.list_care_request_offers($1,$2)", [
        orgParam(event), uuid(p(event).requestId, "requestId"),
      ])),
    }),
  },

  "POST /v1/care-requests/{requestId}/offers": {
    status: 201,
    mutating: true,
    handle: async ({ event, tx }) => {
      const body = parseBody(event.body, event.isBase64Encoded);
      const token = newOpaqueToken();
      const offerId = await tx(async (db) => {
        const result = await db.query("select ogevia_api.send_care_offer($1,$2,$3,$4) id", [
          uuid(body.organizationId, "organizationId"),
          uuid(p(event).requestId, "requestId"),
          uuid(body.caregiverRecordId, "caregiverRecordId"),
          hashOpaqueToken(token),
        ]);
        return String((result.rows[0] as { id: string }).id);
      });
      return { offer: { offerId, token } };
    },
  },

  "POST /v1/care-requests/{requestId}/assign": {
    mutating: true,
    handle: async ({ event, tx }) => {
      const body = parseBody(event.body, event.isBase64Encoded);
      const result = await longShiftTx(tx, body)(async (db) => {
        const row = await db.query("select ogevia_api.assign_care_request($1,$2,$3) shift_id", [
          uuid(body.organizationId, "organizationId"),
          uuid(p(event).requestId, "requestId"),
          uuid(body.offerId, "offerId"),
        ]);
        return toCamel(row.rows[0]);
      });
      return result;
    },
  },

  /**
   * Approve, Reject or (0159) Close a care request. Close = the office ends an unassigned request nobody can cover; an internal reason is required and the family sees only the status Closed.
   * Approve or Reject (0138). Approve = the agency accepts and will work on coverage (assigns nobody, reserves nothing).
   * Reject = a reason is required, is stored, and is shown to the family as written; the request closes. The database decides who may (care_requests.manage)
   * and from which statuses; repeating the same decision is a no-op. Before 0138 is applied the route answers 409 and nothing else changes.
   */
  "POST /v1/care-requests/{requestId}/decision": {
    mutating: true,
    handle: async ({ event, tx }) => {
      const body = parseBody(event.body, event.isBase64Encoded);
      const decision = oneOf(body.decision, "decision", ["approve", "reject", "close"] as const);
      const reason = decision === "approve" ? null : text(body.reason, "reason", 300, { required: true });   // 0159: Close keeps an internal reason; Reject's is shown to the family
      const org = uuid(body.organizationId, "organizationId");
      const request = uuid(p(event).requestId, "requestId");
      const result = await tx((db) => ifFamilyPortalMigrated(db, async () =>
        (await rows(db, "select * from ogevia_api.decide_care_request($1,$2,$3,$4)", [org, request, decision === "approve" ? "approved" : decision === "close" ? "closed" : "rejected", reason]))[0]));
      if (!result) throw new ApiError(409, "not_available", "Approve, Reject and Close are not available yet.");
      return { request: result };
    },
  },

  "GET /v1/care-portals/clients": {
    mutating: false,
    handle: async ({ event, tx }) => ({
      clients: await tx(async (db) => {
        const list = await rows(db, "select * from ogevia_api.list_client_portal_options($1)", [orgParam(event)]);
        return list.length === 0 ? list : withClientNames(list, await nameDirectory(db, orgParam(event)));
      }),
    }),
  },

  "POST /v1/care-portals/revoke": {
    // Revokes every active link for one client (e.g. a family link was shared
    // too widely). Naturally idempotent: revoking twice revokes nothing more.
    mutating: false,
    handle: async ({ event, tx }) => {
      const body = parseBody(event.body, event.isBase64Encoded);
      const revoked = await tx(async (db) => {
        const r = await db.query("select ogevia_api.revoke_client_care_portals($1,$2) n", [
          uuid(body.organizationId, "organizationId"),
          uuid(body.clientId, "clientId"),
        ]);
        return Number((r.rows[0] as { n: number }).n);
      });
      return { revoked };
    },
  },

  /**
   * One permanent family link per client (0135). Asking again returns the SAME link (created: false); a new link is made only when none is active or the
   * administrator sends replace: true (the old links are revoked). needsReplace: the active link predates 0135, so its token cannot be shown again.
   * Where 0135 is not applied yet this keeps the earlier behaviour (a new link on every call).
   */
  "POST /v1/care-portals": {
    status: 201,   // unchanged contract for existing callers; `created` says whether a link was made or the existing one returned
    mutating: true,
    handle: async ({ event, tx }) => {
      const body = parseBody(event.body, event.isBase64Encoded);
      const org = uuid(body.organizationId, "organizationId");
      const client = uuid(body.clientId, "clientId");
      const replace = body.replace === undefined ? false : booleanValue(body.replace, "replace");
      const token = newOpaqueToken();
      return tx(async (db) => {
        const permanent = await ifFamilyPortalMigrated(db, async () => (await rows(db, "select * from ogevia_api.get_or_create_client_family_link($1,$2,$3,$4,$5)", [org, client, hashOpaqueToken(token), token, replace]))[0]);
        if (permanent) return { portal: { portalId: permanent.portalId, token: permanent.token ?? null, created: permanent.created, needsReplace: permanent.needsReplace } };
        const result = await db.query("select ogevia_api.create_client_care_portal($1,$2,$3,$4) id", [org, client, hashOpaqueToken(token), text(body.label, "label", 100)]);
        return { portal: { portalId: String((result.rows[0] as { id: string }).id), token, created: true, needsReplace: false } };
      });
    },
  },

  "GET /v1/care-alert-staff": {
    mutating: false,
    handle: async ({ event, tx }) => ({
      staff: await tx((db) => rows(db, "select * from ogevia_api.list_care_alert_staff($1)", [orgParam(event)])),
    }),
  },

  "POST /v1/care-alert-staff": {
    mutating: true,
    handle: async ({ event, tx }) => {
      const body = parseBody(event.body, event.isBase64Encoded);
      if (!Array.isArray(body.userIds)) throw new ApiError(400, "bad_request", "userIds must be an array.");
      const userIds = body.userIds.map((value) => uuid(value, "userId"));
      await tx((db) => db.query("select ogevia_api.replace_care_alert_staff($1,$2::uuid[])", [
        uuid(body.organizationId, "organizationId"), userIds,
      ]));
      return { saved: true };
    },
  },

  // 0110 (pending, behind the offices release switch): offices and a client's responsible office. Administrators manage offices; managers assign clients; office roles read.
  // 0171 (pending, officeAccess switch): which offices each staff member may view and edit. Owner and Administrator grant; only the Owner turns the limits on. Every rule is in PostgreSQL.
  "GET /v1/office-access": {
    mutating: false,
    handle: async ({ event, tx }) => {
      const org = orgParam(event);
      return tx(async (db) => {
        const has = ((await db.query("select to_regprocedure('ogevia_api.get_office_access(uuid)') is not null as ok")).rows[0] as { ok: boolean }).ok;
        return has ? { access: (await first(db, "select ogevia_api.get_office_access($1) as a", [org])).a } : { access: null };
      });
    },
  },
  "POST /v1/office-access/grants": {
    mutating: true,
    handle: async ({ event, tx }) => {
      const body = parseBody(event.body, event.isBase64Encoded);
      return { status: await tx(async (db) => (await first(db, "select ogevia_api.set_office_access($1,$2,$3,$4) as r", [
        uuid(body.organizationId, "organizationId"), uuid(body.userId, "userId"), uuid(body.officeId, "officeId"), oneOf(body.level, "level", ["none", "view", "edit"] as const)])).r) };
    },
  },
  "POST /v1/office-access/enforcement": {
    mutating: true,
    handle: async ({ event, tx }) => {
      const body = parseBody(event.body, event.isBase64Encoded);
      return { status: await tx(async (db) => (await first(db, "select ogevia_api.set_office_access_enforcement($1,$2) as r", [uuid(body.organizationId, "organizationId"), booleanValue(body.enforced, "enforced")])).r) };
    },
  },
  "GET /v1/office-access/history": {
    mutating: false,
    handle: async ({ event, tx }) => {
      const user = optionalUuid(q(event).userId, "userId");
      return { events: await tx((db) => rows(db, "select * from ogevia_api.list_office_access_history($1,$2)", [orgParam(event), user])) };
    },
  },

  "GET /v1/offices": {
    mutating: false,
    handle: async ({ event, tx }) => ({
      offices: await tx((db) => rows(db, "select * from ogevia_api.list_offices($1)", [orgParam(event)])),
    }),
  },

  "GET /v1/client-offices": {
    mutating: false,
    handle: async ({ event, tx }) => ({
      clientOffices: await tx((db) => rows(db, "select * from ogevia_api.list_client_offices($1)", [orgParam(event)])),
    }),
  },

  "POST /v1/offices": {
    mutating: true,
    handle: async ({ event, tx }) => {
      const body = parseBody(event.body, event.isBase64Encoded);
      const name = text(body.name, "name", 80, { required: true })!;
      const key = idempotencyKey(event.headers);
      return { officeId: await tx(async (db) => (await first(db, "select ogevia_api.create_office($1,$2,$3) as id", [uuid(body.organizationId, "organizationId"), name, key])).id) };
    },
  },

  "POST /v1/offices/{officeId}/rename": {
    mutating: true,
    handle: async ({ event, tx }) => {
      const body = parseBody(event.body, event.isBase64Encoded);
      const name = text(body.name, "name", 80, { required: true })!;
      return { status: await tx(async (db) => (await first(db, "select ogevia_api.rename_office($1,$2,$3) as r", [
        uuid(body.organizationId, "organizationId"), uuid(p(event).officeId, "officeId"), name])).r) };
    },
  },

  "POST /v1/offices/{officeId}/retire": {
    mutating: true,
    handle: async ({ event, tx }) => {
      const body = parseBody(event.body, event.isBase64Encoded);
      const reason = text(body.reason, "reason", 500, { required: true })!;
      return { status: await tx(async (db) => (await first(db, "select ogevia_api.retire_office($1,$2,$3) as r", [
        uuid(body.organizationId, "organizationId"), uuid(p(event).officeId, "officeId"), reason])).r) };
    },
  },

  // The client's responsible office; officeId null clears it.
  "POST /v1/clients/{clientId}/office": {
    mutating: true,
    handle: async ({ event, tx }) => {
      const body = parseBody(event.body, event.isBase64Encoded);
      const office = body.officeId === null || body.officeId === undefined ? null : uuid(body.officeId, "officeId");
      return { status: await tx(async (db) => (await first(db, "select ogevia_api.set_client_office($1,$2,$3) as r", [
        uuid(body.organizationId, "organizationId"), uuid(p(event).clientId, "clientId"), office])).r) };
    },
  },

  // 0111 (pending, behind the offices release switch): office address and county, office assignments (one primary), service counties, caregiver colour. Identification and filtering only.
  "POST /v1/offices/{officeId}/update": {
    mutating: true,
    handle: async ({ event, tx }) => {
      const body = parseBody(event.body, event.isBase64Encoded);
      const name = text(body.name, "name", 80, { required: true })!;
      return { status: await tx(async (db) => (await first(db, "select ogevia_api.update_office($1,$2,$3,$4,$5,$6,$7) as r", [
        uuid(body.organizationId, "organizationId"), uuid(p(event).officeId, "officeId"), name, text(body.addressLine1, "addressLine1", 200), text(body.city, "city", 80),
        text(body.postalCode, "postalCode", 10), text(body.county, "county", 40)])).r) };
    },
  },

  "POST /v1/offices/{officeId}/reactivate": {
    mutating: true,
    handle: async ({ event, tx }) => {
      const body = parseBody(event.body, event.isBase64Encoded);
      return { status: await tx(async (db) => (await first(db, "select ogevia_api.reactivate_office($1,$2) as r", [uuid(body.organizationId, "organizationId"), uuid(p(event).officeId, "officeId")])).r) };
    },
  },

  "GET /v1/people-facets": {
    mutating: false,
    handle: async ({ event, tx }) => ({ facets: await tx(async (db) => (await first(db, "select ogevia_api.list_people_facets($1) as f", [orgParam(event)])).f) }),
  },

  // The whole office set for one person: a primary office plus any secondary offices (the primary is never repeated in the secondary list).
  "POST /v1/clients/{clientId}/offices": {
    mutating: true,
    handle: async ({ event, tx }) => {
      const body = parseBody(event.body, event.isBase64Encoded);
      const primary = body.primaryOfficeId === null || body.primaryOfficeId === undefined ? null : uuid(body.primaryOfficeId, "primaryOfficeId");
      const secondary = body.secondaryOfficeIds === undefined || body.secondaryOfficeIds === null ? [] : Array.isArray(body.secondaryOfficeIds) && body.secondaryOfficeIds.length <= 20 ? body.secondaryOfficeIds.map((x) => uuid(x, "secondaryOfficeIds")) : (() => { throw new ApiError(400, "bad_request", "secondaryOfficeIds must be a short list"); })();
      const org = uuid(body.organizationId, "organizationId"), client = uuid(p(event).clientId, "clientId");
      const expected = expectedList(body.expectedOfficeIds, "expectedOfficeIds");
      return { status: await tx(async (db) => {
        if (expected) await refuseIfSetChanged(db, org, client, "clientOffices", "officeId", expected, primary ? [primary, ...secondary] : secondary);
        // Owner rule: a client is never in two offices (a caregiver may be). 0177 refuses it in the database; this refuses it here too, so it
        // holds where 0177 is not applied yet. An older record that already has several may keep or drop them, never gain one.
        const wanted = [...new Set(primary ? [primary, ...secondary] : secondary)];
        if (wanted.length > 1) {
          await db.query("select pg_advisory_xact_lock(hashtextextended($1, 0))", [`record:${client}`]);
          const facets = (await first(db, "select ogevia_api.list_people_facets($1) as f", [org])).f as Record<string, Record<string, string>[]>;
          const held = (facets.clientOffices ?? []).filter((r) => r.clientId === client).map((r) => r.officeId!);
          if (!wanted.every((id) => held.includes(id))) throw new ApiError(409, "conflict", "A client has one office. Change the office instead of adding another.");
        }
        return (await first(db, "select ogevia_api.set_person_offices($1,'client',$2,$3,$4::uuid[]) as r", [org, client, primary, secondary])).r;
      }) };
    },
  },

  "POST /v1/caregivers/{caregiverRecordId}/offices": {
    mutating: true,
    handle: async ({ event, tx }) => {
      const body = parseBody(event.body, event.isBase64Encoded);
      const primary = body.primaryOfficeId === null || body.primaryOfficeId === undefined ? null : uuid(body.primaryOfficeId, "primaryOfficeId");
      const secondary = body.secondaryOfficeIds === undefined || body.secondaryOfficeIds === null ? [] : Array.isArray(body.secondaryOfficeIds) && body.secondaryOfficeIds.length <= 20 ? body.secondaryOfficeIds.map((x) => uuid(x, "secondaryOfficeIds")) : (() => { throw new ApiError(400, "bad_request", "secondaryOfficeIds must be a short list"); })();
      const org = uuid(body.organizationId, "organizationId"), caregiver = uuid(p(event).caregiverRecordId, "caregiverRecordId");
      const expected = expectedList(body.expectedOfficeIds, "expectedOfficeIds");
      return { status: await tx(async (db) => {
        if (expected) await refuseIfSetChanged(db, org, caregiver, "caregiverOffices", "officeId", expected, primary ? [primary, ...secondary] : secondary);
        return (await first(db, "select ogevia_api.set_person_offices($1,'caregiver',$2,$3,$4::uuid[]) as r", [org, caregiver, primary, secondary])).r;
      }) };
    },
  },

  "POST /v1/clients/{clientId}/service-county": {
    mutating: true,
    handle: async ({ event, tx }) => {
      const body = parseBody(event.body, event.isBase64Encoded);
      return { status: await tx(async (db) => (await first(db, "select ogevia_api.set_client_service_county($1,$2,$3) as r", [uuid(body.organizationId, "organizationId"), uuid(p(event).clientId, "clientId"), text(body.county, "county", 40)])).r) };
    },
  },

  "POST /v1/caregivers/{caregiverRecordId}/service-counties": {
    mutating: true,
    handle: async ({ event, tx }) => {
      const body = parseBody(event.body, event.isBase64Encoded);
      const counties = body.counties === undefined || body.counties === null ? [] : Array.isArray(body.counties) && body.counties.length <= 58 ? body.counties.map((x) => text(x, "counties", 40, { required: true })!) : (() => { throw new ApiError(400, "bad_request", "counties must be a list of at most 58 counties"); })();
      const org = uuid(body.organizationId, "organizationId"), caregiver = uuid(p(event).caregiverRecordId, "caregiverRecordId");
      const expected = expectedList(body.expectedCounties, "expectedCounties");
      return { status: await tx(async (db) => {
        if (expected) await refuseIfSetChanged(db, org, caregiver, "caregiverCounties", "county", expected, counties);
        return (await first(db, "select ogevia_api.set_caregiver_service_counties($1,$2,$3::text[]) as r", [org, caregiver, counties])).r;
      }) };
    },
  },

  // 0112 (pending, same officeAssignments switch): who changed an office assignment, service county or caregiver colour, and when (read only).
  "GET /v1/assignment-history": {
    mutating: false,
    handle: async ({ event, tx }) => {
      const query = event.queryStringParameters ?? {};
      const type = query.subjectType === "client" || query.subjectType === "caregiver" ? query.subjectType : (() => { throw new ApiError(400, "bad_request", "subjectType must be client or caregiver."); })();
      return { events: await tx((db) => rows(db, "select * from ogevia_api.list_assignment_history($1,$2,$3,50)", [orgParam(event), type, uuid(query.subjectId, "subjectId")])) };
    },
  },

  // 0113 (pending, behind the `notifications` release switch): cover-shift notifications, the notification centre, preferences and the office history.
  // Nothing here sends mail: the email outbox is drained by the scheduled worker (notify-worker.ts). Bodies never carry a client name or code.
  "GET /v1/notification-center": {
    mutating: false,
    handle: async ({ event, tx }) => {
      const query = q(event);
      const state = oneOf(query.state ?? "inbox", "state", ["inbox", "unread", "archived", "all"] as const);
      const category = query.category === undefined || query.category === "" ? null : oneOf(query.category, "category", ["cover_shift", "cover_office", "availability_request"] as const);
      const limit = query.limit === undefined ? 30 : wholeNumber(Number(query.limit), "limit", 1, 100);
      const before = query.before === undefined || query.before === "" ? null : (Number.isNaN(Date.parse(query.before)) ? (() => { throw new ApiError(400, "bad_request", "before must be a date and time."); })() : new Date(query.before).toISOString());
      return { notifications: await tx(async (db) => (await first(db, "select ogevia_api.list_user_notifications($1,$2,$3,$4,$5::timestamptz) as r", [orgParam(event), state, category, limit, before])).r) };
    },
  },

  "POST /v1/notification-center/mark": {
    mutating: true,
    handle: async ({ event, tx }) => {
      const body = parseBody(event.body, event.isBase64Encoded);
      const action = oneOf(body.action, "action", ["read", "read_all", "archive", "unarchive"] as const);
      const ids = body.ids === undefined || body.ids === null ? [] : Array.isArray(body.ids) && body.ids.length <= 200 ? body.ids.map((id) => uuid(id, "ids")) : (() => { throw new ApiError(400, "bad_request", "ids must be a list of up to 200 ids."); })();
      return { changed: await tx(async (db) => Number((await first(db, "select ogevia_api.mark_user_notifications($1,$2::uuid[],$3) as r", [uuid(body.organizationId, "organizationId"), ids, action])).r)) };
    },
  },

  "GET /v1/notification-preferences": {
    mutating: false,
    handle: async ({ event, tx }) => ({ preferences: await tx(async (db) => (await first(db, "select ogevia_api.get_my_notification_preferences($1) as r", [orgParam(event)])).r) }),
  },

  "POST /v1/notification-preferences": {
    mutating: true,
    handle: async ({ event, tx }) => {
      const body = parseBody(event.body, event.isBase64Encoded);
      return { preferences: await tx(async (db) => (await first(db, "select ogevia_api.set_my_notification_preferences($1,$2,$3,$4) as r", [
        uuid(body.organizationId, "organizationId"), oneOf(body.category, "category", ["cover_shift", "cover_office"] as const), booleanValue(body.inApp, "inApp"), booleanValue(body.email, "email")])).r) };
    },
  },

  "GET /v1/cover-notification-settings": {
    mutating: false,
    handle: async ({ event, tx }) => ({ settings: await tx(async (db) => (await first(db, "select ogevia_api.get_cover_notification_settings($1) as r", [orgParam(event)])).r) }),
  },

  "POST /v1/cover-notification-settings": {
    mutating: true,
    handle: async ({ event, tx }) => {
      const body = parseBody(event.body, event.isBase64Encoded);
      return { settings: await tx(async (db) => (await first(db, "select ogevia_api.set_cover_notification_settings($1,$2,$3,$4,$5,$6,$7,$8,$9) as r", [
        uuid(body.organizationId, "organizationId"), booleanValue(body.enabled, "enabled"), booleanValue(body.emailEnabled, "emailEnabled"), booleanValue(body.autoNotify, "autoNotify"),
        wholeNumber(body.windowHours, "windowHours", 1, 336), wholeNumber(body.maxRecipients, "maxRecipients", 1, 200), oneOf(body.audience, "audience", ["office", "agency"] as const),
        text(body.subjectTemplate, "subjectTemplate", 120, { required: true }), text(body.reason, "reason", 500, { required: true })])).r) };
    },
  },

  // The per-office audience override (office, agency or none; null removes it) and the list of offices with their override.
  // 0117: automatic texting for open shifts (mock sender only). OFF unless features.openShiftSms.
  "GET /v1/sms-settings": {
    mutating: false,
    handle: async ({ event, tx }) => ({ settings: await tx(async (db) => (await first(db, "select ogevia_api.get_sms_settings($1) as r", [orgParam(event)])).r) }),
  },
  "POST /v1/sms-settings": {
    mutating: true,
    handle: async ({ event, tx }) => {
      const body = parseBody(event.body, event.isBase64Encoded);
      const org = uuid(body.organizationId, "organizationId");
      // only the known keys reach the database function, each checked here and again there
      const s: Record<string, unknown> = {
        enabled: booleanValue(body.enabled, "enabled"), provider: oneOf(body.provider, "provider", ["mock", "live"] as const),
        senderLabel: text(body.senderLabel, "senderLabel", 24), senderId: text(body.senderId, "senderId", 20),
        dailyLimit: wholeNumber(body.dailyLimit, "dailyLimit", 1, 5000), hourlyLimit: wholeNumber(body.hourlyLimit, "hourlyLimit", 1, 1000), perRecipientDaily: wholeNumber(body.perRecipientDaily, "perRecipientDaily", 1, 20),
        quietStart: text(body.quietStart, "quietStart", 5, { required: true }), quietEnd: text(body.quietEnd, "quietEnd", 5, { required: true }),
        recruitmentDays: wholeNumber(body.recruitmentDays, "recruitmentDays", 1, 14), escalationHours: wholeNumber(body.escalationHours, "escalationHours", 1, 72),
        recruitOn: booleanValue(body.recruitOn, "recruitOn"), receiptOn: booleanValue(body.receiptOn, "receiptOn"), cancelOn: booleanValue(body.cancelOn, "cancelOn"),
        confirmOn: booleanValue(body.confirmOn, "confirmOn"), officeOn: booleanValue(body.officeOn, "officeOn"),
      };
      return { settings: await tx(async (db) => (await first(db, "select ogevia_api.set_sms_settings($1,$2::jsonb) as r", [org, JSON.stringify(s)])).r) };
    },
  },
  "GET /v1/my-sms": {
    mutating: false,
    handle: async ({ event, tx }) => ({ sms: await tx(async (db) => (await first(db, "select ogevia_api.get_my_sms($1) as r", [orgParam(event)])).r) }),
  },
  "POST /v1/my-sms": {
    mutating: true,
    handle: async ({ event, tx }) => {
      const body = parseBody(event.body, event.isBase64Encoded);
      const consent = booleanValue(body.consent, "consent");
      return { sms: await tx(async (db) => (await first(db, "select ogevia_api.set_my_sms($1,$2,$3,$4) as r", [
        uuid(body.organizationId, "organizationId"), consent ? text(body.phone, "phone", 25, { required: true }) : null, consent, text(body.consentVersion, "consentVersion", 20) ?? "v1"])).r) };
    },
  },
  "GET /v1/sms-oncall": {
    mutating: false,
    handle: async ({ event, tx }) => ({
      contacts: await tx(async (db) => {
        const contacts = await rows(db, "select * from ogevia_api.list_sms_oncall($1)", [orgParam(event)]);
        if (!contacts.length) return contacts;
        // G5: list_offices answers only with the offices this person may see (all of them while office limits are off).
        const seen = new Set((await rows(db, "select * from ogevia_api.list_offices($1)", [orgParam(event)])).map((o) => o.officeId));
        return contacts.filter((c) => c.officeId === null || seen.has(c.officeId));
      }),
    }),
  },
  "POST /v1/sms-oncall": {
    mutating: true,
    handle: async ({ event, tx }) => {
      const body = parseBody(event.body, event.isBase64Encoded);
      const action = oneOf(body.action, "action", ["add", "remove"] as const);
      return { result: await tx(async (db) => (await first(db, "select ogevia_api.set_sms_oncall($1,$2,$3,$4,$5,$6) as r", [
        uuid(body.organizationId, "organizationId"), action, action === "add" && body.officeId ? uuid(body.officeId, "officeId") : null,
        action === "add" ? text(body.label, "label", 40, { required: true }) : null, action === "add" ? text(body.phone, "phone", 25, { required: true }) : null,
        action === "remove" ? uuid(body.id, "id") : null])).r) };
    },
  },
  "GET /v1/sms-history": {
    mutating: false,
    handle: async ({ event, tx }) => ({ messages: await tx((db) => rows(db, "select * from ogevia_api.list_sms_history($1, $2)", [orgParam(event), 100])) }),
  },

  "GET /v1/cover-office-audiences": {
    mutating: false,
    handle: async ({ event, tx }) => ({ offices: await tx((db) => rows(db, "select * from ogevia_api.list_cover_office_audiences($1)", [orgParam(event)])) }),
  },

  "POST /v1/offices/{officeId}/cover-audience": {
    mutating: true,
    handle: async ({ event, tx }) => {
      const body = parseBody(event.body, event.isBase64Encoded);
      const audience = body.audience === null || body.audience === undefined ? null : oneOf(body.audience, "audience", ["office", "agency", "none"] as const);
      return { audience: await tx(async (db) => (await first(db, "select ogevia_api.set_cover_office_audience($1,$2,$3,$4) as r", [
        uuid(body.organizationId, "organizationId"), uuid(p(event).officeId, "officeId"), audience, text(body.reason, "reason", 500, { required: true })])).r) };
    },
  },

  "POST /v1/shifts/{shiftId}/notify-cover": {
    mutating: true,
    handle: async ({ event, tx }) => {
      const body = parseBody(event.body, event.isBase64Encoded);
      return { result: await tx(async (db) => (await first(db, "select ogevia_api.notify_cover_shift($1,$2,$3) as r", [uuid(body.organizationId, "organizationId"), uuid(p(event).shiftId, "shiftId"), optionalUuid(body.officeId, "officeId")])).r) };
    },
  },

  "GET /v1/cover-notification-history": {
    mutating: false,
    handle: async ({ event, tx }) => ({ history: await tx((db) => rows(db, "select * from ogevia_api.list_cover_notification_history($1,50)", [orgParam(event)])) }),
  },

  // 0114 (pending, behind the `invitationBranding` release switch): each office's look for sign-in invitation emails. The look is applied by the Cognito custom-message trigger.
  "GET /v1/office-branding": {
    mutating: false,
    handle: async ({ event, tx }) => ({ offices: await tx((db) => rows(db, "select * from ogevia_api.list_office_branding($1)", [orgParam(event)])) }),
  },

  "POST /v1/offices/{officeId}/branding": {
    mutating: true,
    handle: async ({ event, tx }) => {
      const body = parseBody(event.body, event.isBase64Encoded);
      return { branding: await tx(async (db) => (await first(db, "select ogevia_api.set_office_branding($1,$2,$3,$4,$5) as r", [
        uuid(body.organizationId, "organizationId"), uuid(p(event).officeId, "officeId"), text(body.accentColor, "accentColor", 7), text(body.logoUrl, "logoUrl", 300), text(body.supportEmail, "supportEmail", 254)])).r) };
    },
  },

  "POST /v1/caregivers/{caregiverRecordId}/color": {
    mutating: true,
    handle: async ({ event, tx }) => {
      const body = parseBody(event.body, event.isBase64Encoded);
      return { status: await tx(async (db) => (await first(db, "select ogevia_api.set_caregiver_color($1,$2,$3) as r", [uuid(body.organizationId, "organizationId"), uuid(p(event).caregiverRecordId, "caregiverRecordId"), text(body.color, "color", 20)])).r) };
    },
  },

  // 0172 (pending, behind the officeProfile release switch): travel preference, main office, services per office, service color positions and CPR/TB receipt details.
  "GET /v1/office-profile": {
    mutating: false,
    handle: async ({ event, tx }) => {
      const args = [orgParam(event)];
      return { profile: await tx(async (db) => (await first(db, "select ogevia_api.get_office_profile($1) as r", args)).r) };
    },
  },
  "POST /v1/office-profile": {
    mutating: true,
    handle: async ({ event, tx }) => {
      const body = parseBody(event.body, event.isBase64Encoded);
      const args = [uuid(body.organizationId, "organizationId"), travelRadius(body.defaultTravelRadiusMiles), optionalUuid(body.mainOfficeId, "mainOfficeId"), body.clearMainOffice === true];
      return { status: await tx(async (db) => (await first(db, "select ogevia_api.set_office_settings($1,$2,$3,$4) as r", args)).r) };
    },
  },
  "POST /v1/services/{serviceId}/offices": {
    mutating: true,
    handle: async ({ event, tx }) => {
      const body = parseBody(event.body, event.isBase64Encoded);
      if (!Array.isArray(body.officeIds) || body.officeIds.length > 100) throw new ApiError(400, "bad_request", "officeIds must be a list of up to 100 offices.");
      const args = [uuid(body.organizationId, "organizationId"), uuid(p(event).serviceId, "serviceId"), body.officeIds.map((id) => uuid(id, "officeIds"))];
      return { status: await tx(async (db) => (await first(db, "select ogevia_api.set_service_offices($1,$2,$3::uuid[]) as r", args)).r) };
    },
  },
  "GET /v1/caregivers/{caregiverRecordId}/travel-preference": {
    mutating: false,
    handle: async ({ event, tx }) => {
      const args = [orgParam(event), uuid(p(event).caregiverRecordId, "caregiverRecordId")];
      return { preference: await tx(async (db) => (await first(db, "select ogevia_api.get_caregiver_travel_preference($1,$2) as r", args)).r) };
    },
  },
  "POST /v1/caregivers/{caregiverRecordId}/travel-preference": {
    mutating: true,
    handle: async ({ event, tx }) => {
      const body = parseBody(event.body, event.isBase64Encoded);
      const args = [uuid(body.organizationId, "organizationId"), uuid(p(event).caregiverRecordId, "caregiverRecordId"), travelRadius(body.radiusMiles), text(body.coverage, "coverage", 30)];
      type Travel = { radiusMiles: number | null; coverage: string | null };
      const checked = "expectedRadiusMiles" in body || "expectedCoverage" in body;
      const expected: Travel = { radiusMiles: typeof body.expectedRadiusMiles === "number" ? body.expectedRadiusMiles : null /* only compared, never stored: not a reason to refuse before the permission check */, coverage: text(body.expectedCoverage, "expectedCoverage", 30) };
      return { status: await tx(async (db) => {
        if (checked) await refuseIfValueChanged<Travel>(db, args[1] as string,
          async () => { const r = (await first(db, "select ogevia_api.get_caregiver_travel_preference($1,$2) as r", [args[0], args[1]])).r as Partial<Travel> | null; return r ? { radiusMiles: r.radiusMiles ?? null, coverage: r.coverage ?? null } : undefined; },
          expected, { radiusMiles: args[2] as number | null, coverage: args[3] as string | null }, (a, b) => a.radiusMiles === b.radiusMiles && (a.coverage ?? null) === (b.coverage ?? null));
        return (await first(db, "select ogevia_api.set_caregiver_travel_preference($1,$2,$3,$4) as r", args)).r;
      }) };
    },
  },
  "GET /v1/caregivers/{caregiverRecordId}/cpr-tb/receipts": {
    mutating: false,
    handle: async ({ event, tx }) => {
      const args = [orgParam(event), uuid(p(event).caregiverRecordId, "caregiverRecordId")];
      return { receipts: await tx((db) => rows(db, "select * from ogevia_api.list_cpr_tb_receipts($1,$2)", args)) };
    },
  },

  // 0109: the caller marks their OWN care-request alerts read (all, or up to 100 listed ids).
  "POST /v1/care-notifications/read": {
    mutating: true,
    handle: async ({ event, tx }) => {
      const body = parseBody(event.body, event.isBase64Encoded);
      const org = uuid(body.organizationId, "organizationId");
      const ids = body.ids === undefined || body.ids === null ? null : Array.isArray(body.ids) && body.ids.length <= 100 ? body.ids.map((id) => uuid(id, "ids")) : (() => { throw new ApiError(400, "bad_request", "ids must be a list of up to 100 alert ids."); })();
      return { marked: await tx(async (db) => (await first(db, "select ogevia_api.mark_staff_care_notifications_read($1,$2::uuid[]) as n", [org, ids])).n) };
    },
  },

  "GET /v1/care-notifications": {
    mutating: false,
    handle: async ({ event, tx }) => ({
      notifications: await tx((db) => rows(db, "select * from ogevia_api.list_staff_care_notifications($1)", [orgParam(event)])),
    }),
  },

  "GET /v1/availability/me": {
    mutating: false,
    handle: async ({ event, tx }) => ({
      windows: await tx((db) => rows(db, "select * from ogevia_api.get_my_availability($1)", [orgParam(event)])),
    }),
  },

  // Withdrawn in 0039: availability changes are requests that an administrator approves (POST /v1/availability/requests).
  // The route stays so an old client gets a clear, correct message instead of a missing-route error.
  "POST /v1/availability/me": {
    mutating: true,
    handle: async () => {
      throw new ApiError(422, "availability_requires_approval", "Availability changes need administrator approval. Use Request change.");
    },
  },

  "GET /v1/care-opportunities": {
    mutating: false,
    handle: async ({ event, tx }) => ({
      opportunities: await tx((db) => rows(db, "select * from ogevia_api.list_my_care_opportunities($1)", [orgParam(event)])),
    }),
  },

  "POST /v1/care-opportunities/{offerId}/respond": {
    mutating: true,
    handle: async ({ event, tx }) => {
      const body = parseBody(event.body, event.isBase64Encoded);
      const result = await tx(async (db) => {
        const row = await db.query("select ogevia_api.respond_my_care_opportunity($1,$2,$3,$4) status", [
          uuid(body.organizationId, "organizationId"),
          uuid(p(event).offerId, "offerId"),
          booleanValue(body.available, "available"),
          text(body.note, "note", 500),
        ]);
        return toCamel(row.rows[0]);
      });
      return result;
    },
  },

  // ---------------------------------------------------------------------------
  // Caregiver-readiness release (migrations 0039-0043). Every decision is made in PostgreSQL; these routes
  // only validate the shape of the request. Nested JSON from the database is returned as it is stored
  // (window items use start_local / end_local).
  // ---------------------------------------------------------------------------

  "GET /v1/availability": {
    mutating: false,
    handle: async ({ event, tx }) => ({
      availability: await tx(async (db) => (await first(db, "select ogevia_api.get_availability($1, $2) as a", [orgParam(event), optionalUuid(q(event).caregiverRecordId, "caregiverRecordId")])).a),
    }),
  },

  "POST /v1/availability/requests": {
    status: 201,
    mutating: true,
    handle: async ({ event, tx }) => {
      const body = parseBody(event.body, event.isBase64Encoded);
      const key = idempotencyKey(event.headers);
      if (!Array.isArray(body.windows)) throw new ApiError(400, "bad_request", "windows must be a list.");
      const requestId = await tx(async (db) => (await first(db, "select ogevia_api.request_availability_change($1,$2,$3::jsonb,$4::date,$5::date,$6,$7,$8) as id", [
        uuid(body.organizationId, "organizationId"), oneOf(body.kind, "kind", ["weekly", "date"] as const), JSON.stringify(body.windows),
        date(body.effectiveFrom, "effectiveFrom"), optionalDate(body.effectiveUntil, "effectiveUntil"), text(body.reason, "reason", 500, { required: true }),
        wholeNumber(body.baseVersion, "baseVersion", 0, 1_000_000), key])).id);
      return { requestId };
    },
  },

  "GET /v1/availability/requests": {
    mutating: false,
    handle: async ({ event, tx }) => {
      const status = q(event).status;
      const wanted = status === undefined || status === "" ? "pending" : status === "all" ? null : oneOf(status, "status", ["pending", "approved", "declined", "withdrawn", "superseded"] as const);
      return { requests: await tx((db) => rows(db, "select * from ogevia_api.list_availability_requests($1, $2)", [orgParam(event), wanted])) };
    },
  },

  "GET /v1/availability/requests/{requestId}": {
    mutating: false,
    handle: async ({ event, tx }) => ({
      preview: await tx(async (db) => (await first(db, "select ogevia_api.preview_availability_request($1,$2) as r", [orgParam(event), uuid(p(event).requestId, "requestId")])).r),
    }),
  },

  "POST /v1/availability/requests/{requestId}/withdraw": {
    mutating: true,
    handle: async ({ event, tx }) => {
      const body = parseBody(event.body, event.isBase64Encoded);
      await tx((db) => db.query("select ogevia_api.withdraw_availability_request($1,$2)", [uuid(body.organizationId, "organizationId"), uuid(p(event).requestId, "requestId")]));
      return { withdrawn: true };
    },
  },

  "POST /v1/availability/requests/{requestId}/review": {
    mutating: true,
    handle: async ({ event, tx }) => {
      const body = parseBody(event.body, event.isBase64Encoded);
      const key = idempotencyKey(event.headers);
      return { result: await tx(async (db) => (await first(db, "select ogevia_api.review_availability_request($1,$2,$3,$4,$5) as r", [
        uuid(body.organizationId, "organizationId"), uuid(p(event).requestId, "requestId"), oneOf(body.decision, "decision", ["approve", "decline"] as const),
        text(body.note, "note", 500), key])).r) };
    },
  },

  "POST /v1/caregivers/{caregiverRecordId}/availability": {
    mutating: true,
    handle: async ({ event, tx }) => {
      const body = parseBody(event.body, event.isBase64Encoded);
      const key = idempotencyKey(event.headers);
      if (!Array.isArray(body.windows)) throw new ApiError(400, "bad_request", "windows must be a list.");
      return { result: await tx(async (db) => (await first(db, "select ogevia_api.set_availability_direct($1,$2,$3,$4::jsonb,$5::date,$6::date,$7,$8) as r", [
        uuid(body.organizationId, "organizationId"), uuid(p(event).caregiverRecordId, "caregiverRecordId"), oneOf(body.kind, "kind", ["weekly", "date"] as const),
        JSON.stringify(body.windows), date(body.effectiveFrom, "effectiveFrom"), optionalDate(body.effectiveUntil, "effectiveUntil"),
        text(body.reason, "reason", 500, { required: true }), key])).r) };
    },
  },

  "POST /v1/availability/overrides": {
    status: 201,
    mutating: true,
    handle: async ({ event, tx }) => {
      const body = parseBody(event.body, event.isBase64Encoded);
      const overrideId = await tx(async (db) => (await first(db, "select ogevia_api.authorize_availability_override($1,$2,$3::timestamptz,$4::timestamptz,$5,$6) as id", [
        uuid(body.organizationId, "organizationId"), uuid(body.caregiverRecordId, "caregiverRecordId"), timestamp(body.rangeStart, "rangeStart"),
        timestamp(body.rangeEnd, "rangeEnd"), text(body.reason, "reason", 500, { required: true }), uuid(body.clientId, "clientId")])).id);
      return { overrideId };
    },
  },

  "GET /v1/caregiver-services": {
    mutating: false,
    handle: async ({ event, tx }) => ({
      approvals: await tx((db) => rows(db, "select * from ogevia_api.list_caregiver_service_approvals($1, $2)", [orgParam(event), optionalUuid(q(event).caregiverRecordId, "caregiverRecordId")])),
    }),
  },

  "POST /v1/caregiver-services": {
    status: 201,
    mutating: true,
    handle: async ({ event, tx }) => {
      const body = parseBody(event.body, event.isBase64Encoded);
      const key = idempotencyKey(event.headers);
      const approvalId = await tx(async (db) => (await first(db, "select ogevia_api.approve_caregiver_service($1,$2,$3,$4::date,$5::date,$6,$7) as id", [
        uuid(body.organizationId, "organizationId"), uuid(body.caregiverRecordId, "caregiverRecordId"), uuid(body.serviceId, "serviceId"),
        date(body.effectiveFrom, "effectiveFrom"), optionalDate(body.effectiveUntil, "effectiveUntil"), text(body.reason, "reason", 500, { required: true }), key])).id);
      return { approvalId };
    },
  },

  "POST /v1/caregiver-services/{approvalId}/revoke": {
    mutating: true,
    handle: async ({ event, tx }) => {
      const body = parseBody(event.body, event.isBase64Encoded);
      const key = idempotencyKey(event.headers);
      return { result: await tx(async (db) => (await first(db, "select ogevia_api.revoke_caregiver_service($1,$2,$3,$4::date,$5) as r", [
        uuid(body.organizationId, "organizationId"), uuid(p(event).approvalId, "approvalId"), text(body.reason, "reason", 500, { required: true }),
        optionalDate(body.effectiveOn, "effectiveOn"), key])).r) };
    },
  },

  "GET /v1/caregiver-services/review": {
    mutating: false,
    handle: async ({ event, tx }) => ({ pairs: await tx((db) => rows(db, "select * from ogevia_api.list_service_review_pairs($1)", [orgParam(event)])) }),
  },

  "POST /v1/caregiver-services/bulk-approve": {
    mutating: true,
    handle: async ({ event, tx }) => {
      const body = parseBody(event.body, event.isBase64Encoded);
      const key = idempotencyKey(event.headers);
      if (!Array.isArray(body.pairs)) throw new ApiError(400, "bad_request", "pairs must be a list.");
      const pairs = body.pairs.map((x) => {
        const o = (x ?? {}) as Record<string, unknown>;
        return { caregiverRecordId: uuid(o.caregiverRecordId, "caregiverRecordId"), serviceId: uuid(o.serviceId, "serviceId") };
      });
      return { result: await tx(async (db) => (await first(db, "select ogevia_api.bulk_approve_reviewed_services($1,$2::jsonb,$3,$4::date,$5,$6) as r", [
        uuid(body.organizationId, "organizationId"), JSON.stringify(pairs), wholeNumber(body.expectedCount, "expectedCount", 0, 200),
        date(body.effectiveFrom, "effectiveFrom"), text(body.reason, "reason", 500, { required: true }), key])).r) };
    },
  },

  "GET /v1/readiness/flags": {
    mutating: false,
    handle: async ({ event, tx }) => {
      const kind = q(event).kind;
      return { flags: await tx((db) => rows(db, "select * from ogevia_api.list_readiness_flags($1, $2)", [orgParam(event), kind === undefined || kind === "" ? null : oneOf(kind, "kind", ["availability", "service", "document", "compliance"] as const)])) };
    },
  },

  "GET /v1/document-requirements": {
    mutating: false,
    handle: async ({ event, tx }) => ({ setup: await tx(async (db) => (await first(db, "select ogevia_api.get_work_requirement_setup($1) as s", [orgParam(event)])).s) }),
  },

  "POST /v1/document-requirements/type": {
    mutating: true,
    handle: async ({ event, tx }) => {
      const body = parseBody(event.body, event.isBase64Encoded);
      const key = idempotencyKey(event.headers);
      await tx((db) => db.query("select ogevia_api.set_document_work_requirement($1,$2,$3,$4,$5)", [
        uuid(body.organizationId, "organizationId"), oneOf(body.requirement, "requirement", ["cpr", "tb"] as const), optionalUuid(body.documentTypeId, "documentTypeId"),
        text(body.reason, "reason", 500, { required: true }), key]));
      return { saved: true };
    },
  },

  "POST /v1/document-requirements/policy": {
    mutating: true,
    handle: async ({ event, tx }) => {
      const body = parseBody(event.body, event.isBase64Encoded);
      const key = idempotencyKey(event.headers);
      const days = body.validityDays === undefined || body.validityDays === null ? null : wholeNumber(body.validityDays, "validityDays", 1, 3650);
      await tx((db) => db.query("select ogevia_api.set_requirement_policy($1,$2,$3,$4,$5,$6)", [
        uuid(body.organizationId, "organizationId"), oneOf(body.requirement, "requirement", ["cpr", "tb"] as const),
        oneOf(body.validityBasis, "validityBasis", ["document_expiry", "issue_plus_days"] as const), days, text(body.reason, "reason", 500, { required: true }), key]));
      return { saved: true };
    },
  },

  "GET /v1/document-readiness": {
    mutating: false,
    handle: async ({ event, tx }) => {
      const from = q(event).startsAt;
      const to = q(event).endsAt;
      return { readiness: await tx(async (db) => (await first(db, "select ogevia_api.get_document_readiness($1,$2,$3::timestamptz,$4::timestamptz) as r", [
        orgParam(event), optionalUuid(q(event).caregiverRecordId, "caregiverRecordId"),
        from ? timestamp(from, "startsAt") : null, to ? timestamp(to, "endsAt") : null])).r) };
    },
  },

  "GET /v1/document-readiness/all": {
    mutating: false,
    handle: async ({ event, tx }) => ({ caregivers: await tx((db) => rows(db, "select * from ogevia_api.list_document_readiness($1)", [orgParam(event)])) }),
  },

  "GET /v1/readiness": {
    mutating: false,
    handle: async ({ event, tx }) => ({
      readiness: await tx(async (db) => {
        const org = orgParam(event);
        const status = (await first(db, "select ogevia_api.get_readiness_status($1) as s", [org])).s as Record<string, unknown>;
        // 0055: who would be held (background clearance, the 14-day CPR/TB period) before the owner switches enforcement on
        return { ...status, compliance: (await first(db, "select ogevia_api.get_compliance_summary($1) as s", [org])).s };
      }),
    }),
  },

  "POST /v1/readiness/activate": {
    mutating: true,
    handle: async ({ event, tx }) => {
      const body = parseBody(event.body, event.isBase64Encoded);
      return { readiness: await tx(async (db) => (await first(db, "select ogevia_api.activate_readiness_enforcement($1,$2,$3) as s", [
        uuid(body.organizationId, "organizationId"), text(body.reason, "reason", 500, { required: true }), wholeNumber(body.expectedAffectedShifts, "expectedAffectedShifts", 0, 1_000_000)])).s) };
    },
  },

  "POST /v1/readiness/service-checks": {
    mutating: true,
    handle: async ({ event, tx }) => {
      const body = parseBody(event.body, event.isBase64Encoded);
      return { readiness: await tx(async (db) => (await first(db, "select ogevia_api.set_service_checks($1,$2,$3) as s", [
        uuid(body.organizationId, "organizationId"), booleanValue(body.enabled, "enabled"), text(body.reason, "reason", 500, { required: true })])).s) };
    },
  },

  "POST /v1/readiness/evaluate": {
    mutating: false,
    handle: async ({ event, tx }) => {
      const body = parseBody(event.body, event.isBase64Encoded);
      const org = uuid(body.organizationId, "organizationId");
      const caregiver = uuid(body.caregiverRecordId, "caregiverRecordId");
      const service = optionalUuid(body.serviceId, "serviceId");
      const context = body.context === undefined ? "shift" : oneOf(body.context, "context", ["shift", "care_request", "reschedule", "series", "assignment", "visit_start"] as const);
      const exclude = optionalUuid(body.excludeShiftId, "excludeShiftId");
      const client = optionalUuid(body.clientId, "clientId");
      // Either exact instants, or the agency-local date and times the schedule screen uses (converted in the database).
      if (body.date !== undefined) {
        return { evaluation: await tx(async (db) => (await first(db, "select ogevia_api.evaluate_assignment_readiness_local($1,$2,$3,$4::date,$5::time,$6::time,$7,$8,$9) as r", [
          org, caregiver, service, date(body.date, "date"), clockTime(body.startTime, "startTime"), clockTime(body.endTime, "endTime"), context, exclude, client])).r) };
      }
      return { evaluation: await tx(async (db) => (await first(db, "select ogevia_api.evaluate_assignment_readiness($1,$2,$3,$4::timestamptz,$5::timestamptz,$6,$7,$8) as r", [
        org, caregiver, service, timestamp(body.startsAt, "startsAt"), timestamp(body.endsAt, "endsAt"), context, exclude, client])).r) };
    },
  },

  "POST /v1/matching/candidates": {
    mutating: false,
    handle: async ({ event, tx }) => {
      const body = parseBody(event.body, event.isBase64Encoded);
      if (!Array.isArray(body.intervals) || body.intervals.length < 1 || body.intervals.length > 30) throw new ApiError(400, "bad_request", "intervals must list 1 to 30 time ranges.");
      const intervals = body.intervals.map((x, i) => {
        const o = (x ?? {}) as Record<string, unknown>;
        return { starts_at: timestamp(o.startsAt, `intervals[${i}].startsAt`), ends_at: timestamp(o.endsAt, `intervals[${i}].endsAt`) };
      });
      return { matches: await tx(async (db) => (await first(db, "select ogevia_api.match_caregivers($1,$2,$3,$4::jsonb,$5,$6) as r", [
        uuid(body.organizationId, "organizationId"), uuid(body.serviceId, "serviceId"), uuid(body.clientId, "clientId"), JSON.stringify(intervals),
        optionalUuid(body.careRequestId, "careRequestId"), text(body.ruleVersion, "ruleVersion", 60)])).r) };
    },
  },

  "GET /v1/care-requests/{requestId}/matches": {
    mutating: false,
    handle: async ({ event, tx }) => ({
      matches: await tx(async (db) => (await first(db, "select ogevia_api.match_caregivers_for_request($1,$2,$3) as r", [orgParam(event), uuid(p(event).requestId, "requestId"), text(q(event).ruleVersion, "ruleVersion", 60)])).r),
    }),
  },

  "GET /v1/experience-tags": {
    mutating: false,
    handle: async ({ event, tx }) => ({ tags: await tx((db) => rows(db, "select * from ogevia_api.list_experience_tags($1)", [orgParam(event)])) }),
  },

  "POST /v1/experience-tags": {
    status: 201,
    mutating: true,
    handle: async ({ event, tx }) => {
      const body = parseBody(event.body, event.isBase64Encoded);
      const tagId = await tx(async (db) => (await first(db, "select ogevia_api.create_experience_tag($1,$2) as id", [uuid(body.organizationId, "organizationId"), text(body.label, "label", 60, { required: true })])).id);
      return { tagId };
    },
  },

  "GET /v1/experience/me": {
    mutating: false,
    handle: async ({ event, tx }) => ({ experience: await tx(async (db) => (await first(db, "select ogevia_api.get_caregiver_experience($1, null) as e", [orgParam(event)])).e) }),
  },

  "POST /v1/experience/me": {
    mutating: true,
    handle: async ({ event, tx }) => {
      const body = parseBody(event.body, event.isBase64Encoded);
      if (!Array.isArray(body.tagIds) || body.tagIds.length > 40) throw new ApiError(400, "bad_request", "tagIds must be a list of at most 40 tags.");
      const ids = body.tagIds.map((x) => uuid(x, "tagIds"));
      await tx((db) => db.query("select ogevia_api.report_my_experience($1,$2::uuid[])", [uuid(body.organizationId, "organizationId"), ids]));
      return { saved: true };
    },
  },

  "GET /v1/caregivers/{caregiverRecordId}/experience": {
    mutating: false,
    handle: async ({ event, tx }) => ({
      experience: await tx(async (db) => (await first(db, "select ogevia_api.get_caregiver_experience($1,$2) as e", [orgParam(event), uuid(p(event).caregiverRecordId, "caregiverRecordId")])).e),
    }),
  },

  "POST /v1/caregivers/{caregiverRecordId}/experience/review": {
    mutating: true,
    handle: async ({ event, tx }) => {
      const body = parseBody(event.body, event.isBase64Encoded);
      if (!Array.isArray(body.confirmedTagIds) || body.confirmedTagIds.length > 40) throw new ApiError(400, "bad_request", "confirmedTagIds must be a list of at most 40 tags.");
      const ids = body.confirmedTagIds.map((x) => uuid(x, "confirmedTagIds"));
      await tx((db) => db.query("select ogevia_api.review_caregiver_experience($1,$2,$3::uuid[],$4)", [
        uuid(body.organizationId, "organizationId"), uuid(p(event).caregiverRecordId, "caregiverRecordId"), ids, text(body.note, "note", 500)]));
      return { reviewed: true };
    },
  },

  "GET /v1/clients/{clientId}/experience-requirements": {
    mutating: false,
    handle: async ({ event, tx }) => ({
      requirements: await tx((db) => rows(db, "select * from ogevia_api.get_client_experience_requirements($1,$2)", [orgParam(event), uuid(p(event).clientId, "clientId")])),
    }),
  },

  "POST /v1/clients/{clientId}/experience-requirements": {
    mutating: true,
    handle: async ({ event, tx }) => {
      const body = parseBody(event.body, event.isBase64Encoded);
      if (!Array.isArray(body.requirements) || body.requirements.length > 20) throw new ApiError(400, "bad_request", "requirements must be a list of at most 20 tags.");
      const list = body.requirements.map((x) => {
        const o = (x ?? {}) as Record<string, unknown>;
        return { tagId: uuid(o.tagId, "tagId"), mandatory: booleanValue(o.mandatory ?? false, "mandatory") };
      });
      await tx((db) => db.query("select ogevia_api.set_client_experience_requirements($1,$2,$3::jsonb,$4)", [
        uuid(body.organizationId, "organizationId"), uuid(p(event).clientId, "clientId"), JSON.stringify(list), text(body.reason, "reason", 500, { required: true })]));
      return { saved: true };
    },
  },

  "POST /v1/caregivers/{caregiverRecordId}/zip": {
    mutating: true,
    handle: async ({ event, tx }) => {
      const body = parseBody(event.body, event.isBase64Encoded);
      const args = [uuid(body.organizationId, "organizationId"), uuid(p(event).caregiverRecordId, "caregiverRecordId"), text(body.zip, "zip", 5, { required: true })];
      type Home = { zip: string | null; city: string | null };
      const checked = "expectedZip" in body;
      const expected: Home = { zip: text(body.expectedZip, "expectedZip", 5), city: text(body.expectedCity, "expectedCity", 100) };
      const city = body.city === undefined ? undefined : text(body.city, "city", 100);
      await tx(async (db) => {
        if (checked) await refuseIfValueChanged<Home>(db, args[1] as string,
          async () => { const l = (await first(db, "select ogevia_api.get_matching_zip($1,$2,'caregiver') as location", [args[0], args[1]])).location as Partial<Home> | null; return { zip: l?.zip ?? null, city: l?.city ?? null }; },
          // a save that sends no city leaves the city as it is, so only the ZIP is compared then
          expected, { zip: args[2] as string, city: city ?? null }, (a, b) => (a.zip ?? "") === (b.zip ?? "") && (city === undefined || sameText(a.city, b.city)));
        if (city === undefined) await db.query("select ogevia_api.set_caregiver_zip($1,$2,$3)", args);
        else await db.query("select ogevia_api.set_caregiver_zip($1,$2,$3,$4)", [...args, city]);
      });
      return { saved: true };
    },
  },

  "GET /v1/caregivers/{caregiverRecordId}/zip": {
    mutating: false,
    handle: async ({ event, tx }) => ({ location: await tx(async (db) => (await first(db, "select ogevia_api.get_matching_zip($1,$2,'caregiver') as location", [orgParam(event), uuid(p(event).caregiverRecordId, "caregiverRecordId")])).location) }),
  },

  "GET /v1/clients/{clientId}/zip": {
    mutating: false,
    handle: async ({ event, tx }) => ({ location: await tx(async (db) => (await first(db, "select ogevia_api.get_matching_zip($1,$2,'client') as location", [orgParam(event), uuid(p(event).clientId, "clientId")])).location) }),
  },

  "POST /v1/clients/{clientId}/zip": {
    mutating: true,
    handle: async ({ event, tx }) => {
      const body = parseBody(event.body, event.isBase64Encoded);
      const args = [uuid(body.organizationId, "organizationId"), uuid(p(event).clientId, "clientId"), text(body.zip, "zip", 5, { required: true })];
      if (addressRules()) requireCity(text(body.city, "city", 100)) ;
      if (!/^[0-9]{5}$/.test(String(args[2] ?? ""))) throw new ApiError(400, "bad_request", "Enter a 5-digit ZIP code.");
      if (body.city === undefined) {
        await tx((db) => db.query("select ogevia_api.set_client_service_zip($1,$2,$3)", args));
      } else {
        await tx((db) => db.query("select ogevia_api.set_client_service_zip($1,$2,$3,$4)", [...args, text(body.city, "city", 100)]));
      }
      return { saved: true };
    },
  },

  "GET /v1/location-data": {
    mutating: false,
    handle: async ({ event, tx }) => {
      const org = orgParam(event);
      const zip = q(event).suggestZip;
      if (zip !== undefined) {
        const zipCode = text(zip, "suggestZip", 5, { required: true })!;
        const saved = await tx((db) => first(db, "select ogevia_api.suggest_matching_city($1,$2) as city", [org, zipCode]));
        const candidates = (zipCities as Record<string, string[]>)[zipCode] ?? [];
        return { city: saved.city ?? (candidates.length === 1 ? candidates[0] : null), candidates };
      }
      return { status: await tx(async (db) => (await first(db, "select ogevia_api.location_data_status($1) as status", [org])).status) };
    },
  },

  // ---------------------------------------------------------------------------------------------------------------------------------------------------------------
  // 0124 (pending, behind the homeLabels release switch): NFC / QR home labels, punches with location results, sign now or later, exceptions, corrections and reports.
  // Writes go through the database functions only; the browser supplies a label token, an intent, a retry key and the phone location, never a time, an organization or a status.
  // ---------------------------------------------------------------------------------------------------------------------------------------------------------------
  "GET /v1/clients/{clientId}/service-locations": {
    mutating: false,
    handle: async ({ event, tx }) => ({
      locations: await tx((db) => rows(db, "select * from ogevia_api.list_service_locations($1,$2)", [orgParam(event), uuid(p(event).clientId, "clientId")])),
    }),
  },

  "POST /v1/clients/{clientId}/service-locations": {
    mutating: true,
    handle: async ({ event, tx }) => {
      const body = parseBody(event.body, event.isBase64Encoded);
      const coord = (value: unknown, name: string, limit: number) => {
        if (value === undefined || value === null || value === "") return null;
        if (typeof value !== "number" || !Number.isFinite(value) || Math.abs(value) > limit) throw new ApiError(400, "bad_request", `${name} is not valid.`);
        return value;
      };
      const radius = body.radiusM === undefined || body.radiusM === null ? null : Number(body.radiusM);
      if (radius !== null && (!Number.isInteger(radius) || radius < 50 || radius > 1000)) throw new ApiError(400, "bad_request", "radiusM must be 50 to 1000 metres.");
      const geo = body.geoStatus === undefined || body.geoStatus === null ? null : oneOf(body.geoStatus, "geoStatus", ["not_checked", "located", "approximate", "not_found"] as const);
      const id = await tx(async (db) => (await first(db, "select ogevia_api.save_service_location($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13) as id", [
        uuid(body.organizationId, "organizationId"), uuid(p(event).clientId, "clientId"), optionalUuid(body.locationId, "locationId"),
        oneOf(body.kind, "kind", ["home", "community"] as const), text(body.name, "name", 80, { required: true }), text(body.street, "street", 120, { required: true }),
        text(body.city, "city", 80, { required: true }), text(body.state, "state", 2), text(body.zip, "zip", 10, { required: true }),
        coord(body.latitude, "latitude", 90), coord(body.longitude, "longitude", 180), geo, radius])).id);
      return { locationId: id };
    },
  },

  // 0154: whether two caregivers may be scheduled at once for one client on this service (administrator, with a reason). Each overlapping shift still uses its own authorised minutes.
  "POST /v1/services/{serviceId}/concurrent-care": {
    mutating: true,
    handle: async ({ event, tx }) => {
      const body = parseBody(event.body, event.isBase64Encoded);
      await tx((db) => db.query("select ogevia_api.set_service_concurrent_care($1,$2,$3,$4)", [uuid(body.organizationId, "organizationId"), uuid(p(event).serviceId, "serviceId"),
        booleanValue(body.allowed, "allowed"), text(body.reason, "reason", 300, { required: true })]));
      return { saved: true };
    },
  },

  "GET /v1/service-concurrent-care": {
    mutating: false,
    handle: async ({ event, tx }) => ({ services: await tx((db) => rows(db, "select * from ogevia_api.list_service_concurrent_care($1)", [orgParam(event)])) }),
  },

  // 0161: Concurrent Care approvals. One read (what the caller may see) and one command route; every rule, permission and audit row lives in the database functions.
  "GET /v1/concurrent-care": {
    mutating: false,
    handle: async ({ event, tx }) => ({ overview: (await tx(async (db) => first(db, "select ogevia_api.get_concurrent_care_overview($1) as o", [orgParam(event)]))).o }),
  },
  "GET /v1/concurrent-care/hours": {
    mutating: false,
    handle: async ({ event, tx }) => ({ rows: await tx((db) => rows(db, "select * from ogevia_api.get_concurrent_care_hours($1, $2::date)", [orgParam(event), date(event.queryStringParameters?.monthStart, "monthStart")])) }),
  },
  "POST /v1/concurrent-care/commands": {
    mutating: true,
    handle: async ({ event, tx }) => {
      const body = parseBody(event.body, event.isBase64Encoded);
      const org = uuid(body.organizationId, "organizationId");
      const billing = ["pending_review", "nonbillable", "payer_authorized"] as const;
      const evidenceTypes = ["authorization_number", "payer_letter", "portal_confirmation", "other_documented"] as const;
      const action = oneOf(body.action, "action", ["set_review_hours", "save_reason", "deactivate_reason", "create_approval", "deactivate_approval", "request_urgent", "decide_urgent", "set_billing_class"] as const);
      return tx(async (db) => {
        switch (action) {
          case "set_review_hours":
            await db.query("select ogevia_api.set_concurrent_care_review_hours($1,$2,$3)", [org, wholeNumber(body.hours, "hours", 1, 168), text(body.note, "note", 300, { required: true })]);
            return { saved: true };
          case "save_reason": {
            const id = (await first(db, "select ogevia_api.save_concurrent_care_reason($1,$2,$3,$4,$5) as id", [org, optionalUuid(body.reasonId, "reasonId"), text(body.label, "label", 80, { required: true }),
              body.requiresDetail === undefined || body.requiresDetail === null ? null : booleanValue(body.requiresDetail, "requiresDetail"), text(body.note, "note", 300, { required: true })])).id;
            return { reasonId: id };
          }
          case "deactivate_reason":
            await db.query("select ogevia_api.deactivate_concurrent_care_reason($1,$2,$3)", [org, uuid(body.reasonId, "reasonId"), text(body.note, "note", 300, { required: true })]);
            return { saved: true };
          case "create_approval": {
            const id = (await first(db, "select ogevia_api.create_concurrent_care_approval($1,$2,$3,$4,$5,$6,$7::date,$8::date,$9,$10,$11,$12,$13,$14) as id", [org, uuid(body.clientId, "clientId"), uuid(body.serviceId, "serviceId"),
              oneOf(body.kind, "kind", ["standing", "single"] as const), uuid(body.reasonId, "reasonId"), text(body.reasonDetail, "reasonDetail", 500), date(body.effectiveFrom, "effectiveFrom"), date(body.reviewBy, "reviewBy"),
              wholeNumber(body.maxOverlapMinutes, "maxOverlapMinutes", 1, 1440), oneOf(body.billingClass ?? "pending_review", "billingClass", billing), text(body.payerEvidence, "payerEvidence", 1000), text(body.note, "note", 300),
              body.payerEvidenceType === undefined || body.payerEvidenceType === null ? null : oneOf(body.payerEvidenceType, "payerEvidenceType", evidenceTypes), text(body.payerReference, "payerReference", 120)])).id;
            return { approvalId: id };
          }
          case "deactivate_approval":
            await db.query("select ogevia_api.deactivate_concurrent_care_approval($1,$2,$3)", [org, uuid(body.approvalId, "approvalId"), text(body.note, "note", 300, { required: true })]);
            return { saved: true };
          case "request_urgent": {
            const id = (await first(db, "select ogevia_api.request_urgent_concurrent_care($1,$2,$3,$4,$5,$6,$7) as id", [org, uuid(body.clientId, "clientId"), uuid(body.serviceId, "serviceId"), uuid(body.reasonId, "reasonId"),
              text(body.reasonDetail, "reasonDetail", 500), text(body.what, "what", 500, { required: true }), text(body.whyNoAdvance, "whyNoAdvance", 500, { required: true })])).id;
            return { approvalId: id };
          }
          case "decide_urgent":
            await db.query("select ogevia_api.decide_urgent_concurrent_care($1,$2,$3,$4)", [org, uuid(body.approvalId, "approvalId"), booleanValue(body.approve, "approve"), text(body.note, "note", 300, { required: true })]);
            return { saved: true };
          case "set_billing_class":
            await db.query("select ogevia_api.set_concurrent_care_billing_class($1,$2,$3,$4,$5,$6,$7)", [org, uuid(body.approvalId, "approvalId"), oneOf(body.billingClass, "billingClass", billing), text(body.payerEvidence, "payerEvidence", 1000),
              text(body.note, "note", 300, { required: true }), body.payerEvidenceType === undefined || body.payerEvidenceType === null ? null : oneOf(body.payerEvidenceType, "payerEvidenceType", evidenceTypes), text(body.payerReference, "payerReference", 120)]);
            return { saved: true };
        }
      });
    },
  },

  // 0162-0164: operational overrides and care continuity. One read and one command route for the office, one read and one command route for the caregiver. Every rule, permission, retry key and audit row lives in the
  // database functions; an override never creates an authorization, a reservation or billing eligibility.
  "GET /v1/operational-overrides": {
    mutating: false,
    handle: async ({ event, tx }) => {
      const org = orgParam(event);
      return tx(async (db) => {
        const families = (await first(db, "select ogevia_api.my_override_families($1) as f", [org])).f as string[];
        // A permission refusal inside one transaction would abort it, so each optional read runs under its own savepoint and a refusal (OGA03) means "not for this caller".
        const optional = async <T>(sql: string, many: boolean): Promise<T | null> => {
          await db.query("savepoint optional_read");
          try { const r = many ? await rows(db, sql, [org]) : await first(db, sql, [org]); await db.query("release savepoint optional_read"); return r as T; }
          catch (e) { await db.query("rollback to savepoint optional_read"); if ((e as { code?: string }).code === "OGA03") return null; throw e; }
        };
        const sched = await optional<{ j: unknown }>("select ogevia_api.list_scheduling_exceptions($1) as j", false);
        const cont = await optional<{ j: unknown }>("select ogevia_api.list_continuity_exceptions($1) as j", false);
        const policy = await first(db, "select * from ogevia_api.get_work_hour_policy($1)", [org]);
        const delegations = (await optional<unknown[]>("select * from ogevia_api.list_override_delegations($1)", true)) ?? [];
        const rules = (await optional<unknown[]>("select * from ogevia_api.list_worker_requirement_rules($1)", true)) ?? [];
        const gaps = (await optional<unknown[]>("select * from ogevia_api.list_worker_requirement_gaps($1)", true)) ?? [];
        return { families, scheduling: sched?.j ?? null, continuity: cont?.j ?? null, workHourPolicy: policy ?? null, delegations, requirementRules: rules, requirementGaps: gaps };
      });
    },
  },
  "POST /v1/operational-overrides/commands": {
    mutating: true,
    handle: async ({ event, tx }) => {
      const body = parseBody(event.body, event.isBase64Encoded);
      const org = uuid(body.organizationId, "organizationId");
      const families = ["schedule", "hours", "authorization_shortfall", "client_requirement", "concurrent_care", "worker_documentation"] as const;
      const requirements = ["background", "cpr", "tb", "qualification"] as const;
      const action = oneOf(body.action, "action", ["record_override", "revoke_override", "set_delegation", "set_work_hour_policy", "set_requirement_rule", "flag_documentation", "resolve_flag", "review_care_report"] as const);
      return tx(async (db) => {
        switch (action) {
          case "record_override": {
            const warning = body.originalWarning;
            if (typeof warning !== "object" || warning === null || Array.isArray(warning)) throw new ApiError(400, "bad_request", "originalWarning must be an object");
            const id = (await first(db, "select ogevia_api.record_operational_override($1,$2,$3,$4,$5,$6::jsonb,$7,$8::timestamptz,$9) as id", [org, oneOf(body.family, "family", families), text(body.issueKey, "issueKey", 80, { required: true }),
              oneOf(body.subjectType, "subjectType", ["shift", "client_service", "caregiver", "visit", "care_request", "series"] as const), uuid(body.subjectId, "subjectId"), JSON.stringify(warning),
              text(body.reason, "reason", 1000, { required: true }), body.effectiveUntil === undefined || body.effectiveUntil === null ? null : text(body.effectiveUntil, "effectiveUntil", 40), uuid(body.idempotencyKey, "idempotencyKey")])).id;
            return { decisionId: id };
          }
          case "revoke_override":
            await db.query("select ogevia_api.revoke_operational_override($1,$2)", [uuid(body.decisionId, "decisionId"), text(body.reason, "reason", 1000, { required: true })]);
            return { saved: true };
          case "set_delegation":
            await db.query("select ogevia_api.set_override_delegation($1,$2,$3,$4,$5)", [org, oneOf(body.family, "family", [...families, "background_check", "cpr_tb_extension"] as const), oneOf(body.role, "role", ["organization_admin", "manager", "scheduler", "coordinator"] as const), booleanValue(body.enabled, "enabled"), text(body.reason, "reason", 1000, { required: true })]);
            return { saved: true };
          case "set_work_hour_policy": {
            const v = (await first(db, "select ogevia_api.set_work_hour_policy($1,$2,$3,$4,$5) as v", [org, oneOf(body.mode, "mode", ["off", "warn", "block"] as const), wholeNumber(body.maxDailyMinutes, "maxDailyMinutes", 60, 1440), wholeNumber(body.maxWeeklyMinutes, "maxWeeklyMinutes", 60, 10080), text(body.basis, "basis", 1000, { required: true })])).v;
            return { version: v };
          }
          case "set_requirement_rule": {
            const id = (await first(db, "select ogevia_api.set_worker_requirement_rule($1,$2,$3,$4,$5,$6,$7) as id", [org, oneOf(body.requirement, "requirement", requirements), text(body.qualificationLabel, "qualificationLabel", 120), text(body.jurisdiction, "jurisdiction", 120),
              optionalUuid(body.serviceId, "serviceId"), oneOf(body.enforcement, "enforcement", ["required_by_law", "agency_policy", "not_required"] as const), text(body.basis, "basis", 1000, { required: true })])).id;
            return { ruleId: id };
          }
          case "flag_documentation": {
            const id = (await first(db, "select ogevia_api.flag_clearance_documentation_pending($1,$2,$3,$4) as id", [org, uuid(body.caregiverRecordId, "caregiverRecordId"), oneOf(body.requirement, "requirement", requirements), text(body.statement, "statement", 500, { required: true })])).id;
            return { flagId: id };
          }
          case "resolve_flag":
            await db.query("select ogevia_api.resolve_continuity_flag($1,$2,$3)", [uuid(body.flagId, "flagId"), text(body.note, "note", 1000, { required: true }), optionalUuid(body.idempotencyKey, "idempotencyKey")]);
            return { saved: true };
          case "review_care_report":
            await db.query("select ogevia_api.review_care_report($1,$2,$3,$4)", [uuid(body.reportId, "reportId"), oneOf(body.decision, "decision", ["recorded_non_billable", "needs_authorization", "not_care_delivered"] as const), text(body.note, "note", 1000, { required: true }), optionalUuid(body.idempotencyKey, "idempotencyKey")]);
            return { saved: true };
        }
      });
    },
  },

  // 0162: the caregiver's own record of care actually delivered when the normal visit cannot be used. Never billable; reviewed by the office.
  "GET /v1/care-reports": {
    mutating: false,
    handle: async ({ event, tx }) => ({ reports: await tx((db) => rows(db, "select * from ogevia_api.list_my_care_reports($1)", [orgParam(event)])) }),
  },
  "POST /v1/care-reports/commands": {
    mutating: true,
    handle: async ({ event, tx }) => {
      const body = parseBody(event.body, event.isBase64Encoded);
      const org = uuid(body.organizationId, "organizationId");
      const reasons = ["authorization_missing", "workflow_unavailable", "punch_failed", "other"] as const;
      const action = oneOf(body.action, "action", ["start", "end", "record"] as const);
      return tx(async (db) => {
        switch (action) {
          case "start": {
            const id = (await first(db, "select ogevia_api.start_care_report($1,$2,$3,$4,$5,$6) as id", [org, uuid(body.clientId, "clientId"), uuid(body.serviceId, "serviceId"), oneOf(body.reasonCode, "reasonCode", reasons), text(body.reason, "reason", 1000, { required: true }), uuid(body.idempotencyKey, "idempotencyKey")])).id;
            return { reportId: id };
          }
          case "end": {
            const t = (await first(db, "select ogevia_api.end_care_report($1,$2,$3) as t", [uuid(body.reportId, "reportId"), text(body.notes, "notes", 2000), optionalUuid(body.idempotencyKey, "idempotencyKey")])).t;
            return { endedAt: t };
          }
          case "record": {
            const id = (await first(db, "select ogevia_api.record_care_report($1,$2,$3,$4::timestamptz,$5::timestamptz,$6,$7,$8,$9) as id", [org, uuid(body.clientId, "clientId"), uuid(body.serviceId, "serviceId"), text(body.startedAt, "startedAt", 40, { required: true }), text(body.endedAt, "endedAt", 40, { required: true }),
              oneOf(body.reasonCode, "reasonCode", reasons), text(body.reason, "reason", 1000, { required: true }), text(body.notes, "notes", 2000), uuid(body.idempotencyKey, "idempotencyKey")])).id;
            return { reportId: id };
          }
        }
      });
    },
  },

  "POST /v1/services/{serviceId}/location-rule": {
    mutating: true,
    handle: async ({ event, tx }) => {
      const body = parseBody(event.body, event.isBase64Encoded);
      await tx((db) => db.query("select ogevia_api.set_service_location_rule($1,$2,$3,$4,$5)", [uuid(body.organizationId, "organizationId"), uuid(p(event).serviceId, "serviceId"),
        oneOf(body.expectedStart, "expectedStart", ["home", "community"] as const), oneOf(body.expectedEnd, "expectedEnd", ["home", "community"] as const), booleanValue(body.allowOverride, "allowOverride")]));
      return { saved: true };
    },
  },

  "POST /v1/shifts/{shiftId}/location-override": {
    mutating: true,
    handle: async ({ event, tx }) => {
      const body = parseBody(event.body, event.isBase64Encoded);
      await tx((db) => db.query("select ogevia_api.set_shift_location_override($1,$2,$3,$4,$5)", [uuid(body.organizationId, "organizationId"), uuid(p(event).shiftId, "shiftId"),
        oneOf(body.expectedStart, "expectedStart", ["home", "community"] as const), oneOf(body.expectedEnd, "expectedEnd", ["home", "community"] as const), text(body.reason, "reason", 300, { required: true })]));
      return { saved: true };
    },
  },

  "GET /v1/shifts/{shiftId}/expected-locations": {
    mutating: false,
    handle: async ({ event, tx }) => {
      const [expected] = await tx((db) => rows(db, "select * from ogevia_api.get_expected_locations($1,$2)", [orgParam(event), uuid(p(event).shiftId, "shiftId")]));
      return { expected: expected ?? null };
    },
  },

  "GET /v1/verification-settings": {
    mutating: false,
    handle: async ({ event, tx }) => ({ settings: (await tx((db) => rows(db, "select * from ogevia_api.get_verification_settings($1)", [orgParam(event)])))[0] ?? null }),
  },

  "POST /v1/verification-settings": {
    mutating: true,
    handle: async ({ event, tx }) => {
      const body = parseBody(event.body, event.isBase64Encoded);
      const n = (v: unknown, name: string) => { if (typeof v !== "number" || !Number.isInteger(v)) throw new ApiError(400, "bad_request", `${name} must be a whole number.`); return v; };
      await tx((db) => db.query("select ogevia_api.save_verification_settings($1,$2,$3,$4,$5,$6,$7,$8)", [uuid(body.organizationId, "organizationId"),
        n(body.earlyCheckoutMinutes, "earlyCheckoutMinutes"), n(body.overdueGraceMinutes, "overdueGraceMinutes"), n(body.materialTimeChangeMinutes, "materialTimeChangeMinutes"),
        n(body.signatureSessionSeconds, "signatureSessionSeconds"), n(body.accuracyLimitM, "accuracyLimitM"),
        booleanValue(body.holdBillingWhileSignaturePending, "holdBillingWhileSignaturePending"), booleanValue(body.holdBillingOnOpenExceptions, "holdBillingOnOpenExceptions")]));
      return { saved: true };
    },
  },

  "GET /v1/home-labels": {
    mutating: false,
    handle: async ({ event, tx }) => {
      const query = q(event);
      const status = query.status ? oneOf(query.status, "status", ["unassigned", "active", "disabled", "replaced"] as const) : null;
      return { labels: await tx((db) => rows(db, "select * from ogevia_api.list_home_labels($1,$2,$3,200,$4)", [orgParam(event), status, optionalUuid(query.clientId, "clientId"), optionalUuid(query.officeId, "officeId")])) };
    },
  },

  // Registers a batch of unassigned stickers. The response is the supplier list: sticker IDs only (no client, no address, no link).
  "POST /v1/home-labels": {
    mutating: true,
    handle: async ({ event, tx }) => {
      const body = parseBody(event.body, event.isBase64Encoded);
      const org = uuid(body.organizationId, "organizationId");
      const count = typeof body.count === "number" ? body.count : NaN;
      const batch = newLabelBatch(org, count);
      const batchId = await tx(async (db) => (await first(db, "select ogevia_api.register_home_labels($1,$2::jsonb) as id", [org, JSON.stringify(batch.map(({ code, hash, sealed }) => ({ code, hash, sealed })))])).id);
      return { batchId, codes: batch.map((b) => b.code) };
    },
  },

  "POST /v1/home-labels/assign": {
    mutating: true,
    handle: async ({ event, tx }) => {
      const body = parseBody(event.body, event.isBase64Encoded);
      const code = text(body.labelCode, "labelCode", 20, { required: true })!.toUpperCase();
      if (!LABEL_CODE.test(code)) throw new ApiError(400, "bad_request", "That is not a valid label ID.");
      return { labelId: await tx(async (db) => (await first(db, "select ogevia_api.assign_home_label($1,$2,$3,$4,$5) as id", [uuid(body.organizationId, "organizationId"), code,
        uuid(body.serviceLocationId, "serviceLocationId"), booleanValue(body.confirmedAddress, "confirmedAddress"), body.reassign === true])).id) };
    },
  },

  // Capture by tap or scan: the app sends the sticker's link, the server finds which sticker of THIS agency it is. Staff only.
  "POST /v1/home-labels/resolve": {
    mutating: false,
    handle: async ({ event, tx }) => {
      const body = parseBody(event.body, event.isBase64Encoded);
      const found = typeof body.link === "string" ? /[0-9a-f]{64}/.exec(body.link) : null;
      if (!found) throw new ApiError(400, "bad_request", "That is not an Ogevia label link.");
      const [label] = await tx((db) => rows(db, "select * from ogevia_api.resolve_home_label_code($1,$2)", [uuid(body.organizationId, "organizationId"), hashLabelToken(found[0])]));
      return { label };
    },
  },

  "POST /v1/home-labels/{labelId}/deactivate": {
    mutating: true,
    handle: async ({ event, tx }) => {
      const body = parseBody(event.body, event.isBase64Encoded);
      await tx((db) => db.query("select ogevia_api.deactivate_home_label($1,$2,$3)", [uuid(body.organizationId, "organizationId"), uuid(p(event).labelId, "labelId"), text(body.reason, "reason", 300, { required: true })]));
      return { deactivated: true };
    },
  },

  "POST /v1/home-labels/{labelId}/replace": {
    mutating: true,
    handle: async ({ event, tx }) => {
      const body = parseBody(event.body, event.isBase64Encoded);
      const code = text(body.newLabelCode, "newLabelCode", 20, { required: true })!.toUpperCase();
      if (!LABEL_CODE.test(code)) throw new ApiError(400, "bad_request", "That is not a valid label ID.");
      return { labelId: await tx(async (db) => (await first(db, "select ogevia_api.replace_home_label($1,$2,$3,$4) as id", [uuid(body.organizationId, "organizationId"), uuid(p(event).labelId, "labelId"), code,
        text(body.reason, "reason", 300, { required: true })])).id) };
    },
  },

  // Preview, print and "copy link for tag programming": the link is opened only for an active or unassigned label, and every view is recorded.
  "POST /v1/home-labels/{labelId}/link": {
    mutating: false,
    handle: async ({ event, tx }) => {
      const body = parseBody(event.body, event.isBase64Encoded);
      const org = uuid(body.organizationId, "organizationId");
      const sealed = await tx(async (db) => (await first(db, "select ogevia_api.get_home_label_link($1,$2) as t", [org, uuid(p(event).labelId, "labelId")])).t as string);
      return { token: openLabelToken(sealed, labelContext(org)) };
    },
  },

  "GET /v1/home-labels/{labelId}/history": {
    mutating: false,
    handle: async ({ event, tx }) => ({ history: await tx((db) => rows(db, "select * from ogevia_api.list_home_label_history($1,$2)", [orgParam(event), uuid(p(event).labelId, "labelId")])) }),
  },

  // Opening the link or scanning previews only: nothing here can create, change or end a visit.
  "POST /v1/label-punch/preview": {
    mutating: false,
    handle: async ({ event, tx }) => {
      const body = parseBody(event.body, event.isBase64Encoded);
      if (typeof body.token !== "string" || !LABEL_TOKEN.test(body.token)) return { state: "unavailable" };
      return tx(async (db) => (await first(db, "select ogevia_api.preview_home_label($1) as r", [hashLabelToken(body.token as string)])).r);
    },
  },

  // The only writer of punches from a label. `intent` is chosen by the person on the screen after the preview ("Clock in" / "Clock out"), never inferred from a repeated scan.
  // The agency comes from the label itself; the caller names no organization.
  "POST /v1/label-punch": {
    mutating: true,
    handle: async ({ event, tx }) => {
      const body = parseBody(event.body, event.isBase64Encoded);
      const key = idempotencyKey(event.headers);
      if (typeof body.token !== "string" || !LABEL_TOKEN.test(body.token)) throw new ApiError(400, "bad_request", "That label link is not valid.");
      const a = punchFields(body);
      return tx(async (db) => (await first(db, "select ogevia_api.record_punch($1,null,$2,$3,$4,$5,$6,$7,$8,$9,$10) as r", [
        hashLabelToken(body.token as string), a.intent, a.shift, a.visit, a.lat, a.lng, a.acc, key, a.confirm, a.channel ?? "nfc"])).r);
    },
  },

  // Clock in or out from the assigned visit screen (a visit that starts or ends at an approved community place). Same database function, no label.
  "POST /v1/visit-punch": {
    mutating: true,
    handle: async ({ event, tx }) => {
      const body = parseBody(event.body, event.isBase64Encoded);
      const key = idempotencyKey(event.headers);
      const a = punchFields(body);
      if (a.intent === "arrival" && !a.shift) throw new ApiError(400, "bad_request", "shiftId is required to clock in from the visit screen.");
      return tx(async (db) => (await first(db, "select ogevia_api.record_punch(null,$1,$2,$3,$4,$5,$6,$7,$8,$9,'manual') as r", [
        uuid(body.organizationId, "organizationId"), a.intent, a.shift, a.visit, a.lat, a.lng, a.acc, key, a.confirm])).r);
    },
  },

  // 0150: a manual start with NO scheduled shift, on the same verified path: a provisional visit (a reason is required), the phone location compared with the client's places, exceptions for anything
  // that is not within range. It never invents a schedule and never makes the visit billable; it stays in review exactly like the older ad hoc start.
  "POST /v1/visit-punch/unscheduled": {
    mutating: true,
    handle: async ({ event, tx }) => {
      const body = parseBody(event.body, event.isBase64Encoded);
      const key = idempotencyKey(event.headers);
      const a = punchFields(body);
      // 0179: an EOR Flexible caregiver gives no reason; everyone else still must. The database holds the same rule.
      const reason = text(body.unscheduledReason, "unscheduledReason", 500);
      return tx(async (db) => !reason && !(await scheduleFree(db, uuid(body.organizationId, "organizationId"))) ? (() => { throw new ApiError(400, "bad_request", "unscheduledReason is required"); })() : (await first(db, "select ogevia_api.record_unscheduled_manual_start($1,$2,$3,$4,$5,$6,$7,$8) as r", [
        uuid(body.organizationId, "organizationId"), uuid(body.clientId, "clientId"), uuid(body.serviceId, "serviceId"), reason, a.lat, a.lng, a.acc, key])).r);
    },
  },

  "POST /v1/visits/{visitId}/signature-session": {
    mutating: true,
    handle: async ({ event, tx }) => {
      const [session] = await tx((db) => rows(db, "select * from ogevia_api.open_signature_session($1)", [uuid(p(event).visitId, "visitId")]));
      return { session };
    },
  },

  // Sign now. The phone sends STROKES, never an image: an upload, a paste or a file is refused. The server checks the session, draws the PNG itself, stores it privately,
  // then consumes the session, registers the evidence and confirms the visit in ONE transaction.
  "POST /v1/visits/{visitId}/sign": {
    mutating: true,
    handle: async ({ event, tx, evidence }) => {
      const visit = uuid(p(event).visitId, "visitId");
      const body = parseBody(event.body, event.isBase64Encoded);
      const key = idempotencyKey(event.headers);
      const org = uuid(body.organizationId, "organizationId");
      const sessionId = uuid(body.sessionId, "sessionId");
      for (const forbidden of ["signaturePng", "image", "dataUrl", "file", "png"]) {
        if (body[forbidden] !== undefined) throw new ApiError(422, "validation_failed", "A signature image cannot be accepted. Sign on the screen.");
      }
      const signerRole = oneOf(body.signerRole, "signerRole", SIGNER_ROLES);
      const signerName = text(body.signerName, "signerName", 200, { required: true })!;
      const relationship = text(body.signerRelationship, "signerRelationship", 100);
      if (signerRole !== "client" && !relationship) throw new ApiError(400, "bad_request", "signerRelationship is required when someone signs for the client.");
      if (body.attested !== true) throw new ApiError(422, "validation_failed", "The confirmation statement must be accepted.");
      const strokes = validateStrokes(body.strokes);

      const replay = () => tx((db) => rows(db, "select * from ogevia_api.get_confirmation_replay($1, $2)", [visit, key]));
      const [prior] = await replay();
      if (prior) return { result: await tx((db) => withOutcome(db, visit, prior)) };

      // The session is checked first (and a refusal is recorded); nothing is drawn or stored for a session that is not valid.
      const bad = await tx(async (db) => (await first(db, "select ogevia_api.check_signature_session($1,$2) as r", [sessionId, visit])).r as string | null);
      if (bad) throw new ApiError(409, "conflict", "This signing screen is no longer valid. Open it again to sign.");

      const png = validateSignaturePng(renderSignaturePng(strokes).toString("base64"));
      const objectKey = signatureObjectKey(org, visit);
      let versionId: string | null;
      try { ({ versionId } = await evidence.put(objectKey, png.bytes, png.sha256)); }
      catch { throw new ApiError(503, "evidence_unavailable", "The signature could not be saved. Please try again."); }

      try {
        const [result] = await tx(async (db) => {
          await db.query("select ogevia_api.consume_signature_session($1,$2)", [sessionId, visit]);
          const r = await db.query("select ogevia_api.register_visit_evidence($1, $2, $3, 'image/png', $4, $5, $6) as id", [visit, objectKey, versionId, png.bytes.length, png.sha256Hex, key]);
          const [confirmed] = await rows(db, "select * from ogevia_api.confirm_service_visit($1, $2, 'draw', $3, $4, $5, null, $6, $7)", [
            visit, signerRole, (r.rows[0] as { id: string }).id, signerName, relationship, key, ATTESTATION_VERSION]);
          return [await withOutcome(db, visit, confirmed)];
        });
        return { result };
      } catch (error) {
        if ((error as { code?: string }).code === "OGI09" || (error as { code?: string }).code === "OGC09") {
          const [committed] = await replay();
          if (committed) return { result: await tx((db) => withOutcome(db, visit, committed)) };
          throw new ApiError(409, "conflict", "This signing screen is no longer valid. Open it again to sign.");
        }
        throw error;
      }
    },
  },

  "POST /v1/visits/{visitId}/sign-later": {
    mutating: true,
    handle: async ({ event, tx }) => {
      const body = parseBody(event.body, event.isBase64Encoded);
      const reason = oneOf(body.reasonCode, "reasonCode", ["signing_later", "client_unavailable", "declined"] as const);
      const key = event.headers?.["idempotency-key"] || event.headers?.["Idempotency-Key"] ? idempotencyKey(event.headers) : null;
      return { followupId: await tx(async (db) => (await first(db, "select ogevia_api.defer_visit_signature($1,$2,$3) as id", [uuid(p(event).visitId, "visitId"), reason, key])).id) };
    },
  },

  "POST /v1/visits/{visitId}/signature-followup/owner": {
    mutating: true,
    handle: async ({ event, tx }) => {
      const body = parseBody(event.body, event.isBase64Encoded);
      await tx((db) => db.query("select ogevia_api.set_signature_followup_owner($1,$2,$3,$4)", [uuid(body.organizationId, "organizationId"), uuid(p(event).visitId, "visitId"), optionalUuid(body.ownerUserId, "ownerUserId"), body.assignToMe === true]));
      return { saved: true };
    },
  },

  // Records that a link was created, copied, emailed or revoked. It never carries the link, the code or the recipient's address.
  "POST /v1/visits/{visitId}/signature-followup/delivery": {
    mutating: true,
    handle: async ({ event, tx }) => {
      const body = parseBody(event.body, event.isBase64Encoded);
      await tx((db) => db.query("select ogevia_api.log_signature_delivery($1,$2,$3,$4,$5,$6)", [uuid(body.organizationId, "organizationId"), uuid(p(event).visitId, "visitId"),
        oneOf(body.action, "action", ["request_created", "link_copied", "email_queued", "delivery_failed", "link_revoked"] as const), optionalUuid(body.requestId, "requestId"),
        oneOf(body.channel, "channel", ["copied", "email", "paper"] as const), text(body.status, "status", 40, { required: true })]));
      return { logged: true };
    },
  },

  "GET /v1/visit-exceptions": {
    mutating: false,
    handle: async ({ event, tx }) => {
      const query = q(event);
      return { exceptions: await tx((db) => rows(db, "select * from ogevia_api.list_visit_exceptions($1,$2,$3,$4,$5,$6,$7,$8,$9)", [orgParam(event),
        query.status ? oneOf(query.status, "status", ["open", "in_review", "resolved", "dismissed"] as const) : null,
        query.kind ? oneOf(query.kind, "kind", ["missing_punch", "failed_punch", "overdue_clock_out", "location_issue", "overlap", "disputed_signature", "correction_request", "over_limit"] as const) : null,
        optionalDate(query.from, "from"), optionalDate(query.to, "to"), optionalUuid(query.caregiverUserId, "caregiverUserId"), optionalUuid(query.clientId, "clientId"), optionalUuid(query.serviceId, "serviceId"), optionalUuid(query.officeId, "officeId")])) };
    },
  },

  "POST /v1/visit-exceptions/{exceptionId}/resolve": {
    mutating: true,
    handle: async ({ event, tx }) => {
      const body = parseBody(event.body, event.isBase64Encoded);
      await tx((db) => db.query("select ogevia_api.resolve_visit_exception($1,$2,$3,$4)", [uuid(body.organizationId, "organizationId"), uuid(p(event).exceptionId, "exceptionId"),
        oneOf(body.action, "action", ["reviewing", "resolved", "dismissed", "not_applicable"] as const), text(body.note, "note", 500, { required: true })]));
      return { saved: true };
    },
  },

  // 0165: close many eligible exceptions at once (one reason, at most 200). Ineligible or already closed ones are skipped and counted, never changed.
  // 0167: permanent data management. One pattern: a reason, an impact shown by the screen first, an audit entry, the existing cancel / void functions, archive instead of delete, restore.
  "POST /v1/shift-actions/bulk-cancel": {
    mutating: true,
    handle: async ({ event, tx }) => {
      const body = parseBody(event.body, event.isBase64Encoded);
      const ids = shiftIdList(body.shiftIds);
      const [result] = await tx((db) => rows(db, "select * from ogevia_api.bulk_cancel_shifts($1,$2::uuid[],$3,$4)", [uuid(body.organizationId, "organizationId"), ids, text(body.reason, "reason", 500, { required: true }), body.archive === undefined ? false : booleanValue(body.archive, "archive")]));
      return { result };
    },
  },
  "POST /v1/shift-actions/archive": {
    mutating: true,
    handle: async ({ event, tx }) => {
      const body = parseBody(event.body, event.isBase64Encoded);
      const [result] = await tx((db) => rows(db, "select * from ogevia_api.archive_shifts($1,$2::uuid[],$3)", [uuid(body.organizationId, "organizationId"), shiftIdList(body.shiftIds), text(body.reason, "reason", 500, { required: true })]));
      return { result };
    },
  },
  "POST /v1/shift-actions/restore": {
    mutating: true,
    handle: async ({ event, tx }) => {
      const body = parseBody(event.body, event.isBase64Encoded);
      const [result] = await tx((db) => rows(db, "select * from ogevia_api.restore_shifts($1,$2::uuid[],$3)", [uuid(body.organizationId, "organizationId"), shiftIdList(body.shiftIds), text(body.reason, "reason", 500, { required: true })]));
      return { result };
    },
  },
  "POST /v1/authorizations/{authorizationId}/void": {
    mutating: true,
    handle: async ({ event, tx }) => {
      const body = parseBody(event.body, event.isBase64Encoded);
      await tx((db) => db.query("select ogevia_api.void_client_authorization($1,$2,$3)", [uuid(body.organizationId, "organizationId"), uuid(p(event).authorizationId, "authorizationId"), text(body.reason, "reason", 500, { required: true })]));
      return { ok: true };
    },
  },
  "POST /v1/authorizations/{authorizationId}/restore": {
    mutating: true,
    handle: async ({ event, tx }) => {
      const body = parseBody(event.body, event.isBase64Encoded);
      await tx((db) => db.query("select ogevia_api.restore_client_authorization($1,$2,$3)", [uuid(body.organizationId, "organizationId"), uuid(p(event).authorizationId, "authorizationId"), text(body.reason, "reason", 500, { required: true })]));
      return { ok: true };
    },
  },
  "GET /v1/clients/{clientId}/closure-impact": {
    mutating: false,
    handle: async ({ event, tx }) => {
      const [r] = await tx((db) => rows(db, "select ogevia_api.client_closure_impact($1,$2) as impact", [orgParam(event), uuid(p(event).clientId, "clientId")]));
      return { impact: (r as { impact: unknown }).impact };
    },
  },
  "POST /v1/clients/{clientId}/close-service": {
    mutating: true,
    handle: async ({ event, tx }) => {
      const body = parseBody(event.body, event.isBase64Encoded);
      const status = oneOf(body.status, "status", ["inactive", "discharged"] as const);
      const [result] = await tx((db) => rows(db, "select * from ogevia_api.close_client_service($1,$2,$3::ogevia.client_status,$4,$5)", [uuid(body.organizationId, "organizationId"), uuid(p(event).clientId, "clientId"), status, text(body.reason, "reason", 500, { required: true }), body.endFutureWork === undefined ? true : booleanValue(body.endFutureWork, "endFutureWork")]));
      return { result };
    },
  },
  "GET /v1/records-history": {
    mutating: false,
    handle: async ({ event, tx }) => {
      const query = q(event);
      const [r] = await tx((db) => rows(db, "select ogevia_api.list_records_history($1,$2,$3,$4,$5,$6) as h", [orgParam(event), oneOf(query.kind, "kind", ["shifts", "authorizations", "clients", "caregivers", "exceptions"] as const), date(query.from, "from"), date(query.to, "to"), optionalUuid(query.clientId, "clientId"), optionalUuid(query.caregiverRecordId, "caregiverRecordId")]));
      return (r as { h: unknown }).h;
    },
  },
  "POST /v1/visit-exceptions/bulk-resolve": {
    mutating: true,
    handle: async ({ event, tx }) => {
      const body = parseBody(event.body, event.isBase64Encoded);
      const ids = Array.isArray(body.exceptionIds) ? body.exceptionIds.map((x) => uuid(x, "exceptionIds")) : [];
      if (ids.length === 0 || ids.length > 200) throw new ApiError(400, "bad_request", "Choose between 1 and 200 exceptions.");
      const [result] = await tx((db) => rows(db, "select * from ogevia_api.bulk_resolve_visit_exceptions($1,$2::uuid[],$3,$4)", [uuid(body.organizationId, "organizationId"), ids,
        oneOf(body.action, "action", ["resolved", "dismissed", "not_applicable"] as const), text(body.note, "note", 500, { required: true })]));
      return { result };
    },
  },

  "GET /v1/visit-exceptions/{exceptionId}/history": {
    mutating: false,
    handle: async ({ event, tx }) => ({ history: await tx((db) => rows(db, "select * from ogevia_api.list_visit_exception_history($1,$2)", [orgParam(event), uuid(p(event).exceptionId, "exceptionId")])) }),
  },

  "POST /v1/visits/{visitId}/punch-corrections": {
    mutating: true,
    handle: async ({ event, tx }) => {
      const body = parseBody(event.body, event.isBase64Encoded);
      const timeIn = body.requestedTimeIn === undefined || body.requestedTimeIn === null ? null : timestamp(body.requestedTimeIn, "requestedTimeIn");
      return { requestId: await tx(async (db) => (await first(db, "select ogevia_api.request_punch_correction($1,$2,$3,$4,$5) as id", [uuid(p(event).visitId, "visitId"),
        oneOf(body.reasonCode, "reasonCode", ["poor_connectivity", "dead_phone", "lost_tag", "delayed_login", "other"] as const), text(body.reasonNote, "reasonNote", 1000, { required: true }), timeIn,
        timestamp(body.requestedTimeOut, "requestedTimeOut")])).id) };
    },
  },

  "POST /v1/punch-corrections/{requestId}/decide": {
    mutating: true,
    handle: async ({ event, tx }) => {
      const body = parseBody(event.body, event.isBase64Encoded);
      const key = event.headers?.["idempotency-key"] || event.headers?.["Idempotency-Key"] ? idempotencyKey(event.headers) : null;
      return { visitId: await tx(async (db) => (await first(db, "select ogevia_api.decide_punch_correction($1,$2,$3,$4,$5,$6) as id", [uuid(body.organizationId, "organizationId"),
        uuid(p(event).requestId, "requestId"), booleanValue(body.approve, "approve"), text(body.note, "note", 500, { required: true }),
        body.locationDecision === undefined ? "not_applicable" : oneOf(body.locationDecision, "locationDecision", ["accepted", "not_applicable", "rejected"] as const), key])).id) };
    },
  },

  // Reports. JSON for the screen; format=csv for the file (needs reports.export and is audited by report key and row count only). Rows never hold a signature image,
  // precise GPS or a signing link, so neither the screen nor the file can show them.
  "GET /v1/verification-reports/{report}": {
    mutating: false,
    handle: async ({ event, tx }) => {
      const report = oneOf(p(event).report, "report", Object.keys(VERIFICATION_REPORTS) as Array<keyof typeof VERIFICATION_REPORTS>);
      const query = q(event);
      const org = orgParam(event);
      const common = [optionalDate(query.from, "from"), optionalDate(query.to, "to"), optionalUuid(query.caregiverUserId, "caregiverUserId"), optionalUuid(query.clientId, "clientId"), optionalUuid(query.serviceId, "serviceId"), optionalUuid(query.officeId, "officeId")];
      const def = VERIFICATION_REPORTS[report];
      const status = query.status ? oneOf(query.status, "status", ["open", "in_review", "resolved", "dismissed", "draft", "awaiting_signature", "signed", "administrator_review", "unassigned", "active", "disabled", "replaced"] as const) : null;
      // Client names (and the duplicate-name flag) are added where this caller may see them; the code stays on the row. Home stickers never carry names.
      const data = await tx(async (db) => {
        const list = await rows(db, def.sql, def.params(org, common, status, query));
        return report === "label_inventory" || list.length === 0 ? list : withClientNames(list, await nameDirectory(db, org));
      });
      if (query.format !== "csv") return { rows: data };
      await tx((db) => db.query("select ogevia_api.authorize_verification_export($1,$2,$3)", [org, report, data.length]));
      return { rowCount: data.length, filename: `${report.replace(/_/g, "-")}.csv`, csv: rowsToCsv(data, def.columns) };
    },
  },

  // 0125 (pending, behind the authorizationWorklist release switch): the Authorization Worklist. Read only; client codes, never names.
  "GET /v1/authorization-worklist": {
    mutating: false,
    handle: async ({ event, tx }) => {
      const query = q(event);
      const whole = (v: string | undefined, name: string, def: number) => { if (v === undefined || v === "") return def; const n = Number(v); if (!Number.isInteger(n)) throw new ApiError(400, "bad_request", `${name} must be a whole number.`); return n; };
      const month = optionalDate(query.month, "month");
      const status = query.status ? oneOf(query.status, "status", ["missing", "expired", "expiring", "exhausted", "nearly_exhausted", "ok", "attention"] as const) : null;
      const program = query.program ? text(query.program, "program", 120) : null;
      const data = await tx(async (db) => {
        const list = await rows(db, "select * from ogevia_api.list_authorization_worklist($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)", [orgParam(event), month, optionalUuid(query.clientId, "clientId"), optionalUuid(query.officeId, "officeId"),
        program, status, whole(query.expiringDays, "expiringDays", 30), whole(query.nearlyPercent, "nearlyPercent", 85), optionalDate(query.from, "from"), optionalDate(query.to, "to")]);
        return list.length === 0 ? list : withClientNames(list, await nameDirectory(db, orgParam(event)));
      });
      return { rows: data };
    },
  },

  // 0126 (pending, behind the serviceAddresses release switch): service address history. Staff only. One current home address per client; alternate and historical addresses are kept;
  // a wrong address that never had a sticker can be deleted. Every state change needs a reason (except making an address current) and is recorded.
  "GET /v1/clients/{clientId}/service-addresses": {
    mutating: false,
    handle: async ({ event, tx }) => ({
      addresses: await tx((db) => rows(db, "select * from ogevia_api.list_client_service_addresses($1,$2)", [orgParam(event), uuid(p(event).clientId, "clientId")])),
    }),
  },

  "GET /v1/clients/{clientId}/service-addresses/history": {
    mutating: false,
    handle: async ({ event, tx }) => ({
      history: await tx((db) => rows(db, "select * from ogevia_api.list_service_location_history($1,$2)", [orgParam(event), uuid(p(event).clientId, "clientId")])),
    }),
  },

  "POST /v1/service-locations/{serviceLocationId}/state": {
    mutating: true,
    handle: async ({ event, tx }) => {
      const body = parseBody(event.body, event.isBase64Encoded);
      const state = oneOf(body.state, "state", ["active", "alternate", "historical"] as const);
      const reason = text(body.reason, "reason", 300, { required: state !== "active" });
      await tx((db) => db.query("select ogevia_api.set_service_location_state($1,$2,$3,$4)", [uuid(body.organizationId, "organizationId"), uuid(p(event).serviceLocationId, "serviceLocationId"), state, reason ?? null]));
      return { state };
    },
  },

  "POST /v1/service-locations/{serviceLocationId}/delete": {
    mutating: true,
    handle: async ({ event, tx }) => {
      const body = parseBody(event.body, event.isBase64Encoded);
      await tx((db) => db.query("select ogevia_api.delete_service_location($1,$2,$3)", [uuid(body.organizationId, "organizationId"), uuid(p(event).serviceLocationId, "serviceLocationId"), text(body.reason, "reason", 300, { required: true })]));
      return { deleted: true };
    },
  },

  // 0127 (pending, behind the caregiverSignIn release switch): Admin corrections to a caregiver's contact and sign-in, from the Care Team profile. The database decides first (caregivers.manage,
  // own agency only) and writes the audit entry (never an email address); the sign-in service is called only after it agrees. Passwords are never read, set or returned.
  "GET /v1/caregivers/{caregiverRecordId}/signin-summary": {
    mutating: false,
    handle: async ({ event, tx }) => {
      const record = uuid(p(event).caregiverRecordId, "caregiverRecordId");
      const org = orgParam(event);
      const [summary] = await tx((db) => rows(db, "select * from ogevia_api.get_caregiver_signin_summary($1, $2)", [org, record]));
      // 0134: whether the contact address bounced (never the address itself). Absent when the migration is not applied, so the summary still loads.
      let emailStatus: unknown = null;
      try { emailStatus = (await tx((db) => first(db, "select ogevia_api.get_caregiver_email_status($1, $2) as r", [org, record]))).r; } catch { emailStatus = null; }
      return { summary, emailStatus };
    },
  },

  "POST /v1/caregivers/{caregiverRecordId}/contact/clear": {
    mutating: true,
    handle: async ({ event, tx }) => {
      const record = uuid(p(event).caregiverRecordId, "caregiverRecordId");
      const org = uuid(parseBody(event.body, event.isBase64Encoded).organizationId, "organizationId");
      const result = await tx(async (db) => (await first(db, "select ogevia_api.clear_caregiver_contact_email($1, $2) as r", [org, record])).r);
      return { result };
    },
  },

  // Pending invitation, new address: the old invitation is withdrawn in the database first (it stops working here at once), the new sign-in is created for the SAME caregiver record, then the old
  // unused sign-in is deleted from the sign-in service. A failure of that last step leaves the old sign-in unusable (no access) and is reported, never hidden.
  "POST /v1/caregivers/{caregiverRecordId}/invitation/change": {
    mutating: true,
    handle: async ({ event, tx, identity }) => {
      const record = uuid(p(event).caregiverRecordId, "caregiverRecordId");
      const body = parseBody(event.body, event.isBase64Encoded);
      const org = uuid(body.organizationId, "organizationId");
      const email = text(body.email, "email", 254, { required: true })!;
      const [plan] = await tx((db) => rows(db, "select * from ogevia_api.begin_invitation_change($1, $2, $3)", [org, record, email])) as { oldSub: string | null; newEmail: string; withdrawOld: boolean }[];
      const signIn = await identity.invite(plan!.newEmail, await invitationLook(tx, org, record), bodyLanguage(event));
      const [invitation] = await tx((db) => rows(db, "select * from ogevia_api.complete_invitation_change($1, $2, $3, $4, $5)", [org, record, plan!.newEmail, signIn.sub, signIn.existingAccount]));
      let oldWithdrawn = true;
      if (plan!.withdrawOld && plan!.oldSub) { try { await identity.withdraw(plan!.oldSub); } catch { oldWithdrawn = false; } }
      return { invitation, oldInvitationWithdrawn: oldWithdrawn };
    },
  },

  "POST /v1/caregivers/{caregiverRecordId}/invitation/cancel": {
    mutating: true,
    handle: async ({ event, tx, identity }) => {
      const record = uuid(p(event).caregiverRecordId, "caregiverRecordId");
      const org = uuid(parseBody(event.body, event.isBase64Encoded).organizationId, "organizationId");
      const [plan] = await tx((db) => rows(db, "select * from ogevia_api.begin_invitation_cancel($1, $2)", [org, record])) as { oldSub: string | null; withdrawOld: boolean }[];
      await tx((db) => db.query("select ogevia_api.complete_invitation_cancel($1, $2)", [org, record]));
      let withdrawn = true;
      if (plan!.withdrawOld && plan!.oldSub) { try { await identity.withdraw(plan!.oldSub); } catch { withdrawn = false; } }
      return { cancelled: true, invitationWithdrawn: withdrawn };
    },
  },

  // Active sign-in, new email: a one-time link goes ONLY to the new address; nothing changes until its holder confirms. The link is never returned to the Admin.
  "POST /v1/caregivers/{caregiverRecordId}/signin-email/request": {
    status: 201,
    mutating: true,
    handle: async ({ event, tx, email: mailer }) => {
      const record = uuid(p(event).caregiverRecordId, "caregiverRecordId");
      const body = parseBody(event.body, event.isBase64Encoded);
      const org = uuid(body.organizationId, "organizationId");
      const to = text(body.email, "email", 254, { required: true })!;
      if (!mailer) throw new ApiError(503, "email_unavailable", "Email is not set up for this agency yet, so the new address cannot be verified. Nothing was changed.");
      if ((await tx((db) => first(db, "select ogevia_api.email_is_suppressed($1) as s", [to]))).s === true) throw new ApiError(409, "email_suppressed", "Email to this address bounced or was reported earlier, so it cannot be used to verify. Nothing was changed. Check the address or use another one.");
      const token = newOpaqueToken();
      const [made] = await tx((db) => rows(db, "select * from ogevia_api.request_signin_email_change($1, $2, $3, $4)", [org, record, to, hashOpaqueToken(token)])) as { newEmail: string; expiresAt: string }[];
      const [branding] = await tx((db) => rows(db, "select * from ogevia_api.get_organization_branding($1)", [org]));
      const composed = composeSigninEmail({ agencyName: String((branding as { displayName?: string } | undefined)?.displayName ?? "Your care agency"), url: `${mailer.appOrigin}/verify-signin-email#${token}`, expiresAt: new Date(made!.expiresAt) });
      let result: Awaited<ReturnType<SendEmail>>;
      for (let attempt = 0; ; attempt++) {
        try { result = await mailer.send({ to: made!.newEmail, subject: composed.subject, text: composed.text, html: composed.html, deliveryId: randomUUID() }); }
        catch { result = { ok: false, error: "send_failed", transient: true }; }
        if (result.ok || !result.transient || attempt >= 1) break;
      }
      if (!result.ok) {
        await tx((db) => db.query("select ogevia_api.cancel_signin_email_change($1, $2)", [org, record]));
        throw new ApiError(502, "email_failed", "The verification email could not be sent to that address. Nothing was changed. Check the address and try again.");
      }
      return { verification: { sent: true, expiresAt: made!.expiresAt } };
    },
  },

  "POST /v1/caregivers/{caregiverRecordId}/signin-email/cancel": {
    mutating: true,
    handle: async ({ event, tx }) => {
      const record = uuid(p(event).caregiverRecordId, "caregiverRecordId");
      const org = uuid(parseBody(event.body, event.isBase64Encoded).organizationId, "organizationId");
      return { result: await tx(async (db) => (await first(db, "select ogevia_api.cancel_signin_email_change($1, $2) as r", [org, record])).r) };
    },
  },

  // Remove app access: ONE transaction. The database change and the sign-in switch-off succeed together or not at all: if the sign-in service does not confirm, the transaction rolls back (nothing is
  // removed, the caregiver keeps access) and the retry starts clean. Switching the sign-in off twice is harmless, so a failure AFTER the service confirmed (the commit itself) also retries cleanly.
  "POST /v1/caregivers/{caregiverRecordId}/app-access/remove": {
    mutating: true,
    handle: async ({ event, tx, identity }) => {
      const record = uuid(p(event).caregiverRecordId, "caregiverRecordId");
      const body = parseBody(event.body, event.isBase64Encoded);
      const org = uuid(body.organizationId, "organizationId");
      const reason = text(body.reason, "reason", 500, { required: true })!;
      const switchOff = await tx(async (db) => {
        const [result] = await rows(db, "select * from ogevia_api.remove_caregiver_app_access($1, $2, $3)", [org, record, reason]);
        const off = result?.disableSignIn === true && typeof result.cognitoSub === "string";
        if (off) {
          try { await identity.setEnabled(result!.cognitoSub as string, false); }
          catch { throw new ApiError(502, "identity_unavailable", "The sign-in service did not confirm the change, so nothing was changed. Choose Remove app access again."); }
        }
        return off;
      });
      return { appAccess: { removed: true, signInSwitchedOff: switchOff } };
    },
  },

  // The caregiver's side of the verification link. Signed in with the CURRENT login (JWT): the link only counts for the person it was issued for. Peek changes nothing; confirm switches the
  // login on the same identity (same `sub`). The new email is shown only to the signed-in person it was sent for.
  "GET /v1/me/signin-email/{token}": {
    mutating: false,
    handle: async ({ event, tx }) => {
      const tokenHash = hashOpaqueToken(opaqueToken(p(event).token));
      const [found] = await tx((db) => rows(db, "select * from ogevia_api.peek_signin_email_change($1)", [tokenHash])) as { valid: boolean; agencyName: string | null; newEmail: string | null }[];
      return found?.valid ? { valid: true, agencyName: found.agencyName, newEmail: found.newEmail } : { valid: false };
    },
  },

  "POST /v1/me/signin-email/{token}/confirm": {
    mutating: true,
    handle: async ({ event, tx, identity }) => {
      const tokenHash = hashOpaqueToken(opaqueToken(p(event).token));
      const [plan] = await tx((db) => rows(db, "select * from ogevia_api.begin_signin_email_change($1)", [tokenHash])) as { cognitoSub: string; newEmail: string }[];
      await identity.changeEmail(plan!.cognitoSub, plan!.newEmail);
      await tx((db) => db.query("select ogevia_api.complete_signin_email_change($1)", [tokenHash]));
      return { changed: true };
    },
  },

  // 0128 (pending, behind the coverageReadiness release switch): Coverage Readiness. What stops an open shift from alerting anyone, in plain words, with what to fix. Schedulers and managers read it
  // (shifts.manage); only the agency owner changes the daily report settings. The report holds counts, field names and client codes: no name, address or contact.
  "GET /v1/coverage-readiness": {
    mutating: false,
    handle: async ({ event, tx }) => {
      const org = orgParam(event);
      const issues = await tx((db) => rows(db, "select * from ogevia_api.list_coverage_readiness($1)", [org]));
      const [settings] = await tx((db) => rows(db, "select * from ogevia_api.get_coverage_readiness_settings($1)", [org]));
      const blocking = issues.filter((i) => i.severity === "blocking"), shifts = new Set(issues.filter((i) => i.shiftId).map((i) => i.shiftId));
      // C3.6: the client's name beside the code, where the caller may see names (the directory is permission-checked; no permission, no name).
      const named = issues.length === 0 ? issues : await tx(async (db) => withClientNames(issues, await nameDirectory(db, org)));
      return { issues: named, settings, summary: { blocking: blocking.length, warning: issues.length - blocking.length, shifts: shifts.size } };
    },
  },

  // "Check now": the same scan the 5-minute run does, so the office can fix something and see it clear without waiting.
  "POST /v1/coverage-readiness/scan": {
    mutating: true,
    handle: async ({ event, tx }) => {
      const org = uuid(parseBody(event.body, event.isBase64Encoded).organizationId, "organizationId");
      return { scan: await tx(async (db) => (await first(db, "select ogevia_api.scan_coverage_readiness($1) as r", [org])).r) };
    },
  },

  "POST /v1/coverage-readiness/settings": {
    mutating: true,
    handle: async ({ event, tx }) => {
      const body = parseBody(event.body, event.isBase64Encoded);
      const org = uuid(body.organizationId, "organizationId");
      const enabled = booleanValue(body.digestEnabled, "digestEnabled");
      const hour = body.digestHour;
      if (typeof hour !== "number" || !Number.isInteger(hour) || hour < 0 || hour > 23) throw new ApiError(400, "bad_request", "digestHour must be a whole number from 0 to 23.");
      return { settings: await tx(async (db) => (await first(db, "select ogevia_api.set_coverage_readiness_settings($1, $2, $3) as r", [org, enabled, hour])).r) };
    },
  },

  "GET /v1/coverage-readiness/reports": {
    mutating: false,
    handle: async ({ event, tx }) => {
      const org = orgParam(event);
      return { reports: await tx((db) => rows(db, "select * from ogevia_api.list_coverage_reports($1, 30)", [org])) };
    },
  },

  // Signing-link email (behind the signatureEmail release switch). Staff type the address of the person on file; the server makes the 0036 secure link, emails ONLY the link (the
  // 6-digit code is never in the email: it comes back to the staff member to give by phone), and records the delivery without the address, link or code. An open earlier link is revoked first (one open link
  // per visit). If the email cannot be sent the link and code come back to the staff member so it can be copied instead; nothing is lost.
  "POST /v1/visits/{visitId}/signature-link-email": {
    status: 201,
    mutating: true,
    handle: async ({ event, tx, email }) => {
      const visit = uuid(p(event).visitId, "visitId");
      const body = parseBody(event.body, event.isBase64Encoded);
      const key = idempotencyKey(event.headers);
      const org = uuid(body.organizationId, "organizationId");
      const recipientName = text(body.recipientName, "recipientName", 200, { required: true });
      const recipientRole = oneOf(body.recipientRole, "recipientRole", ["client", "parent", "guardian", "authorized_representative"] as const);
      const identityCheck = text(body.identityCheck, "identityCheck", 500, { required: true });
      const to = typeof body.recipientEmail === "string" ? body.recipientEmail.trim() : "";
      if (to.length > 254 || !/^[a-z0-9.!#$%&'*+/=?^_`{|}~-]+@[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$/i.test(to)) throw new ApiError(400, "bad_request", "Enter a valid email address.");
      const days = body.expiresInDays === undefined ? 7 : body.expiresInDays;
      if (typeof days !== "number" || !Number.isInteger(days) || days < 1 || days > 30) throw new ApiError(400, "bad_request", "expiresInDays must be a whole number from 1 to 30.");
      // Checked before anything is created, so an unavailable sender leaves no orphan link.
      if (!email) throw new ApiError(503, "email_unavailable", "Email is not set up for this agency yet. Make a link and copy it instead.");
      // 0134: an address that bounced permanently or complained is never mailed again. Checked before a link is made, so nothing is left over; staff copy the link instead.
      if ((await tx((db) => first(db, "select ogevia_api.email_is_suppressed($1) as s", [to]))).s === true) throw new ApiError(409, "email_suppressed", "Email to this address bounced or was reported earlier, so it is not used. Make a link and copy it instead, or check the address.");

      // One open link per visit: revoke the earlier one (its reason is recorded; the history keeps it).
      const existing = await tx((db) => rows(db, "select * from ogevia_api.list_visit_confirmation_requests($1)", [visit]));
      for (const r of existing.filter((x) => x.state === "open")) {
        await tx((db) => db.query("select ogevia_api.revoke_visit_confirmation_request($1,$2,$3)", [r.requestId, "Replaced by a new emailed link", stableUuid(`${key}:revoke:${String(r.requestId)}`)]));
        await tx((db) => db.query("select ogevia_api.log_signature_delivery($1,$2,'link_revoked',$3,'email','replaced')", [org, visit, r.requestId]));
      }
      const token = newOpaqueToken();
      const code = String(randomInt(0, 1_000_000)).padStart(6, "0");
      const tokenHash = hashOpaqueToken(token);
      const [made] = await tx((db) => rows(db, "select * from ogevia_api.create_visit_confirmation_request($1,'link',$2,$3,$4,$5,$6,$7,$8)", [visit, recipientName, recipientRole, identityCheck, tokenHash, confirmationCodeHash(tokenHash, code), days, key]));
      const request = made as { requestId: string; expiresAt: string; isNew: boolean };
      // A retry of the same request: the link cannot be shown or emailed again. Make a new one.
      if (!request.isNew) throw new ApiError(409, "conflict", "This link was already made. Make a new link to email it.");
      await tx((db) => db.query("select ogevia_api.log_signature_delivery($1,$2,'request_created',$3,'email','created')", [org, visit, request.requestId]));

      const [branding] = await tx((db) => rows(db, "select * from ogevia_api.get_organization_branding($1)", [org]));
      const composed = composeSignatureEmail({ agencyName: String((branding as { displayName?: string } | undefined)?.displayName ?? "Your care agency"), url: `${email.appOrigin}/confirm-visit#${token}`, expiresAt: new Date(request.expiresAt) });
      let result: Awaited<ReturnType<SendEmail>>;
      for (let attempt = 0; ; attempt++) {
        try { result = await email.send({ to, subject: composed.subject, text: composed.text, html: composed.html, deliveryId: request.requestId }); }
        catch { result = { ok: false, error: "send_failed", transient: true }; }
        if (result.ok || !result.transient || attempt >= 1) break;
      }
      await tx((db) => db.query("select ogevia_api.log_signature_delivery($1,$2,$3,$4,'email',$5)", [org, visit, result.ok ? "email_queued" : "delivery_failed", request.requestId, result.ok ? "accepted" : result.error.slice(0, 40)]));
      return result.ok
        ? { requestId: request.requestId, expiresAt: request.expiresAt, emailSent: true, code }   // the code is for the staff member to give by phone; the link is only in the email
        : { requestId: request.requestId, expiresAt: request.expiresAt, emailSent: false, error: result.error, token, code };
    },
  },

};

export const ROUTE_KEYS = Object.keys(ROUTES).sort();
