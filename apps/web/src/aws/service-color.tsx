// One color per service, the same on every screen. The color only helps the eye: the service name is always written beside it.
// The position comes from the server (the order services were created), so adding a service does not recolor the others.
import { useServices } from "./client-admin";
import { useOfficeProfile } from "./office-profile-data";

/** Blue and rust first (mockups C3 and S5); eight distinct fills, then they repeat. */
export const SERVICE_COLORS = ["#2F6DB5", "#A84A12", "#6B3FA0", "#1E7A46", "#B0245A", "#0B6E78", "#8A6A00", "#475569"] as const;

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

export function ServiceSwatch({ color }: { color: string }) {
  return <span aria-hidden="true" data-testid="service-swatch" data-color={color} className="mr-2 inline-block h-[11px] w-[11px] flex-none rounded-[3px]" style={{ backgroundColor: color }} />;
}
