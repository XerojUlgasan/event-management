import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { Button, Icon } from "@event-management/ui";

export function CatalogMenu({
  listingName,
  disabled,
  describedBy,
  children,
}: {
  listingName?: string;
  disabled: boolean;
  describedBy?: string;
  children: (close: () => void) => ReactNode;
}) {
  const id = useId();
  const root = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  const adding = listingName === undefined;
  const label = adding ? "Add listing" : `More actions for ${listingName}`;

  function close() {
    setOpen(false);
    trigger.current?.focus({ preventScroll: true });
  }

  useEffect(() => {
    if (!open) return;

    if (disabled) {
      setOpen(false);

      return;
    }

    function dismiss(event: Event) {
      if (!root.current?.contains(event.target as Node)) setOpen(false);
    }

    document.addEventListener("pointerdown", dismiss);
    document.addEventListener("focusin", dismiss);

    return () => {
      document.removeEventListener("pointerdown", dismiss);
      document.removeEventListener("focusin", dismiss);
    };
  }, [open, disabled]);

  return (
    <div
      className="organizer-catalog-menu"
      ref={root}
      onKeyDown={(event) => {
        if (open && event.key === "Escape") {
          event.stopPropagation();
          close();

          return;
        }

        if (!["ArrowDown", "ArrowUp", "Home", "End"].includes(event.key))
          return;

        if (!open && !event.key.startsWith("Arrow")) return;

        event.preventDefault();
        const options = Array.from(
          event.currentTarget.querySelectorAll<HTMLElement>(
            '[role="group"] :is(button:enabled, a[href])',
          ),
        );

        if (!options.length) return;

        const i = options.indexOf(event.target as HTMLElement);
        const last = options.length - 1;
        const index =
          event.key === "Home"
            ? 0
            : event.key === "End"
              ? last
              : event.key === "ArrowUp"
                ? i <= 0
                  ? last
                  : i - 1
                : (i + 1) % options.length;
        setOpen(true);
        const option = options[index];
        requestAnimationFrame(() => option?.focus());
      }}
    >
      <Button
        ref={trigger}
        variant={adding ? "primary" : "secondary"}
        size={adding ? "default" : "icon"}
        icon={adding ? "plus" : "more"}
        aria-label={label}
        aria-expanded={open && !disabled}
        aria-controls={id}
        aria-describedby={describedBy}
        disabled={disabled}
        onClick={() => setOpen(!open)}
      >
        {adding && (
          <>
            Add listing <Icon name="chevron" size={15} />
          </>
        )}
      </Button>
      <div
        id={id}
        role="group"
        aria-label={label + " options"}
        hidden={!open || disabled}
      >
        {children(close)}
      </div>
    </div>
  );
}
