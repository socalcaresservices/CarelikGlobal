// Export notes (filters, definitions) follow the data after a blank row; the header row stays first. SYNTHETIC.
import { describe, expect, it } from "vitest";
import { exportTable, toCsv, withNotes } from "./report-export";

describe("export notes", () => {
  const table = exportTable([["Client", "client"], ["Hours", "hours"]], [{ client: "CL-1", hours: 5 }]);
  it("keeps the header row first and adds notes after a blank row", () => {
    const out = withNotes(table, ["Filters: County: Orange", "=cmd()"]);
    expect(out[0]).toEqual(["Client", "Hours"]);
    expect(out[1]).toEqual(["CL-1", "5"]);
    expect(out[2]).toEqual([""]);
    expect(out[3]).toEqual(["Filters: County: Orange"]);
    expect(out[4]).toEqual(["'=cmd()"]);
    expect(toCsv(out).split("\r\n")[0]).toBe('"Client","Hours"');
  });
  it("changes nothing without notes", () => { expect(withNotes(table, [])).toBe(table); });
});
