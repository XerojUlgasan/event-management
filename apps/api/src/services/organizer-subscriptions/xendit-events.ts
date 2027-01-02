// Provider checks shared by subscription and booking payments. Each caller owns
// its records and supplies what a matching payment must look like.
import { getXenditPayment } from "./xendit.js";

export type ObjectValue = Record<string, unknown>;

export const object = (value: unknown): ObjectValue | undefined =>
  value && typeof value === "object" && !Array.isArray(value)
    ? (value as ObjectValue)
    : undefined;

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function readXenditPaymentEvent(
  event: unknown,
  businessId: unknown,
  data: ObjectValue | undefined,
) {
  if (
    event !== "payment.capture" &&
    event !== "payment_session.completed" &&
    event !== "payment_session.expired" &&
    event !== "payment_session.canceled"
  )
    return null;

  if (
    !data ||
    typeof data.reference_id !== "string" ||
    !uuid.test(data.reference_id)
  )
    return null;

  const sessionEvent = event !== "payment.capture";

  if (
    typeof businessId !== "string" ||
    !businessId ||
    (data.business_id !== undefined && data.business_id !== businessId)
  )
    return null;

  if (
    sessionEvent &&
    (data.session_type !== "PAY" ||
      data.mode !== "PAYMENT_LINK" ||
      typeof data.payment_session_id !== "string" ||
      !data.payment_session_id ||
      data.status !==
        (event === "payment_session.completed"
          ? "COMPLETED"
          : event === "payment_session.expired"
            ? "EXPIRED"
            : "CANCELED"))
  )
    return null;

  return {
    event,
    sessionEvent,
    referenceId: data.reference_id,
    businessId,
    data,
  };
}

export type ParsedPaymentEvent = NonNullable<
  ReturnType<typeof readXenditPaymentEvent>
>;

function capture(value: ObjectValue) {
  if (!Array.isArray(value.captures) || value.captures.length !== 1)
    return null;

  const item = object(value.captures[0]);

  if (
    !item ||
    typeof item.capture_timestamp !== "string" ||
    !/^\d{4}-\d\d-\d\dT.*(?:Z|[+-]\d\d:\d\d)$/i.test(item.capture_timestamp)
  )
    return null;

  const at = new Date(item.capture_timestamp);

  if (Number.isNaN(at.getTime())) return null;

  return { at, amount: item.capture_amount, id: item.capture_id };
}

export function verifyXenditPaymentRecord(
  verified: ObjectValue,
  expected: {
    referenceId: string;
    businessId: string;
    amount: number;
    currency: string;
    paymentId: string;
  },
) {
  const captured = capture(verified);

  if (
    !captured ||
    captured.amount !== expected.amount ||
    typeof captured.id !== "string" ||
    !captured.id ||
    verified.payment_id !== expected.paymentId ||
    verified.reference_id !== expected.referenceId ||
    verified.business_id !== expected.businessId ||
    verified.type !== "PAY" ||
    verified.status !== "SUCCEEDED" ||
    verified.capture_method !== "AUTOMATIC" ||
    verified.currency !== expected.currency ||
    verified.request_amount !== expected.amount
  )
    return null;

  return { ...captured, paymentId: expected.paymentId };
}

// Reads the provider's own record. A callback or redirect is never proof.
export async function verifyXenditCapture(
  { event, data, businessId }: ParsedPaymentEvent,
  expected: {
    referenceId: string;
    amount: number;
    currency: string;
    paymentId: string | null;
  },
  verifiedPayment?: ObjectValue,
) {
  if (
    typeof data.payment_id !== "string" ||
    !data.payment_id ||
    (expected.paymentId && expected.paymentId !== data.payment_id)
  )
    return null;

  const verified =
    verifiedPayment ?? object(await getXenditPayment(data.payment_id));

  if (!verified) return null;

  const captured = verifyXenditPaymentRecord(verified, {
    ...expected,
    businessId,
    paymentId: data.payment_id,
  });

  if (!captured) return null;

  if (event === "payment.capture") {
    const callbackCapture = capture(data);

    if (
      !callbackCapture ||
      callbackCapture.id !== captured.id ||
      callbackCapture.at.getTime() !== captured.at.getTime() ||
      callbackCapture.amount !== captured.amount ||
      data.type !== verified.type ||
      data.status !== verified.status ||
      data.capture_method !== verified.capture_method ||
      data.currency !== verified.currency ||
      data.request_amount !== verified.request_amount ||
      data.payment_request_id !== verified.payment_request_id
    )
      return null;
  } else if (
    data.payment_request_id &&
    data.payment_request_id !== verified.payment_request_id
  )
    return null;

  return { at: captured.at, paymentId: data.payment_id };
}
