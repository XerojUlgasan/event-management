// Xendit needs at least ten minutes to expiry. Keep a minute for the request.
export const MIN_CHECKOUT_WINDOW_MS = 11 * 60_000;
export const CHECKOUT_LIFETIME_MS = 30 * 60_000;

// Acceptance and the down payment share this deadline.
export function quotationDeadline(header: {
  sent_at: Date | null;
  expiry_days: number | null;
}) {
  return header.sent_at && header.expiry_days !== null
    ? new Date(header.sent_at.getTime() + header.expiry_days * 86_400_000)
    : null;
}
