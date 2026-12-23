// R68: office screens that only have a client or caregiver CODE in their row look the stored NAME up in the same directories the Clients and Care team pages use
// (/v1/clients, /v1/caregivers). The server decides who may see names: a role without them keeps the code. A name is looked up only for display; no id, code or audit value changes.
import { useMemo } from "react";
import { caregiverName, useCaregivers } from "./care-team-admin";
import { useClients } from "./client-admin";
import { nameWithCode } from "./name-label";

/** `(code, prefix?) => label`: the client's name (code beside it only when the name is shared), else the code ("Client CODE" when prefixed). */
export function useClientLabelByCode(): (code: string | null | undefined, prefixCode?: boolean) => string {
  const clients = useClients();
  const byCode = useMemo(() => new Map((clients.data ?? []).map((c) => [c.clientCode, c])), [clients.data]);
  return (code, prefixCode = false) => {
    if (!code) return "";
    const c = byCode.get(code);
    const name = c ? [c.legalFirstName, c.legalLastName].filter(Boolean).join(" ") : "";
    return name ? nameWithCode(name, code, c?.duplicateName) : prefixCode ? `Client ${code}` : code;
  };
}

/** `(code) => label` for a caregiver code. */
export function useCaregiverLabelByCode(): (code: string | null | undefined) => string {
  const caregivers = useCaregivers();
  const byCode = useMemo(() => new Map((caregivers.data ?? []).map((c) => [c.caregiverCode, c])), [caregivers.data]);
  return (code) => {
    if (!code) return "";
    const c = byCode.get(code);
    const name = c ? caregiverName(c) : "";
    return name && name !== code ? name : code;
  };
}
