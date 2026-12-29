// The recipient's page for confirming a visit later (0036). No account: the
// link token (in the URL fragment, never sent to the web server) plus the
// 6-digit code the agency gave by phone. Shows only what is needed to confirm:
// agency, service, date, times, worked time and the caregiver's first name.
import { useRef, useState } from "react";
import { LanguageProvider, LanguageSwitch } from "@/i18n";
import { useI18n } from "@/i18n/core";
import { Button, Card } from "@carelik/ui";
import type { AwsApiClient } from "@/lib/aws-api";
import { formatClockTime, formatDateOnly, formatDuration, setAgencyTimeZone } from "@/lib/service-verification";
import { StrokePad, type Strokes } from "./stroke-pad";
import { useLinkToken } from "./care-public-pages";
import { InfoTip } from "./ui/info-tip";

interface VisitToConfirm {
  agencyName: string;
  recipientName: string;
  serviceName: string;
  serviceDate: string;
  timeIn: string;
  timeOut: string;
  workedMinutes: number;
  caregiverFirstName: string;
  timezone: string;
  expiresAt: string;
  attemptsLeft: number;
}

const message = (cause: unknown, fallback: string, language: string = "en") => (language === "en" && cause instanceof Error && cause.message ? cause.message : fallback);
const input = "mt-1 block w-full rounded-lg border border-slate-300 px-3 py-3 text-base";

function Shell({ title, children }: { title: string; children: React.ReactNode }) {
  const { t } = useI18n();
  return (
    <div className="min-h-screen bg-slate-50 px-4 py-6">
      <main className="mx-auto max-w-lg space-y-4">
        <div>
          <h1 className="text-xl font-semibold text-slate-950">{title}</h1>
          <p className="text-xs uppercase tracking-wide text-slate-400">{t("cv.footer")}</p>
        </div>
        <LanguageSwitch />
        {children}
      </main>
    </div>
  );
}

/** No account here, so the language is the browser's own choice (no server preference to read or write). */
export function ConfirmVisitPage({ api }: { api: AwsApiClient }) {
  return <LanguageProvider><ConfirmVisit api={api} /></LanguageProvider>;
}

function ConfirmVisit({ api }: { api: AwsApiClient }) {
  const { t, language, locale } = useI18n();
  const dateOf = (d: string) => (language === "es" ? new Date(`${d}T12:00:00`).toLocaleDateString(locale, { weekday: "short", month: "2-digit", day: "2-digit", year: "numeric" }) : formatDateOnly(d));
  const token = useLinkToken();
  const [code, setCode] = useState("");
  const [visit, setVisit] = useState<VisitToConfirm | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [choice, setChoice] = useState<"confirmed" | "disputed" | null>(null);
  const [method, setMethod] = useState<"draw" | "typed">("draw");
  const [name, setName] = useState("");
  const [signature, setSignature] = useState<Strokes | null>(null);
  const [attested, setAttested] = useState(false);
  const [dispute, setDispute] = useState("");
  const [done, setDone] = useState<"confirmed" | "disputed" | null>(null);
  const responseKey = useRef(crypto.randomUUID());

  if (!token) {
    return <Shell title={t("cv.title")}><Card className="p-4"><p>{t("cv.incomplete")}</p></Card></Shell>;
  }

  async function open() {
    if (!/^\d{6}$/.test(code)) return setError(t("cv.errCode"));
    setBusy(true);
    setError(null);
    try {
      const r = await api.post<{ visit: VisitToConfirm }>(`/v1/public/visit-confirmations/${token}/open`, { code });
      setAgencyTimeZone(r.visit.timezone);
      setVisit(r.visit);
      setName(r.visit.recipientName);
    } catch (cause) {
      setError(message(cause, t("cv.errCheck"), language));
    } finally {
      setBusy(false);
    }
  }

  async function submit() {
    if (!visit || !choice) return;
    if (name.trim().length < 2) return setError(t("cv.errName"));
    if (choice === "confirmed") {
      if (method === "draw" && !signature) return setError(t("cv.errSign"));
      if (!attested) return setError(t("sign.errTick"));
    } else if (dispute.trim().length < 3) {
      return setError(t("sign.errDescribe"));
    }
    setBusy(true);
    setError(null);
    try {
      await api.post(`/v1/public/visit-confirmations/${token}/respond`, {
        code,
        outcome: choice,
        method: choice === "confirmed" ? method : null,
        signerName: name.trim(),
        disputeReason: choice === "disputed" ? dispute.trim() : null,
        attested: choice === "confirmed" ? attested : false,
        ...(choice === "confirmed" && method === "draw" ? { strokes: signature } : {}),
        responseKey: responseKey.current,
      });
      setDone(choice);
    } catch (cause) {
      setError(message(cause, t("sign.errSave"), language));
    } finally {
      setBusy(false);
    }
  }

  if (done) {
    return (
      <Shell title={visit?.agencyName ?? t("cv.footerShort")}>
        <Card className="space-y-2 p-4">
          <p className="text-lg font-semibold text-slate-950">{done === "confirmed" ? t("cv.thanksConfirm") : t("cv.thanksReport")}</p>
          <p className="text-sm text-slate-700">{t("cv.thanksNote")}</p>
        </Card>
      </Shell>
    );
  }

  if (!visit) {
    return (
      <Shell title={t("cv.title")}>
        <Card className="space-y-3 p-4">
          <p className="text-sm text-slate-700">{t("cv.codeIntro")}</p>
          <form onSubmit={(e) => { e.preventDefault(); void open(); }} className="space-y-3">
            <label className="block text-sm font-medium text-slate-700">{t("cv.code")}
              <input value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, "").slice(0, 6))} inputMode="numeric" autoComplete="one-time-code" className={`${input} font-mono tracking-widest`} />
            </label>
            {error ? <p role="alert" className="text-sm text-red-700">{error}</p> : null}
            <Button type="submit" disabled={busy} className="min-h-11 w-full">{t("cv.continue")}</Button>
          </form>
          <p className="text-xs text-slate-500">{t("cv.codeHelp")}</p>
        </Card>
      </Shell>
    );
  }

  const times = `${formatClockTime(visit.timeIn)} – ${formatClockTime(visit.timeOut)}`;
  return (
    <Shell title={visit.agencyName}>
      <Card className="space-y-2 p-4">
        <div className="flex items-center gap-1.5"><h2 className="text-base font-semibold text-slate-950">{t("cv.check")}</h2><InfoTip label={`About ${t("cv.check")}`}>Check the visit details before you answer.</InfoTip></div>
        <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-sm">
          <dt className="text-slate-500">{t("cv.service")}</dt><dd className="font-medium">{visit.serviceName}</dd>
          <dt className="text-slate-500">{t("cv.date")}</dt><dd className="font-medium">{dateOf(visit.serviceDate)}</dd>
          <dt className="text-slate-500">{t("cv.time")}</dt><dd className="font-medium">{times}</dd>
          <dt className="text-slate-500">{t("cv.length")}</dt><dd className="font-medium">{formatDuration(visit.workedMinutes)}</dd>
          <dt className="text-slate-500">{t("cv.caregiver")}</dt><dd className="font-medium">{visit.caregiverFirstName}</dd>
        </dl>
      </Card>

      <Card className="space-y-3 p-4">
        <fieldset className="space-y-2">
          <legend className="text-sm font-medium text-slate-700">{t("cv.question")}</legend>
          <label className="flex min-h-11 items-center gap-2 rounded-lg border border-slate-200 p-3 text-base">
            <input type="radio" name="choice" checked={choice === "confirmed"} onChange={() => setChoice("confirmed")} /> {t("cv.yes")}
          </label>
          <label className="flex min-h-11 items-center gap-2 rounded-lg border border-slate-200 p-3 text-base">
            <input type="radio" name="choice" checked={choice === "disputed"} onChange={() => setChoice("disputed")} /> {t("cv.no")}
          </label>
        </fieldset>

        {choice ? (
          <label className="block text-sm font-medium text-slate-700">{t("cv.fullName")}
            <input value={name} onChange={(e) => setName(e.target.value)} maxLength={200} autoComplete="name" className={input} />
          </label>
        ) : null}

        {choice === "confirmed" ? (
          <div className="space-y-3">
            <div className="flex gap-2">
              <Button type="button" variant={method === "draw" ? "primary" : "secondary"} onClick={() => setMethod("draw")}>{t("cv.signFinger")}</Button>
              <Button type="button" variant={method === "typed" ? "primary" : "secondary"} onClick={() => { setMethod("typed"); setSignature(null); }}>{t("cv.typeName")}</Button>
            </div>
            {method === "draw" ? <StrokePad onChange={setSignature} label={t("cv.signature")} /> : <p className="text-sm text-slate-600">{t("cv.typedNote")}</p>}
            <label className="flex gap-2 text-sm text-slate-800">
              <input type="checkbox" checked={attested} onChange={(e) => setAttested(e.target.checked)} className="mt-1 h-5 w-5" />
              <span>{t("cv.attest", { who: visit.caregiverFirstName, service: visit.serviceName, date: dateOf(visit.serviceDate), times })}</span>
            </label>
          </div>
        ) : null}

        {choice === "disputed" ? (
          <label className="block text-sm font-medium text-slate-700">{t("cv.whatWrong")}
            <textarea value={dispute} onChange={(e) => setDispute(e.target.value)} maxLength={1000} rows={3} className={input} placeholder={t("cv.example")} />
          </label>
        ) : null}

        {error ? <p role="alert" className="text-sm text-red-700">{error}</p> : null}
        {choice ? <Button type="button" disabled={busy} onClick={() => void submit()} className="min-h-11 w-full">{choice === "confirmed" ? t("cv.sendConfirm") : t("cv.sendReport")}</Button> : null}
      </Card>
    </Shell>
  );
}
