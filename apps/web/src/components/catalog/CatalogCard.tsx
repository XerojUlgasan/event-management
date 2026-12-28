import { Badge, Button, ListingCard } from "@event-management/ui";
import type { ReactNode } from "react";

type CardStatus = { label: string; tone: "neutral" | "warning" | "success" };

type CardAction = { label: string; onSelect: () => void };

export function CatalogCard({
  image,
  media,
  eyebrow,
  title,
  description,
  metadata,
  action,
  eventTypeBadge,
  variant = "management",
}: {
  image?: string;
  media?: ReactNode;
  eyebrow: string;
  title: string;
  description: string;
  metadata: { label: string; value: ReactNode }[];
  action?: ReactNode;
  eventTypeBadge?: string | null;
  variant?: "management" | "organizer-catalog";
}) {
  return (
    <ListingCard
      variant={variant}
      image={image}
      media={media}
      eyebrow={eyebrow}
      title={title}
      titleAs="h2"
      description={description}
      metadata={
        metadata.length > 0 &&
        metadata.map(({ label, value }) => (
          <span key={label}>
            <small>{label}</small> <strong>{value}</strong>
          </span>
        ))
      }
      badge={eventTypeBadge && <Badge tone="neutral">{eventTypeBadge}</Badge>}
      actions={action}
    />
  );
}

export function CatalogCardActions({
  name,
  status,
  actions = [],
  onEdit,
  disabled = false,
}: {
  name: string;
  status: CardStatus;
  actions?: CardAction[];
  onEdit?: () => void;
  disabled?: boolean;
  describedBy?: string;
}) {
  return (
    <div className="pe-card-actions">
      <Badge tone={status.tone}>{status.label}</Badge>
      <CatalogCardMenu name={name} actions={actions} disabled={disabled} />
      {onEdit && (
        <Button variant="secondary" disabled={disabled} onClick={onEdit}>
          Edit ↗
        </Button>
      )}
    </div>
  );
}

export function CatalogCardMenu({
  name,
  actions,
  disabled = false,
  describedBy,
}: {
  name: string;
  actions: CardAction[];
  disabled?: boolean;
  describedBy?: string;
}) {
  if (!actions.length) return null;

  return (
    <details className="pe-actions-menu">
      <summary
        aria-label={`More actions for ${name}`}
        aria-disabled={disabled}
        aria-describedby={describedBy}
        onClick={(event) => {
          if (disabled) event.preventDefault();
        }}
      >
        ⋯
      </summary>
      <div>
        {actions.map((action) => (
          <Button
            variant="secondary"
            key={action.label}
            disabled={disabled}
            onClick={(event) => {
              const menu = event.currentTarget.closest("details");
              menu?.removeAttribute("open");
              menu?.querySelector("summary")?.focus();
              action.onSelect();
            }}
          >
            {action.label}
          </Button>
        ))}
      </div>
    </details>
  );
}
