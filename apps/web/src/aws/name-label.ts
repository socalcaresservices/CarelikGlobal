// Administrator screens show people by NAME. The existing code is added beside a name only where the server says the name is
// shared by another record in the same agency (duplicateName). A record with no name visible to this role keeps its code.
// Caregiver screens and outgoing messages never use this: they keep client codes.
export function nameWithCode(name: string | null | undefined, code: string | null | undefined, duplicate?: boolean | null, missing = "Name not set"): string {
  if (!name) return code ? `${missing} (${code})` : missing;
  return duplicate && code ? `${name} (${code})` : name;
}

/** An administrator row's client: the name (code beside it only when the name is shared); with no name visible to this role, the code ("Client CODE" when prefixed). */
export function clientLabel(r: { clientName?: string | null; clientCode?: string | null; duplicateName?: boolean | null }, prefixCode = false): string | null {
  if (r.clientName) return nameWithCode(r.clientName, r.clientCode, r.duplicateName);
  return r.clientCode ? (prefixCode ? `Client ${r.clientCode}` : r.clientCode) : null;
}

/** The names in a list that more than one person has. Used where the server sends no shared-name flag, so two people with one name can still be told apart. */
export function sharedNames<T>(rows: readonly T[], id: (r: T) => string | null | undefined, name: (r: T) => string | null | undefined): Set<string> {
  const ids = new Map<string, Set<string>>();
  for (const r of rows) { const n = name(r)?.trim().toLowerCase(); const i = id(r); if (n && i) ids.set(n, (ids.get(n) ?? new Set()).add(i)); }
  return new Set([...ids].filter(([, v]) => v.size > 1).map(([n]) => n));
}
/** A name from such a list: its code is added only when the name is shared. */
export function nameInList(name: string | null | undefined, code: string | null | undefined, shared: Set<string>): string {
  return nameWithCode(name, code, !!name && shared.has(name.trim().toLowerCase()));
}
