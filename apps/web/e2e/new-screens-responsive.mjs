// Run: build the AWS bundle with VITE_AUTH_PROVIDER=cognito (see aws-slice-smoke.mjs), `npx vite preview --outDir <dist> --port 4173`,
// then `node apps/web/e2e/reports-dashboard-responsive.mjs` with Playwright available. Screenshots are written to the cwd.
// Real-Chromium check of Accounts, header search, Chart settings and Agency branding at a phone (390 px) and a desktop (1280 px) width.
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


const PERMS = ["accounts.manage", "staff.read", "visits.read", "shifts.manage", "clients.names.read", "caregivers.manage", "organization.update", "matching.read"];
const ACCOUNTS = [
  { userId: "u1", displayName: "Synthetic Admin", role: "organization_owner", accountStatus: "active", caregiverRecordId: null, caregiverCode: null, isSelf: true },
  { userId: "u2", displayName: "Synthetic Caregiver With A Fairly Long Name", role: "caregiver", accountStatus: "active", caregiverRecordId: "r1", caregiverCode: "CG-1", isSelf: false, workStatus: "active", readinessMet: 5, readinessTotal: 5, hasContact: true },
  { userId: "u3", displayName: "Synthetic Invitee", role: "caregiver", accountStatus: "invitation_pending", caregiverRecordId: "r2", caregiverCode: "CG-2", isSelf: false, workStatus: "not_ready", readinessMet: 2, readinessTotal: 5, hasContact: true },
  { userId: "u4", displayName: "Synthetic Former", role: "caregiver", accountStatus: "disabled", caregiverRecordId: "r3", caregiverCode: "CG-3", isSelf: false },
  { userId: null, displayName: "Synthetic Newcomer", role: "caregiver", accountStatus: "setup_required", caregiverRecordId: "r4", caregiverCode: "CG-4", isSelf: false, workStatus: "not_ready", readinessMet: 0, readinessTotal: 5, hasContact: false },
];
const CLIENTS = [{ clientId: "c1", clientCode: "CL-1", caregiverDisplayCode: null, status: "active", legalFirstName: "Ann", legalLastName: "Alder", city: null, clientTypeId: null, clientTypeName: null, currentAuthorizationCount: 1 }];
const CAREGIVERS = [{ caregiverRecordId: "r1", caregiverCode: "CG-1", firstName: "Annie", lastName: "Gray", preferredName: null, status: "active", hasSignIn: true, signInStatus: null, activeAssignments: 0, openVisits: 0 }];
const STAFF = [{ staffKey: "s1", profileId: "p1", caregiverRecordId: null, userId: "u9", displayName: "Anna Office", staffTypeName: "Scheduler", contactEmail: null, status: "active", systemRole: "scheduler", accessStatus: "active", isSelf: false }];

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
      case "GET /v1/me": return j(200, { memberships: [{ organizationId: ORG, organizationSlug: "org-a", organizationName: "Synthetic Care Co", organizationTimezone: "America/Los_Angeles", role: "organization_owner", permissions: PERMS }], profile: { displayName: "Synthetic Admin" } });
      case "GET /v1/branding": return j(200, { branding: { organizationId: ORG, displayName: "Synthetic Care Co", accentColor: null, logoSha256: null } });
      case "GET /v1/attention": return j(200, { summary: null });
      case "GET /v1/accounts": return j(200, { accounts: ACCOUNTS });
      case "GET /v1/clients": return j(200, { clients: CLIENTS });
      case "GET /v1/caregivers": return j(200, { caregivers: CAREGIVERS });
      case "GET /v1/staff": return j(200, { staff: STAFF });
      case "GET /v1/appearance": return j(200, { appearance: { system: {}, organization: { background: null, accent: null, density: null, textSize: null, chartType: null, layout: null }, mine: { background: null, accent: null, density: null, textSize: null, chartType: null, layout: null }, effective: { background: "light", accent: "teal", density: "comfortable", textSize: "standard", chartType: "bar", layout: "standard" }, canSetOrganizationDefaults: true } });
      default: return j(200, {});
    }
  });
  const noHScroll = () => page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth);
  const small = (loc) => loc.evaluateAll((els) => els.filter((e) => e.getBoundingClientRect().height < (window.innerWidth < 700 ? 44 : 30)).map((e) => `${e.textContent?.trim().slice(0, 24)}:${Math.round(e.getBoundingClientRect().height)}`));

  await page.goto(`${BASE}/accounts`);
  await page.getByRole("button", { name: "Sign in" }).click();
  await page.getByTestId("accounts-page").waitFor({ timeout: 20000 });
  await page.getByTestId("stat-total").waitFor();
  check(`${width}px accounts: no sideways scroll`, await noHScroll());
  check(`${width}px accounts: five summary cards from the records (5 / 2 / 1 / 1 / 1)`, (await Promise.all(["total", "active", "pending", "setup", "disabled"].map((k) => page.getByTestId(`stat-${k}`).innerText()))).map((t) => t.split("\n").pop()).join() === "5,2,1,1,1");
  await page.screenshot({ path: `accounts-${width}.png`, fullPage: true });
  await page.getByTestId("accounts-search").fill("newc");
  check(`${width}px accounts: search narrows to one row as you type`, (await page.getByTestId("account-row").count()) === 1);
  await page.getByTestId("accounts-search").fill("zzzz");
  check(`${width}px accounts: no-results message with a clear action`, await page.getByTestId("accounts-none").getByRole("button", { name: "Clear search and filters" }).isVisible());
  await page.getByTestId("accounts-none").getByRole("button", { name: "Clear search and filters" }).click();
  check(`${width}px accounts: clearing restores every row`, (await page.getByTestId("account-row").count()) === 5);
  const menu = page.getByTestId("account-actions").first();
  await menu.locator("summary").click();
  check(`${width}px accounts: the Actions menu opens and offers View account`, await menu.getByRole("link", { name: "View account" }).isVisible());
  const tooSmall = await small(page.locator("summary, input[type=search], select"));
  check(`${width}px accounts: controls are touch-sized`, tooSmall.length === 0, tooSmall.join(" "));

  // header search
  await page.goto(`${BASE}/`);
  const gs = page.getByLabel("Search clients, caregivers and staff");
  await gs.waitFor({ timeout: 20000 });
  await gs.fill("ann");
  await page.getByTestId("gs-results").waitFor();
  check(`${width}px search: grouped results (client, caregiver, staff)`, (await page.getByTestId("gs-client").count()) === 1 && (await page.getByTestId("gs-caregiver").count()) === 1 && (await page.getByTestId("gs-staff").count()) === 1);
  check(`${width}px search: no sideways scroll with the results open`, await noHScroll());
  await page.screenshot({ path: `search-${width}.png` });
  await gs.fill("zzzz");
  check(`${width}px search: an empty result says so`, await page.getByTestId("gs-none").isVisible());

  // chart settings
  await page.goto(`${BASE}/settings/appearance`);
  await page.getByTestId("chart-settings").waitFor({ timeout: 20000 });
  check(`${width}px chart settings: no sideways scroll`, await noHScroll());
  await page.getByRole("radio", { name: "Pie", exact: true }).check({ force: true });
  await page.getByRole("radio", { name: "Indigo and purple" }).check({ force: true });
  check(`${width}px chart settings: preview shows a pie`, (await page.getByTestId("chart-preview").getByTestId("pie").count()) === 1);
  await page.getByRole("button", { name: "Save Chart Settings" }).click();
  check(`${width}px chart settings: save is confirmed`, (await page.getByTestId("chart-save-message").innerText()).includes("saved"));
  await page.reload();
  await page.getByTestId("chart-settings").waitFor({ timeout: 20000 });
  check(`${width}px chart settings: the choice is still there after a reload`, await page.getByRole("radio", { name: "Pie", exact: true }).isChecked());
  await page.screenshot({ path: `chart-settings-${width}.png`, fullPage: true });

  // branding
  await page.goto(`${BASE}/settings/branding`);
  await page.getByRole("heading", { name: "Agency branding" }).waitFor({ timeout: 20000 });
  check(`${width}px branding: no sideways scroll`, await noHScroll());
  await page.screenshot({ path: `branding-${width}.png`, fullPage: true });
  await ctx.close();
}
await browser.close();
console.log(failures ? `${failures} FAILED` : "ALL PASS");
process.exit(failures ? 1 : 0);
