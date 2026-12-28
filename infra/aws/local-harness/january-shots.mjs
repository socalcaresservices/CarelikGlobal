// LOCAL ONLY: captures the January screens at 1440x900 and 390 wide from a running harness.
//   node local-harness/january-shots.mjs <out dir> [screen ...]      HARNESS_PORT = where the server listens (default 443)
import { createRequire } from "node:module";
import { mkdirSync } from "node:fs";
const { chromium } = createRequire("/opt/node22/lib/node_modules/")("playwright");
const [out, ...only] = process.argv.slice(2);
mkdirSync(out, { recursive: true });
const port = process.env.HARNESS_PORT ?? "443";
const browser = await chromium.launch({ args: ["--no-sandbox", `--host-resolver-rules=MAP localhost:443 127.0.0.1:${port}`] });
const sizes = [["desktop", { viewport: { width: 1440, height: 900 } }], ["phone", { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true }]];
for (const [size, options] of sizes) {
  const context = await browser.newContext({ ...options, deviceScaleFactor: 1, ignoreHTTPSErrors: true });
  const page = await context.newPage();
  const errors = [];
  page.on("response", (r) => { if (r.url().includes("/api/") && r.status() >= 400) errors.push(`${r.status()} ${new URL(r.url()).pathname}`); });
  page.on("pageerror", (e) => errors.push(e.message));
  await page.goto("https://localhost/");
  await page.getByRole("link", { name: /sign in/i }).or(page.getByRole("button", { name: /sign in/i })).first().click();
  await page.getByText("Olivia Owner").first().click();
  await page.waitForLoadState("networkidle");
  const open = async (href) => { await page.goto(`https://localhost${href}`); await page.waitForLoadState("networkidle"); await page.waitForTimeout(900); };
  await open("/care-team");
  const profile = async (name) => (await page.getByRole("link", { name }).first().getAttribute("href")).split("?")[0];
  const main = await profile(/Footietree/);
  const long = await profile(/Alexandrina/);
  const empty = await profile(/Empty Record/);
  const screens = {
    "C1-overview": [main], "C1-long": [long], "C1-empty": [empty],
    "C1-edit": [main, async () => { await page.getByRole("button", { name: "Edit profile" }).click(); }],
    "C3-readiness": [`${main}?tab=readiness`], "C3-long": [`${long}?tab=readiness`], "C3-empty": [`${empty}?tab=readiness`],
    "S4-offices": ["/settings/offices"],
    "S5-services": ["/services"],
  };
  for (const [name, [href, then]] of Object.entries(screens)) {
    if (only.length && !only.some((o) => name.startsWith(o))) continue;
    errors.length = 0;
    await open(href);
    if (then) { await then(); await page.waitForTimeout(1200); }
    await page.screenshot({ path: `${out}/${name}-${size}.png`, fullPage: true });
    const wide = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    console.log(size, name, "| h1:", await page.locator("h1").first().textContent().catch(() => "-"), "| sideways px:", wide, "|", errors.join(", "));
  }
  await context.close();
}
await browser.close();
