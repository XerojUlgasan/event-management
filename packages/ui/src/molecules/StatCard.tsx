import { Badge } from "../atoms/Badge";
import { Button } from "../atoms/Button";
import { ListingCard } from "./ListingCard";

export function StatCard({
  label,
  value,
  change,
  detail,
  tone = "",
}: {
  label: string;
  value: string;
  change?: string;
  detail: string;
  tone?: string;
}) {
  return (
    <div className={`stat-card ${tone}`}>
      <ListingCard
        title={value}
        titleAs="span"
        eyebrow={label}
        icon="chart"
        metadata={
          <>
            {change && <Badge tone="success">{change}</Badge>}
            <span>{detail}</span>
          </>
        }
        actions={
          <Button variant="plain" aria-label={`More about ${label}`}>
            •••
          </Button>
        }
      />
    </div>
  );
}
