import { cloneElement, createContext, isValidElement, useContext, useEffect, useRef, useState, type ReactElement, type ReactNode } from "react";

/**
 * Layout pieces for the caregiver profile: one compact row per question or requirement (label, saved value, status, action),
 * and four tabs. They carry no data of their own; every value and action is bound by the caller to existing application data.
 */
export type Tone = "ok" | "warn" | "bad" | "neutral" | "saved" | "override";

const TONE: Record<Tone, string> = {
  ok: "bg-emerald-100 text-emerald-950",
  warn: "bg-amber-100 text-amber-950",
  bad: "bg-red-100 text-red-900",
  neutral: "bg-slate-100 text-slate-900",
  saved: "bg-sky-100 text-sky-950",
  override: "bg-indigo-100 text-indigo-950",
};

export function StatusChip({ tone, children, testId }: { tone: Tone; children: ReactNode; testId?: string }) {
  return <span data-testid={testId} data-tone={tone} className={`inline-block whitespace-nowrap rounded-full px-2 py-0.5 text-xs font-semibold ${TONE[tone]}`}>{children}</span>;
}

export const rowButton = "inline-flex min-h-[44px] items-center justify-center rounded-lg border border-slate-300 bg-og-card px-3 text-sm font-semibold text-slate-900 hover:bg-slate-50 disabled:opacity-50 md:min-h-[32px]";

/** A text link that acts (mockups C1 and C3): 44 px tall on a phone. */
export const linkButton = "inline-flex min-h-[44px] items-center whitespace-nowrap text-sm font-semibold text-og-accent underline underline-offset-[3px] disabled:opacity-50 md:min-h-[32px]";
export const NoRestriction = () => <span className="text-[13px] text-og-sub">No restriction</span>;
export const cardClass = "min-w-0 rounded-[10px] border border-og-line bg-og-card";

/**
 * Inside <FieldRows> a ProfileRow is drawn as a mockup field (label, value, link) instead of a list row: no status chip, the action as a text link.
 * `names` gives the mockup's wording for a label or a button that a shared component writes in longer words.
 */
const FieldContext = createContext<Readonly<Record<string, string>> | null>(null);
export function FieldRows({ names = {}, children }: { names?: Record<string, string>; children: ReactNode }) {
  return <FieldContext.Provider value={names}>{children}</FieldContext.Provider>;
}

export function Field({ label, children, testId, panel }: { label: ReactNode; children?: ReactNode; testId?: string | undefined; panel?: ReactNode }) {
  return (
    <div data-testid={testId}>
      <div className="grid min-h-[42px] grid-cols-[128px_minmax(0,1fr)] items-baseline gap-x-3 gap-y-1 py-[3px] min-[901px]:max-[1320px]:grid-cols-1 min-[901px]:max-[1320px]:gap-y-0">
        <span className="text-[13px] text-og-sub">{label}</span>
        <div className="flex min-w-0 flex-wrap items-center gap-x-2.5 gap-y-1 break-words text-sm font-semibold text-og-ink">{children}</div>
      </div>
      {panel ? <div className="pb-2 pt-1 text-sm font-normal">{panel}</div> : null}
    </div>
  );
}

/** A list of rows inside one bordered block, with an optional heading. */
export function ProfileBlock({ title, label, children }: { title?: string; label?: string; children: ReactNode }) {
  return (
    <section aria-label={label ?? title} className="space-y-1">
      {title ? <h3 className="text-sm font-semibold text-slate-950">{title}</h3> : null}
      <ul className="divide-y divide-slate-200 rounded-lg border border-slate-200 bg-og-card">{children}</ul>
    </section>
  );
}

/**
 * One row. Desktop: label, saved value, status and action on one line. Phone: label and status together, the action beside them,
 * the value underneath; long values wrap and nothing scrolls sideways. `panel` opens underneath the row, full width.
 */
export function ProfileRow({ label, value, status, action, panel, testId, id, requirement }: {
  label: ReactNode; value?: ReactNode; status?: ReactNode; action?: ReactNode; panel?: ReactNode; testId?: string | undefined; id?: string | undefined; requirement?: string | undefined;
}) {
  const names = useContext(FieldContext);
  if (names) {
    const text = (v: ReactNode) => (typeof v === "string" ? names[v] ?? v : v);
    const link = isValidElement(action) ? cloneElement(action as ReactElement<{ className?: string; children?: ReactNode }>, { className: linkButton, children: text((action as ReactElement<{ children?: ReactNode }>).props.children) }) : action;
    return <Field testId={testId} label={text(label)} panel={panel}>{value}{link}</Field>;
  }
  return (
    <li className="px-3 py-2" data-testid={testId} id={id} data-requirement={requirement}>
      <div className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 gap-y-1 md:grid-cols-[8rem_minmax(0,1fr)_8.5rem_13rem]">
        <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 md:contents">
          <span className="text-sm font-semibold text-slate-950 md:col-start-1 md:row-start-1">{label}</span>
          {status ? <span className="md:col-start-3 md:row-start-1 md:justify-self-start">{status}</span> : null}
        </div>
        <div className="col-span-2 row-start-2 min-w-0 break-words text-sm text-slate-800 md:col-span-1 md:col-start-2 md:row-start-1">{value ?? null}</div>
        {action ? <div className="col-start-2 row-start-1 flex flex-wrap justify-end gap-2 md:col-start-4 md:flex-nowrap md:justify-self-end">{action}</div> : null}
      </div>
      {panel ? <div className="mt-2">{panel}</div> : null}
    </li>
  );
}

/** A row whose saved value is shown by default; the editor opens only on Edit or Manage. */
export function EditableRow({ label, value, status, canEdit, actionLabel = "Edit", testId, children }: {
  label: string; value: ReactNode; status?: ReactNode; canEdit: boolean; actionLabel?: "Edit" | "Manage"; testId?: string | undefined; children: ReactNode;
}) {
  const [open, setOpen] = useState(false);
  return (
    <ProfileRow testId={testId} label={label} value={value} status={status}
      action={canEdit ? <button type="button" className={rowButton} aria-expanded={open} aria-label={`${open ? "Close" : actionLabel} ${label.toLowerCase()}`} onClick={() => setOpen((v) => !v)}>{open ? "Close" : actionLabel}</button> : null}
      panel={open ? children : null} />
  );
}

export interface ProfileTab { id: string; label: string }

/**
 * The Readiness tables (mockup C3): five columns on a wide screen; at 900 px and under each record is a stacked block with the column name beside each value.
 * Every record is its own row group, so its opened panel stays inside it. The roles are written out because the stacked layout changes the CSS display.
 */
const COLUMNS = ["18%", "20%", "21%", "15%", "26%"];
export function RecordTable({ label, first, children }: { label: string; first: string; children: ReactNode }) {
  return (
    <table role="table" aria-label={label} className="w-full border-collapse text-left text-sm max-[900px]:block">
      <thead role="rowgroup" className="max-[900px]:sr-only">
        <tr role="row" className="border-b border-og-line">
          {[first, "Status", "Date", "Effect on scheduling", "Action"].map((h, i) => <th key={h} role="columnheader" scope="col" style={{ width: COLUMNS[i] }} className="px-[18px] py-2 text-xs font-semibold text-og-sub">{h}</th>)}
        </tr>
      </thead>
      {children}
    </table>
  );
}

const CELL = "px-[18px] py-[9px] align-middle max-[900px]:grid max-[900px]:min-h-[32px] max-[900px]:grid-cols-[116px_minmax(0,1fr)] max-[900px]:items-center max-[900px]:gap-x-2.5 max-[900px]:p-0 max-[900px]:py-0.5 max-[900px]:before:text-[13px] max-[900px]:before:text-og-sub max-[900px]:before:content-[attr(data-l)]";

export function RecordRow({ name, status, date, effect, action, panel, testId, requirement }: {
  name: ReactNode; status: ReactNode; date?: ReactNode; effect?: ReactNode; action?: ReactNode; panel?: ReactNode; testId?: string | undefined; requirement?: string | undefined;
}) {
  const cells = [["Status", status], ["Date", date], ["Effect on scheduling", effect], ["Action", action]] as const;
  return (
    <tbody role="rowgroup" data-testid={testId} data-requirement={requirement} className="border-b border-og-line last:border-0 max-[900px]:block max-[900px]:px-3.5 max-[900px]:py-2.5">
      <tr role="row" className="max-[900px]:block">
        <th role="rowheader" scope="row" className="px-[18px] py-[9px] align-middle font-semibold max-[900px]:block max-[900px]:p-0 max-[900px]:pb-1 max-[900px]:text-[15px]">{name}</th>
        {cells.map(([l, v]) => <td key={l} role="cell" data-l={l} className={CELL}><div className="min-w-0 break-words">{v}</div></td>)}
      </tr>
      {panel ? <tr role="row" className="max-[900px]:block"><td role="cell" colSpan={5} className="px-[18px] pb-3 max-[900px]:block max-[900px]:px-0 max-[900px]:pb-1">{panel}</td></tr> : null}
    </tbody>
  );
}

/** Four tabs. The selected one is marked for assistive technology; on a phone the row of tabs scrolls (mockup C1). */
export function ProfileTabs({ tabs, active, onChange }: { tabs: readonly ProfileTab[]; active: string; onChange: (id: string) => void }) {
  return (
    <div role="tablist" aria-label="Caregiver profile sections" className="flex gap-x-1 overflow-x-auto border-b border-og-line [scrollbar-width:none]">
      {tabs.map((t) => (
        <button key={t.id} type="button" role="tab" id={`tab-${t.id}`} aria-selected={active === t.id} aria-controls={`panel-${t.id}`} tabIndex={active === t.id ? 0 : -1}
          onClick={() => onChange(t.id)}
          className={`min-h-[44px] shrink-0 whitespace-nowrap border-b-2 px-3.5 text-sm font-semibold ${active === t.id ? "border-og-accent text-og-accent" : "border-transparent text-slate-700 hover:text-slate-950"}`}>
          {t.label}
        </button>
      ))}
    </div>
  );
}

/** A confirmation that sits over the page (a bottom sheet on a phone). Focus moves into it, Escape closes it, and the page behind stays as it was. */
export function Dialog({ title, onClose, children, testId, role = "dialog" }: { title: string; onClose: () => void; children: ReactNode; testId?: string; role?: "dialog" | "alertdialog" }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    ref.current?.querySelector<HTMLElement>("textarea, input, select")?.focus();
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") onClose(); };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [onClose]);
  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-slate-900/40 sm:items-center sm:p-4">
      <div ref={ref} role={role} aria-modal="true" aria-label={title} data-testid={testId} className="max-h-[92vh] w-full overflow-y-auto rounded-t-2xl bg-og-card p-4 shadow-xl sm:max-w-md sm:rounded-2xl">
        <h2 className="text-base font-semibold text-slate-950">{title}</h2>
        <div className="mt-2 space-y-3">{children}</div>
      </div>
    </div>
  );
}

/** A field of Edit profile (mockup C2). */
export const editInput = "h-[38px] w-full min-w-0 rounded-[7px] border border-[#9FB2B9] bg-white px-2.5 text-base font-medium disabled:opacity-60 max-[900px]:h-[44px] md:text-sm";

/** The chosen items with a remove button each, and a search box that adds one (mockup C2: additional offices, preferred counties). */
export function ChipPicker({ label, search, chosen, options, disabled, onAdd, onRemove, removeLabel }: {
  label: string; search: string; chosen: { id: string; name: string }[]; options: { id: string; name: string }[]; disabled: boolean;
  onAdd: (id: string) => void; onRemove: (id: string) => void; removeLabel: (name: string) => string;
}) {
  const [text, setText] = useState("");
  const listId = `pick-${label.replace(/\s+/g, "-").toLowerCase()}`;
  const pick = (value: string, final: boolean) => {
    const typed = value.trim().toLowerCase();
    const hit = options.find((o) => o.name.toLowerCase() === typed);
    // While typing, wait if the text could still grow into a longer name.
    if (hit && (final || !options.some((o) => o !== hit && o.name.toLowerCase().startsWith(typed)))) { onAdd(hit.id); setText(""); }
    else setText(value);
  };
  return (
    <div className="w-full space-y-1">
      {chosen.length ? (
        <ul aria-label={label} className="flex flex-wrap gap-1.5">
          {chosen.map((c) => (
            <li key={c.id} className="inline-flex items-center gap-0.5 rounded-md bg-og-side pl-2.5 text-[13px] font-semibold">
              {c.name}
              <button type="button" disabled={disabled} aria-label={removeLabel(c.name)} onClick={() => onRemove(c.id)} className="h-7 w-7 text-og-accent disabled:opacity-50 max-[900px]:h-11 max-[900px]:w-11">×</button>
            </li>
          ))}
        </ul>
      ) : null}
      <input aria-label={search} placeholder={search} list={listId} value={text} disabled={disabled} autoComplete="off" className={editInput}
        onChange={(e) => pick(e.target.value, false)} onBlur={() => pick(text, true)} onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); pick(text, true); } }} />
      <datalist id={listId}>{options.map((o) => <option key={o.id} value={o.name} />)}</datalist>
    </div>
  );
}
