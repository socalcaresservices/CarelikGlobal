import { VISIT_KIND_LABEL, VISIT_KIND_TONE, visitKind, type KindInput } from "./visit-kind";

export function VisitKindChips({ shift, hybrid }: { shift: KindInput; hybrid: boolean }) {
  const kind = visitKind(shift);
  return (
    <span className="inline-flex flex-wrap items-center gap-1 align-middle">
      <span data-testid="visit-kind" className={`inline-block whitespace-nowrap rounded-full px-2 py-0.5 text-xs font-medium ${VISIT_KIND_TONE[kind]}`}>{VISIT_KIND_LABEL[kind]}</span>
      {hybrid ? <span data-testid="visit-hybrid" title="This client has a recurring schedule and other visits" className="inline-block whitespace-nowrap rounded-full bg-teal-100 px-2 py-0.5 text-xs font-medium text-teal-900">Hybrid</span> : null}
    </span>
  );
}
