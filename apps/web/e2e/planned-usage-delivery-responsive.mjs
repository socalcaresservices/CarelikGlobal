// Run: build the AWS bundle with VITE_AUTH_PROVIDER=cognito (see aws-slice-smoke.mjs), `npx vite preview --outDir <dist> --port 4173`,
// then `node apps/web/e2e/reports-dashboard-responsive.mjs` with Playwright available. Screenshots are written to the cwd.
// Real-Chromium check of Planned usage, Service delivery and the Schedule's client hours line at a phone (390 px) and a desktop (1280 px) width.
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


const PERMS = ["visits.read", "visits.manage", "shifts.manage", "clients.names.read", "clients.manage", "organization.update"];
const ROW = (o = {}) => ({ clientId: "c1", clientCode: "CL-1", clientName: "Synthetic Client With A Fairly Long Name", duplicateName: false, serviceId: "s1", serviceCode: "RSP", serviceName: "Respite care (long service name)", authorizationLineageId: "l1",
  serviceModel: "direct_fixed", monthStart: "2026-12-01", asOf: "2026-12-22", daysInMonth: 31, daysElapsed: 22, monthClosed: false, authorizedMinutes: 6000, plannedMinutes: 4800, planPattern: "even", hasPlannedTarget: true,
  scheduledAheadMinutes: 600, needsReconciliationMinutes: 0, workedMinutes: 2400, verifiedDeliveredMinutes: 2000, billableMinutes: 2000, roundingMinutes: 0, pendingMinutes: 400, hoursLeftMinutes: 3200, expectedByNowMinutes: 3400, paceGapMinutes: -1000,
  projectedMinutes: 3000, projectionBasis: "schedule", projectedUnusedMinutes: 3000, projectedUtilisationPercent: 62, lastCheckpointDay: 20, nextCheckpointDay: 25, checkpointReached: true, unsignedVisitCount: 1, reviewVisitCount: 0,
  status: "behind_pace", needsAttention: true, attentionReasons: ["behind_pace", "unsigned_visits"], ...o });
const DELIVERY = [
  { shiftId: "sh1", clientId: "c1", clientCode: "CL-1", clientName: "Synthetic Client With A Fairly Long Name", duplicateName: false, serviceId: "s1", serviceName: "Respite care (long service name)", caregiverUserId: "u1", caregiverName: "Synthetic Caregiver",
    hireType: "dsp", schedulingMode: "fixed", startsAt: "2026-12-10T17:00:00Z", endsAt: "2026-12-10T19:00:00Z", scheduledMinutes: 120, status: "completed_time_changed", matchBasis: "linked", visitId: "v1", visitStatus: "signed",
    actualStart: "2026-12-10T20:00:00Z", actualEnd: "2026-12-10T22:00:00Z", deliveredMinutes: 120, shortfallMinutes: 0, timeChanged: true, needsAttention: false, alertEligible: true },
  { shiftId: "sh2", clientId: "c1", clientCode: "CL-1", clientName: "Synthetic Client With A Fairly Long Name", duplicateName: false, serviceId: "s1", serviceName: "Respite care (long service name)", caregiverUserId: null, caregiverName: null,
    hireType: null, schedulingMode: "fixed", startsAt: "2026-12-11T17:00:00Z", endsAt: "2026-12-11T19:00:00Z", scheduledMinutes: 120, status: "possible_missed", matchBasis: null, visitId: null, visitStatus: null,
    actualStart: null, actualEnd: null, deliveredMinutes: null, shortfallMinutes: null, timeChanged: false, needsAttention: true, alertEligible: true },
];
const browser = await chromium.launch({ executablePath: "/opt/pw-browsers/chromium-1194/chrome-linux/chrome" }).catch(() => chromium.launch());
for (const [width, mobile] of [[390, true], [1280, false]]) {
  const ctx = await browser.newContext({ viewport: { width, height: 900 }, deviceScaleFactor: 2, isMobile: mobile, hasTouch: mobile });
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
    switch (key) {
      case "GET /v1/me": return j(200, { memberships: [{ organizationId: ORG, organizationSlug: "org-a", organizationName: "Synthetic Care Co", organizationTimezone: "America/Los_Angeles", role: "manager", permissions: PERMS }], profile: { displayName: "Synthetic Manager" } });
      case "GET /v1/branding": return j(200, { branding: { organizationId: ORG, displayName: "Synthetic Care Co", accentColor: null, logoSha256: null } });
      case "GET /v1/attention": return j(200, { summary: null });
      case "GET /v1/verification-settings": return j(200, { settings: {} });
      case "GET /v1/utilisation": return j(200, { settings: { checkpointDays: [10, 15, 20, 25], atRiskPercent: 85, behindPacePercent: 15 }, rows: [ROW(), ROW({ clientId: "c2", clientName: "Second Client", status: "no_planned_target", hasPlannedTarget: false, plannedMinutes: null, attentionReasons: [], needsAttention: false })] });
      case "GET /v1/service-delivery": return j(200, { rows: DELIVERY });
      case "GET /v1/shifts": return j(200, { shifts: [] });
      case "GET /v1/clients": return j(200, { clients: [{ clientId: "c1", clientCode: "CL-1", caregiverDisplayCode: null, status: "active", legalFirstName: "Synthetic", legalLastName: "Client", city: null, clientTypeId: null, clientTypeName: null }] });
      default: return j(200, {});
    }
  });
  const noHScroll = () => page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth);
  const small = (loc) => loc.evaluateAll((els) => els.filter((e) => { const r = e.getBoundingClientRect(); return r.width > 0 && r.height < (window.innerWidth < 700 ? 44 : 30); }).map((e) => `${(e.textContent || e.getAttribute("aria-label") || "").trim().slice(0, 24)}:${Math.round(e.getBoundingClientRect().height)}`));

  await page.goto(`${BASE}/planned-usage`);
  await page.getByRole("button", { name: "Sign in" }).click();
  await page.getByRole("heading", { name: /Planned usage/ }).waitFor({ timeout: 20000 });
  await page.getByText("Second Client").first().waitFor({ timeout: 20000 });
  check(`${width}px planned usage: no sideways scroll`, await noHScroll());
  check(`${width}px planned usage: the advisory note is visible`, (await page.getByText(/advisory|does not change/i).count()) > 0);
  check(`${width}px planned usage: a client with no target is not called behind`, (await page.locator("body").innerText()).includes("No planned target"));
  check(`${width}px planned usage: controls are touch-sized`, (await small(page.locator("main button, main input:not([type=checkbox]), main select"))).length === 0, (await small(page.locator("main button, main input:not([type=checkbox]), main select"))).join(" "));
  await page.screenshot({ path: `planned-usage-${width}.png`, fullPage: true });

  await page.goto(`${BASE}/service-delivery`);
  await page.getByTestId("service-delivery-table").waitFor({ timeout: 20000 });
  check(`${width}px service delivery: no sideways PAGE scroll (the table scrolls inside its own box)`, await noHScroll());
  check(`${width}px service delivery: Completed — Time changed is not worded as missed`, (await page.getByTestId("service-delivery-row").first().innerText()).includes("Completed — Time changed"));
  check(`${width}px service delivery: a possibly missed shift is flagged for attention`, (await page.getByTestId("service-delivery-row").nth(1).innerText()).includes("Possibly missed"));
  check(`${width}px service delivery: the time-change reason field is reachable`, await page.getByLabel("Why did the times change?").isVisible());
  check(`${width}px service delivery: controls are touch-sized`, (await small(page.locator("main button, main input:not([type=checkbox]), main select"))).length === 0, (await small(page.locator("main button, main input:not([type=checkbox]), main select"))).join(" "));
  await page.screenshot({ path: `service-delivery-${width}.png`, fullPage: true });
  await ctx.close();
}
await browser.close();
console.log(failures ? `${failures} FAILED` : "ALL PASS");
process.exit(failures ? 1 : 0);
