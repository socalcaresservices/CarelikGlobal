/** 0 = name starts with the text, 1 = a name word starts with it, 2 = name contains it, 3 = only the code matches, null = no match. Names always beat codes. */
export function rankMatch(name: string | null | undefined, code: string | null | undefined, needle: string): number | null {
  const n = (name ?? "").toLowerCase(), c = (code ?? "").toLowerCase();
  if (n.startsWith(needle)) return 0;
  if (n.split(/\s+/).some((w) => w.startsWith(needle))) return 1;
  if (n.includes(needle)) return 2;
  if (c.includes(needle)) return 3;
  return null;
}
