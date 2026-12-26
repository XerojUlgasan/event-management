import { useId, type ReactNode } from "react";

export type PriceLine = { id: string; label: ReactNode; value: ReactNode };

export type PriceSummaryCardProps = {
  title: string;
  /** Usually PriceSummaryRow entries with a QuantityStepper. */
  children?: ReactNode;
  items?: PriceLine[];
  note?: ReactNode;
  total?: { label: ReactNode; value: ReactNode };
  action?: ReactNode;
  headingLevel?: 2 | 3;
  id?: string;
  className?: string;
};

export function PriceSummaryCard({
  title,
  children,
  items,
  note,
  total,
  action,
  headingLevel = 2,
  id,
  className = "",
}: PriceSummaryCardProps) {
  const Heading = `h${headingLevel}` as const;
  const headingId = useId();

  return (
    <section
      id={id}
      aria-labelledby={headingId}
      className={`ui-price-card${className ? ` ${className}` : ""}`}
    >
      <Heading id={headingId}>{title}</Heading>
      {children && <div className="ui-price-card-rows">{children}</div>}
      {note && <p className="ui-price-card-note">{note}</p>}
      {(!!items?.length || total) && (
        <dl className="ui-price-card-lines" aria-live="polite">
          {items?.map((item) => (
            <div key={item.id}>
              <dt>{item.label}</dt>
              <dd>{item.value}</dd>
            </div>
          ))}
          {total && (
            <div className="ui-price-card-total">
              <dt>{total.label}</dt>
              <dd>{total.value}</dd>
            </div>
          )}
        </dl>
      )}
      {action && <div className="ui-price-card-action">{action}</div>}
    </section>
  );
}

export type PriceSummaryRowProps = {
  label: ReactNode;
  hint?: ReactNode;
  children: ReactNode;
};

export function PriceSummaryRow({
  label,
  hint,
  children,
}: PriceSummaryRowProps) {
  return (
    <div className="ui-price-row">
      <div>
        <span>{label}</span>
        {hint && <small>{hint}</small>}
      </div>
      {children}
    </div>
  );
}
