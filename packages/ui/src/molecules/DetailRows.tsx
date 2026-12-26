import type { ReactNode } from "react";

export type DetailRow = { id: string; label: ReactNode; value: ReactNode };

export type DetailRowsProps = { items: DetailRow[]; className?: string };

export function DetailRows({ items, className = "" }: DetailRowsProps) {
  return (
    <dl className={`ui-detail-rows${className ? ` ${className}` : ""}`}>
      {items.map((item) => (
        <div key={item.id}>
          <dt>{item.label}</dt>
          <dd>{item.value}</dd>
        </div>
      ))}
    </dl>
  );
}
