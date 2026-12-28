// The small color square written beside a service name. Which color a service gets: service-color-data.ts.
export function ServiceSwatch({ color }: { color: string }) {
  return <span aria-hidden="true" data-testid="service-swatch" data-color={color} className="mr-2 inline-block h-[11px] w-[11px] flex-none rounded-[3px]" style={{ backgroundColor: color }} />;
}
