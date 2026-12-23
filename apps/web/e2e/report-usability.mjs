// Run: build the AWS bundle with VITE_AUTH_PROVIDER=cognito (see aws-slice-smoke.mjs), `npx vite preview --outDir <dist> --port 4173`,
// then `node apps/web/e2e/reports-dashboard-responsive.mjs` with Playwright available. Screenshots are written to the cwd.
// Real-Chromium check of the report screens (Visit verification register / exceptions / unsigned, Visits to review) at 390, 1280 and 1600 px, with realistic synthetic data.
// PHASE=before|after chooses the server shape (before: rows carry clientCode only); OUT=<dir prefix> for screenshots.
// Cognito and the API are faked with Playwright routes (synthetic tokens and data); the app code is the real production bundle.
import { chromium } from "playwright";
const BASE = "http://localhost:4173";
const COGNITO = "https://ogevia-test.auth.us-west-2.amazoncognito.com";
const API = "https://api.example.test";
const ISS = "https://cognito-idp.us-west-2.amazonaws.com/us-west-2_TESTPOOL1";
const CLIENT = "testclient0000000000000000";
const SUB = "11111111-2222-4333-8444-555555555555";
const ORG = "aaaaaaaa-0000-4000-8000-000000000001";
const b64 = (o) => Buffer.from(JSON.stringify(o)).toString("base64url");
const jwt = (c) => `${b64({ alg: "RS256", kid: "k" })}.${b64(c)}.c2ln`;
const now = () => Math.floor(Date.now() / 1000);
let failures = 0;
const check = (name, ok, detail = "") => { if (!ok) failures += 1; console.log(`${ok ? "PASS" : "FAIL"} ${name} ${detail}`); };



const PHASE = process.env.PHASE ?? "after";
const OUT = process.env.OUT ?? ".";
const PERMS = ["visits.read", "visits.manage", "clients.names.read", "clients.manage", "reports.export", "organization.update", "shifts.manage"];
const CLIENTS = [["c1", "CL-0412", "Maria", "Hernandez"], ["c2", "CL-0377", "James", "O'Connell"], ["c3", "CL-0501", "Priya", "Raghunathan-Whitfield"], ["c4", "CL-0388", "Maria", "Hernandez"]];
const CG = ["Dana Okafor", "Luis Marquez", "Tran Thi Mai"];
const nm = (code) => { const c = CLIENTS.find((x) => x[1] === code); return c ? `${c[2]} ${c[3]}` : undefined; };
const withName = (r) => (PHASE === "after" && nm(r.clientCode) ? { ...r, clientName: nm(r.clientCode), duplicateName: r.clientCode === "CL-0412" || r.clientCode === "CL-0388" } : r);
const T = (d, h, m) => new Date(Date.UTC(2026, 11, d, h + 8, m)).toISOString();   // Pacific = UTC-8 in December
const REGISTER = [
  { visitId: "v1", visitNumber: "V-20261221-0007", serviceDate: "2026-12-21", caregiverName: CG[0], clientCode: "CL-0412", serviceName: "Respite care", scheduledStart: T(21, 9, 0), scheduledEnd: T(21, 11, 0), actualTimeIn: T(21, 9, 4), actualTimeOut: T(21, 11, 2), punchInMethod: "nfc", punchOutMethod: "nfc", expectedStart: "home", expectedEnd: "home", locationIn: "within_range", locationOut: "within_range", signatureStatus: "signed", signatureMethod: "drawn", signedAt: T(21, 11, 5), visitStatus: "signed" },
  { visitId: "v2", visitNumber: "V-20261221-0008", serviceDate: "2026-12-21", caregiverName: CG[1], clientCode: "CL-0377", serviceName: "Personal care", scheduledStart: T(21, 12, 30), scheduledEnd: T(21, 15, 30), actualTimeIn: T(21, 12, 41), actualTimeOut: T(21, 15, 29), punchInMethod: "qr", punchOutMethod: "manual", expectedStart: "home", expectedEnd: "community", locationIn: "within_range", locationOut: "outside_range", signatureStatus: "awaiting_signature", signatureMethod: null, signedAt: null, visitStatus: "ended" },
  { visitId: "v3", visitNumber: "V-20261220-0003", serviceDate: "2026-12-20", caregiverName: CG[2], clientCode: "CL-0501", serviceName: "Community integration (long service name)", scheduledStart: T(20, 13, 0), scheduledEnd: T(20, 17, 0), actualTimeIn: T(20, 13, 0), actualTimeOut: null, punchInMethod: "nfc", punchOutMethod: null, expectedStart: "home", expectedEnd: "home", locationIn: "low_accuracy", locationOut: null, signatureStatus: "administrator_review", signatureMethod: null, signedAt: null, visitStatus: "open" },
  { visitId: "v4", visitNumber: "V-20261220-0004", serviceDate: "2026-12-20", caregiverName: CG[0], clientCode: "CL-0388", serviceName: "Respite care", scheduledStart: T(20, 8, 0), scheduledEnd: T(20, 10, 0), actualTimeIn: T(20, 8, 2), actualTimeOut: T(20, 10, 0), punchInMethod: "nfc", punchOutMethod: "nfc", expectedStart: "home", expectedEnd: "home", locationIn: "within_range", locationOut: "within_range", signatureStatus: "signed", signatureMethod: "verbal", signedAt: T(20, 10, 3), visitStatus: "signed" },
].map(withName);
const EXCEPTIONS = [
  { exceptionId: "e1", kind: "overdue_clock_out", status: "open", openedAt: T(21, 17, 5), ageHours: 5, visitId: "v3", shiftId: "s3", caregiverName: CG[2], clientCode: "CL-0501", serviceName: "Community integration (long service name)", scheduledStart: T(20, 13, 0), scheduledEnd: T(20, 17, 0), actualTimeIn: T(20, 13, 0), actualTimeOut: null },
  { exceptionId: "e2", kind: "location_issue", status: "open", openedAt: T(21, 15, 40), ageHours: 6, visitId: "v2", shiftId: "s2", caregiverName: CG[1], clientCode: "CL-0377", serviceName: "Personal care", scheduledStart: T(21, 12, 30), scheduledEnd: T(21, 15, 30), actualTimeIn: T(21, 12, 41), actualTimeOut: T(21, 15, 29) },
].map(withName);
const UNSIGNED = [
  { visitId: "v2", visitNumber: "V-20261221-0008", serviceDate: "2026-12-21", caregiverName: CG[1], clientCode: "CL-0377", serviceName: "Personal care", checkoutAt: T(21, 15, 29), pendingSince: T(21, 15, 29), pendingHours: 7, state: "pending", reason: "signing_later", directRequired: false, lastRequestAt: null, lastDelivery: null, ownerName: null, resolvedAt: null },
].map(withName);
const FAMILY = [
  { visitId: "v2", visitNumber: "V-20261221-0008", serviceDate: "2026-12-21", clientCode: "CL-0377", caregiverName: CG[1], serviceName: "Personal care", timeIn: T(21, 12, 41), timeOut: T(21, 15, 29), workedMinutes: 168, status: "needs_signature", signerName: "Ruth O'Connell", signerRelationship: "parent", lastReminderAt: T(21, 18, 0), lastReminderStage: "first", nextReminderAt: T(22, 15, 29), signedAt: null, needsOfficeFollowup: false },
  { visitId: "v1", visitNumber: "V-20261221-0007", serviceDate: "2026-12-21", clientCode: "CL-0412", caregiverName: CG[0], serviceName: "Respite care", timeIn: T(21, 9, 4), timeOut: T(21, 11, 2), workedMinutes: 118, status: "signed", signerName: "Elena Hernandez", signerRelationship: "parent", lastReminderAt: null, lastReminderStage: null, nextReminderAt: null, signedAt: T(21, 11, 5), needsOfficeFollowup: false },
].map(withName);
const MISSING = [
  { shiftId: "sh1", clientId: "c1", clientCode: "CL-0412", serviceName: "Respite care", caregiverName: CG[0], startsAt: T(19, 9, 0), endsAt: T(19, 11, 0), canRecord: true },
  { shiftId: "sh2", clientId: "c3", clientCode: "CL-0501", serviceName: "Community integration (long service name)", caregiverName: CG[2], startsAt: T(18, 13, 0), endsAt: T(18, 17, 0), canRecord: true },
  { shiftId: "sh3", clientId: "c4", clientCode: "CL-0388", serviceName: "Respite care", caregiverName: CG[1], startsAt: T(18, 8, 0), endsAt: T(18, 10, 30), canRecord: true },
].map(withName);
const DIRECTORY = PHASE === "after" ? CLIENTS.map(([clientId, clientCode, f, l]) => ({ clientId, clientCode, caregiverDisplayCode: null, status: "active", legalFirstName: f, legalLastName: l, duplicateName: f === "Maria", city: null, clientTypeId: null, clientTypeName: null, currentAuthorizationCount: 1 })) : [];
const browser = await chromium.launch({ executablePath: "/opt/pw-browsers/chromium-1194/chrome-linux/chrome" }).catch(() => chromium.launch());
for (const [width, mobile] of [[390, true], [1280, false], [1600, false]]) {
  const ctx = await browser.newContext({ viewport: { width, height: 900 }, deviceScaleFactor: 1, isMobile: mobile, hasTouch: mobile });
  const page = await ctx.newPage();
  let authorizeUrl = null;
  await page.route(`${COGNITO}/**`, async (route) => {
    const url = new URL(route.request().url());
    if (url.pathname === "/oauth2/authorize") {
      authorizeUrl = url; const cb = new URL(url.searchParams.get("redirect_uri"));
      cb.searchParams.set("code", "synthetic-code"); cb.searchParams.set("state", url.searchParams.get("state"));
      return route.fulfill({ status: 302, headers: { location: cb.toString() } });
    }
    if (url.pathname === "/oauth2/token") {
      const nonce = authorizeUrl.searchParams.get("nonce");
      return route.fulfill({ status: 200, headers: { "content-type": "application/json", "access-control-allow-origin": BASE }, body: JSON.stringify({
        access_token: jwt({ sub: SUB, iss: ISS, client_id: CLIENT, token_use: "access", scope: "openid email", exp: now() + 3600 }),
        id_token: jwt({ sub: SUB, iss: ISS, aud: CLIENT, token_use: "id", email: "manager@example.test", email_verified: true, nonce, exp: now() + 3600 }),
        refresh_token: "synthetic-refresh", expires_in: 3600, token_type: "Bearer" }) });
    }
    return route.fulfill({ status: 404, body: "" });
  });
  await page.route(`${API}/**`, async (route) => {
    const req = route.request();
    const cors = { "access-control-allow-origin": BASE, "access-control-allow-headers": "authorization,content-type,idempotency-key", "access-control-allow-methods": "GET,POST,OPTIONS" };
    if (req.method() === "OPTIONS") return route.fulfill({ status: 204, headers: cors });
    const url = new URL(req.url()); const key = `${req.method()} ${url.pathname}`;
    const j = (s, b) => route.fulfill({ status: s, headers: { ...cors, "content-type": "application/json" }, body: JSON.stringify(b) });
    if (key.startsWith("GET /v1/verification-reports/")) {
      const rep = key.split("/").pop();
      return j(200, { rows: rep === "time_signature_register" ? REGISTER : rep === "visit_exceptions" ? EXCEPTIONS : rep === "unsigned_checkouts" ? UNSIGNED : [] });
    }
    switch (key) {
      case "GET /v1/me": return j(200, { memberships: [{ organizationId: ORG, organizationSlug: "org-a", organizationName: "Synthetic Care Co", organizationTimezone: "America/Los_Angeles", role: "manager", permissions: PERMS }], pendingInvitations: [], profile: { displayName: "Synthetic Manager" } });
      case "GET /v1/branding": return j(200, { branding: { organizationId: ORG, displayName: "Synthetic Care Co", accentColor: null, logoSha256: null } });
      case "GET /v1/attention": return j(200, { summary: null });
      case "GET /v1/verification-settings": return j(200, { settings: {} });
      case "GET /v1/family-signing/unsigned": return j(200, { visits: FAMILY });
      case "GET /v1/family-signing/settings": return j(200, { settings: { firstReminderHours: 24, secondReminderHours: 48, emailEnabled: true } });
      case "GET /v1/reports/missing-visits": return j(200, url.searchParams.get("reasonLabels") ? { reasonLabels: [] } : { missingVisits: MISSING });
      case "GET /v1/clients": return j(200, { clients: DIRECTORY });
      case "GET /v1/visits": return j(200, { visits: [] });
      case "GET /v1/offices": return j(200, { offices: [] });
      default: return j(200, {});
    }
  });
  const noHScroll = () => page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth);
  const snap = async (name) => page.screenshot({ path: `${OUT}-${name}-${width}.png`, fullPage: true });
  const body = () => page.locator("main").innerText();

  await page.goto(`${BASE}/verification?report=time_signature_register`);
  await page.getByRole("button", { name: "Sign in" }).click();
  await page.getByRole("heading", { name: "Visit verification" }).waitFor({ timeout: 20000 });
  await page.getByText(CG[0]).first().waitFor({ timeout: 20000 });
  let t = await body();
  check(`${width} register: client names shown`, t.includes("Maria Hernandez") && t.includes("James O'Connell"));
  check(`${width} register: no raw ISO timestamp`, !/\d{4}-\d{2}-\d{2}T\d{2}:/.test(t));
  check(`${width} register: readable date and time`, /Dec 21, 2026/.test(t) && /11:00 AM/.test(t));
  check(`${width} register: no sideways page scroll`, await noHScroll());
  if (width >= 1280) {
    const hdr = await page.locator("main table thead th").allInnerTexts();
    check(`${width} register: essential columns only`, ["Client", "Caregiver", "Service date", "Scheduled", "Actual in", "Actual out", "Signature"].every((h) => hdr.some((x) => x.startsWith(h))) && hdr.length <= 9, hdr.join("|"));
    const [w, mainW] = await page.locator("main table").first().evaluate((el) => [el.getBoundingClientRect().width, el.closest("main").getBoundingClientRect().width - 48]);
    check(`${width} register: table fills the content area`, w >= mainW - 4, `table ${Math.round(w)} px of ${Math.round(mainW)} px available`);
    if (width === 1600) check(`1600 register: content is not capped at the old 1240 px column`, w > 1240, `${Math.round(w)} px`);
    const wrapped = await page.locator("main table td").evaluateAll((els) => els.filter((e) => /\w{3} \d{1,2}, \d{4}|\d{1,2}:\d{2} [AP]M/.test(e.innerText)).filter((e) => {
      const r = document.createRange(); r.selectNodeContents(e); return new Set([...r.getClientRects()].map((x) => Math.round(x.top))).size > 1; }).length);
    check(`${width} register: dates and times stay on one line`, wrapped === 0, `${wrapped} wrapped`);
  }
  await snap("register");
  await page.getByRole("button", { name: "Details" }).first().click();
  const det = await page.getByTestId("row-details").first().innerText();
  check(`${width} register: Details holds punch methods, location evidence and the signature method`, /Punch in/.test(det) && /Location in/.test(det) && /Signature method/.test(det) && /V-20261221-0007/.test(det));
  await snap("register-details");

  await page.goto(`${BASE}/verification?report=visit_exceptions`);
  await page.getByText(CG[2]).first().waitFor({ timeout: 20000 });
  t = await body();
  check(`${width} exceptions: client name primary`, t.includes("Priya Raghunathan-Whitfield"));
  check(`${width} exceptions: no raw ISO`, !/\d{4}-\d{2}-\d{2}T\d{2}:/.test(t));
  check(`${width} exceptions: no sideways page scroll`, await noHScroll());
  await snap("exceptions");

  await page.goto(`${BASE}/verification?report=unsigned_checkouts`);
  await page.getByRole("heading", { name: /family signer|Signed|Recently signed/ }).first().waitFor({ timeout: 20000 });
  t = await body();
  check(`${width} unsigned: client names`, t.includes("James O'Connell"));
  const waiting = await page.locator('section[aria-label="Family signature reminders"]').innerText().catch(() => "");
  const waitPart = waiting.split(/Recently signed/)[0];
  check(`${width} unsigned: a signed visit is not listed under Waiting`, !/Signed \(portal\)/.test(waitPart) && !waitPart.includes("Elena Hernandez"));
  check(`${width} unsigned: no sideways page scroll`, await noHScroll());
  await snap("unsigned");

  await page.goto(`${BASE}/service-verification/reports?view=exceptions`);
  await page.getByRole("heading", { name: "Visits to review" }).waitFor({ timeout: 20000 });
  await page.getByText(/Respite care/).first().waitFor({ timeout: 20000 });
  t = await body();
  check(`${width} visits to review: client names, not codes, lead each row`, t.includes("Maria Hernandez") && t.includes("Priya Raghunathan-Whitfield"));
  check(`${width} visits to review: no raw ISO`, !/\d{4}-\d{2}-\d{2}T\d{2}:/.test(t));
  check(`${width} visits to review: no sideways page scroll`, await noHScroll());
  await snap("visits-to-review");
  await ctx.close();
}
await browser.close();
console.log(failures ? `${failures} FAILED` : "ALL PASS");
process.exit(failures ? 1 : 0);
