/* eslint-disable @typescript-eslint/no-explicit-any -- a test double */
// The read-only preview wrapper: GET only, always carrying the preview parameter; every write is refused before it leaves the browser.
import { describe, expect, it, vi } from "vitest";
import { readOnlyPreviewApi } from "./family-preview-api";

describe("readOnlyPreviewApi", () => {
  it("adds the preview parameter to every GET (with or without a query) and refuses post, put, patch and delete", async () => {
    const real = { get: vi.fn(async () => ({})), post: vi.fn(), put: vi.fn(), patch: vi.fn(), delete: vi.fn() } as any;
    const p = readOnlyPreviewApi(real, "rep-1");
    await p.get("/v1/family/me"); await p.get("/v1/family/clients/c1/visits?show=needs", { x: 1 } as any);
    expect(real.get).toHaveBeenNthCalledWith(1, "/v1/family/me?previewRepresentative=rep-1");
    expect(real.get).toHaveBeenNthCalledWith(2, "/v1/family/clients/c1/visits?show=needs&previewRepresentative=rep-1", { x: 1 });
    for (const m of ["post", "put", "patch", "delete"] as const) await expect((p as any)[m]("/v1/family/clients/c1/requests", {})).rejects.toThrow(/read-only/);
    expect(real.post).not.toHaveBeenCalled(); expect(real.put).not.toHaveBeenCalled(); expect(real.patch).not.toHaveBeenCalled(); expect(real.delete).not.toHaveBeenCalled();
  });
});
