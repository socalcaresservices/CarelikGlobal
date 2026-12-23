// Direct links to Planned usage and Service delivery work only where the serviceDelivery release switch is on. Off (the default): a plain notice, no request for the page's data.
import type { ReactNode } from "react";
import { useOrganization } from "@/providers/organization-provider";
import { useServiceDeliveryAvailable } from "./home-labels-data";

export function ServiceDeliveryGate({ children }: { children: ReactNode }) {
  const { activeOrganizationId } = useOrganization();
  const { available, settled } = useServiceDeliveryAvailable(!!activeOrganizationId);
  if (available) return <>{children}</>;
  if (!settled) return <p role="status" className="text-sm text-slate-600">Loading…</p>;
  return <p role="status" data-testid="service-delivery-off" className="max-w-xl rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm text-slate-700">This screen is not turned on for your agency yet.</p>;
}
