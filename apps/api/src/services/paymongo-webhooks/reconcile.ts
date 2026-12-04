import { sql, type Kysely } from "kysely";
import type { DB } from "../../db/types.js";
import { payMongoRequest } from "../billing/paymongo.js";

type Obj = Record<string, unknown>;

const object = (v: unknown): Obj =>
  v && typeof v === "object" && !Array.isArray(v) ? (v as Obj) : {};

const string = (v: unknown): string | null =>
  typeof v === "string" && v.length ? v : null;

const date = (v: unknown): string | null =>
  typeof v === "string" &&
  /^\d{4}-\d{2}-\d{2}$/.test(v) &&
  !Number.isNaN(Date.parse(`${v}T00:00:00Z`))
    ? v
    : null;

const time = (v: unknown): Date | null =>
  typeof v === "number" && Number.isFinite(v) && v > 0
    ? new Date(v * 1000)
    : null;

type Subscription = {
  id: string;
  paymongo_subscription_id: string | null;
  paymongo_customer_id: string | null;
  paymongo_plan_id: string;
  livemode: boolean;
  amount_centavos: number;
  currency: string;
};

type Invoice = {
  id: string;
  due: string;
  status: string;
  intent: string | null;
  paidAt: Date | null;
};

async function snapshot(local: Subscription) {
  if (
    !local.paymongo_subscription_id ||
    !local.paymongo_customer_id ||
    local.livemode
  )
    throw new Error("Subscription is not ready for reconciliation");

  const response = object(
    await payMongoRequest(
      `/subscriptions/${encodeURIComponent(local.paymongo_subscription_id)}`,
    ),
  );
  const resource = object(response.data),
    attrs = object(resource.attributes),
    plan = object(attrs.plan);
  const updated = time(attrs.updated_at);

  if (
    resource.id !== local.paymongo_subscription_id ||
    attrs.livemode !== false ||
    attrs.customer_id !== local.paymongo_customer_id ||
    plan.id !== local.paymongo_plan_id ||
    plan.amount !== local.amount_centavos ||
    plan.currency !== local.currency ||
    !["monthly", "month"].includes(String(plan.interval)) ||
    plan.interval_count !== 1 ||
    !updated
  )
    throw new Error("Provider subscription does not match local subscription");

  const status = string(attrs.status);

  if (
    !status ||
    ![
      "incomplete",
      "incomplete_cancelled",
      "active",
      "past_due",
      "unpaid",
      "cancelled",
    ].includes(status)
  )
    throw new Error("Unknown subscription status");

  const all: Invoice[] = [];
  let cursor: string | null = null;

  for (let page = 0; page < 3; page++) {
    const query = new URLSearchParams({
      resource_id: local.paymongo_subscription_id,
      limit: "100",
    });

    if (cursor) query.set("after", cursor);

    const list = object(
      await payMongoRequest(`/subscriptions/invoices?${query}`),
    );

    if (!Array.isArray(list.data)) throw new Error("Invalid invoice list");

    for (const item of list.data) {
      const resource = object(item),
        a = object(resource.attributes),
        sub = object(a.subscription),
        invoicePlan = object(sub.plan),
        intent = object(a.payment_intent);
      const id = string(resource.id),
        due = date(a.due_date),
        invoiceStatus = string(a.status);

      // A filtered response is still checked before trusting any invoice.
      if (
        !id ||
        sub.id !== local.paymongo_subscription_id ||
        a.customer_id !== local.paymongo_customer_id ||
        a.livemode !== false ||
        invoicePlan.id !== local.paymongo_plan_id ||
        a.amount !== local.amount_centavos ||
        a.currency !== local.currency ||
        !due ||
        !invoiceStatus ||
        !["draft", "open", "paid", "void"].includes(invoiceStatus)
      )
        throw new Error("Provider invoice does not match local subscription");

      all.push({
        id,
        due,
        status: invoiceStatus,
        intent: string(intent.id),
        paidAt: time(a.paid_at),
      });
    }

    if (list.data.length < 100) break;

    cursor = string(object(list.data[list.data.length - 1]).id);

    if (!cursor || page === 2)
      throw new Error("Invoice reconciliation exceeds bounded page limit");
  }

  all.sort((a, b) => a.due.localeCompare(b.due));
  const latestId = string(object(attrs.latest_invoice).id);

  const latestInvoice = all.find((invoice) => invoice.id === latestId);

  let period: { start: string; end: string } | null = null;

  for (let i = 0; i < all.length; i++) {
    const invoice = all[i]!;

    if (invoice.status !== "paid") continue;

    const next =
      all.slice(i + 1).find((item) => item.due > invoice.due)?.due ??
      (invoice.id === latestId ? date(attrs.next_billing_schedule) : null);

    if (next && next > invoice.due && (!period || invoice.due > period.start))
      period = { start: invoice.due, end: next };
  }

  return { status, updated, invoices: all, latestInvoice, period };
}

export async function reconcileOrganizerSubscription(
  db: Kysely<DB>,
  id: string,
  event?: {
    id: string;
    invoiceId?: string;
    requirePaid?: boolean;
  },
): Promise<void> {
  const result =
    await sql<Subscription>`select id, paymongo_subscription_id, paymongo_customer_id, paymongo_plan_id, livemode, amount_centavos, currency from organizer_subscriptions where id = ${id}`.execute(
      db,
    );
  const local = result.rows[0];

  if (!local) throw new Error("Subscription not found");

  const provider = await snapshot(local);

  if (
    event?.invoiceId &&
    !provider.invoices.some((invoice) => invoice.id === event.invoiceId)
  )
    throw new Error("Event invoice is not present in provider list");

  if (
    event?.invoiceId &&
    event.requirePaid &&
    !provider.invoices.some(
      (invoice) => invoice.id === event.invoiceId && invoice.status === "paid",
    )
  )
    throw new Error("Paid invoice is not yet confirmed by the provider");

  await db.transaction().execute(async (trx) => {
    if (event) {
      const e = await sql<{
        processed_at: Date | null;
      }>`select processed_at from paymongo_webhook_events where id = ${event.id} for update`.execute(
        trx,
      );

      if (!e.rows[0]) throw new Error("Webhook event not found");

      if (e.rows[0].processed_at) return;
    }

    const old = await trx
      .selectFrom("organizer_subscriptions")
      .select([
        "status",
        "provider_updated_at",
        sql<string | null>`current_period_start::text`.as("periodStart"),
      ])
      .where("id", "=", id)
      .forUpdate()
      .executeTakeFirstOrThrow();

    for (const invoice of provider.invoices) {
      const upsert = await sql<{
        id: string;
      }>`insert into organizer_payments (subscription_id, livemode, paymongo_invoice_id, paymongo_payment_intent_id, amount_centavos, currency, status, paid_at, due_date)
        values (${id}, false, ${invoice.id}, ${invoice.intent}, ${local.amount_centavos}, ${local.currency}, ${invoice.status}, ${invoice.paidAt}, ${invoice.due}::date)
        on conflict (livemode, paymongo_invoice_id) do update set
          status = case when organizer_payments.status in ('paid', 'void') then organizer_payments.status when organizer_payments.status = 'open' and excluded.status = 'draft' then 'open' else excluded.status end,
          paid_at = coalesce(organizer_payments.paid_at, excluded.paid_at),
          paymongo_payment_intent_id = coalesce(organizer_payments.paymongo_payment_intent_id, excluded.paymongo_payment_intent_id), updated_at = now()
        where organizer_payments.subscription_id = excluded.subscription_id and organizer_payments.amount_centavos = excluded.amount_centavos and organizer_payments.currency = excluded.currency and (organizer_payments.paymongo_payment_intent_id is null or excluded.paymongo_payment_intent_id is null or organizer_payments.paymongo_payment_intent_id = excluded.paymongo_payment_intent_id) returning id`.execute(
        trx,
      );

      if (!upsert.rows[0])
        throw new Error("Invoice conflicts with stored payment");
    }

    if (
      !old.provider_updated_at ||
      old.provider_updated_at <= provider.updated
    ) {
      const terminal = ["cancelled", "incomplete_cancelled"];
      const overdue = ["past_due", "unpaid"];
      const latest = provider.latestInvoice;
      // The subscription read and invoice read can see different sides of the
      // same settlement. Keep the saved state when they disagree.
      const staleFailure =
        overdue.includes(provider.status) &&
        (!latest ||
          latest.status === "paid" ||
          Boolean(old.periodStart && latest.due <= old.periodStart));
      const unconfirmedRecovery =
        overdue.includes(old.status) &&
        provider.status === "active" &&
        (!provider.period ||
          Boolean(old.periodStart && provider.period.start <= old.periodStart));
      const needsPaidPeriod = ["active", ...overdue].includes(provider.status);
      const preserveStatus =
        terminal.includes(old.status) ||
        staleFailure ||
        unconfirmedRecovery ||
        (provider.status === "incomplete" && Boolean(old.periodStart)) ||
        (needsPaidPeriod && !provider.period && !old.periodStart);
      const newerPeriod =
        provider.period &&
        (!old.periodStart || old.periodStart < provider.period.start)
          ? provider.period
          : null;

      await trx
        .updateTable("organizer_subscriptions")
        .set({
          status: preserveStatus ? old.status : provider.status,
          provider_updated_at: provider.updated,
          updated_at: new Date(),
          ...(newerPeriod && {
            current_period_start: newerPeriod.start,
            current_period_end: newerPeriod.end,
          }),
        })
        .where("id", "=", id)
        .execute();
    }

    if (event)
      await sql`update paymongo_webhook_events set processed_at = now() where id = ${event.id}`.execute(
        trx,
      );
  });
}
