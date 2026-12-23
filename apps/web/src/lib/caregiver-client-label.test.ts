// SYNTHETIC names and codes only.
import { describe, expect, it } from "vitest";
import { caregiverClientLabel, caregiverClientShort, sharedNames } from "./caregiver-client-label";

describe("caregiver client label", () => {
  it("shows the name alone, and the code only as a fallback or to tell two same-name clients apart", () => {
    const names = ["Maria G.", "Maria G.", "Sam T.", null];
    const shared = sharedNames(names);
    expect(caregiverClientLabel("Sam T.", "CL-0001", "Client", shared)).toBe("Sam T.");
    expect(caregiverClientLabel("Maria G.", "CL-0002", "Client", shared)).toBe("Maria G. · CL-0002");
    expect(caregiverClientLabel("maria g.", "CL-0003", "Client", shared)).toBe("maria g. · CL-0003");
    expect(caregiverClientLabel(null, "CL-0004", "Client", shared)).toBe("Client CL-0004");
    expect(caregiverClientLabel("  ", "CL-0005", "Cliente")).toBe("Cliente CL-0005");
    expect(caregiverClientLabel("Sam T.", "CL-0001", "Client")).toBe("Sam T.");
  });
  it("where the page already says Client, the name alone, or the code when there is no name", () => {
    expect(caregiverClientShort("Sam T.", "CL-0001")).toBe("Sam T.");
    expect(caregiverClientShort(null, "CL-0001")).toBe("CL-0001");
    expect(caregiverClientShort(" ", "CL-0001")).toBe("CL-0001");
  });
});
