import { useEffect, useState } from "react";
import {
  MIN_CHECKOUT_WINDOW_MS,
  type BookingQuotation,
} from "@event-management/contracts/quotations";
import { quotationClock } from "../../lib/data/quotations/quotations";

export const CHECKOUT_CLOSED_MESSAGE =
  "This quotation expires too soon to start a payment. Ask the organizer for a new quotation.";

export function useQuotationDeadline(quotation?: BookingQuotation | null) {
  const expiry = quotation?.expiresAt ? Date.parse(quotation.expiresAt) : null;
  const readNow = quotation ? quotationClock(quotation) : Date.now;
  const [, setLastTick] = useState(0);

  useEffect(() => {
    if (expiry === null) return;

    // Checkout still accepts exactly the minimum remaining window.
    const checkoutClosesAt = expiry - MIN_CHECKOUT_WINDOW_MS + 1;
    let timer: ReturnType<typeof setTimeout>;

    const tick = () => {
      const time = readNow();
      setLastTick(time);
      const next = time < checkoutClosesAt ? checkoutClosesAt : expiry;

      if (next > time)
        timer = setTimeout(tick, Math.min(next - time, 2_147_483_647));
    };

    tick();

    return () => clearTimeout(timer);
  }, [expiry, readNow]);

  const now = readNow();
  const remaining = expiry === null ? Infinity : expiry - now;

  return {
    now,
    expiry,
    checkoutClosing: remaining > 0 && remaining < MIN_CHECKOUT_WINDOW_MS,
  };
}
