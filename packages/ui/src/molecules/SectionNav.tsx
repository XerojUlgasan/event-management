export type SectionNavProps = {
  /** Each id is the id of the page section it links to. */
  items: { id: string; label: string }[];
  activeId?: string;
  onSelect?: (id: string) => void;
  sticky?: boolean;
  "aria-label"?: string;
  className?: string;
};

export function SectionNav({
  items,
  activeId,
  onSelect,
  sticky = false,
  "aria-label": ariaLabel = "Page sections",
  className = "",
}: SectionNavProps) {
  return (
    <nav
      aria-label={ariaLabel}
      className={[
        "ui-section-nav",
        sticky && "ui-section-nav-sticky",
        className,
      ]
        .filter(Boolean)
        .join(" ")}
    >
      <ul>
        {items.map((item) => (
          <li key={item.id}>
            <a
              href={`#${item.id}`}
              aria-current={item.id === activeId ? "location" : undefined}
              onClick={onSelect ? () => onSelect(item.id) : undefined}
            >
              {item.label}
            </a>
          </li>
        ))}
      </ul>
    </nav>
  );
}
