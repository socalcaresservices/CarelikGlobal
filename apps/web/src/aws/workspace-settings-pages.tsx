import { Link } from "react-router-dom";
import { useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef, useState } from "react";
import { Button, Card } from "@carelik/ui";
import { newIdempotencyKey } from "@/lib/sv-backend";
import { useOrganization } from "@/providers/organization-provider";
import { LETTERHEAD_FIELDS, EMPTY_LETTERHEAD, letterheadProblem, type LetterheadForm } from "./letterhead-validation";
import { contrastWithWhite } from "./contrast";
import { prepareLogoFile } from "./document-file";
import { HelpLine } from "./ui/help-line";
import { MyReadiness } from "./readiness/caregiver-readiness";
import { useLogo, useAwsApi, useBranding, useMyDisplayName, useSetMyDisplayName, type Branding } from "./aws-workspace";
import { InfoTip } from "./ui/info-tip";
import { useCgT } from "./cg-shell-i18n";
import { saveFailed, useUnsavedChanges } from "./unsaved-changes";
import { LeaveGuard, UnsavedNote } from "./unsaved-changes-ui";

const message = (cause: unknown, fallback: string) => (cause instanceof Error ? cause.message : fallback);

/** The signed-in person completes or changes their own display name. */
export function ProfilePage() {
  const { t, cg } = useCgT();
  const { displayName } = useMyDisplayName();
  const save = useSetMyDisplayName();
  const [name, setName] = useState("");
  const [state, setState] = useState<{ busy: boolean; error: string | null; done: boolean }>({ busy: false, error: null, done: false });
  useEffect(() => setName(displayName ?? ""), [displayName]);
  // Office staff get the shared save behaviour; the caregiver app keeps its own translated form.
  const dirty = !cg && name.trim() !== (displayName ?? "").trim();
  useUnsavedChanges(dirty);

  async function submit() {
    const trimmed = name.trim();
    if (trimmed.length < 2 || trimmed.length > 80) {
      setState({ busy: false, error: t("cg.prof.nameInvalid"), done: false });
      return;
    }
    setState({ busy: true, error: null, done: false });
    try {
      await save(trimmed);
      setState({ busy: false, error: null, done: true });
    } catch (cause) {
      setState({ busy: false, error: cg ? t("cg.prof.saveFail") : message(cause, t("cg.prof.saveFail")), done: false });
    }
  }

  return (
    <div className="max-w-md space-y-3">
      <h1 className="text-xl font-semibold text-slate-950">{t("cg.prof.title")}</h1>
      <Card>
        <form onSubmit={(e) => { e.preventDefault(); void submit(); }} className="space-y-3">
          <label className="block text-sm font-medium text-slate-700">
            {t("cg.prof.nameLabel")}
            <input value={name} maxLength={80} onChange={(e) => { setName(e.target.value); setState((o) => ({ ...o, done: false })); }} autoComplete="name" className="mt-0.5 block min-h-11 w-full rounded-md border border-slate-200 px-2 py-1.5 text-base md:min-h-0 md:text-sm" />
          </label>
          {state.error ? <p role="alert" className="text-sm text-red-700">{state.error}</p> : null}
          {state.done ? <p role="status" className="text-sm text-emerald-800">{cg ? t("cg.prof.saved") : "Changes saved."}</p> : null}
          <div className="flex flex-wrap items-center gap-2">
            <Button type="submit" disabled={state.busy || (!cg && !dirty)}>{state.busy ? (cg ? t("cg.prof.saving") : "Saving...") : t("cg.prof.save")}</Button>
            <UnsavedNote show={dirty && !state.busy} />
          </div>
        </form>
      </Card>
      <MyReadiness />
    </div>
  );
}

/** Administrator only: agency name and accent colour, applied to every role's header. */
export function BrandingSettingsPage() {
  const api = useAwsApi();
  const queryClient = useQueryClient();
  const { activeOrganizationId, hasPermission } = useOrganization();
  const branding = useBranding();
  const [name, setName] = useState("");
  const [color, setColor] = useState("#0f172a");
  const [base, setBase] = useState<{ name: string; color: string } | null>(null);   // what the server holds, to tell whether anything changed
  const [state, setState] = useState<{ busy: boolean; error: string | null; done: boolean }>({ busy: false, error: null, done: false });
  const key = useRef(newIdempotencyKey());
  useEffect(() => {
    if (branding.data) {
      setName(branding.data.displayName);
      setColor(branding.data.accentColor ?? "#0f172a");
      setBase({ name: branding.data.displayName, color: (branding.data.accentColor ?? "#0f172a").toLowerCase() });
    }
  }, [branding.data]);

  const dirty = !!base && (name !== base.name || color.toLowerCase() !== base.color);
  useUnsavedChanges(dirty);
  if (!hasPermission("organization.update")) return <p className="text-sm text-slate-600">Only the agency Administrator can change branding.</p>;

  const valid = /^#[0-9a-fA-F]{6}$/.test(color);
  const contrast = valid ? contrastWithWhite(color.toLowerCase()) : null;
  const readable = contrast !== null && contrast >= 4.5;

  async function submit() {
    if (!readable || name.trim().length < 2) {
      setState({ busy: false, error: !readable ? "Choose a darker color so white text stays readable (4.5:1)." : "Enter the agency name.", done: false });
      return;
    }
    setState({ busy: true, error: null, done: false });
    try {
      await api.post<{ branding: Branding }>("/v1/branding", { organizationId: activeOrganizationId, displayName: name.trim(), accentColor: color.toLowerCase() }, { idempotencyKey: key.current });
      key.current = newIdempotencyKey();
      setBase({ name, color: color.toLowerCase() });
      await queryClient.invalidateQueries({ queryKey: ["aws-branding"] });
      setState({ busy: false, error: null, done: true });
    } catch (cause) {
      setState({ busy: false, error: saveFailed(cause), done: false });
    }
  }

  return (
    <div className="w-full space-y-3">
      <LeaveGuard page="this page" />
      <div className="flex items-center gap-1.5"><h1 className="text-xl font-semibold text-slate-950">Agency branding</h1><InfoTip label="About Agency branding">The name, color and logo your agency shows.</InfoTip></div>
      <p className="text-sm"><Link to="/settings/visit-rules" className="font-medium underline">Visit rules</Link></p>
      <HelpLine details="Warning colors (such as ACTION NEEDED) stay red.">Shown to every role in your agency.</HelpLine>
      <div className="grid items-start gap-3 lg:grid-cols-2">
      <Card className="space-y-2">
        <div className="flex items-center gap-1.5"><h2 className="text-sm font-semibold text-slate-900">Agency name and accent color</h2><InfoTip label="About Agency name and accent color">The agency name and main color shown in the app. Previewing a color changes nothing until you choose Save branding. Your own chart and page settings are under Settings &gt; Appearance.</InfoTip></div>
        <form onSubmit={(e) => { e.preventDefault(); void submit(); }} className="space-y-2">
          <label className="block text-sm font-medium text-slate-700">
            Agency name
            <input value={name} maxLength={120} onChange={(e) => { setName(e.target.value); setState((s) => ({ ...s, done: false })); }} className="mt-0.5 block w-full rounded-md border border-slate-200 px-2 py-1.5 text-sm" />
          </label>
          <div className="flex flex-wrap items-end gap-3">
            <label className="text-sm font-medium text-slate-700">
              Accent color
              <input type="color" value={valid ? color : "#0f172a"} onChange={(e) => setColor(e.target.value)} className="mt-0.5 block h-8 w-14 rounded border border-slate-200" />
            </label>
            <label className="text-sm font-medium text-slate-700">
              Hex
              <input value={color} onChange={(e) => setColor(e.target.value.trim())} maxLength={7} className="mt-1 block w-28 rounded-md border border-slate-200 px-2 py-1.5 font-mono text-sm" />
            </label>
          </div>
          <p className={readable ? "text-xs text-slate-600" : "text-xs font-semibold text-red-700"}>
            {contrast === null ? "Enter a color like #1f5f8b." : `White text contrast ${contrast}:1 ${readable ? "(readable)" : "(too light: needs 4.5:1)"}`}
          </p>
          <div aria-label="Preview" className="rounded-lg border border-slate-200 bg-og-card">
            <div className="h-1 rounded-t-lg" style={{ backgroundColor: valid ? color : "#0f172a" }} />
            <div className="flex items-center justify-between gap-2 px-3 py-2">
              <span className="text-sm font-semibold text-slate-950">{name || "Agency name"}</span>
              <span className="rounded-lg px-3 py-1.5 text-sm font-medium text-white" style={{ backgroundColor: valid ? color : "#0f172a" }}>Visit records</span>
            </div>
          </div>
          {state.error ? <p role="alert" className="text-sm text-red-700">{state.error}</p> : null}
          {state.done ? <p role="status" className="text-sm text-emerald-800">Changes saved. Every role sees it on next load.</p> : null}
          <div className="flex flex-wrap items-center gap-2"><Button type="submit" disabled={state.busy || !dirty}>{state.busy ? "Saving..." : "Save branding"}</Button><UnsavedNote show={dirty && !state.busy} /></div>
        </form>
      </Card>
      <LogoSettings />
      </div>
      <LetterheadSettings />
    </div>
  );
}

/**
 * Administrator-only print letterhead (0038): the agency's own legal name, address, phone and email for printed
 * reports. Nothing is pre-filled and nothing is built into the product; a blank field prints nothing.
 */
function LetterheadSettings() {
  const api = useAwsApi();
  const queryClient = useQueryClient();
  const { activeOrganizationId } = useOrganization();
  const branding = useBranding();
  const [form, setForm] = useState<LetterheadForm>(EMPTY_LETTERHEAD);
  const [saved, setSaved] = useState<LetterheadForm | null>(null);   // what the server holds
  const [state, setState] = useState<{ busy: boolean; error: string | null; done: boolean }>({ busy: false, error: null, done: false });
  const key = useRef(newIdempotencyKey());
  useEffect(() => {
    const b = branding.data;
    if (b) {
      const next = {
        legalName: b.legalName ?? "", addressStreet: b.addressStreet ?? "", addressCity: b.addressCity ?? "", addressState: b.addressState ?? "",
        addressZip: b.addressZip ?? "", contactPhone: b.contactPhone ?? "", contactEmail: b.contactEmail ?? "",
      };
      setForm(next); setSaved(next);
    }
  }, [branding.data]);
  const dirty = !!saved && (Object.keys(saved) as Array<keyof LetterheadForm>).some((k) => form[k] !== saved[k]);
  useUnsavedChanges(dirty);
  async function submit() {
    const problem = letterheadProblem(form);
    if (problem) return setState({ busy: false, error: problem, done: false });
    setState({ busy: true, error: null, done: false });
    try {
      await api.post("/v1/branding/letterhead", { organizationId: activeOrganizationId, ...Object.fromEntries(Object.entries(form).map(([k, x]) => [k, x.trim() || null])) }, { idempotencyKey: key.current });
      key.current = newIdempotencyKey();
      setSaved(form);
      await queryClient.invalidateQueries({ queryKey: ["aws-branding"] });
      await queryClient.invalidateQueries({ queryKey: ["organization-letterhead"] });
      setState({ busy: false, error: null, done: true });
    } catch (cause) {
      setState({ busy: false, error: saveFailed(cause), done: false });
    }
  }
  return (
    <Card className="space-y-2">
      <div className="flex items-center gap-1.5"><h2 className="text-sm font-semibold text-slate-900">Print letterhead</h2><InfoTip label="About Print letterhead">Agency business details printed at the top of reports. Agency business details only: never enter client or caregiver information. Printed at the top of reports with your logo. Only what you enter is printed; leave a field blank to leave it off.</InfoTip></div>
      <form onSubmit={(e) => { e.preventDefault(); void submit(); }} className="grid gap-x-3 gap-y-2 md:grid-cols-2">
        {LETTERHEAD_FIELDS.map((f) => (
          <label key={f.id} className="block text-sm font-medium text-slate-700">
            {f.label}
            <input
              value={form[f.id]}
              maxLength={f.max}
              autoComplete={f.autoComplete}
              onChange={(e) => { setForm((x) => ({ ...x, [f.id]: e.target.value })); setState((s) => ({ ...s, done: false })); }}
              className="mt-0.5 block min-h-[44px] w-full rounded-md border border-slate-200 px-2 py-1.5 text-sm md:min-h-8"
            />
          </label>
        ))}
        <div className="md:col-span-2">
        {state.error ? <p role="alert" className="text-sm text-red-700">{state.error}</p> : null}
        {state.done ? <p role="status" className="text-sm text-emerald-800">Changes saved. It prints on the next report.</p> : null}
        <div className="flex flex-wrap items-center gap-2"><Button type="submit" disabled={state.busy || !dirty}>{state.busy ? "Saving..." : "Save letterhead"}</Button><UnsavedNote show={dirty && !state.busy} /></div>
        </div>
      </form>
    </Card>
  );
}

/** Administrator-only agency logo: stored privately; shown to every role and on printouts. */
function LogoSettings() {
  const api = useAwsApi();
  const queryClient = useQueryClient();
  const { activeOrganizationId } = useOrganization();
  const logo = useLogo();
  const [file, setFile] = useState<File | null>(null);
  const [picker, setPicker] = useState(0);   // a new number gives an empty file box after a save
  const [state, setState] = useState<{ busy: boolean; error: string | null; done: string | null }>({ busy: false, error: null, done: null });
  const key = useRef(newIdempotencyKey());
  useUnsavedChanges(!!file);
  const refresh = async () => {
    await queryClient.invalidateQueries({ queryKey: ["aws-branding"] });
    await queryClient.invalidateQueries({ queryKey: ["organization-letterhead"] });
  };
  async function upload() {
    if (!file) return setState({ busy: false, error: "Choose a PNG or JPEG image.", done: null });
    setState({ busy: true, error: null, done: null });
    try {
      const prepared = await prepareLogoFile(file);
      await api.post("/v1/branding/logo", { organizationId: activeOrganizationId, contentType: prepared.contentType, fileBase64: prepared.base64 }, { idempotencyKey: key.current });
      key.current = newIdempotencyKey();
      await refresh();
      setFile(null); setPicker((n) => n + 1);
      setState({ busy: false, error: null, done: "Changes saved." });
    } catch (cause) {
      setState({ busy: false, error: message(cause, "The logo was not saved."), done: null });
    }
  }
  async function remove() {
    setState({ busy: true, error: null, done: null });
    try {
      await api.post("/v1/branding/logo/clear", { organizationId: activeOrganizationId });
      await refresh();
      setState({ busy: false, error: null, done: "Logo removed." });
    } catch (cause) {
      setState({ busy: false, error: message(cause, "The logo was not removed."), done: null });
    }
  }
  return (
    <Card className="space-y-2">
      <div className="flex items-center gap-1.5"><h2 className="text-sm font-semibold text-slate-900">Agency logo</h2><InfoTip label="About Agency logo">The logo shown in the sidebar and on printed reports.</InfoTip></div>
      {logo.data ? <img src={logo.data} alt="Current agency logo" className="h-14 max-w-[200px] object-contain" /> : <p className="text-sm text-slate-500">No logo yet.</p>}
      <label className="block text-sm font-medium text-slate-700">
        Logo image (PNG or JPEG, up to 512 KB)
        <input key={picker} type="file" accept="image/png,image/jpeg" onChange={(e) => { setFile(e.target.files?.[0] ?? null); key.current = newIdempotencyKey(); }} className="mt-1 block w-full text-sm" />
      </label>
      {state.error ? <p role="alert" className="text-sm text-red-700">{state.error}</p> : null}
      {state.done ? <p role="status" className="text-sm text-emerald-800">{state.done}</p> : null}
      <div className="flex flex-wrap items-center gap-2">
        <Button type="button" disabled={state.busy || !file} onClick={() => void upload()}>{state.busy ? "Saving..." : "Save logo"}</Button>
        {logo.data ? <Button type="button" variant="secondary" disabled={state.busy} onClick={() => void remove()}>Remove logo</Button> : null}
        <UnsavedNote show={!!file && !state.busy} />
      </div>
      <InfoTip label="Help">Stored privately; only people in your agency can see it. It appears in the sidebar and on printed reports.</InfoTip>
    </Card>
  );
}
