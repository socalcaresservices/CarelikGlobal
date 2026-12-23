// CSV, Excel and Print for the rows a report screen is showing (directive 2026-11-27). The file is built from those rows in screen order (see report-export.ts).
import { Button } from "@carelik/ui";
import { useOrganization } from "@/providers/organization-provider";
import { exportRows, type ExportColumn } from "./report-export";

/** The ONE export control for report screens. CSV and Excel are built from exactly the rows on screen (filters, order, names the person may see) and need the reports.export permission; Print is a view of the page. Every file ends with the
 * filters in force, the number of rows and the date, so a total can be checked against its source. */
export function ExportMenu({ basename, sheet, columns, rows, disabled, notes }: { basename: string; sheet: string; columns: readonly ExportColumn[]; rows: readonly object[]; disabled?: boolean; notes?: readonly string[] }) {
  const { hasPermission } = useOrganization();
  const canExport = hasPermission("reports.export");
  const off = disabled ?? rows.length === 0;
  const fileNotes = [...(notes ?? []), `Rows: ${rows.length}`, `Exported: ${new Date().toISOString().slice(0, 10)}`];
  return (
    <div className="flex flex-wrap gap-2 print:hidden" role="group" aria-label={`Export ${sheet}`}>
      {canExport ? <>
        <Button type="button" variant="secondary" disabled={off} onClick={() => exportRows("csv", basename, sheet, columns, rows, fileNotes)}>Export CSV</Button>
        <Button type="button" variant="secondary" disabled={off} onClick={() => exportRows("xlsx", basename, sheet.slice(0, 31), columns, rows, fileNotes)}>Export Excel</Button>
      </> : null}
      <Button type="button" variant="secondary" onClick={() => window.print()}>Print</Button>
    </div>
  );
}
