import { useEffect, useState } from "react";
import {
  MIN_CHECKOUT_WINDOW_MS,
  quotationHasExpired,
  type BookingQuotation,
} from "@event-management/contracts/quotations";
import { quotationClock } from "../../lib/data/quotations/quotations";
import { formatEnPhDateTime } from "../../lib/utils/formatting/dates";
import { formatQuotationMoney } from "../../lib/utils/formatting/money";

export const CHECKOUT_CLOSED_MESSAGE =
  "This quotation expires too soon to start a payment. Ask the organizer for a new quotation.";

export const CHECKOUT_ENDED_MESSAGE =
  "Your checkout has ended. We’re checking your payment.";

export function formatCheckoutCountdown(remainingMs: number) {
  const totalSeconds = Math.max(0, Math.ceil(remainingMs / 1000));
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;

  return `${String(minutes).padStart(2, "0")}:${String(seconds).padStart(2, "0")}`;
}

export function quotationHasCatalogVenue(quotation: BookingQuotation) {
  return quotation.days.some(
    (day) =>
      day.venue?.venueKind === "included" ||
      day.venue?.venueKind === "separate",
  );
}

export function quotationCheckoutHoldCopy(
  quotation: BookingQuotation,
  remainingMs: number,
  timeZone = "Asia/Manila",
) {
  const hasCatalogVenue = quotationHasCatalogVenue(quotation);
  const countdown = `${
    hasCatalogVenue ? "Your slot is held for" : "Your checkout is open for"
  } ${formatCheckoutCountdown(remainingMs)}`;
  const endTime = quotation.payment?.checkoutEndsAt
    ? formatEnPhDateTime(new Date(quotation.payment.checkoutEndsAt), timeZone)
    : "";
  const endDescription = hasCatalogVenue
    ? `Slot held until ${endTime}.`
    : `Checkout open until ${endTime}.`;

  return { countdown, endDescription };
}

export function quotationVenueUnavailableMessage(
  amountMinor: number,
  admin: boolean,
) {
  const amount = formatQuotationMoney(amountMinor);

  if (admin)
    return `The customer paid ${amount} after this venue time was taken, so the booking is not confirmed. Send an updated quotation with another time or venue and apply this payment, or arrange a refund.`;

  return `We received your payment of ${amount}, but this venue is no longer available at this time. Your booking is not confirmed. Contact the organizer to choose another time or venue, or to ask for a refund. Please don’t pay again.`;
}

export function quotationPaymentConfirmed(quotation: BookingQuotation) {
  const payment = quotation.payment;

  return (
    quotation.status === "sent" &&
    quotation.customerResponse === "accepted" &&
    !quotation.withdrawnAt &&
    !!payment?.required &&
    payment.dueMinor === 0 &&
    (payment.paidMinor > 0 || payment.appliedCreditMinor > 0) &&
    (payment.venueUnavailableMinor ?? 0) === 0
  );
}

function parseTimestamp(value?: string | null) {
  if (!value) return null;

  const parsed = Date.parse(value);

  return Number.isFinite(parsed) ? parsed : null;
}

export function getQuotationPaymentState(
  quotation: BookingQuotation,
  now: number,
  admin: boolean,
) {
  const payment = quotation.payment;
  const expiry = parseTimestamp(quotation.expiresAt);
  const checkoutEndsAt = parseTimestamp(payment?.checkoutEndsAt);
  const checkoutRemainingMs =
    checkoutEndsAt === null ? Infinity : Math.max(0, checkoutEndsAt - now);
  const checkoutActive = checkoutEndsAt !== null && checkoutEndsAt > now;
  const checkoutEnded = checkoutEndsAt !== null && checkoutEndsAt <= now;
  const remaining = expiry === null ? Infinity : expiry - now;
  const checkoutClosing = remaining > 0 && remaining < MIN_CHECKOUT_WINDOW_MS;
  const old = quotation.status === "superseded";
  const outdated = quotation.status === "outdated";
  const expired = quotationHasExpired(quotation, now);
  const awaitingDeposit = !!payment?.required && payment.dueMinor > 0;
  const venueUnavailableMinor = payment?.venueUnavailableMinor ?? 0;
  const hasVenueUnavailable = venueUnavailableMinor > 0;
  const venueUnavailableMessage = hasVenueUnavailable
    ? quotationVenueUnavailableMessage(venueUnavailableMinor, admin)
    : null;
  const canContinueCheckout =
    !admin &&
    !old &&
    !outdated &&
    !hasVenueUnavailable &&
    checkoutActive &&
    !!(payment?.canPay || payment?.canResume);
  const canStartPayment =
    !admin &&
    !old &&
    !outdated &&
    !expired &&
    !hasVenueUnavailable &&
    !checkoutEnded &&
    !checkoutActive &&
    !checkoutClosing &&
    (expiry === null || expiry > now) &&
    !!payment?.canPay;
  const canPay = canContinueCheckout || canStartPayment;
  const showCheckoutEnded =
    !admin && !old && !outdated && !hasVenueUnavailable && checkoutEnded;
  const showCheckoutNotice =
    !admin &&
    quotation.status === "sent" &&
    !hasVenueUnavailable &&
    !checkoutEnded &&
    !canContinueCheckout &&
    checkoutClosing &&
    awaitingDeposit &&
    !payment?.pendingCheckout &&
    (quotation.canWithdraw || !!payment?.canPay);
  const buttonLabel = canContinueCheckout
    ? "Continue payment"
    : canStartPayment
      ? "Pay down payment"
      : null;

  return {
    expiry,
    checkoutEndsAt,
    checkoutRemainingMs,
    checkoutActive,
    checkoutEnded,
    checkoutClosing,
    old,
    outdated,
    expired,
    awaitingDeposit,
    venueUnavailableMinor,
    venueUnavailableMessage,
    canContinueCheckout,
    canStartPayment,
    canPay,
    showCheckoutEnded,
    showCheckoutNotice,
    buttonLabel,
  };
}

export function useQuotationDeadline(quotation?: BookingQuotation | null) {
  const expiry = parseTimestamp(quotation?.expiresAt);
  const checkoutEndsAt = parseTimestamp(quotation?.payment?.checkoutEndsAt);
  const readNow = quotation ? quotationClock(quotation) : Date.now;
  const [, setLastTick] = useState(0);

  useEffect(() => {
    if (expiry === null && checkoutEndsAt === null) return;

    // Checkout still accepts exactly the minimum remaining window.
    const checkoutClosesAt =
      expiry === null ? null : expiry - MIN_CHECKOUT_WINDOW_MS + 1;
    let timer: ReturnType<typeof setTimeout> | undefined;

    const tick = () => {
      const time = readNow();
      setLastTick(time);
      const nextTargets: number[] = [];

      if (checkoutClosesAt !== null && checkoutClosesAt > time)
        nextTargets.push(checkoutClosesAt);

      if (expiry !== null && expiry > time) nextTargets.push(expiry);

      if (checkoutEndsAt !== null && checkoutEndsAt > time) {
        const remainingToEnd = checkoutEndsAt - time;
        const step = remainingToEnd % 1000 || 1000;
        nextTargets.push(time + step);
      }

      if (nextTargets.length > 0) {
        const next = Math.min(...nextTargets);
        timer = setTimeout(
          tick,
          Math.min(Math.max(next - time, 1), 2_147_483_647),
        );
      }
    };

    tick();

    return () => {
      if (timer !== undefined) clearTimeout(timer);
    };
  }, [expiry, checkoutEndsAt, readNow]);

  const now = readNow();
  const remaining = expiry === null ? Infinity : expiry - now;
  const checkoutRemainingMs =
    checkoutEndsAt === null ? Infinity : Math.max(0, checkoutEndsAt - now);

  return {
    now,
    expiry,
    checkoutEndsAt,
    checkoutRemainingMs,
    checkoutClosing: remaining > 0 && remaining < MIN_CHECKOUT_WINDOW_MS,
  };
}
