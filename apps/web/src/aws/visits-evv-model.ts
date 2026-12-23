export type VisitsEvvTab = "needs-action" | "records" | "signatures" | "corrections";

/** Which tab an existing address belongs to (so old bookmarks open the right one). */
export const tabForReport = (report: string | null): VisitsEvvTab | null =>
  report === "visit_exceptions" ? "needs-action" : report === "unsigned_checkouts" ? "signatures" : report === "time_signature_register" ? "records" : report === "corrections_audit" ? "corrections" : null;

