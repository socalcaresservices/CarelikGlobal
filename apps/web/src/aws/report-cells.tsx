// Shared cells for report screens: the person's NAME leads, a code is only a secondary identifier, and a missing name says so instead of showing a code as if it were a name.
import { RecordOffice } from "./record-office";
import { useOrganization } from "@/providers/organization-provider";

/** Client: name first. The code appears beside it only when another client shares the name; a missing name (for a person who may see names) is stated, with the code under it. */
export function ClientCell({ name, code, duplicate }: { name?: unknown; code?: unknown; duplicate?: unknown }) {
  const { hasPermission } = useOrganization();
  const n = typeof name === "string" ? name.trim() : "";
  const c = typeof code === "string" ? code : "";
  // G11: the client's office sits under the name wherever this cell is used, and only when the agency has several offices.
  const office = c ? <RecordOffice code={c} /> : null;
  if (n) return <span data-testid="client-cell"><span className="font-medium text-slate-950">{n}</span>{duplicate && c ? <span className="block whitespace-nowrap text-xs text-slate-600">{c}</span> : null}{office}</span>;
  if (!hasPermission("clients.names.read")) return <span data-testid="client-cell" className="text-slate-800">{c || "—"}{office}</span>;   // this role never sees names: the code is the identifier it has
  return <span data-testid="client-cell"><span className="italic text-amber-900">Name not on file</span>{c ? <span className="block text-xs text-slate-600">{c}</span> : null}{office}</span>;
}

/** Caregiver: the name as recorded on the visit; a missing one is stated, not invented. */
export function CaregiverCell({ name, duplicate }: { name?: unknown; duplicate?: unknown }) {
  const n = typeof name === "string" ? name.trim() : "";
  return n ? <span data-testid="caregiver-cell" className="whitespace-nowrap text-slate-900">{n}{duplicate ? <span className="block text-xs text-slate-600">Same name as another caregiver</span> : null}</span>
    : <span data-testid="caregiver-cell" className="italic text-amber-900">Caregiver not recorded</span>;
}
