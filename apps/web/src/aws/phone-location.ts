// The phone location, asked for ONLY at the moment of a punch (label, QR or visit screen). Shared so every way in sends the same evidence.
export interface Fix { latitude: number; longitude: number; accuracyM: number }
/** The phone location, asked for ONLY at the moment of a punch. Null when it is denied, unavailable or too slow; the punch is still sent and the server records "unavailable". */
export function currentFix(): Promise<Fix | null> {
  return new Promise((resolve) => {
    if (typeof navigator === "undefined" || !navigator.geolocation) { resolve(null); return; }
    const timer = window.setTimeout(() => resolve(null), 9000);
    navigator.geolocation.getCurrentPosition(
      (p) => { window.clearTimeout(timer); resolve({ latitude: p.coords.latitude, longitude: p.coords.longitude, accuracyM: p.coords.accuracy }); },
      () => { window.clearTimeout(timer); resolve(null); },
      { enableHighAccuracy: true, timeout: 8000, maximumAge: 0 },
    );
  });
}

