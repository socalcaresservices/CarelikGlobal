import { useState } from "react";
import { useMutation } from "@tanstack/react-query";
import { Button } from "@carelik/ui";
import type { AwsApiClient } from "@/lib/aws-api";
import { useOrganization } from "@/providers/organization-provider";
import { Hint } from "./hint";
import { SummarySection } from "./ui/summary-section";

/**
 * The client's one permanent family link (moved here from Care requests: it belongs to the client's profile).
 * Asking again returns the same link; replace: true revokes the old one and makes a new one.
 */
export function FamilyLinkSection({ api, clientId }: { api: AwsApiClient; clientId: string }) {
  const { activeOrganizationId } = useOrganization();
  const [portalLink, setPortalLink] = useState("");
  const [portalNote, setPortalNote] = useState("");
  const createPortal = useMutation({
    mutationFn: (replace: boolean) => api.post<{ portal: { portalId: string; token: string | null; created: boolean; needsReplace: boolean } }>("/v1/care-portals", { organizationId: activeOrganizationId, clientId, replace }),
    onSuccess: ({ portal }) => {
      setPortalLink(portal.token ? window.location.origin + "/family#" + portal.token : "");
      setPortalNote(portal.needsReplace ? "This client's link was created before permanent links, so it cannot be shown again. Replace it once; after that the link can always be copied from here." : portal.created ? "Link created. Share it once; it never changes." : "This client already has a family link. It is shown below; no new link was made.");
    },
  });
  const revokePortals = useMutation({
    mutationFn: () => api.post<{ revoked: number }>("/v1/care-portals/revoke", { organizationId: activeOrganizationId, clientId }),
    onSuccess: () => { setPortalLink(""); setPortalNote(""); },
  });
  return (
    <SummarySection title="Family link" help="The family's permanent link to the schedule and care requests." summary="Show, replace or revoke the family's permanent link">
      <Hint>One permanent link per family. They bookmark it to see the schedule and coverage, request care and track requests. Showing it again never creates a second link.</Hint>
      <div className="mt-3 flex flex-wrap gap-2">
        <Button loading={createPortal.isPending && createPortal.variables === false} onClick={() => createPortal.mutate(false)}>Show family link</Button>
        <Button variant="secondary" loading={createPortal.isPending && createPortal.variables === true} onClick={() => { if (window.confirm("Replace this client's family link? The old link stops working and the family needs the new one.")) createPortal.mutate(true); }}>Replace link</Button>
        <Button variant="secondary" loading={revokePortals.isPending} onClick={() => revokePortals.mutate()}>Revoke this client's links</Button>
      </div>
      {portalNote ? <p role="status" className="mt-3 text-sm text-slate-700">{portalNote}</p> : null}
      {revokePortals.isSuccess ? <p role="status" className="mt-3 text-sm text-slate-700">{revokePortals.data.revoked} link(s) revoked. Old links no longer work; use Show family link to make a new one.</p> : null}
      {revokePortals.isError ? <p role="alert" className="mt-3 text-sm text-red-700">{revokePortals.error instanceof Error ? revokePortals.error.message : "Links were not revoked. Try again."}</p> : null}
      {createPortal.isError ? <p role="alert" className="mt-3 text-sm text-red-700">{createPortal.error instanceof Error ? createPortal.error.message : "The link was not created. Try again."}</p> : null}
      {portalLink ? <div className="mt-3 flex items-center gap-2"><input readOnly aria-label="Family link" value={portalLink} className="min-w-0 flex-1 rounded-lg border border-slate-200 px-3 py-2 text-sm" /><Button variant="secondary" onClick={() => void navigator.clipboard.writeText(portalLink)}>Copy</Button></div> : null}
    </SummarySection>
  );
}
