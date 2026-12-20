// 0142 (switch familySigning): the Parent Portal's Review & Sign screen. The signer sees the visit as recorded and can only confirm it or report a problem; times cannot be edited here.
// The signature is sent as STROKES (the server draws the picture). The same attestation wording is kept in the record whatever the display language.
import { useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { AwsApiClient } from "@/lib/aws-api";
import { StrokePad, type Strokes } from "./stroke-pad";
import { formatMinutes, relationshipLabel } from "./family-portal";

export interface SigningVisit {
  visitId: string; agencyName: string; clientFirstName: string; caregiverName: string | null; serviceName: string; serviceDate: string; timeIn: string; timeOut: string | null;
  workedMinutes: number | null; timezone: string; revisionHash: string; signerName: string; relationship: string; relationshipOther: string | null;
}

const day = (iso: string, tz: string) => new Date(iso).toLocaleDateString([], { weekday: "long", month: "long", day: "numeric", year: "numeric", timeZone: tz });
const clock = (iso: string, tz: string) => new Date(iso).toLocaleTimeString([], { hour: "numeric", minute: "2-digit", timeZone: tz });
const input = "min-h-11 w-full rounded-lg border border-slate-300 bg-white px-3";

export function ReviewAndSign({ api, clientId, visitId }: { api: AwsApiClient; clientId: string; visitId: string }) {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const q = useQuery({ queryKey: ["family-signing", clientId, visitId], retry: false, queryFn: () => api.get<{ visit: SigningVisit }>(`/v1/family/clients/${clientId}/visits/${visitId}/signing`) });
  const [choice, setChoice] = useState<"confirmed" | "disputed" | null>(null);
  const [method, setMethod] = useState<"draw" | "typed">("draw");
  const [name, setName] = useState<string | null>(null);
  const [signature, setSignature] = useState<Strokes | null>(null);
  const [attested, setAttested] = useState(false);
  const [problem, setProblem] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<"confirmed" | "disputed" | null>(null);
  const responseKey = useRef(crypto.randomUUID());
  const back = `/portal/${clientId}/visits`;

  const send = useMutation({
    mutationFn: (body: Record<string, unknown>) => api.post(`/v1/family/clients/${clientId}/visits/${visitId}/sign`, body),
    onSuccess: () => { setDone(choice); void queryClient.invalidateQueries({ queryKey: ["family-visits", clientId] }); },
    onError: (cause) => setError((cause as { status?: number }).status === 409 ? "This visit changed or was already answered. Go back and open it again." : "Your answer was not saved. Check your connection and try again."),
  });

  if (q.isPending) return <p role="status" className="text-sm text-slate-600">Loading…</p>;
  if (q.isError || !q.data) return <div className="space-y-3"><p role="alert" className="text-sm text-slate-800">This visit is not available to sign. It may already have been answered.</p><button type="button" onClick={() => navigate(back)} className="min-h-11 rounded-lg border border-slate-300 px-4 font-medium">Back to visit history</button></div>;
  const v = q.data.visit;
  const signerName = name ?? v.signerName;
  const times = `${clock(v.timeIn, v.timezone)}${v.timeOut ? ` to ${clock(v.timeOut, v.timezone)}` : ""}`;

  if (done) {
    return <div className="space-y-3" role="status"><h1 className="text-xl font-semibold">{done === "confirmed" ? "Thank you. Your confirmation was recorded." : "Thank you. Your report was sent to the agency."}</h1>
      <p className="text-sm text-slate-700">The agency reviews every answer. Your answer does not change the recorded hours.</p>
      <button type="button" onClick={() => navigate(back)} className="min-h-11 rounded-lg bg-violet-800 px-4 font-semibold text-white">Back to visit history</button></div>;
  }

  function submit() {
    setError(null);
    if (!choice) return setError("Choose Confirm & Sign or Report a Problem.");
    if (signerName.trim().length < 2) return setError("Enter your full name.");
    if (choice === "confirmed") {
      if (method === "draw" && !signature) return setError("Sign in the box.");
      if (!attested) return setError("Tick the box to confirm the visit took place as shown.");
    } else if (problem.trim().length < 3) return setError("Describe what is wrong with this visit.");
    send.mutate({
      outcome: choice, method: choice === "confirmed" ? method : null, signerName: signerName.trim(), disputeReason: choice === "disputed" ? problem.trim() : null,
      attested: choice === "confirmed", revisionHash: v.revisionHash, responseKey: responseKey.current, language: "en",
      ...(choice === "confirmed" && method === "draw" ? { strokes: signature } : {}),
    });
  }

  return (
    <div className="space-y-4">
      <h1 className="text-xl font-semibold">Review &amp; sign</h1>
      <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 rounded-xl border border-slate-200 bg-white p-4 text-sm">
        <dt className="text-slate-600">Client</dt><dd>{v.clientFirstName}</dd>
        <dt className="text-slate-600">Caregiver</dt><dd>{v.caregiverName ?? "—"}</dd>
        <dt className="text-slate-600">Service</dt><dd>{v.serviceName}</dd>
        <dt className="text-slate-600">Date</dt><dd>{day(v.timeIn, v.timezone)}</dd>
        <dt className="text-slate-600">Time in / out</dt><dd>{times}</dd>
        <dt className="text-slate-600">Total hours</dt><dd>{v.workedMinutes ? formatMinutes(v.workedMinutes) : "—"}</dd>
      </dl>
      <p className="text-xs text-slate-600">These times were recorded by the system and cannot be changed here. If something is wrong, report a problem.</p>
      <fieldset className="space-y-2"><legend className="sr-only">Your answer</legend>
        <label className="flex min-h-11 items-center gap-2"><input type="radio" name="choice" checked={choice === "confirmed"} onChange={() => setChoice("confirmed")} /> Confirm &amp; Sign</label>
        <label className="flex min-h-11 items-center gap-2"><input type="radio" name="choice" checked={choice === "disputed"} onChange={() => setChoice("disputed")} /> Report a Problem</label>
      </fieldset>
      {choice ? <label className="block text-sm">Your full name<input value={signerName} onChange={(e) => setName(e.target.value)} maxLength={200} className={input} /></label> : null}
      {choice === "confirmed" ? (
        <div className="space-y-3">
          <p className="text-sm text-slate-700">Signing as <strong>{relationshipLabel(v.relationship, v.relationshipOther)}</strong>.</p>
          <div role="radiogroup" aria-label="How you sign" className="flex gap-4 text-sm">
            <label className="flex min-h-11 items-center gap-2"><input type="radio" name="method" checked={method === "draw"} onChange={() => setMethod("draw")} /> Draw signature</label>
            <label className="flex min-h-11 items-center gap-2"><input type="radio" name="method" checked={method === "typed"} onChange={() => setMethod("typed")} /> Type my name</label>
          </div>
          {method === "draw" ? <StrokePad onChange={setSignature} label="Your signature" /> : <p className="text-sm text-slate-600">Your typed full name above is your confirmation.</p>}
          <label className="flex items-start gap-2 text-sm"><input type="checkbox" checked={attested} onChange={(e) => setAttested(e.target.checked)} className="mt-1 h-5 w-5" />
            <span>I confirm that {v.caregiverName ?? "the caregiver"} provided {v.serviceName} on {day(v.timeIn, v.timezone)} from {times}.</span></label>
        </div>
      ) : null}
      {choice === "disputed" ? <label className="block text-sm">What is wrong?<textarea value={problem} onChange={(e) => setProblem(e.target.value)} maxLength={1000} rows={3} className={input} placeholder="For example: the caregiver left earlier" /></label> : null}
      {error ? <p role="alert" className="text-sm text-red-700">{error}</p> : null}
      <div className="flex gap-3">
        <button type="button" disabled={send.isPending} onClick={submit} className="min-h-11 rounded-lg bg-violet-800 px-5 font-semibold text-white disabled:opacity-60">{send.isPending ? "Sending…" : choice === "disputed" ? "Send report" : "Confirm & Sign"}</button>
        <button type="button" onClick={() => navigate(back)} className="min-h-11 rounded-lg border border-slate-300 px-4 font-medium">Cancel</button>
      </div>
    </div>
  );
}
