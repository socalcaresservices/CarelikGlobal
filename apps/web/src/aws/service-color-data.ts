// One color per service, the same on every screen. The color only helps the eye: the service name is always written beside it.
// The position comes from the server (the order services were created), so adding a service does not recolor the others.
// The swatch itself is in service-color.tsx.
import { useServices } from "./client-admin";
import { useOfficeProfile } from "./office-profile-data";

/** Blue and rust first (mockups C3 and S5); eight distinct fills, then they repeat. */
const SERVICE_COLORS = ["#2F6DB5", "#A84A12", "#6B3FA0", "#1E7A46", "#B0245A", "#0B6E78", "#8A6A00", "#475569"] as const;

/** Where the server gives no position (switch off), services are ordered by code. */
export function useServiceColor(): (serviceId: string) => string {
  const profile = useOfficeProfile();
  const services = useServices();
  const byCode = [...(services.data ?? [])].sort((a, b) => a.code.localeCompare(b.code)).map((s) => s.serviceId);
  return (serviceId) => {
    const index = profile?.services.find((s) => s.serviceId === serviceId)?.colorIndex ?? Math.max(0, byCode.indexOf(serviceId));
    return SERVICE_COLORS[index % SERVICE_COLORS.length]!;
  };
}

/** Sorts services as the mockups list them (the order they were created), so a list and its colors read the same everywhere. Without that position, the given order stays. */
export function useServiceOrder(): (a: string, b: string) => number {
  const profile = useOfficeProfile();
  const rank = (id: string) => profile?.services.find((s) => s.serviceId === id)?.colorIndex ?? Number.MAX_SAFE_INTEGER;
  return (a, b) => rank(a) - rank(b);
}
