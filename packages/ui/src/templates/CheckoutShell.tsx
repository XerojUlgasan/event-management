import { useId, type ReactNode } from "react";
import { Icon } from "../atoms/Icon";
import { Input } from "../atoms/Input";

export function CheckoutShell({
  brand,
  navigation,
  title,
  children,
  summary,
  compact,
  className = "",
}: {
  brand: ReactNode;
  navigation: ReactNode;
  title: string;
  children: ReactNode;
  summary?: ReactNode;
  compact?: boolean;
  className?: string;
}) {
  const mainId = useId();

  return (
    <div
      className={`ui-checkout ${className}`}
      data-compact={compact || undefined}
    >
      <a className="skip" href={`#${mainId}`}>
        Skip to checkout
      </a>
      <header className="mast">
        <div>
          {brand}
          {navigation}
        </div>
      </header>
      <main id={mainId} tabIndex={-1}>
        <h1>{title}</h1>
        <div className={summary ? "columns" : "single"}>
          <div className="details">{children}</div>
          {summary && <aside aria-label="Checkout summary">{summary}</aside>}
        </div>
      </main>
    </div>
  );
}

type Choice = {
  code: string;
  name: string;
  price: ReactNode;
  benefits: readonly string[];
};

export function CheckoutPlanPicker({
  plans,
  value,
  onChange,
  disabled,
  empty,
}: {
  plans: readonly Choice[];
  value?: string;
  onChange: (code: string) => void;
  disabled?: boolean;
  empty: ReactNode;
}) {
  const id = useId();

  return (
    <fieldset className="plans" disabled={disabled}>
      <legend>{plans.length > 1 ? "Choose your plan" : "Your plan"}</legend>
      {plans.length === 0 && empty}
      <div className="options">
        {plans.map((plan) => (
          <label className="plan" key={plan.code}>
            <span className="plan-line">
              <Input
                variant="plain"
                type="radio"
                name="plan"
                value={plan.code}
                aria-label={plan.name}
                aria-describedby={`${id}-${plan.code}`}
                checked={value === plan.code}
                onChange={() => onChange(plan.code)}
              />
              <strong>{plan.name}</strong>
              <span className="price" id={`${id}-${plan.code}`}>
                {plan.price}
              </span>
            </span>
            {plan.benefits.length > 0 && (
              <span
                className="perks"
                role="list"
                aria-label={plan.name + " benefits"}
              >
                {plan.benefits.map((benefit) => (
                  <span key={benefit} role="listitem">
                    <Icon name="check" size={16} strokeWidth={3} />
                    {benefit}
                  </span>
                ))}
              </span>
            )}
          </label>
        ))}
      </div>
    </fieldset>
  );
}
