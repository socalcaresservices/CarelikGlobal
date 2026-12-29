// Business Compliance: the document record form follows the shared save pattern. SYNTHETIC data only.
import { cleanup, fireEvent, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { json, renderAws } from "./test-support";

afterEach(cleanup);
const doc = { id: "bbbbbbbb-0000-4000-8000-000000000001", name: "Synthetic liability policy", responsiblePerson: "Olivia Owner", dueOn: "2027-06-30", notes: null, status: "Current", updatedAt: "2026-12-01T10:00:00.000Z", files: [], history: [] };

describe("Business Compliance: saving a document record", () => {
  it("Save is off until something changes, confirms only after the server answers, and a failed save keeps the entry", async () => {
    let fail = true;
    const { calls } = renderAws("/business-compliance", ["accounts.manage"], {
      "GET /v1/business-documents": () => json(200, { documents: [doc] }),
      "POST /v1/business-documents": () => (fail ? json(409, { error: { code: "conflict", message: "This record was changed by someone else." } }) : json(200, { status: "saved" })),
    }, "owner");
    expect(await screen.findByText("Synthetic liability policy", undefined, { timeout: 15000 })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Edit" }));
    const save = screen.getByRole("button", { name: "Save record" });
    expect(save).toBeDisabled();                                            // nothing changed yet
    expect(screen.queryByText("Unsaved changes")).not.toBeInTheDocument();
    fireEvent.change(screen.getByLabelText("Responsible person"), { target: { value: "Morgan Manager" } });
    expect(screen.getByText("Unsaved changes")).toBeInTheDocument();
    fireEvent.click(save);
    expect(await screen.findByRole("alert")).toHaveTextContent("Unable to save. Your entries are still here.");
    expect(screen.getByLabelText("Responsible person")).toHaveValue("Morgan Manager");   // the entry is kept
    expect(screen.queryByText(/Changes saved/)).not.toBeInTheDocument();
    fail = false;
    fireEvent.click(screen.getByRole("button", { name: "Save record" }));
    expect(await screen.findByText("Changes saved. Document details saved.")).toBeInTheDocument();
    await waitFor(() => expect(calls.filter((c) => c.method === "POST" && c.path === "/v1/business-documents").at(-1)?.body).toMatchObject({ id: doc.id, updatedAt: doc.updatedAt, responsiblePerson: "Morgan Manager" }));
  }, 40000);

  it("Cancel with unsaved entries asks first", async () => {
    renderAws("/business-compliance", ["accounts.manage"], { "GET /v1/business-documents": () => json(200, { documents: [doc] }) }, "owner");
    expect(await screen.findByText("Synthetic liability policy", undefined, { timeout: 15000 })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Edit" }));
    fireEvent.change(screen.getByLabelText("Notes"), { target: { value: "Renewal requested (synthetic)" } });
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(await screen.findByText("Your changes to this page have not been saved.")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Keep editing" }));
    expect(screen.getByLabelText("Notes")).toHaveValue("Renewal requested (synthetic)");
  }, 40000);
});
