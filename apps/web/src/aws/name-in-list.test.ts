import { describe, expect, it } from "vitest";
import { nameInList, sharedNames } from "./name-label";

const rows = [
  { id: "a", name: "Synthetic Alpha", code: "CG-1" },
  { id: "b", name: "synthetic alpha ", code: "CG-2" },
  { id: "c", name: "Synthetic Beta", code: "CG-3" },
  { id: "c", name: "Synthetic Beta", code: "CG-3" },
];
const shared = sharedNames(rows, (r) => r.id, (r) => r.name);

describe("names in a list with no shared-name flag from the server", () => {
  it("adds the code only where two different people have the same name", () => {
    expect(nameInList(rows[0]!.name, rows[0]!.code, shared)).toBe("Synthetic Alpha (CG-1)");
    expect(nameInList(rows[2]!.name, rows[2]!.code, shared)).toBe("Synthetic Beta");
  });
  it("the same person listed twice is not a shared name", () => {
    expect(shared.has("synthetic beta")).toBe(false);
  });
});
