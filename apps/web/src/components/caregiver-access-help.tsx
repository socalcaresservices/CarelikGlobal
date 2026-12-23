import { useState } from "react";
import { useI18n } from "@/i18n/core";

/** A reusable entry address, never an invitation token or a login callback URL. */
export function CaregiverAccessHelp() {
  const { t } = useI18n();
  const address = `${window.location.origin}/service-verification`;
  const [message, setMessage] = useState("");
  return <details className="mt-4 rounded-xl border border-slate-200 bg-white p-3 text-sm">
    <summary className="min-h-11 cursor-pointer font-semibold text-slate-900">{t("cg.help.summary")}</summary>
    <p className="mt-2">{t("cg.help.same")}</p>
    <a className="mt-2 block break-all text-og-link underline" href={address}>{address}</a>
    <button className="mt-2 min-h-11 rounded-lg border border-slate-300 px-3 font-medium" type="button" onClick={async () => {
      try { await navigator.clipboard.writeText(address); setMessage(t("cg.help.copied")); }
      catch { setMessage(t("cg.help.copyManual")); }
    }}>{t("cg.help.copy")}</button>
    {message ? <p role="status">{message}</p> : null}
    <ul className="mt-3 list-disc space-y-2 pl-5 text-slate-700">
      <li><strong>{t("cg.help.iphone")}</strong>{t("cg.help.iphoneBody")}</li>
      <li><strong>{t("cg.help.android")}</strong>{t("cg.help.androidBody")}</li>
      <li><strong>{t("cg.help.first")}</strong>{t("cg.help.firstBody")}</li>
      <li><strong>{t("cg.help.expired")}</strong>{t("cg.help.expiredBody")}</li>
      <li><strong>{t("cg.help.noVisits")}</strong>{t("cg.help.noVisitsBody")}</li>
    </ul>
  </details>;
}
