import { z } from "zod";
import { config } from "../../env.js";

export const monthlyTier = {
  key: "sample-monthly-v1",
  name: "Sample monthly plan",
  amountCentavos: 49950,
  currency: "PHP",
  interval: "month",
} as const;

export const subscriptionStatuses = [
  "incomplete",
  "incomplete_cancelled",
  "active",
  "past_due",
  "unpaid",
  "cancelled",
] as const;

export const invoiceStatuses = ["draft", "open", "paid", "void"] as const;

const planIdSchema = z.string().regex(/^plan_[a-zA-Z0-9]+$/);

const payMongoId = (prefix: string) =>
  z.string().regex(new RegExp(`^${prefix}_[a-zA-Z0-9]+$`));

export function getTestPlanId() {
  const plan = planIdSchema.safeParse(config.PAYMONGO_MONTHLY_PLAN_ID?.trim());

  return hasPayMongoTestKey() &&
    config.PAYMONGO_WEBHOOK_SECRET?.trim() &&
    plan.success
    ? plan.data
    : null;
}

export function hasPayMongoTestKey() {
  return Boolean(config.PAYMONGO_SECRET_KEY?.trim().startsWith("sk_test_"));
}

export class PayMongoError extends Error {
  constructor(readonly status?: number) {
    super("PayMongo request failed");
  }
}

export async function payMongoRequest(
  path: string,
  method: "GET" | "POST" | "DELETE" = "GET",
  attributes?: Record<string, unknown>,
  idempotencyKey?: string,
): Promise<unknown> {
  if (!hasPayMongoTestKey()) throw new PayMongoError();

  const response = await fetch(`https://api.paymongo.com/v1${path}`, {
    method,
    headers: {
      Authorization: `Basic ${btoa(`${config.PAYMONGO_SECRET_KEY?.trim()}:`)}`,
      ...(attributes && { "Content-Type": "application/json" }),
      ...(idempotencyKey && { "Idempotency-Key": idempotencyKey }),
    },
    body: attributes && JSON.stringify({ data: { attributes } }),
    redirect: "error",
    signal: AbortSignal.timeout(5_000),
  }).catch(() => {
    throw new PayMongoError();
  });

  if (!response.ok) {
    await response.body?.cancel().catch(() => undefined);
    throw new PayMongoError(response.status);
  }

  return response.json().catch(() => {
    throw new PayMongoError();
  });
}

const resource = <T extends z.ZodType>(prefix: string, attributes: T) =>
  z.object({ id: payMongoId(prefix), attributes });

export const subscriptionResource = resource(
  "subs",
  z.object({
    customer_id: payMongoId("cus"),
    livemode: z.literal(false),
    status: z.enum(subscriptionStatuses),
    plan: z.object({ id: planIdSchema }),
    latest_invoice: z
      .object({
        id: payMongoId("inv"),
        amount: z.number().int(),
        currency: z.string(),
        payment_intent: z.object({ id: payMongoId("pi") }).nullish(),
      })
      .nullish(),
  }),
);

const planResource = resource(
  "plan",
  z.object({
    type: z.literal("scheduled").optional(),
    plan_type: z.literal("scheduled").optional(),
    livemode: z.literal(false),
    amount: z.literal(monthlyTier.amountCentavos),
    currency: z.literal(monthlyTier.currency),
    interval: z.enum(["month", "monthly"]),
    interval_count: z.literal(1),
    cycle_count: z.null().optional(),
  }),
);

const customerResource = resource(
  "cus",
  z.object({ livemode: z.literal(false) }),
);

const methodResource = resource(
  "pm",
  z.object({
    livemode: z.literal(false),
    type: z.literal("paymaya"),
  }),
);

export const intentResource = resource(
  "pi",
  z.object({
    amount: z.number().int(),
    currency: z.string(),
    livemode: z.literal(false),
    status: z.enum([
      "awaiting_payment_method",
      "awaiting_next_action",
      "processing",
      "succeeded",
    ]),
    payment_method_allowed: z.array(z.string()),
    next_action: z
      .object({ redirect: z.object({ url: z.url({ protocol: /^https$/ }) }) })
      .nullish(),
  }),
);

export function readPayMongoResource<T extends z.ZodType>(
  schema: T,
  body: unknown,
): z.infer<T> {
  const envelope = z.object({ data: z.unknown() }).safeParse(body);

  if (!envelope.success) throw new PayMongoError();

  const result = schema.safeParse(envelope.data.data);

  if (!result.success) throw new PayMongoError();

  return result.data;
}

export async function validateTestPlan(planId: string) {
  const plan = readPayMongoResource(
    planResource,
    await payMongoRequest(`/subscriptions/plans/${planId}`),
  );

  if (plan.id !== planId) throw new PayMongoError();
}

export async function createTestCustomer(
  displayName: string | null,
  email: string,
) {
  const [firstName = "Organizer", ...lastNames] = (
    displayName?.trim() || "Organizer"
  ).split(/\s+/);
  const customer = readPayMongoResource(
    customerResource,
    await payMongoRequest("/customers", "POST", {
      first_name: firstName.slice(0, 255),
      last_name: (lastNames.join(" ") || "Admin").slice(0, 255),
      email,
      default_device: "email",
    }),
  );

  return customer.id;
}

export async function createMayaMethod(
  displayName: string | null,
  email: string,
) {
  const method = readPayMongoResource(
    methodResource,
    await payMongoRequest("/payment_methods", "POST", {
      type: "paymaya",
      billing: { name: displayName?.trim() || "Organizer admin", email },
    }),
  );

  return method.id;
}
