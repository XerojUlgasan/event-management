import type { MouseEventHandler, ReactNode } from "react";
import { CatalogThumbnail } from "../atoms/CatalogThumbnail";
import { Icon, type IconName } from "../atoms/Icon";

type ListingCardAction = {
  label: string;
  onClick: MouseEventHandler<HTMLButtonElement>;
};

export type ListingCardProps = {
  variant?:
    "catalog" | "management" | "organizer-catalog" | "directory" | "showcase";
  title: string;
  titleAs?: "h2" | "h3" | "h4" | "span";
  titleId?: string;
  image?: string | null;
  icon?: IconName;
  media?: ReactNode;
  mediaOverlay?: ReactNode;
  eyebrow?: ReactNode;
  description?: ReactNode;
  metadata?: ReactNode;
  badge?: ReactNode;
} & (
  | {
      preview?: undefined;
      selection?: undefined;
      actions?: ReactNode;
      link?: {
        href: string;
        label?: string;
        target?: string;
        rel?: string;
        cue?: ReactNode;
      };
    }
  | ({
      actions?: never;
      link?: never;
    } & (
      | { preview: ListingCardAction; selection?: never }
      | { selection: ListingCardAction; preview?: never }
    ))
);

export function ListingCard({
  variant,
  title,
  titleAs: Heading = "h3",
  titleId,
  image,
  icon,
  media,
  mediaOverlay,
  eyebrow,
  description,
  metadata,
  badge,
  actions,
  link,
  preview,
  selection,
}: ListingCardProps) {
  const action = preview ?? selection;
  const thumbnail = icon ? (
    <span className="ui-listing-card-icon">
      <Icon name={icon} size={20} />
    </span>
  ) : (
    <CatalogThumbnail src={image} />
  );
  const content = (
    <>
      <div className="ui-listing-card-media">
        {media ?? thumbnail}
        {mediaOverlay && (
          <div className="ui-listing-card-overlay" aria-hidden="true">
            {mediaOverlay}
          </div>
        )}
      </div>
      <div className="ui-listing-card-body">
        {eyebrow && <div className="ui-listing-card-eyebrow">{eyebrow}</div>}
        <Heading id={titleId} className="ui-listing-card-title">
          {action ? (
            <button
              type="button"
              className={
                selection
                  ? "ui-listing-card-selection"
                  : "ui-listing-card-preview"
              }
              aria-label={action.label}
              aria-haspopup={preview ? "dialog" : undefined}
              onClick={action.onClick}
            >
              {title}
            </button>
          ) : (
            title
          )}
        </Heading>
        {description && (
          <div className="ui-listing-card-description">{description}</div>
        )}
        {metadata && <div className="ui-listing-card-meta">{metadata}</div>}
        {badge && <div className="ui-listing-card-badge">{badge}</div>}
        {link?.cue && (
          <span className="ui-listing-card-link-cue" aria-hidden="true">
            {link.cue}
          </span>
        )}
      </div>
    </>
  );

  return (
    <article
      className={`ui-listing-card${variant ? ` ui-listing-card-${variant}` : ""}`}
      aria-labelledby={titleId}
      data-has-image={Boolean(image) || undefined}
    >
      {link ? (
        <a
          className="ui-listing-card-main"
          href={link.href}
          target={link.target}
          rel={link.rel}
          aria-label={link.label}
          aria-labelledby={link.label ? undefined : titleId}
        >
          {content}
          <span className="ui-listing-card-chevron" aria-hidden="true">
            {link.target === "_blank" && "↗"}
          </span>
        </a>
      ) : (
        <div className="ui-listing-card-main">
          {content}
          {action && (
            <span className="ui-listing-card-chevron" aria-hidden="true" />
          )}
        </div>
      )}
      {actions && <div className="ui-listing-card-actions">{actions}</div>}
    </article>
  );
}
