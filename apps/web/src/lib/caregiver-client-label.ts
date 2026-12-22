// What a caregiver sees for a client: the recognisable name; the internal code only when there is no name, or when two clients in the same list share a name.
// SYNTHETIC examples only in tests. The name comes from the server's caregiver-safe label (first name and last initial); this file never sees anything more.

/** Names that appear more than once in one list (compared without case or spaces). */
export function sharedNames(names: ReadonlyArray<string | null | undefined>): Set<string> {
  const seen = new Set<string>();
  const shared = new Set<string>();
  for (const n of names) {
    const k = (n ?? "").trim().toLowerCase();
    if (!k) continue;
    if (seen.has(k)) shared.add(k); else seen.add(k);
  }
  return shared;
}

/** `name`; `name · CODE` when the name is shared inside the list; `Client CODE` (the word is passed in, already translated) when there is no name. */
export function caregiverClientLabel(name: string | null | undefined, code: string, clientWord: string, shared?: ReadonlySet<string>): string {
  const n = (name ?? "").trim();
  if (!n) return `${clientWord} ${code}`;
  return shared?.has(n.toLowerCase()) ? `${n} · ${code}` : n;
}

/** For a place that already says "Client" (a heading, a "Client" row, a sentence): the name, or the code when there is no name. */
export function caregiverClientShort(name: string | null | undefined, code: string): string {
  const n = (name ?? "").trim();
  return n || code;
}
