export interface TreemapDatum { label: string; value: number }
/** Divide each area in proportion to the values, alternating the split axis. */
export function treemap<T extends TreemapDatum>(data: T[], x = 0, y = 0, w = 100, h = 100): { row: T; x: number; y: number; w: number; h: number }[] {
  if (data.length < 2) return data.map((row) => ({ row, x, y, w, h }));
  const [first, ...rest] = data;
  if (!first) return [];
  const ratio = first.value / data.reduce((sum, row) => sum + row.value, 0);
  return w >= h
    ? [{ row: first, x, y, w: w * ratio, h }, ...treemap(rest, x + w * ratio, y, w * (1 - ratio), h)]
    : [{ row: first, x, y, w, h: h * ratio }, ...treemap(rest, x, y + h * ratio, w, h * (1 - ratio))];
}
