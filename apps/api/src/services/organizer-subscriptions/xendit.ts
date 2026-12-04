import { z } from "zod";
import { config } from "../../env.js";

export class XenditRequestError extends Error {
  constructor(readonly status: number) {
    super("Xendit request failed");
  }
}

export function isXenditCheckoutConfigured() {
  return Boolean(
    config.XENDIT_SECRET_KEY?.trim() && config.XENDIT_WEBHOOK_SECRET?.trim(),
  );
}

async function request(path: string, payload?: Record<string, unknown>) {
  const key = config.XENDIT_SECRET_KEY?.trim();

  if (!key) throw new Error("Xendit API key is unavailable");

  const response = await fetch(`https://api.xendit.co${path}`, {
    method: payload ? "POST" : "GET",
    headers: {
      Authorization: `Basic ${Buffer.from(`${key}:`).toString("base64")}`,
      ...(path.startsWith("/v3/") && { "api-version": "2024-11-11" }),
      ...(payload && { "Content-Type": "application/json" }),
    },
    body: payload && JSON.stringify(payload),
    signal: AbortSignal.timeout(8_000),
    redirect: "error",
  });

  if (!response.ok) throw new XenditRequestError(response.status);

  return (await response.json()) as unknown;
}

export async function getXenditPayment(paymentId: string) {
  try {
    return await request(`/v3/payments/${encodeURIComponent(paymentId)}`);
  } catch (error) {
    if (error instanceof XenditRequestError && error.status === 404)
      return null;

    throw error;
  }
}

const sessionSchema = z.object({
  payment_session_id: z.string().min(1),
  payment_id: z.string().min(1).nullish(),
  payment_request_id: z.string().min(1).nullish(),
  reference_id: z.uuid(),
  business_id: z.string().min(1),
  amount: z.number(),
  currency: z.string(),
  session_type: z.literal("PAY"),
  mode: z.literal("PAYMENT_LINK"),
  status: z.enum(["ACTIVE", "COMPLETED", "EXPIRED", "CANCELED"]),
  expires_at: z.iso
    .datetime({ offset: true })
    .transform((value) => new Date(value)),
  payment_link_url: z.url({ protocol: /^https$/ }).nullish(),
});

export async function createXenditSession(
  payment: {
    id: string;
    amount_centavos: number;
    currency: string;
    checkout_expires_at: Date;
  },
  organizerId: string,
) {
  const webOrigin = URL.parse(config.WEB_ORIGIN?.split(",")[0]?.trim() ?? "");
  const returnUrl =
    webOrigin?.protocol === "https:"
      ? new URL(`/app/organizers/${encodeURIComponent(organizerId)}`, webOrigin)
          .href
      : undefined;

  return sessionSchema.parse(
    await request("/sessions", {
      reference_id: payment.id,
      session_type: "PAY",
      mode: "PAYMENT_LINK",
      amount: payment.amount_centavos / 100,
      currency: payment.currency,
      country: "PH",
      capture_method: "AUTOMATIC",
      description: "SALIKHA Starter — one month",
      expires_at: payment.checkout_expires_at.toISOString(),
      success_return_url: returnUrl,
      cancel_return_url: returnUrl,
    }),
  );
}

export async function getXenditSession(sessionId: string) {
  return sessionSchema.parse(
    await request(`/sessions/${encodeURIComponent(sessionId)}`),
  );
}
