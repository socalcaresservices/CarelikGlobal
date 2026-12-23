import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * Parent Portal navigation defect (owner check 7): the touch-screen rule that makes standalone links 44 px controls also set `display: inline-flex` with
 * a higher specificity than the `hidden` utility, so on a phone the items meant to live only in More were shown in the bottom bar as well. The rule
 * must stay at zero specificity so an explicit class always wins. (jsdom cannot evaluate media queries, so this guards the source of the rule;
 * the rendered result was checked in a real browser with a touch pointer.)
 */
describe("touch-screen link rule", () => {
  const css = readFileSync(resolve(process.cwd(), "src/index.css"), "utf8");
  const block = css.slice(css.indexOf("@media (pointer: coarse)"));

  it("keeps the 44 px link rule inside :where() so utilities such as max-md:hidden still win", () => {
    expect(block).toMatch(/:where\(a\[href\]:not\(/);
    expect(block).not.toMatch(/^\s*a\[href\]:not\(/m);
  });

  it("still gives standalone links a 44 px minimum height", () => {
    expect(block).toMatch(/min-height:\s*44px/);
  });
});
