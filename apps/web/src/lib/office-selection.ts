// The header Office box. It only NARROWS what the server already allows: the API client adds `officeScope=<id>` to the reads (and to creating a client or caregiver),
// and the server refuses an office the person may not view. Kept per browser tab and per organization.
const KEY = "ogevia.office";
const listeners = new Set<() => void>();

interface Selection { readonly organizationId: string; readonly officeId: string }

function read(): Selection | null {
  try { return JSON.parse(window.sessionStorage.getItem(KEY) ?? "null") as Selection | null; } catch { return null; }
}
export const selectedOffice = (organizationId: string | null | undefined): string => {
  const s = read();
  return s && s.organizationId === organizationId ? s.officeId : "";
};
export function selectOffice(organizationId: string, officeId: string) {
  if (officeId) window.sessionStorage.setItem(KEY, JSON.stringify({ organizationId, officeId }));
  else window.sessionStorage.removeItem(KEY);
  listeners.forEach((l) => l());
}
export const subscribeOffice = (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener); }; };

// Every read carries it, so every page follows the one header box. The server ignores it where it does not apply (a single record, settings, the caller's own account).
const UNNARROWED = new Set(["/v1/people-facets", "/v1/offices", "/v1/office-branding"]);
const CREATES = new Set(["/v1/clients", "/v1/caregivers", "/v1/imports/clients"]);
/** The office to send with this request, or "" for none. */
export function officeFor(method: "GET" | "POST", path: string, organizationId: unknown): string {
  const applies = method === "GET" ? !UNNARROWED.has(path) && !path.startsWith("/v1/office-access") : CREATES.has(path);
  return applies && typeof organizationId === "string" ? selectedOffice(organizationId) : "";
}
