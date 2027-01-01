// 0181 reinstatement: the shape GET /v1/caregivers/{id}/employment-status returns, and the screen's own readiness check (the server checks again).
export interface Reinstatement {
  kind: "return_to_work" | "reapplication"; separationStatus: "resigned" | "terminated"; lastOfficialDay: string; daysSince: number; withinDays: number; returnBy: string;
  formName: string | null; documentTypeId: string | null; documentId: string | null; formState: "missing" | "uploaded" | "rejected"; formUploadedAt: string | null;
  hireDate: string | null; recheck: Array<{ key: string; label: string }>;
}

/** True when nothing of the rule stands in the way of the Reactivate button. The server checks the same again. */
export function reinstatementReady(r: Reinstatement | null | undefined, newHireDate: string, rechecked: string[]): boolean {
  if (!r) return true;
  if (r.formState !== "uploaded") return false;
  return r.kind === "return_to_work" || (!!newHireDate && newHireDate > r.lastOfficialDay && r.recheck.every((x) => rechecked.includes(x.key)));
}
