export const LABEL_STORAGE = "ogevia.label.pending";
export const LABEL_TOKEN_LIFETIME_MS = 10 * 60_000;

/**
 * Some tag-writing apps store the address slightly differently from the link Ogevia prints: the "#" encoded as "%23" (https://…/l%23<token>) or a trailing slash (/l/#<token>).
 * Any address whose path is not exactly /l falls through to the catch-all route and lands on the Home screen, so such a tag opened Home and the sticker was lost.
 * This runs ONCE before the router reads the address. It accepts only those two shapes, moves a path-carried token into this tab's session storage (the same place the
 * fragment form uses, expiring the same way) and rewrites the address to /l. The token is only an identifier: the server still decides who may do what from it.
 */
export function normalizeLabelAddress(w: Window = window): void {
  const encoded = /^\/l%23([0-9a-f]{64})\/?$/i.exec(w.location.pathname);
  if (encoded) {
    try { w.sessionStorage.removeItem(LABEL_STORAGE); w.sessionStorage.setItem(LABEL_STORAGE, JSON.stringify({ token: encoded[1]!.toLowerCase(), expires: Date.now() + LABEL_TOKEN_LIFETIME_MS })); } catch { /* Without session storage the preview stays unavailable. */ }
    w.history.replaceState(w.history.state, "", `/l${w.location.search}`);
  } else if (w.location.pathname === "/l/") {
    w.history.replaceState(w.history.state, "", `/l${w.location.search}${w.location.hash}`);
  }
}
