// The one look of the Setup screens in the approved January mockups (S1, S3, S4, S5): card, table that becomes stacked cards below 768px, buttons, links and status pills.
// Classes only, built from the og-* tokens so dark and Appearance choices keep working. A cell names its column with data-label; on a phone that label sits beside the value.
const focus = "focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-og-accent";

export const setupCard = "min-w-0 rounded-[10px] border border-og-line bg-og-card";
export const setupCardHead = "flex min-h-[58px] flex-wrap items-center justify-between gap-x-3 gap-y-2 border-b border-og-line px-3.5 py-2.5 md:px-[18px]";
export const setupCardTitle = "flex-1 text-[15px] font-bold text-og-ink";
export const setupTitle = "min-w-0 flex-[1_1_200px] text-[22px] font-bold text-og-ink";

const button = `inline-flex min-h-[44px] items-center justify-center whitespace-nowrap rounded-lg border px-3.5 text-sm font-semibold disabled:opacity-60 md:min-h-[38px] ${focus}`;
export const setupButton = `${button} border-og-line bg-og-card text-og-ink hover:bg-og-page`;
export const setupPrimary = `${button} border-transparent bg-og-accent text-og-on-accent hover:opacity-90`;
export const setupLink = `inline-flex min-h-[44px] items-center whitespace-nowrap text-sm font-semibold text-og-link underline underline-offset-[3px] md:min-h-[32px] ${focus}`;

export const table = "block w-full text-left text-sm md:table";
export const thead = "hidden md:table-header-group";
export const th = "border-b border-og-line px-[18px] py-2 text-xs font-semibold text-og-sub";
export const tbody = "block md:table-row-group";
export const tr = "block border-b border-og-line px-3.5 py-2.5 last:border-0 md:table-row md:border-0 md:p-0 md:[&:not(:last-child)>*]:border-b";
export const rowHead = "block py-0.5 text-left text-[15px] font-semibold text-og-ink md:table-cell md:border-og-line md:px-[18px] md:py-[9px] md:align-middle md:text-sm";
export const td = "grid min-h-[32px] grid-cols-[116px_minmax(0,1fr)] items-center gap-2.5 py-0.5 before:text-[13px] before:text-og-sub before:content-[attr(data-label)] md:table-cell md:border-og-line md:px-[18px] md:py-[9px] md:align-middle md:before:hidden";
/** The row that opens under a record (its actions or a form). */
export const openRow = "block border-b border-og-line bg-og-page px-3.5 py-3 md:table-row md:p-0";
export const openCell = "block md:table-cell md:border-b md:border-og-line md:px-[18px] md:py-3";

const pill = "inline-flex w-fit items-center gap-1 whitespace-nowrap rounded-full px-2.5 py-0.5 text-xs font-semibold";
export const pillOk = `${pill} bg-emerald-100 text-emerald-900`;
export const pillWarn = `${pill} bg-amber-100 text-amber-900`;
export const pillOff = `${pill} bg-slate-100 text-slate-700`;
export const pillMain = `${pill} bg-blue-100 text-blue-900`;
