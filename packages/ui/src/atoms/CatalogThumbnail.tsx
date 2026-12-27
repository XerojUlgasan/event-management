import { Icon, type IconName } from "./Icon";

/** Decorative catalog artwork with an icon for missing or failed images. */
export function CatalogThumbnail({
  src,
  className = "",
  fallbackIcon = "spark",
  onImageError,
}: {
  src?: string | null;
  className?: string;
  fallbackIcon?: IconName;
  onImageError?: () => void;
}) {
  return (
    <span
      className={`ui-catalog-thumbnail${className ? ` ${className}` : ""}`}
      aria-hidden="true"
    >
      <span className="ui-catalog-thumbnail-brand">
        <Icon name={fallbackIcon} />
      </span>
      {src && (
        <img
          key={src}
          data-catalog-thumbnail-image
          src={src}
          alt=""
          loading="lazy"
          onError={(event) => {
            event.currentTarget.hidden = true;
            onImageError?.();
          }}
        />
      )}
    </span>
  );
}
