// Run: local harness serving https://localhost (infra/aws, harness:setup + seed + serve); node report-api-checks.mjs
// Real local API (harness): signs in as each persona, loads the report screens, and inspects the actual API responses.
import { createRequire } from "node:module";
const { chromium } = createRequire("/opt/node-tools/")("playwright-core");
const b = await chromium.launch({ executablePath: "/opt/pw-browsers/chromium", args: ["--no-sandbox"] });
const out = [];
for (const who of ["Olivia Owner", "Morgan Manager", "Sam Scheduler"]) {
  const ctx = await b.newContext({ ignoreHTTPSErrors: true, viewport: { width: 1280, height: 900 } }); const page = await ctx.newPage();
  const seen = {};
  page.on("response", async (r) => {
    const u = r.url(); if (!u.includes("/api/v1/")) return;
    const path = new URL(u).pathname.replace("/api", "");
    if (/verification-reports\/(time_signature_register|visit_exceptions|unsigned_checkouts)$|reports\/missing-visits$|family-signing\/unsigned$/.test(path) && !u.includes("reasonLabels")) {
      try { const j = await r.json(); const rows = j.rows ?? j.missingVisits ?? j.visits ?? []; seen[path] = { status: r.status(), rows: rows.length, withName: rows.filter((x) => x.clientName).length, withCode: rows.filter((x) => x.clientCode || x.client_code).length, sample: rows[0] ? (rows[0].clientName ?? "(no name)") : null }; } catch { seen[path] = { status: r.status() }; }
    }
  });
  await page.goto("https://localhost/"); await page.getByRole("link", { name: /sign in/i }).or(page.getByRole("button", { name: /sign in/i })).first().click();
  await page.getByText(who).first().click(); await page.waitForLoadState("networkidle"); await page.waitForTimeout(1000);
  for (const href of ["/verification?report=time_signature_register", "/verification?report=visit_exceptions", "/verification?report=unsigned_checkouts", "/service-verification/reports?view=exceptions"]) { await page.goto("https://localhost" + href); await page.waitForLoadState("networkidle"); await page.waitForTimeout(1200); }
  out.push({ who, seen });
  await ctx.close();
}
let failed = 0;
const check = (name, ok) => { console.log(`${ok ? "PASS" : "FAIL"} ${name}`); if (!ok) failed++; };
for (const p of out) for (const [path, v] of Object.entries(p.seen)) {
  if (!v.rows) continue;
  const names = p.who === "Sam Scheduler" ? v.withName === 0 : v.withName === v.rows;
  check(`${p.who}: ${path.split("/").pop()} ${p.who === "Sam Scheduler" ? "carries no client names (no clients.names.read)" : "carries a client name on every row"}`, names && v.withCode === v.rows);
}
await b.close(); process.exit(failed ? 1 : 0);
