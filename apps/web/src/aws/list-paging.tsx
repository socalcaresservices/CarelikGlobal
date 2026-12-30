// I7: a long list is drawn a page at a time. Search, filters and sorting still cover everyone.
import { useState } from "react";
import { Button } from "@carelik/ui";

export const LIST_PAGE = 100;

/** The first `limit` rows are drawn; `more` is the button for the rest, or nothing when all are drawn. */
export function useListPaging(total: number) {
  const [pages, setPages] = useState(1);
  const limit = pages * LIST_PAGE;
  const more = total > limit
    ? <div className="border-t border-slate-100 p-2"><Button type="button" variant="secondary" className="min-h-11" onClick={() => setPages(pages + 1)}>Show more ({total - limit} left)</Button></div>
    : null;
  return { limit, more };
}
