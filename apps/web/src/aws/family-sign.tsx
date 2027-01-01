// 0142 (switch familySigning): the Parent Portal's Review & Sign screen. The signer sees the visit as recorded and can only confirm it or report a problem; times cannot be edited here.
// The signature is sent as STROKES (the server draws the picture). The same attestation wording is kept in the record whatever the display language.
import { useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { AwsApiClient } from "@/lib/aws-api";
import { StrokePad, type Strokes } from "./stroke-pad";
import { renderPortalAttestation } from "@carelik/shared";
import { useI18n } from "@/i18n/core";
import type { MessageKey } from "@/i18n/en";
import { formatMinutes } from "./family-portal";

export interface SigningVisit {
  visitId: string; agencyName: string; clientFirstName: string; caregiverName: string | null; serviceName: string; serviceDate: string; timeIn: string; timeOut: string | null;
  workedMinutes: number | null; timezone: string; revisionHash: string; signerName: string; relationship: string; relationshipOther: string | null;
}

const day = (iso: string, tz: string, locale: string) => new Date(iso).toLocaleDateString(locale, { weekday: "long", month: "2-digit", day: "2-digit", year: "numeric", timeZone: tz });
const clock = (iso: string, tz: string, locale: string) => new Date(iso).toLocaleTimeString(locale, { hour: "numeric", minute: "2-digit", timeZone: tz });
const input = "min-h-11 w-full rounded-lg border border-slate-300 bg-white px-3";

export function ReviewAndSign({ api, clientId, visitId }: { api: AwsApiClient; clientId: string; visitId: string }) {
  const navigate = useNavigate();
  const { t, language, locale } = useI18n();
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
    onError: (cause) => setError((cause as { status?: number }).status === 409 ? t("sign.errChanged") : t("sign.errSave")),
  });

  if (q.isPending) return <p role="status" className="text-sm text-slate-600">{t("common.loading")}</p>;
  if (q.isError || !q.data) return <div className="space-y-3"><p role="alert" className="text-sm text-slate-800">{t("sign.unavailable")}</p><button type="button" onClick={() => navigate(back)} className="min-h-11 rounded-lg border border-slate-300 px-4 font-medium">{t("sign.back")}</button></div>;
  const v = q.data.visit;
  const signerName = name ?? v.signerName;
  const times = `${clock(v.timeIn, v.timezone, locale)}${v.timeOut ? ` – ${clock(v.timeOut, v.timezone, locale)}` : ""}`;
  // The exact words the signer accepts: rendered by the same shared function the server uses to store them.
  const attestation = renderPortalAttestation(language, { caregiverName: v.caregiverName, serviceName: v.serviceName, timeIn: v.timeIn, timeOut: v.timeOut, timezone: v.timezone });

  if (done) {
    return <div className="space-y-3" role="status"><h1 className="text-xl font-semibold">{done === "confirmed" ? t("sign.thanksConfirmed") : t("sign.thanksReported")}</h1>
      <p className="text-sm text-slate-700">{t("sign.afterNote")}</p>
      <button type="button" onClick={() => navigate(back)} className="min-h-11 rounded-lg bg-violet-800 px-4 font-semibold text-white">{t("sign.back")}</button></div>;
  }

  function submit() {
    setError(null);
    if (!choice) return setError(t("sign.errChoose"));
    if (signerName.trim().length < 2) return setError(t("sign.errName"));
    if (choice === "confirmed") {
      if (method === "draw" && !signature) return setError(t("sign.errSign"));
      if (!attested) return setError(t("sign.errTick"));
    } else if (problem.trim().length < 3) return setError(t("sign.errDescribe"));
    send.mutate({
      outcome: choice, method: choice === "confirmed" ? method : null, signerName: signerName.trim(), disputeReason: choice === "disputed" ? problem.trim() : null,
      attested: choice === "confirmed", revisionHash: v.revisionHash, responseKey: responseKey.current, language,
      ...(choice === "confirmed" && method === "draw" ? { strokes: signature } : {}),
    });
  }

  return (
    <div className="space-y-4">
      <h1 className="text-xl font-semibold">{t("sign.title")}</h1>
      <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 rounded-xl border border-slate-200 bg-white p-4 text-sm">
        <dt className="text-slate-600">{t("sign.client")}</dt><dd>{v.clientFirstName}</dd>
        <dt className="text-slate-600">{t("sign.caregiver")}</dt><dd>{v.caregiverName ?? "—"}</dd>
        <dt className="text-slate-600">{t("sign.service")}</dt><dd>{v.serviceName}</dd>
        <dt className="text-slate-600">{t("sign.date")}</dt><dd>{day(v.timeIn, v.timezone, locale)}</dd>
        <dt className="text-slate-600">{t("sign.timeInOut")}</dt><dd>{times}</dd>
        <dt className="text-slate-600">{t("sign.totalHours")}</dt><dd>{v.workedMinutes ? formatMinutes(v.workedMinutes) : "—"}</dd>
      </dl>
      <p className="text-xs text-slate-600">{t("sign.timesNote")}</p>
      <fieldset className="space-y-2"><legend className="sr-only">{t("sign.yourAnswer")}</legend>
        <label className="flex min-h-11 items-center gap-2"><input type="radio" name="choice" checked={choice === "confirmed"} onChange={() => setChoice("confirmed")} /> {t("sign.confirm")}</label>
        <label className="flex min-h-11 items-center gap-2"><input type="radio" name="choice" checked={choice === "disputed"} onChange={() => setChoice("disputed")} /> {t("sign.report")}</label>
      </fieldset>
      {choice ? <label className="block text-sm">{t("sign.fullName")}<input value={signerName} onChange={(e) => setName(e.target.value)} maxLength={200} className={input} /></label> : null}
      {choice === "confirmed" ? (
        <div className="space-y-3">
          <p className="text-sm text-slate-700">{t("sign.signingAs")} <strong>{v.relationship === "other" ? (v.relationshipOther?.trim() ? t("rel.otherWith", { text: v.relationshipOther.trim() }) : t("rel.otherKind")) : t(`rel.${v.relationship}` as MessageKey)}</strong>.</p>
          <div role="radiogroup" aria-label={t("sign.howSign")} className="flex gap-4 text-sm">
            <label className="flex min-h-11 items-center gap-2"><input type="radio" name="method" checked={method === "draw"} onChange={() => setMethod("draw")} /> {t("sign.draw")}</label>
            <label className="flex min-h-11 items-center gap-2"><input type="radio" name="method" checked={method === "typed"} onChange={() => setMethod("typed")} /> {t("sign.typed")}</label>
          </div>
          {method === "draw" ? <StrokePad onChange={setSignature} label={t("sign.signature")} /> : <p className="text-sm text-slate-600">{t("sign.typedNote")}</p>}
          <label className="flex items-start gap-2 text-sm"><input type="checkbox" checked={attested} onChange={(e) => setAttested(e.target.checked)} className="mt-1 h-5 w-5" />
            <span lang={language}>{attestation}</span></label>
        </div>
      ) : null}
      {choice === "disputed" ? <label className="block text-sm">{t("sign.whatWrong")}<textarea value={problem} onChange={(e) => setProblem(e.target.value)} maxLength={1000} rows={3} className={input} placeholder={t("sign.whatWrongHint")} /></label> : null}
      {error ? <p role="alert" className="text-sm text-red-700">{error}</p> : null}
      <div className="flex gap-3">
        <button type="button" disabled={send.isPending} onClick={submit} className="min-h-11 rounded-lg bg-violet-800 px-5 font-semibold text-white disabled:opacity-60">{send.isPending ? t("sign.sending") : choice === "disputed" ? t("sign.sendReport") : t("sign.confirm")}</button>
        <button type="button" onClick={() => navigate(back)} className="min-h-11 rounded-lg border border-slate-300 px-4 font-medium">{t("common.cancel")}</button>
      </div>
    </div>
  );
}
