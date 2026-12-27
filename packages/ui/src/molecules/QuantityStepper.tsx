import { useRef, useState, type KeyboardEvent } from "react";
import { Button } from "../atoms/Button";
import { Icon } from "../atoms/Icon";
import { Input } from "../atoms/Input";

export type QuantityStepperProps = {
  value: number;
  onChange: (value: number) => void;
  /** Names the quantity, e.g. "Extra guests". */
  label: string;
  min?: number;
  max?: number;
  /** Buttons and arrow keys move by this. A fractional step also accepts typed decimals. */
  step?: number;
  disabled?: boolean;
  className?: string;
};

export function QuantityStepper({
  value,
  onChange,
  label,
  min = 0,
  max = Number.MAX_SAFE_INTEGER,
  step = 1,
  disabled = false,
  className = "",
}: QuantityStepperProps) {
  const input = useRef<HTMLInputElement>(null);
  const [draft, setDraft] = useState<string | null>(null);

  const fractional = !Number.isInteger(step);

  const clamp = (next: number) => Math.min(max, Math.max(min, next));

  const set = (next: number) => {
    setDraft(null);
    const clamped = clamp(next);

    if (clamped !== value) onChange(clamped);

    return clamped;
  };

  const press = (direction: 1 | -1) => {
    const next = set(value + direction * step);

    // A button that reaches its limit becomes disabled and would drop focus.
    if (next === (direction > 0 ? max : min)) input.current?.focus();
  };

  const commit = () => {
    if (draft === null) return;

    const quantity = Number(draft);
    const next =
      draft === "" || !Number.isFinite(quantity)
        ? value
        : fractional
          ? Number(quantity.toFixed(2))
          : quantity;

    set(next);
  };

  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (disabled) return;

    const targets: Record<string, number> = {
      ArrowUp: value + step,
      ArrowDown: value - step,
      PageUp: value + step * 10,
      PageDown: value - step * 10,
      Home: min,
      ...(max < Number.MAX_SAFE_INTEGER && { End: max }),
    };
    const next = targets[event.key];

    if (next !== undefined) {
      event.preventDefault();
      set(next);
    } else if (event.key === "Enter" && draft !== null) {
      event.preventDefault();
      commit();
    }
  };

  return (
    <div
      role="group"
      aria-label={label}
      className={`ui-stepper${className ? ` ${className}` : ""}`}
    >
      <Button
        variant="plain"
        className="ui-stepper-button"
        aria-label={`Decrease ${label}`}
        disabled={disabled || value <= min}
        onClick={() => press(-1)}
      >
        <Icon name="minus" size={16} />
      </Button>
      <Input
        ref={input}
        variant="plain"
        className="ui-stepper-value"
        role="spinbutton"
        inputMode={fractional ? "decimal" : "numeric"}
        aria-label={label}
        aria-valuenow={value}
        aria-valuemin={min}
        aria-valuemax={max < Number.MAX_SAFE_INTEGER ? max : undefined}
        disabled={disabled}
        value={draft ?? String(value)}
        onChange={(event) => {
          const text = event.target.value;

          if (fractional) {
            if (/^\d*(?:[.,]\d*)?$/.test(text))
              setDraft(text.replace(",", "."));
          } else {
            setDraft(text.replace(/\D/g, ""));
          }
        }}
        onBlur={commit}
        onKeyDown={onKeyDown}
      />
      <Button
        variant="plain"
        className="ui-stepper-button"
        aria-label={`Increase ${label}`}
        disabled={disabled || value >= max}
        onClick={() => press(1)}
      >
        <Icon name="plus" size={16} />
      </Button>
    </div>
  );
}
