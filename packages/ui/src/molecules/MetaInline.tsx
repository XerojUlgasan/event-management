import type { ReactNode } from "react";
import { Icon, type IconName } from "../atoms/Icon";

export type MetaInlineItem = { id: string; icon?: IconName; label: ReactNode };

export type MetaInlineProps = { items: MetaInlineItem[]; className?: string };

export function MetaInline({ items, className = "" }: MetaInlineProps) {
  return (
    <div className={`ui-meta${className ? ` ${className}` : ""}`}>
      <ul>
        {items.map((item) => (
          <li key={item.id}>
            {item.icon && <Icon name={item.icon} />}
            <span>{item.label}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}
