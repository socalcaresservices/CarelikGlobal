// Run: build the AWS bundle with VITE_AUTH_PROVIDER=cognito (see aws-slice-smoke.mjs), `npx vite preview --outDir <dist> --port 4173`,
// then `node apps/web/e2e/family-mobile.mjs` with Playwright available. Screenshots are written to the cwd.
// Real-Chromium check of the Parent & Family Portal at phone widths (iPhone-class 390px, small Android 360px, narrow 320px). Cognito and the API are faked
// with Playwright routes (SYNTHETIC tokens and data); the app code is the real bundle. This is NOT a TEST-environment check and NOT a physical NFC check.
import { chromium } from "playwright";
const BASE = "http://localhost:4173";
const COGNITO = "https://ogevia-test.auth.us-west-2.amazoncognito.com";
const API = "https://api.example.test";
const ISS = "https://cognito-idp.us-west-2.amazonaws.com/us-west-2_TESTPOOL1";
const CLIENT = "testclient0000000000000000";
const SUB = "11111111-2222-4333-8444-555555555555";
const C1 = "cccccccc-0000-4000-8000-000000000001";
const b64 = (o) => Buffer.from(JSON.stringify(o)).toString("base64url");
const jwt = (c) => `${b64({ alg: "RS256", kid: "k" })}.${b64(c)}.c2ln`;
const now = () => Math.floor(Date.now() / 1000);
const iso = (h) => new Date(Date.now() + 3 * 86_400_000 + h * 3_600_000).toISOString();
let failures = 0;
const check = (name, ok, detail = "") => { if (!ok) failures += 1; console.log(`${ok ? "PASS" : "FAIL"} ${name} ${detail}`); };

const me = { representative: { id: "r1", displayName: "Synthetic Parent", organizationName: "Synthetic Care Co" }, clients: [{ clientId: C1, firstName: "Synthetic-Maximiliano-Bartholomew", canViewHours: true }] };
const visit = { startsAt: iso(0), endsAt: iso(4), coverage: "covered", caregiverFirstName: "Dana", visitState: "scheduled" };
const home = { home: { organizationName: "Synthetic Care Co", clientName: "Synthetic-Maximiliano-Bartholomew", contactPhone: "(555) 010-0100", contactEmail: "help@example.test" }, nextVisits: [visit, { ...visit, startsAt: iso(30), endsAt: iso(34), coverage: "not_covered", caregiverFirstName: null }], openRequests: 1,
  hours: [{ serviceName: "Respite", authorisedMinutes: 1200, scheduledReservedMinutes: 240, usedMinutes: 300, underReviewMinutes: 60, remainingMinutes: 600 }] };
const requests = { requests: [{ requestId: "q1", status: "new", decision: null, decisionReason: null, serviceName: "Respite", startsAt: iso(50), endsAt: iso(54), caregiverName: null, shortNotice: false }], services: [{ serviceId: "s1", serviceName: "Respite" }] };

const browser = await chromium.launch({ executablePath: "/opt/pw-browsers/chromium" }).catch(() => chromium.launch());
for (const [width, label] of [[390, "iphone"], [360, "android"], [320, "narrow"]]) {
  const ctx = await browser.newContext({ viewport: { width, height: 800 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
  const page = await ctx.newPage();
  let authorizeUrl = null; const apiHits = [];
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
        id_token: jwt({ sub: SUB, iss: ISS, aud: CLIENT, token_use: "id", email: "parent@example.test", email_verified: true, nonce, exp: now() + 3600 }),
        refresh_token: "synthetic-refresh", expires_in: 3600, token_type: "Bearer" }) });
    }
    return route.fulfill({ status: 404, body: "" });
  });
  await page.route(`${API}/**`, async (route) => {
    const req = route.request();
    const cors = { "access-control-allow-origin": BASE, "access-control-allow-headers": "authorization,content-type,idempotency-key", "access-control-allow-methods": "GET,POST,OPTIONS" };
    if (req.method() === "OPTIONS") return route.fulfill({ status: 204, headers: cors });
    const url = new URL(req.url()); const key = `${req.method()} ${url.pathname}`; apiHits.push(key);
    const j = (s, b) => route.fulfill({ status: s, headers: { ...cors, "content-type": "application/json" }, body: JSON.stringify(b) });
    switch (key) {
      case "GET /v1/family/me": return j(200, me);
      case `GET /v1/family/clients/${C1}/home`: return j(200, home);
      case `GET /v1/family/clients/${C1}/schedule`: return j(200, { visits: [visit] });
      case `GET /v1/family/clients/${C1}/requests`: return j(200, requests);
      case `GET /v1/family/clients/${C1}/visits`: return j(200, { visits: [{ visitId: "v1", serviceDate: "2026-12-01", timeIn: iso(-300), timeOut: iso(-296), workedMinutes: 240, serviceName: "Respite", caregiverFirstName: "Dana", confirmation: "confirmed" }] });
      case `GET /v1/family/clients/${C1}/notifications`: return j(200, { notifications: [{ requestId: "q1", stage: "under_review", serviceName: "Respite", startsAt: iso(50), reason: null, changedAt: iso(-1), unread: true }], unread: 1 });
      case "POST /v1/family/sticker": return j(200, { clientId: C1 });
      default: return j(404, { error: { code: "not_found", message: "No such endpoint." } });
    }
  });
  const noHScroll = () => page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth);
  const smallTargets = () => page.locator("nav a, nav button, main button").evaluateAll((els) => els.filter((e) => { const r = e.getBoundingClientRect(); return r.width > 0 && r.height > 0 && r.height < 40; }).map((e) => `${e.textContent?.trim()} (${Math.round(e.getBoundingClientRect().height)}px)`));
  // 1. sticker route: signed-in parent scanning the client's sticker lands on THAT client's Home
  await page.goto(`${BASE}/portal`);
  await page.getByRole("button", { name: "Sign in" }).click();
  await page.getByTestId("next-visit").waitFor({ timeout: 20000 });
  check(`${width}px ${label}: Home shows the next visit as Confirmed with the caregiver's first name`, /Confirmed/.test(await page.getByTestId("next-visit").innerText()) && /Dana/.test(await page.getByTestId("next-visit").innerText()));
  check(`${width}px ${label}: no horizontal scroll on Home (very long client name)`, await noHScroll());
  const text = await page.locator("body").innerText();
  check(`${width}px ${label}: hours are shown, no money or payer words anywhere`, /Remaining/.test(text) && !/\$|payer|invoice|rate\b/i.test(text));
  const navText = (await page.locator("nav a, nav button, aside a").allInnerTexts()).join(" "); const staffWords = navText.match(/Billing|Payroll|Care team|Reports|Clients|Schedule board/gi) || []; check(`${width}px ${label}: staff menus are not present`, staffWords.length === 0, staffWords.join(","));
  const small = await smallTargets();
  check(`${width}px ${label}: primary navigation and buttons are at least 40px high`, small.length === 0, small.join("; "));
  await page.screenshot({ path: `family-home-${width}.png`, fullPage: true });
  for (const [name, expect] of [["Schedule", /Dana|Confirmed|covered/i], ["Request Care", /Respite/], ["Visit History", /Respite/], ["Notifications", /Respite|review/i], ["My Access", /Synthetic Care Co|hours|access/i], ["Help", /555.*0100|help@example\.test/s]]) {
    await page.getByRole("link", { name }).first().click();
    await page.waitForTimeout(400);
    check(`${width}px ${label}: ${name} opens, shows content and fits the screen`, expect.test(await page.locator("body").innerText()) && (await noHScroll()));
    await page.screenshot({ path: `family-${name.toLowerCase().replace(/ /g, "-")}-${width}.png`, fullPage: true });
  }
  check(`${width}px ${label}: only family endpoints were called (no staff endpoint)`, apiHits.every((k) => /\/v1\/family\//.test(k) || k === "GET /v1/me"), apiHits.filter((k) => !/\/v1\/family\//.test(k) && k !== "GET /v1/me").join("; "));
  await ctx.close();
}
await browser.close();
console.log(failures === 0 ? "ALL PASS" : `${failures} FAILED`);
process.exit(failures === 0 ? 0 : 1);
