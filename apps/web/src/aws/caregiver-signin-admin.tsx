import { useQueryClient } from "@tanstack/react-query";
import { InfoTip } from "./ui/info-tip";
import { useState, type ReactNode } from "react";
import { Button } from "@carelik/ui";
import { formatDateTime } from "@/lib/service-verification";
import { newIdempotencyKey } from "@/lib/sv-backend";
import { useOrganization } from "@/providers/organization-provider";
import { useAwsApi } from "./aws-workspace";
import { rowButton } from "./profile-ui";
import { EMAIL, SIGNIN_KEYS, alertWords, type SigninSummary } from "./caregiver-signin-data";
import { HelpLine } from "./ui/help-line";
import { confirmLeave, saveFailed, useUnsavedChanges } from "./unsaved-changes";
import { UnsavedNote } from "./unsaved-changes-ui";

const SIGNIN_FORM = "signin-form";
const inputClass = "mt-0.5 block w-full rounded-lg border border-slate-200 px-2.5 py-1.5 text-sm";

/**
 * Admin corrections to a caregiver's contact and sign-in (release switch `caregiverSignIn`, migration 0127). Everything here is the server's answer: the saved
 * addresses are read from the profile summary (works for every role that may manage the Care Team, unlike the staff roster), and every change is followed by a reload of that summary.
 * Passwords never appear. When the environment has not switched this on, the summary is "unavailable" and the profile keeps its earlier controls.
 */
function useAction() {
  const qc = useQueryClient();
  const [state, setState] = useState<{ busy: boolean; ok: string | null; error: string | null }>({ busy: false, ok: null, error: null });
  const run = async (work: () => Promise<string>) => {
    setState({ busy: true, ok: null, error: null });
    try {
      const ok = await work();
      await Promise.all(SIGNIN_KEYS.map((k) => qc.invalidateQueries({ queryKey: [k] })));
      setState({ busy: false, ok, error: null });
      return true;
    } catch (cause) {
      setState({ busy: false, ok: null, error: saveFailed(cause) });
      return false;
    }
  };
  return { state, run };
}
const Result = ({ state }: { state: { ok: string | null; error: string | null } }) => state.error ? <p role="alert" className="text-sm text-red-700">{state.error}</p> : state.ok ? <p role="status" className="text-sm text-emerald-800">{state.ok}</p> : null;

/**
 * Under the contact email field of Edit profile: where alerts go, a bounce warning, and clearing the saved address (its own confirmed step).
 * Adding or changing the address is part of Save changes.
 */
export function ContactEmailNotes({ caregiverRecordId, summary, onCleared }: { caregiverRecordId: string; summary: SigninSummary; onCleared: () => void }) {
  const api = useAwsApi();
  const { activeOrganizationId } = useOrganization();
  const { state, run } = useAction();
  const [confirmClear, setConfirmClear] = useState(false);
  const saved = summary.contactEmail ?? "";
  return (
    <div className="w-full space-y-2 font-normal" data-testid="contact-email-editor">
      {summary.alertDestination === "contact" ? <p className="text-xs text-slate-700" data-testid="alert-destination">{alertWords(summary)}</p>
        : <p className="flex items-center gap-1.5 text-xs font-medium text-amber-900" data-testid="alert-destination">{summary.alertDestination === "signin" ? "Shift alerts go to the sign-in email" : "No email for shift alerts"}<InfoTip label="About shift alert email">{alertWords(summary)}</InfoTip></p>}
      {saved && summary.emailStatus?.contactEmail.suppressed ? <p className="rounded-lg border border-amber-300 bg-amber-50 p-2 text-sm text-amber-950" role="status" data-testid="contact-email-bounced">Email to this address {summary.emailStatus.contactEmail.reason === "complaint" ? "was reported as unwanted" : "bounced"}, so Ogevia has stopped emailing it. Check the address with the caregiver and save the correct one.</p> : null}
      {saved && !confirmClear ? <button type="button" className={rowButton} onClick={() => setConfirmClear(true)} disabled={state.busy}>Clear contact email</button> : null}
      {saved && confirmClear ? (
        <div className="space-y-2 rounded-lg border border-amber-300 bg-amber-50 p-2 text-sm text-amber-950" role="group" aria-label="Confirm clearing the contact email">
          <p>Clear the contact email? {summary.signinEmail ? `Alerts will then go to the sign-in address (${summary.signinEmail}).` : "There is no sign-in address either, so Ogevia will not be able to email shift alerts."} The sign-in itself does not change.</p>
          <div className="flex gap-2">
            <Button type="button" variant="secondary" disabled={state.busy} onClick={async () => { if (await run(async () => { await api.post(`/v1/caregivers/${encodeURIComponent(caregiverRecordId)}/contact/clear`, { organizationId: activeOrganizationId }, { idempotencyKey: newIdempotencyKey() }); return "Changes saved. Contact email cleared."; })) { setConfirmClear(false); onCleared(); } }}>Yes, clear it</Button>
            <button type="button" className={rowButton} onClick={() => setConfirmClear(false)}>Keep it</button>
          </div>
        </div>
      ) : null}
      <Result state={state} />
    </div>
  );
}

/** Manage sign-in: what the Admin may do depends on the state of the sign-in. */
export function SigninManager({ caregiverRecordId, summary, onSendInvitation, inactive = false }: { caregiverRecordId: string; summary: SigninSummary; onSendInvitation: () => void; /** the caregiver record is Inactive */ inactive?: boolean }) {
  const api = useAwsApi();
  const { activeOrganizationId } = useOrganization();
  const { state, run } = useAction();
  const [email, setEmail] = useState("");
  const [reason, setReason] = useState("");
  const [confirm, setConfirm] = useState<null | "cancel" | "remove">(null);
  const base = `/v1/caregivers/${encodeURIComponent(caregiverRecordId)}`;
  const org = { organizationId: activeOrganizationId };
  const key = () => ({ idempotencyKey: newIdempotencyKey() });
  const dirty = email !== "" || reason !== "";
  useUnsavedChanges(dirty, SIGNIN_FORM);
  const validNew = EMAIL.test(email.trim()) && email.trim().toLowerCase() !== (summary.signinEmail ?? "").toLowerCase();
  const field = (label: string, hint: ReactNode) => (
    <label className="block text-sm font-medium">{label}
      <input className={inputClass} type="email" autoComplete="off" maxLength={254} value={email} onChange={(e) => setEmail(e.target.value)} />
      <span className="mt-0.5 block text-xs font-normal text-slate-700">{hint}</span>
    </label>
  );

  if (summary.signinState === "none") return (
    <div className="space-y-2" data-testid="signin-manager">
      <p className="text-sm text-slate-800">This caregiver has no app sign-in yet.</p>
      <button type="button" className={rowButton} onClick={onSendInvitation}>Send invitation</button>
    </div>
  );

  if (summary.signinState === "removed") return (
    <div className="space-y-2" data-testid="signin-manager">
      {/* Two separate switches (Owner, 2026-12-31: keep them separate and say so): Approve for work brings an inactive caregiver back; only an Administrator switches a removed sign-in on again. */}
      {inactive ? <>
        <HelpLine>This caregiver is inactive, so they cannot sign in. The caregiver record, assignments, visits, documents and history are kept.</HelpLine>
        <HelpLine>To bring them back, use Approve for work. If app access was also removed, their sign-in stays off after that until an Administrator switches the account on again in Accounts.</HelpLine>
      </> : <>
        <p role="status" className="rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-sm text-amber-900" data-testid="app-access-off">App access is off. This caregiver cannot sign in, even if they are approved for work.</p>
        <HelpLine>To give access back, an Administrator switches the account on again in Accounts. The caregiver record, assignments, visits, documents and history are kept.</HelpLine>
      </>}
    </div>
  );

  if (summary.signinState === "pending") return (
    <div className="space-y-3" data-testid="signin-manager">
      <p className="text-sm text-slate-800">Invited at <strong>{summary.signinEmail}</strong>. They have not signed in yet.</p>
      <form className="space-y-2" onSubmit={async (e) => {
        e.preventDefault(); if (!validNew || state.busy) return;
        if (await run(async () => {
          const r = await api.post<{ oldInvitationWithdrawn?: boolean }>(`${base}/invitation/change`, { ...org, email: email.trim() }, key());
          return r.oldInvitationWithdrawn === false ? "New invitation sent. The old invitation can no longer be used; its cleanup is still pending and does not affect access." : "New invitation sent. The old invitation no longer works.";
        })) setEmail("");
      }}>
        {field("New invitation email", "The old invitation stops working and a new one is sent to this address, for the same caregiver record.")}
        <div className="flex flex-wrap items-center gap-2"><Button type="submit" disabled={!validNew || state.busy}>{state.busy ? "Saving..." : "Change invitation email"}</Button><UnsavedNote show={email !== "" && !state.busy} /></div>
      </form>
      <div className="flex flex-wrap gap-2">
        <button type="button" className={rowButton} disabled={state.busy} onClick={() => void run(async () => { await api.post(`${base}/invitation/resend`, org, key()); return "Invitation sent again."; })}>Resend invitation</button>
        {confirm !== "cancel" ? <button type="button" className={rowButton} onClick={() => setConfirm("cancel")} disabled={state.busy}>Cancel invitation</button> : null}
      </div>
      {confirm === "cancel" ? (
        <div className="space-y-2 rounded-lg border border-amber-300 bg-amber-50 p-2 text-sm text-amber-950" role="group" aria-label="Confirm cancelling the invitation">
          <p>Cancel this invitation? The link in the email stops working. The caregiver record stays, and you can invite them again at any address.</p>
          <div className="flex gap-2">
            <Button type="button" variant="secondary" disabled={state.busy} onClick={async () => { if (await run(async () => { await api.post(`${base}/invitation/cancel`, org, key()); return "Invitation cancelled."; })) setConfirm(null); }}>Yes, cancel it</Button>
            <button type="button" className={rowButton} onClick={() => setConfirm(null)}>Keep it</button>
          </div>
        </div>
      ) : null}
      <Result state={state} />
    </div>
  );

  return (
    <div className="space-y-3" data-testid="signin-manager">
      <p className="text-sm text-slate-800" data-testid="signin-current">{summary.signinEmail ? <>Signs in with <strong>{summary.signinEmail}</strong>.</> : <>Signed in. The sign-in address is held by the sign-in service; Ogevia has no copy of it. You can still change it: the new address is verified first.</>}</p>
      {summary.pendingChangeEmail ? (
        <div className="space-y-2 rounded-lg border border-slate-200 bg-slate-50 p-2 text-sm" data-testid="pending-change">
          <p>Waiting for the caregiver to confirm <strong>{summary.pendingChangeEmail}</strong>{summary.pendingChangeExpiresAt ? ` (the link expires ${formatDateTime(summary.pendingChangeExpiresAt)})` : ""}. Until then they keep signing in as before.</p>
          <button type="button" className={rowButton} disabled={state.busy} onClick={() => void run(async () => { await api.post(`${base}/signin-email/cancel`, org, key()); return "Pending change cancelled."; })}>Cancel pending change</button>
        </div>
      ) : null}
      <form className="space-y-2" onSubmit={async (e) => {
        e.preventDefault(); if (!validNew || state.busy) return;
        if (await run(async () => { await api.post(`${base}/signin-email/request`, { ...org, email: email.trim() }, key()); return `A confirmation link was emailed to ${email.trim()}. The sign-in changes when the caregiver opens it and confirms.`; })) setEmail("");
      }}>
        {field("New sign-in email", "A one-time link goes only to the new address. The caregiver opens it, signs in with the current email and confirms. Nothing changes until then, and assignments, visits, documents and history stay with this caregiver.")}
        <div className="flex flex-wrap items-center gap-2"><Button type="submit" disabled={!validNew || state.busy}>{state.busy ? "Saving..." : "Send verification to new address"}</Button><UnsavedNote show={email !== "" && !state.busy} /></div>
      </form>
      <div className="border-t border-slate-200 pt-2">
        {confirm !== "remove" ? <button type="button" className={rowButton} onClick={() => setConfirm("remove")} disabled={state.busy}>Remove app access</button> : (
          <div className="space-y-2 rounded-lg border border-amber-300 bg-amber-50 p-2 text-sm text-amber-950" role="group" aria-label="Confirm removing app access">
            <p>The caregiver can no longer sign in. Their record, assignments, visits, documents and history are kept. A visit in progress must be ended first.</p>
            <label className="block font-medium">Reason (required)
              <input className={inputClass} value={reason} maxLength={500} onChange={(e) => setReason(e.target.value)} />
            </label>
            <div className="flex gap-2">
              <Button type="button" variant="secondary" disabled={state.busy || reason.trim().length < 3} onClick={async () => { if (await run(async () => { await api.post(`${base}/app-access/remove`, { ...org, reason: reason.trim() }, key()); return "Changes saved. App access removed."; })) { setConfirm(null); setReason(""); } }}>Yes, remove access</Button>
              <button type="button" className={rowButton} onClick={() => confirmLeave(() => { setConfirm(null); setReason(""); }, SIGNIN_FORM)}>Keep access</button>
              <UnsavedNote show={reason !== "" && !state.busy} />
            </div>
          </div>
        )}
      </div>
      <Result state={state} />
    </div>
  );
}

