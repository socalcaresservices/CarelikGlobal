import { Link } from "react-router-dom";
import { InfoTip } from "./ui/info-tip";
import { TIERS } from "./action-queue";
import { useQueueTiers } from "./action-queue-data";

/** The one tier line (urgent / upcoming within 7 days / historical backlog / later). Every figure opens the Action needed list for that tier; the same classification drives Scheduling. */
export function TierLine({ scope = "All open items, any date" }: { scope?: string } = {}) {
  const { query, counts, partial } = useQueueTiers();
  if (query.isError) return <p className="text-xs text-red-700" data-testid="queue-tiers-error">The tier counts could not be loaded. They are not shown as zero.</p>;
  if (!counts) return null;
  return (
    <p className="text-xs text-og-sub" data-testid="queue-tiers">
      <span className="font-semibold" data-testid="queue-tiers-scope">{scope}: </span>
      {TIERS.map((t, i) => (
        <span key={t.key}>{i > 0 ? " · " : ""}<Link className="underline" to={`/action-needed?tier=${t.key}`} title={t.hint}>{t.label}</Link>{" "}
          <strong className="font-og-mono tabular-nums text-og-ink" data-testid={`tier-${t.key}`}>{partial ? "at least " : ""}{counts[t.key]}</strong></span>
      ))}
      {" "}<InfoTip label="About these counts">(the backlog is never hidden or deleted; every row opens its record)</InfoTip>
    </p>
  );
}
