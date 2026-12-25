import type { ReactNode } from "react";
import { Icon } from "../atoms/Icon";

export type ChecklistItem = {
  id: string;
  title: ReactNode;
  href?: string;
  detail?: ReactNode;
  /** Overrides the list tone for one row. */
  included?: boolean;
};

export type ChecklistRowsProps = {
  items: ChecklistItem[];
  tone?: "included" | "excluded";
  /** rows: divided; compact: no dividers; inline: wrapping chips without details. */
  variant?: "rows" | "compact" | "inline";
  "aria-label"?: string;
  className?: string;
};

export function ChecklistRows({
  items,
  tone = "included",
  variant = "rows",
  className = "",
  ...props
}: ChecklistRowsProps) {
  return (
    <ul
      {...props}
      className={`ui-checklist ui-checklist-${variant}${className ? ` ${className}` : ""}`}
    >
      {items.map((item) => {
        const included = item.included ?? tone === "included";

        return (
          <li key={item.id}>
            <Icon
              name={included ? "check" : "close"}
              size={17}
              role="img"
              aria-hidden={false}
              aria-label={included ? "Included" : "Excluded"}
              className={included ? "ui-checklist-yes" : "ui-checklist-no"}
            />
            <span className="ui-checklist-title">
              {item.href ? (
                <a href={item.href}>
                  <span>{item.title}</span>
                  <Icon name="arrowUpRight" size={14} />
                </a>
              ) : (
                item.title
              )}
            </span>
            {variant !== "inline" && item.detail !== undefined && (
              <span className="ui-checklist-detail">{item.detail}</span>
            )}
          </li>
        );
      })}
    </ul>
  );
}
