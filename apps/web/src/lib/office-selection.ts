// The header Office box. It only NARROWS what the server already allows: the API client adds `office=<id>` to the list reads (and to creating a client or caregiver),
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

const LISTS = new Set(["/v1/clients", "/v1/clients/directory", "/v1/caregivers", "/v1/caregiver-employment", "/v1/caregiver-services", "/v1/onboarding/overview", "/v1/shifts", "/v1/staff"]);
const CREATES = new Set(["/v1/clients", "/v1/caregivers"]);
/** The office to send with this request, or "" for none. */
export function officeFor(method: "GET" | "POST", path: string, organizationId: unknown): string {
  if (!(method === "GET" ? LISTS : CREATES).has(path) || typeof organizationId !== "string") return "";
  return selectedOffice(organizationId);
}
