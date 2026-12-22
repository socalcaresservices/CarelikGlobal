// Run: build the AWS bundle with VITE_AUTH_PROVIDER=cognito (see aws-slice-smoke.mjs), `npx vite preview --outDir <dist> --port 4173`,
// then `node apps/web/e2e/reports-dashboard-responsive.mjs` with Playwright available. Screenshots are written to the cwd.
// Real-Chromium check of the Dashboard "Needs action" chips and the Reports subtabs and views at a phone (390 px) and a desktop (1280 px) width.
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

const soon = (h) => new Date(Date.now() + h * 3600e3).toISOString();
const issue = (o) => ({ issueKey: "k", kind: "shift", reason: "uncovered_open", queue: "needs_attention_now", category: "coverage", severity: "critical", deadline: soon(-1), since: null, shiftId: "s1", visitId: null, entityId: "s1", caregiverRecordId: null, clientId: "c1", serviceId: "sv1", clientCode: "CL-1", caregiverCode: null, serviceCode: "PCS", status: "open", firstSeenAt: null, reopenCount: 0, action: "assign_caregiver", recommendedAction: "Assign a caregiver", ...o });
const ISSUES = [issue({ issueKey: "a" }), issue({ issueKey: "b", kind: "document", reason: "document_overdue", category: "documents", severity: "urgent", shiftId: null, entityId: "d1", action: "review_document" }), issue({ issueKey: "c", kind: "visit", reason: "missing_clock_out", category: "visits", queue: "visit_review", severity: "urgent", shiftId: null, visitId: "v1", entityId: "v1", action: "review_visit" })];
const chainRow = (o) => ({ clientId: "c1", clientCode: "CL-1", serviceId: "sv1", serviceCode: "PCS", serviceName: "Personal care", authorizationLineageId: "l1", periodStart: "2026-11-01", periodEnd: "2026-11-30", authorizedMinutes: 6000, scheduledMinutes: 0, heldReviewMinutes: 0, needsReconciliationMinutes: 0, reservedMinutes: 600, workedMinutes: 1200, confirmedMinutes: 1200, billableMinutes: 1200, needsCorrectionMinutes: 0, waitingMinutes: 0, readyForReviewMinutes: 0, approvedForBillingMinutes: 0, reviewedNotBillableMinutes: 0, humanApprovedMinutes: 0, needsCorrectionVisits: 0, waitingVisits: 0, readyForReviewVisits: 0, approvedVisits: 0, voidedApprovals: 0, adjustmentMinutes: 0, committedMinutes: 1800, remainingMinutes: 4200, overLimitMinutes: 0, reservedOk: true, visitsOk: true, balanceOk: true, differenceMinutes: 0, ...o });
const CHAIN = [chainRow({}), chainRow({ clientId: "c2", clientCode: "CL-2", serviceId: "sv2", serviceCode: "RSP", serviceName: "Respite", authorizationLineageId: "l2", authorizedMinutes: 1200, workedMinutes: 0, billableMinutes: 0, remainingMinutes: 1200 })];
const util = { services: [{ serviceId: "sv1", serviceCode: "PCS", serviceName: "Personal care", clientCount: 2, authorizedMinutes: 6000, scheduledMinutes: 0, workedMinutes: 3000, billableMinutes: 3000, reviewMinutes: 0, approvedMinutes: 0, remainingMinutes: 3000, linesWithoutRate: 0, committedMinutes: 3000, overLimitMinutes: 0, nearLimitAuthorizations: 0, criticalAuthorizations: 0, expiringAuthorizations: 0, needsReconciliationMinutes: 0, heldReviewMinutes: 0 }] };
const PERMS = ["visits.read", "shifts.manage", "visits.manage", "clients.names.read", "readiness.read", "documents.read", "billing.visits.read", "reports.export"];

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
      case "GET /v1/me": return j(200, { memberships: [{ organizationId: ORG, organizationSlug: "org-a", organizationName: "Synthetic Care Co", organizationTimezone: "America/Los_Angeles", role: "organization_owner", permissions: PERMS }], profile: { displayName: "Synthetic Manager", email: "manager@example.test" } });
      case "GET /v1/branding": return j(200, { branding: { organizationId: ORG, displayName: "Synthetic Care Co", accentColor: null, logoSha256: null } });
      case "GET /v1/attention": return j(200, { summary: null, availabilityRequests: { pending: 2, oldestRequestedAt: "2026-11-29T08:00:00Z" } });
      case "GET /v1/action-issues": return j(200, { asOf: new Date().toISOString(), matching: ISSUES.length, limit: 50, offset: 0, counts: { total: 3, critical: 1, urgent: 2, routine: 0, actionNeeded: 3, byQueue: {} }, issues: ISSUES });
      case "GET /v1/offices": return j(200, { offices: [{ officeId: "o1", name: "North", isActive: true, clientCount: 1 }, { officeId: "o2", name: "South", isActive: true, clientCount: 1 }] });
      case "GET /v1/people-facets": return j(200, { facets: { clientOffices: [{ clientId: "c1", clientCode: "CL-1", officeId: "o1", isPrimary: true }, { clientId: "c2", clientCode: "CL-2", officeId: "o2", isPrimary: true }], caregiverOffices: [], clientCounties: [], caregiverColors: [], caregiverCounties: [] } });
      case "GET /v1/reports/utilisation": return j(200, util);
      case "GET /v1/reports/monthly-chain": return j(200, { rows: CHAIN });
      case "GET /v1/reports/agency-performance": return j(200, { performance: { monthStart: "2026-11-01", monthEnd: "2026-11-30", counts: { shifts: 4, coveredNow: 3, uncoveredNow: 1, callOuts: 0, cancelled: 0, noShow: 0, endedWithoutRecord: 0 }, utilization: { authorizedMinutes: 7200, committedMinutes: 1800, percent: 25 }, missedVisits: null, missedVisitsNote: "n", cancellationNote: "n", noShowNote: "n" } });
      default: return j(200, {});
    }
  });
  const noHScroll = () => page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth);
  const small = (loc) => loc.evaluateAll((els) => els.filter((e) => e.getBoundingClientRect().height < (window.innerWidth < 700 ? 44 : 30)).map((e) => `${e.textContent?.trim()} (${Math.round(e.getBoundingClientRect().height)}px)`));

  // Dashboard: Needs action chips
  await page.goto(`${BASE}/`);
  await page.getByRole("button", { name: "Sign in" }).click();
  const queue = page.getByTestId("top-issues");
  await queue.waitFor({ timeout: 20000 });
  check(`${width}px dashboard: no horizontal scroll`, await noHScroll());
  check(`${width}px dashboard: chips show their own counts (All 3, Unfilled 1, Visits 1, Documents 1, Authorization 0)`, (await Promise.all(["all", "unfilled", "visits", "documents", "authorization"].map((k) => queue.getByTestId(`chip-count-${k}`).innerText()))).join(",") === "3,1,1,1,0");
  await queue.getByRole("button", { name: /^Documents/ }).click();
  check(`${width}px dashboard: chosen chip: headline 1, one row, View all keeps the group`, (await queue.getByTestId("headline-count").innerText()).includes("1") && (await queue.getByTestId("top-issue").count()) === 1 && (await queue.getByRole("link", { name: /View all/ }).getAttribute("href")) === "/action-needed?group=documents");
  check(`${width}px dashboard: chips are tall enough to touch`, (await small(queue.getByRole("group", { name: "Show" }).getByRole("button"))).length === 0, (await small(queue.getByRole("group", { name: "Show" }).getByRole("button"))).join("; "));
  await queue.getByRole("button", { name: /^Authorization/ }).click();
  check(`${width}px dashboard: an empty group says so and counts 0`, (await queue.getByText("Nothing in this group is critical or urgent.").isVisible()) && (await queue.getByTestId("headline-count").innerText()).includes("0"));
  // The Availability chip (mockup) and the three hours cards with View breakdown
  check(`${width}px dashboard: an Availability chip shows its pending count (2)`, (await queue.getByTestId("chip-count-availability").innerText()).trim() === "2");
  await queue.getByRole("button", { name: /^Availability/ }).click();
  check(`${width}px dashboard: Availability chip shows only the requests row, headline 2, View all opens the requests`, (await queue.getByTestId("availability-requests-row").count()) === 1 && (await queue.getByTestId("top-issue").count()) === 0 && (await queue.getByTestId("headline-count").innerText()).includes("2") && (await queue.getByRole("link", { name: /View all/ }).getAttribute("href")) === "/care-team/availability-requests");
  await queue.getByRole("button", { name: /^All/ }).click();
  const cards = page.getByTestId("hours-summary-cards");
  // PR #156 dashboard clean-up (owner-approved): the duplicate Operations hours cards were removed; the hours figures live on the Utilisation tab.
  check(`${width}px dashboard: Operations no longer repeats the hours cards; no sideways scroll`, (await cards.count()) === 0 && await noHScroll());
  await page.screenshot({ path: `dashboard-needs-action-${width}.png`, fullPage: true });
  for (const tab of ["utilisation", "workforce"]) {
    await page.goto(`${BASE}/?tab=${tab}`);
    await page.waitForTimeout(2500);
    check(`${width}px ${tab} tab: no sideways scroll`, await noHScroll());
    await page.screenshot({ path: `dashboard-${tab}-${width}.png`, fullPage: true });
  }
  await page.goto(`${BASE}/`);
  await page.getByTestId("top-issues").waitFor({ timeout: 20000 });
  check(`${width}px dashboard: hours cards link to the rows behind them`, (await page.getByTestId("drill-available").getAttribute("href")) === "/reporting?tab=hours&rows=left" && (await page.getByTestId("drill-worked").getAttribute("href")) === "/reporting?tab=hours&rows=worked");
  await queue.getByRole("button", { name: /^Documents/ }).click();
  await queue.getByRole("link", { name: /View all|Open/ }).first().isVisible().catch(() => {});

  // Action needed opened on the group
  await page.goto(`${BASE}/action-needed?group=documents`);
  await page.getByTestId("group-filter").waitFor({ timeout: 20000 });
  await page.waitForFunction(() => document.querySelectorAll('[data-testid="issue-card"]').length >= 1);
  check(`${width}px action needed: opens on the group with ${await page.getByTestId("issue-card").count()} row and the same count`, (await page.getByTestId("group-filter").innerText()).includes("Documents: 1") && (await page.getByTestId("issue-card").count()) === 1 && (await noHScroll()));

  // Reports subtabs and views
  await page.goto(`${BASE}/reporting`);
  const tabs = page.getByRole("tablist", { name: "Reports" });
  await tabs.waitFor({ timeout: 20000 });
  check(`${width}px reports: Hours tab first, only its own section`, (await tabs.getByRole("tab", { name: "Hours & authorizations" }).getAttribute("aria-selected")) === "true" && (await page.getByTestId("authorized-delivered").count()) === 1 && (await page.getByTestId("billing-readiness").count()) === 0 && (await page.getByTestId("agency-performance").count()) === 0);
  check(`${width}px reports: no horizontal scroll (chart)`, await noHScroll());
  check(`${width}px reports: tabs are tall enough to touch`, (await small(tabs.getByRole("tab"))).length === 0, (await small(tabs.getByRole("tab"))).join("; "));
  const box = page.getByTestId("hours-by-service");
  const chartTotal = await box.getByText(/Total .* worked hours/).innerText();
  await box.getByRole("button", { name: "Table" }).click();
  const footer = await box.locator("tfoot").innerText();
  check(`${width}px reports: chart total (${chartTotal.replace(/\s+/g, " ")}) equals the table's Worked total (${footer.replace(/\s+/g, " ")})`, /20 hr/.test(chartTotal) && /20 hr/.test(footer));
  check(`${width}px reports: table view keeps the page free of sideways scroll`, await noHScroll());
  check(`${width}px reports: the view is in the address (?view=table) and survives a reload`, page.url().includes("view=table") && await (async () => { await page.reload(); await page.getByTestId("hours-by-service").waitFor({ timeout: 20000 }); return (await page.getByTestId("hours-by-service").getByRole("button", { name: "Table" }).getAttribute("aria-pressed")) === "true"; })());
  await page.screenshot({ path: `reports-hours-table-${width}.png`, fullPage: true });
  await page.getByRole("button", { name: "Chart" }).click();
  // totals open their rows; the rows add up to the figure
  await page.getByRole("link", { name: /^Authorized .*Show the rows behind this total/ }).click();
  const src = page.getByTestId("hours-source-rows");
  await page.waitForFunction(() => document.querySelector('[data-testid="hours-source-rows"]')?.hasAttribute("open"), null, { timeout: 20000 });
  check(`${width}px reports: a total opens its rows and they add up (Authorized ${(await page.getByTestId("authorized-delivered").innerText()).match(/Authorized\s*([0-9 hr min]+)/)?.[1]?.trim()} = rows ${await src.getByTestId("source-total-authorized").innerText()})`, (await src.getAttribute("open")) !== null && (await src.getByTestId("source-row").count()) === 2 && /120 hr/.test(await src.getByTestId("source-total-authorized").innerText()) && await noHScroll());
  // All locations
  const loc = page.getByTestId("report-location");
  check(`${width}px reports: All locations is offered and tall enough to touch`, (await loc.locator("option").first().innerText()) === "All locations" && (await small(loc)).length === 0);
  await loc.selectOption("o2");
  await page.waitForFunction(() => /Authorized\s*20 hr/.test(document.querySelector('[data-testid="authorized-delivered"]')?.textContent ?? ""));
  check(`${width}px reports: choosing a location filters the totals (South: 20 hr)`, /Authorized\s*20 hr/.test(await page.getByTestId("authorized-delivered").innerText()) && page.url().includes("office=o2"));
  await loc.selectOption("");
  await page.waitForFunction(() => /Authorized\s*120 hr/.test(document.querySelector('[data-testid="authorized-delivered"]')?.textContent ?? ""));
  await page.getByRole("tab", { name: "Billing readiness" }).click();
  await page.getByTestId("billing-readiness").waitFor({ timeout: 20000 });
  check(`${width}px reports: Billing tab shows only billing readiness`, (await page.getByTestId("billing-readiness").count()) === 1 && (await page.getByTestId("authorized-delivered").count()) === 0 && page.url().includes("tab=billing") && await noHScroll());
  await page.getByRole("tab", { name: "Agency performance" }).click();
  await page.getByTestId("agency-performance").waitFor({ timeout: 20000 });
  check(`${width}px reports: Performance tab shows only performance`, (await page.getByTestId("agency-performance").count()) === 1 && (await page.getByTestId("billing-readiness").count()) === 0 && await noHScroll());
  await page.screenshot({ path: `reports-performance-${width}.png`, fullPage: true });
  // Palette: choose Primary colors in Appearance, then open Reports WITHOUT a reload (in-app navigation); the chart bars use the new first colour
  await page.goto(`${BASE}/settings/appearance`);
  const colors = page.getByLabel("Colors");
  await colors.waitFor({ timeout: 20000 });
  await colors.selectOption("primary");
  await page.evaluate(() => { history.pushState({}, "", "/reporting?tab=hours&view=chart"); window.dispatchEvent(new PopStateEvent("popstate")); });
  await page.getByTestId("hours-by-service").waitFor({ timeout: 20000 });
  const bar = await page.locator('[data-testid="hours-by-service"] ul[aria-hidden="true"] span[style*="background"]').last().evaluate((e) => getComputedStyle(e).backgroundColor);
  check(`${width}px palette: Primary colors reaches the Reports chart at once (${bar})`, bar === "rgb(29, 78, 216)");
  await ctx.close();
}
await browser.close();
console.log(failures === 0 ? "ALL PASS" : `${failures} FAILED`);
process.exit(failures === 0 ? 0 : 1);
