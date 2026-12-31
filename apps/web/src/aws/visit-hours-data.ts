import { useQuery } from "@tanstack/react-query";
import type { ServiceVerificationBackend, VisitHoursFor } from "@/lib/sv-backend";

/** 1800 -> "30", 690 -> "11.5", 1430 -> "23.83". */
export const hoursNumber = (minutes: number) => String(Math.round((Math.max(minutes, 0) / 60) * 100) / 100);

export function useVisitHours(backend: ServiceVerificationBackend, organizationId: string | null | undefined, of: VisitHoursFor | null, refreshMs?: number, /** before / during / after: each step asks again, never reusing the step before it. */ step = "") {
  const q = useQuery({
    queryKey: ["caregiver-visit-hours", organizationId, step, of],
    queryFn: () => backend.getVisitHours!(organizationId!, of!),
    enabled: !!backend.getVisitHours && !!organizationId && !!of,
    refetchInterval: refreshMs ?? false,
    retry: false,
    staleTime: 0,
  });
  return q.data ?? null;   // null on a server without the calculation: the screen keeps what it showed before
}
