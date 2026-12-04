import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { createServer, type IncomingMessage } from "node:http";
import { once } from "node:events";

export const testPlanId = "plan_MonthlyFixture";
export const webhookSecret = "billing-fixture-signing-key";
export const testKey = "sk_test_billing_fixture";

const plan = {
  id: testPlanId,
  type: "scheduled",
  amount: 49950,
  currency: "PHP",
  livemode: false,
  interval: "monthly",
  interval_count: 1,
};

export const mayaRedirect = "https://payment.example.test/maya/confirm";

type InvoiceStatus = "open" | "paid";

type ProviderStatus = "incomplete" | "active" | "past_due" | "cancelled";

type Invoice = {
  id: string;
  attributes: {
    customer_id: string;
    amount: number;
    currency: string;
    livemode: boolean;
    status: InvoiceStatus;
    due_date: string;
    subscription: { id: string; plan: typeof plan };
    payment_intent: { id: string };
    paid_at: number | null;
  };
};

type Subscription = {
  id: string;
  customer: string;
  status: ProviderStatus;
  updated: number;
  next: string | null;
  invoices: Invoice[];
};

async function attributes(request: IncomingMessage) {
  let raw = "";

  for await (const chunk of request) raw += chunk;

  return JSON.parse(raw).data.attributes;
}

export function signedDelivery(
  id: string,
  type: string,
  resourceId: string,
  details: Record<string, unknown> = {},
  livemode = false,
) {
  const timestamp = Math.floor(Date.now() / 1000);
  const body = JSON.stringify({
    data: {
      id,
      type: "event",
      attributes: {
        type,
        livemode,
        created_at: timestamp,
        data: { id: resourceId, attributes: details },
      },
    },
  });
  const signature = createHmac("sha256", webhookSecret)
    .update(`${timestamp}.${body}`)
    .digest("hex");

  return {
    method: "POST",
    body,
    headers: {
      "Paymongo-Signature": `t=${timestamp},te=${signature},li=`,
      "Content-Type": "application/json",
    },
  };
}

export async function startPayMongoFixture() {
  const subscriptions: Subscription[] = [];
  const payments = new Map<
    string,
    {
      payment_intent_id: string | null;
      amount: number;
      currency: string;
      livemode: boolean;
      status: string;
      paid_at: number;
    }
  >();
  const byIdempotencyKey = new Map<string, Subscription>();
  const submittedKeys: string[] = [];
  const returnsByIntent = new Map<string, string>();
  const attempted = { customer: 0, create: 0, attach: 0, cancel: 0 };
  const controls = {
    rejectPlan: false,
    cycleCount: null as number | null,
    loseCreateRequest: false,
    loseCreateResponse: false,
    returnUrl: "",
  };

  function addInvoice(sub: Subscription, date: string, status: InvoiceStatus) {
    const cycle = `${subscriptions.indexOf(sub) + 1}Cycle${sub.invoices.length + 1}`;
    const invoice: Invoice = {
      id: `inv_${cycle}`,
      attributes: {
        customer_id: sub.customer,
        amount: 49950,
        currency: "PHP",
        livemode: false,
        status,
        due_date: date,
        subscription: { id: sub.id, plan },
        payment_intent: { id: `pi_${cycle}` },
        paid_at: status === "paid" ? sub.updated + 1 : null,
      },
    };
    sub.invoices.push(invoice);

    return invoice;
  }

  function invoiceFor(sub: Subscription) {
    return sub.invoices[sub.invoices.length - 1]!;
  }

  function remoteSubscription(sub: Subscription) {
    const invoice = invoiceFor(sub);

    return {
      id: sub.id,
      attributes: {
        customer_id: sub.customer,
        livemode: false,
        status: sub.status,
        plan,
        updated_at: sub.updated,
        latest_invoice: { id: invoice.id, ...invoice.attributes },
        next_billing_schedule: sub.next,
      },
    };
  }

  function remoteIntent(invoice: Invoice) {
    const attached = returnsByIntent.has(invoice.attributes.payment_intent.id);

    return {
      id: invoice.attributes.payment_intent.id,
      attributes: {
        amount: invoice.attributes.amount,
        currency: "PHP",
        livemode: false,
        status:
          invoice.attributes.status === "paid"
            ? "succeeded"
            : attached
              ? "awaiting_next_action"
              : "awaiting_payment_method",
        payment_method_allowed: ["paymaya"],
        next_action: attached ? { redirect: { url: mayaRedirect } } : null,
      },
    };
  }

  const server = createServer(async (request, response) => {
    const reply = (value: unknown, status = 200) => {
      response.writeHead(status, { "Content-Type": "application/json" });
      response.end(JSON.stringify(value));
    };

    try {
      assert.equal(
        request.headers.authorization,
        `Basic ${btoa(`${testKey}:`)}`,
      );
      const { pathname, searchParams } = new URL(
        request.url!,
        "http://127.0.0.1",
      );

      if (request.method === "GET" && pathname.startsWith("/v1/payments/")) {
        const id = pathname.split("/").at(-1)!;
        const record = payments.get(id);

        return record
          ? reply({ data: { id, attributes: record } })
          : reply({ error: "Unknown fixture payment" }, 404);
      }

      if (
        request.method === "GET" &&
        pathname === `/v1/subscriptions/plans/${testPlanId}`
      ) {
        return controls.rejectPlan
          ? reply({ errors: [{ code: "merchant_invalid_state" }] }, 403)
          : reply({
              data: {
                id: testPlanId,
                attributes: { ...plan, cycle_count: controls.cycleCount },
              },
            });
      }

      if (request.method === "POST" && pathname === "/v1/customers") {
        const details = await attributes(request);
        assert.equal(details.default_device, "email");
        assert.equal(typeof details.email, "string");

        return reply({
          data: {
            id: `cus_Fixture${++attempted.customer}`,
            attributes: { livemode: false },
          },
        });
      }

      if (pathname === "/v1/subscriptions") {
        if (request.method === "GET") {
          return reply({
            data: subscriptions
              .filter((sub) => sub.customer === searchParams.get("customer_id"))
              .map(remoteSubscription),
          });
        }

        const details = await attributes(request);
        assert.equal(details.plan_id, testPlanId);
        assert.match(details.customer_id, /^cus_Fixture\d+$/);
        const key = request.headers["idempotency-key"];
        assert.equal(typeof key, "string");
        assert.match(String(key), /^[a-f\d-]{36}$/);
        submittedKeys.push(String(key));
        const cached = byIdempotencyKey.get(String(key));

        if (cached) return reply({ data: remoteSubscription(cached) });

        if (controls.loseCreateRequest) {
          controls.loseCreateRequest = false;

          return reply({ errors: [{ code: "timeout" }] }, 504);
        }

        const sub: Subscription = {
          id: `subs_Fixture${++attempted.create}`,
          customer: details.customer_id,
          status: "incomplete",
          updated: 1_800_000_000,
          next: null,
          invoices: [],
        };
        subscriptions.push(sub);
        byIdempotencyKey.set(String(key), sub);
        addInvoice(sub, "2026-12-31", "open");

        if (controls.loseCreateResponse) {
          controls.loseCreateResponse = false;

          return reply({ errors: [{ code: "timeout" }] }, 504);
        }

        return reply({ data: remoteSubscription(sub) });
      }

      const invoices = subscriptions.flatMap((sub) => sub.invoices);

      if (pathname === "/v1/subscriptions/invoices") {
        return reply({
          data: invoices.filter(
            (invoice) =>
              invoice.attributes.subscription.id ===
                searchParams.get("resource_id") ||
              invoice.attributes.payment_intent.id ===
                searchParams.get("payment_intent_id"),
          ),
        });
      }

      const invoice = invoices.find(
        (item) => pathname === `/v1/subscriptions/invoices/${item.id}`,
      );

      if (invoice) return reply({ data: invoice });

      const sub = subscriptions.find(
        (item) =>
          pathname === `/v1/subscriptions/${item.id}` ||
          pathname === `/v1/subscriptions/${item.id}/cancel`,
      );

      if (sub && request.method === "POST") {
        assert.equal((await attributes(request)).cancellation_reason, "other");
        attempted.cancel++;
        sub.status = "cancelled";
        sub.updated++;
        sub.next = null;

        return reply({ data: remoteSubscription(sub) });
      }

      if (sub) return reply({ data: remoteSubscription(sub) });

      if (request.method === "POST" && pathname === "/v1/payment_methods") {
        assert.equal((await attributes(request)).type, "paymaya");

        return reply({
          data: {
            id: "pm_MayaFixture",
            attributes: { livemode: false, type: "paymaya" },
          },
        });
      }

      const intentInvoice = invoices.find(
        (item) =>
          pathname ===
            `/v1/payment_intents/${item.attributes.payment_intent.id}` ||
          pathname ===
            `/v1/payment_intents/${item.attributes.payment_intent.id}/attach`,
      );

      if (intentInvoice) {
        if (request.method === "POST") {
          const details = await attributes(request);
          assert.equal(details.payment_method, "pm_MayaFixture");
          controls.returnUrl = details.return_url;
          returnsByIntent.set(
            intentInvoice.attributes.payment_intent.id,
            details.return_url,
          );
          attempted.attach++;
        }

        return reply({ data: remoteIntent(intentInvoice) });
      }

      return reply({ error: "Unexpected fixture route" }, 404);
    } catch (error) {
      return reply({ error: String(error) }, 500);
    }
  });

  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  const origin = `http://127.0.0.1:${address.port}`;

  return {
    origin,
    server,
    attempted,
    controls,
    subscriptions,
    payments,
    submittedKeys,
    addInvoice,
    invoiceFor,
  };
}
