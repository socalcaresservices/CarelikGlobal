// Service Verification is not California EVV and there is no Sandata connection, so the interface must not say either (audit 2027-01, S7). Comments are not interface text.
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const src = join(__dirname, "..");
const files = (dir: string): string[] => readdirSync(dir, { withFileTypes: true }).flatMap((e) => e.isDirectory() ? files(join(dir, e.name)) : /\.tsx?$/.test(e.name) && !/\.test\./.test(e.name) ? [join(dir, e.name)] : []);

describe("interface wording", () => {
  it("never says EVV or Sandata", () => {
    const hits = files(src).flatMap((f) => readFileSync(f, "utf8").replace(/\{?\/\*[\s\S]*?\*\/\}?/g, "").split("\n")
      .filter((line) => /\bEVV\b|Sandata/.test(line.replace(/(^|\s)\/\/.*$/, ""))).map((line) => `${f.slice(src.length + 1)}: ${line.trim().slice(0, 100)}`));
    expect(hits).toEqual([]);
  });
});
