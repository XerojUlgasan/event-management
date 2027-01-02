import { useEffect, useState } from "react";
import { MIN_CHECKOUT_WINDOW_MS } from "@event-management/contracts/quotations";

export const CHECKOUT_CLOSED_MESSAGE =
  "This quotation expires too soon to start a payment. Ask the organizer for a new quotation.";

export function useQuotationDeadline(expiresAt?: string | null) {
  const expiry = expiresAt ? Date.parse(expiresAt) : null;
  const [now, setNow] = useState(Date.now);

  useEffect(() => {
    if (expiry === null) return;

    // Checkout still accepts exactly the minimum remaining window.
    const checkoutClosesAt = expiry - MIN_CHECKOUT_WINDOW_MS + 1;
    let timer: ReturnType<typeof setTimeout>;

    const tick = () => {
      const time = Date.now();
      setNow(time);
      const next = time < checkoutClosesAt ? checkoutClosesAt : expiry;

      if (next > time)
        timer = setTimeout(tick, Math.min(next - time, 2_147_483_647));
    };

    tick();

    return () => clearTimeout(timer);
  }, [expiry]);

  const remaining = expiry === null ? Infinity : expiry - now;

  return {
    now,
    expiry,
    checkoutClosing: remaining > 0 && remaining < MIN_CHECKOUT_WINDOW_MS,
  };
}
