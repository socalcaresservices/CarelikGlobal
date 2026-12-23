// Reads behind the shared scope: the monthly report for every month in the range, plus the client facts the filters need (county, primary office, status, programme).
import { useMemo } from "react";
import { useQueries } from "@tanstack/react-query";
import { useContext } from "react";
import { useOrganization } from "@/providers/organization-provider";
import { AwsApiContext, useAwsApi } from "./aws-workspace";
import { useClients } from "./client-admin";
import { type WorklistRow, useWorklistAvailable } from "./authorization-worklist-data";
import type { ChainRow } from "./monthly-chain-report";
import { usePeopleFacets } from "./offices-data";
import { MULTIPLE, applyScope, programKey, type Scope, type ScopeContext, type TaggedRow } from "./utilisation-scope";

export function useScopedRows(scope: Scope, months: readonly string[]) {
  const api = useAwsApi();
  const rawApi = useContext(AwsApiContext);
  const { activeOrganizationId, hasPermission } = useOrganization();
  const facets = usePeopleFacets(true);
  const clients = useClients();
  const wl = useWorklistAvailable(hasPermission("visits.read"));
  const enabled = !!activeOrganizationId && hasPermission("visits.read");
  const chain = useQueries({ queries: months.map((m) => ({
    queryKey: ["monthly-chain", activeOrganizationId, `${m}-01`], enabled,
    queryFn: async () => (await api.get<{ rows: ChainRow[] }>("/v1/reports/monthly-chain", { organizationId: activeOrganizationId, monthStart: `${m}-01` })).rows,
  })) });
  const programs = useQueries({ queries: months.map((m) => ({
    queryKey: ["authorization-worklist", { organizationId: activeOrganizationId, month: `${m}-01`, scope: "programme-map" }], enabled: enabled && wl.available, retry: false,
    queryFn: async () => (await rawApi!.get<{ rows: WorklistRow[] }>("/v1/authorization-worklist", { organizationId: activeOrganizationId, month: `${m}-01` })).rows,
  })) });
  const programReady = wl.available && programs.length > 0 && programs.every((p) => p.isSuccess);
  const ctx: ScopeContext = useMemo(() => {
    const prog = new Map<string, string>();
    if (programReady) months.forEach((m, i) => { for (const w of programs[i]!.data ?? []) if (w.program) { const k = programKey(m, w.clientId, w.serviceId); const had = prog.get(k); prog.set(k, had === undefined || had === w.program ? w.program : MULTIPLE); } });
    return {
      clientCounty: facets.clientCounty,
      clientPrimaryOffice: new Map([...facets.clientOffices.entries()].flatMap(([id, offices]) => (offices[0] ? [[id, offices[0]] as const] : []))),
      clientStatus: new Map((clients.data ?? []).map((c) => [c.clientId, c.status] as const)),
      program: programReady ? prog : null,
    };
  // eslint-disable-next-line react-hooks/exhaustive-deps -- the query results are read through the arrays; their identity changes with the data
  }, [facets.clientCounty, facets.clientOffices, clients.data, programReady, months, ...programs.map((p) => p.data)]);
  const all: TaggedRow[] = useMemo(() => months.flatMap((m, i) => (chain[i]?.data ?? []).map((r) => ({ ...r, month: m }))),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [months, ...chain.map((c) => c.data)]);
  const rows = useMemo(() => applyScope(all, scope, ctx), [all, scope, ctx]);
  const failedMonths = months.filter((_, i) => chain[i]?.isError);
  return {
    rows, all, ctx,
    loading: chain.some((c) => c.isLoading),
    failedMonths,
    ready: facets.ready, programAvailable: programReady,
    /** A payer filter is chosen but payer data is not (yet) available: totals must NOT be shown as if it were applied. */
    payerBlocked: !!scope.programme && !programReady,
    clientsLoaded: !!clients.data,
  };
}
