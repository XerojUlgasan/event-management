import { insertPackageFixture } from "../helpers/catalog-versions.js";
import {
  eventPreparationSchema,
  staffTimelineSchema,
  type PreparationAction,
} from "@event-management/contracts/event-preparation";
import { recordSubmissionAudit } from "../helpers/submitted-inquiry.js";
import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import { after, before, test } from "node:test";
import type { Pool } from "pg";
import { getOrganizerWeek } from "../../src/services/organizers/overview-today.js";
import { createApiTestContext } from "../helpers/api-test-context.js";
import { createOrganizerOperationsHelpers } from "../helpers/organizer-operations.js";
import { activateOrganizerSubscription } from "../helpers/activate-organizer-subscription.js";

let app: typeof import("../../src/app.js").app;
let edge: typeof import("../../src/edge/server.js").app;
let db: typeof import("../../src/db/client.js").db;
let pool: Pool;
let context: Awaited<ReturnType<typeof createApiTestContext>> | undefined;

const { account, call, historicalDraft, deliverHistoricalQuote } =
  createOrganizerOperationsHelpers(() => ({ db, pool, app }));

before(async () => {
  context = await createApiTestContext();
  ({ db, pool } = context);
  ({ app } = await import("../../src/app.js"));
  ({ app: edge } = await import("../../src/edge/server.js"));
});

after(async () => {
  await context?.cleanup();
});

test("confirmed organizers can manage private booking lists and per-day preparation", async (t) => {
  const [organizer, other] = await db
    .insertInto("organizers")
    .values([
      { slug: "preparation-events", name: "Preparation Events" },
      { slug: "other-preparation-events", name: "Other Preparation Events" },
    ])
    .returning(["id", "slug"])
    .execute();

  for (const { id } of [organizer, other])
    await activateOrganizerSubscription(pool, id);

  const [owner, admin, otherAdmin, customer, pendingOwner, platform] =
    await Promise.all([
      account("admin", organizer.id),
      account("admin", organizer.id),
      account("admin", other.id),
      account("customer"),
      account("admin"),
      account("super_admin"),
    ]);
  await db
    .updateTable("organizer_memberships")
    .set({ role: "owner", activated_at: new Date() })
    .where("user_id", "=", owner.id)
    .execute();
  await db
    .insertInto("organizer_memberships")
    .values([
      { user_id: customer.id, organizer_id: organizer.id, role: "customer" },
      { user_id: pendingOwner.id, organizer_id: other.id, role: "owner" },
      { user_id: platform.id, organizer_id: organizer.id, role: "admin" },
    ])
    .execute();

  const fixture = {
    organizer_id: organizer.id,
    customer_id: customer.id,
    event_type: "Wedding",
    time_zone: "Asia/Manila",
    contact_name: "Customer",
    phone_number: "09123456789",
    submitted_at: new Date(),
  };
  const [booking, legacy, unconfirmed, foreign, draft] = await db
    .insertInto("booking_requests")
    .values([
      { ...fixture, submission_key: randomUUID() },
      { ...fixture, status: "accepted" },
      { ...fixture },
      { ...fixture, organizer_id: other.id, status: "accepted" },
      { ...fixture, submitted_at: null },
    ])
    .returning("id")
    .execute();
  await recordSubmissionAudit(pool, booking.id);

  const eventDay = (
    bookingId: string,
    date: string,
    status: "scheduled" | "requested" | "cancelled" = "scheduled",
  ) => ({
    booking_request_id: bookingId,
    event_date: date,
    status,
    starts_at: status === "requested" ? null : `${date}T02:00:00.000Z`,
    ends_at: status === "requested" ? null : `${date}T05:00:00.000Z`,
  });

  const [second, first, cancelled, requested, foreignDay, , legacyDay] =
    await db
      .insertInto("event_days")
      .values([
        eventDay(booking.id, "2000-03-02"),
        { ...eventDay(booking.id, "2000-03-01"), status: "requested" },
        eventDay(booking.id, "2000-03-03", "cancelled"),
        eventDay(booking.id, "2000-03-04", "requested"),
        eventDay(foreign.id, "2000-03-01"),
        eventDay(unconfirmed.id, "2000-03-05", "requested"),
        eventDay(legacy.id, "2000-03-06"),
      ])
      .returning("id")
      .execute();
  const pkg = await insertPackageFixture(db, {
    organizer_id: organizer.id,
    name: "Preparation Package",
    slug: "preparation-package",
    max_guests: 50,
    price: 1000,
  });
  const quoteDate = new Date("2000-02-25T12:00:00.000Z");
  const quote = await historicalDraft(first.id, owner.id, 1, quoteDate, {
    ...pkg,
    name: "Preparation Package",
    amount: 100_000,
  });
  await db
    .insertInto("event_days_quotations")
    .values({
      event_day_id: requested.id,
      booking_quotation_id: quote.id,
      day_snapshot: JSON.stringify({
        eventDate: "2000-03-04",
        guestCount: null,
        startsAt: null,
        endsAt: null,
        setup: null,
      }),
      reviewed_at: quoteDate,
    })
    .execute();
  await db
    .insertInto("event_days_quotations")
    .values({
      event_day_id: second.id,
      booking_quotation_id: quote.id,
      day_snapshot: JSON.stringify({
        eventDate: "2000-03-02",
        guestCount: null,
        startsAt: "2000-03-02T02:00:00.000Z",
        endsAt: "2000-03-02T05:00:00.000Z",
        setup: null,
      }),
      reviewed_at: quoteDate,
    })
    .execute();
  await deliverHistoricalQuote(quote.id, quoteDate);
  await db
    .updateTable("event_days")
    .set({ status: "scheduled" })
    .where("id", "=", first.id)
    .execute();
  await db
    .updateTable("booking_quotations")
    .set({
      customer_response: "accepted",
      responded_by: customer.id,
      responded_at: new Date("2000-02-25T12:01:00.000Z"),
    })
    .where("id", "=", quote.id)
    .execute();
  await db
    .insertInto("inquiry_event_briefs")
    .values({
      booking_request_id: booking.id,
      event_day_id: first.id,
      organizer_id: organizer.id,
      quotation_id: quote.dayId,
      confirmed_by: owner.id,
      evidence: "Signed agreement",
      tasks: JSON.stringify([
        { action: "Existing delivery task", dueOn: null },
      ]),
    })
    .execute();

  function preparationRequest(
    action?: unknown,
    options: {
      bookingId?: string;
      cookie?: string;
      organizerId?: string;
      runtime?: typeof app;
    } = {},
  ) {
    const {
      bookingId = booking.id,
      cookie = admin.cookie,
      organizerId = organizer.id,
      runtime = app,
    } = options;

    return runtime.request(
      `/v1/organizer-operations/inquiries/${bookingId}/preparation`,
      {
        method: action === undefined ? "GET" : "POST",
        headers: {
          Cookie: cookie,
          "X-Organizer-Id": organizerId,
          ...(action === undefined
            ? {}
            : { "Content-Type": "application/json" }),
        },
        body: action === undefined ? undefined : JSON.stringify(action),
      },
    );
  }

  async function read(
    action?: PreparationAction,
    options?: Parameters<typeof preparationRequest>[1],
  ) {
    const response = await preparationRequest(action, options);

    assert.equal(response.status, 200, await response.clone().text());
    assert.equal(response.headers.get("Cache-Control"), "private, no-store");

    return eventPreparationSchema.parse(await response.json());
  }

  async function reject(
    status: number,
    action?: unknown,
    options?: Parameters<typeof preparationRequest>[1],
  ) {
    const response = await preparationRequest(action, options);
    assert.equal(response.status, status, await response.clone().text());
  }

  const task = {
    kind: "add_task",
    task: "Choose caterer",
    notes: null,
    dueAt: null,
    isRequired: true,
  } as const;
  const requirement = {
    kind: "add_requirement",
    requirement: "Guest list",
    description: null,
    notes: "Include meal preferences",
    isRequired: true,
    dueAt: "2000-02-25T12:00:00.000Z",
  } as const;

  const revision = (item: { id: string; updatedAt: string }) => ({
    id: item.id,
    expectedUpdatedAt: item.updatedAt,
  });

  const schedulePath = "/organizer-operations/schedule?month=2000-03-01";

  await t.test(
    "overview keeps seven Manila dates across months and skips finished events only in the feature",
    async () => {
      const weekAt = (instant: string) =>
        getOrganizerWeek(db, organizer.id, new Date(instant));

      const beforeMidnight = await weekAt("2000-02-28T15:59:59Z");
      assert.equal(beforeMidnight.today, "2000-02-28");
      assert.deepEqual(
        beforeMidnight.eventDays.map((day) => day.id),
        [first.id, second.id],
      );
      const leapDay = await weekAt("2000-02-28T16:00:00Z");
      assert.equal(leapDay.today, "2000-02-29");
      assert.deepEqual(
        leapDay.eventDays.map((day) => day.id),
        [first.id, second.id, legacyDay.id],
      );
      assert.equal(leapDay.nextDayId, first.id);
      assert.equal(leapDay.month.scheduled, 0);

      const afterFirst = await weekAt("2000-03-01T05:00:00Z");
      assert.equal(afterFirst.eventDays[0]?.id, first.id);
      assert.equal(afterFirst.nextDayId, second.id);
      assert.equal(afterFirst.month.scheduled, 3);
      const quiet = await weekAt("2000-03-06T05:00:00Z");
      assert.equal(quiet.nextDayId, null);
      assert.equal(quiet.checklist, null);
    },
  );

  await t.test(
    "requires a scheduled day and denies other workspaces, drafts and inquiry-only members",
    async () => {
      assert.equal(
        (await read(undefined, { bookingId: legacy.id })).bookingId,
        legacy.id,
      );
      const initial = await read(undefined, {
        cookie: owner.cookie,
        runtime: edge,
      });
      assert.equal(initial.timeZone, "Asia/Manila");
      assert.equal(initial.contactName, "Customer");
      assert.equal(initial.eventType, "Wedding");
      assert.deepEqual(
        initial.days.map(({ id }) => id),
        [first.id, second.id],
      );
      assert.deepEqual(initial.tasks, []);
      assert.deepEqual(initial.requirements, []);
      assert.deepEqual(initial.activities, []);

      for (const [status, options] of [
        [401, { cookie: "" }],
        [403, { cookie: customer.cookie }],
        [
          403,
          {
            cookie: pendingOwner.cookie,
            organizerId: other.id,
            bookingId: foreign.id,
          },
        ],
        [403, { cookie: platform.cookie }],
        [403, { cookie: otherAdmin.cookie }],
        [404, { cookie: otherAdmin.cookie, organizerId: other.id }],
        [404, { bookingId: unconfirmed.id }],
        [404, { bookingId: draft.id }],
      ] as const) {
        await reject(status, undefined, options);
        await reject(status, task, options);
      }

      await reject(400, { action: task });
      await reject(400, { ...task, dueAt: "invalid" });
    },
  );

  await t.test(
    "keeps undated tasks last and saves task changes and automatic receipts independently of the schedule",
    async () => {
      await read(task);
      await read({
        ...task,
        task: "Pick backup decor",
        dueAt: "2000-02-20T05:00:00.000Z",
        isRequired: false,
      });
      const { tasks } = await read({
        ...task,
        task: "Confirm venue",
        dueAt: "2000-02-22T05:00:00.000Z",
      });
      assert.deepEqual(
        tasks.map((item) => item.task),
        ["Pick backup decor", "Confirm venue", "Choose caterer"],
      );
      assert.deepEqual(
        tasks.map((item) => item.isRequired),
        [false, true, true],
      );
      assert.ok(tasks[0].dueAt && Date.parse(tasks[0].dueAt) < Date.now());
      assert.equal(tasks[0].completedAt, null);
      assert.equal(tasks[2].dueAt, null);

      const edit = {
        ...task,
        ...revision(tasks[2]),
        kind: "edit_task",
        task: "Choose caterer and confirm capacity",
      } as const;
      const edits = await Promise.all([
        preparationRequest(edit),
        preparationRequest({ ...edit, notes: "Call again" }),
      ]);
      assert.deepEqual(edits.map(({ status }) => status).sort(), [200, 409]);
      const edited = (await read()).tasks[2];
      assert.equal(edited.task, edit.task);
      assert.ok(edited.updatedAt > tasks[2].updatedAt);
      await reject(409, {
        kind: "set_task_completion",
        ...revision(tasks[2]),
        completed: true,
      });
      await reject(
        404,
        { ...edit, ...revision(edited) },
        { bookingId: legacy.id },
      );

      const completed = (
        await read({
          kind: "set_completion",
          target: "task",
          ...revision(edited),
          completed: true,
        })
      ).tasks[2];
      assert.ok(completed.completedAt);
      assert.deepEqual((await read()).tasks[2], completed);
      const week = await getOrganizerWeek(
        db,
        organizer.id,
        new Date("2000-03-01T03:00:00Z"),
      );
      assert.equal(week.nextDayId, first.id);
      assert.deepEqual(week.checklist, { done: 1, total: 3 });
      await read({
        kind: "set_task_completion",
        ...revision(completed),
        completed: false,
      });
      assert.equal((await read()).tasks[2].completedAt, null);

      await read({ ...requirement, requirement: "Program", dueAt: null });
      const list = await read(requirement, { runtime: edge });
      const [guestList] = list.requirements;
      assert.deepEqual(
        list.requirements.map((item) => item.requirement),
        ["Guest list", "Program"],
      );
      assert.equal(guestList.receivedAt, null);
      assert.ok(guestList.dueAt && Date.parse(guestList.dueAt) < Date.now());
      assert.deepEqual(
        list.days.map((day) => day.id),
        [first.id, second.id],
      );
      const receipt = {
        kind: "mark_received",
        ...revision(guestList),
      } as const;
      await reject(404, receipt, { bookingId: legacy.id });
      await reject(400, { ...receipt, receivedAt: requirement.dueAt });
      await reject(400, { ...receipt, receivedVia: "Messenger" });
      await reject(400, { ...receipt, notes: "Replace notes" });
      const beforeReceipt = Date.now();
      const received = (await read(receipt)).requirements[0];
      assert.ok(received.receivedAt);
      assert.ok(Date.parse(received.receivedAt) >= beforeReceipt);
      assert.ok(Date.parse(received.receivedAt) <= Date.now());
      assert.equal(received.notes, requirement.notes);
      await reject(409, receipt);
      await reject(409, { ...receipt, ...revision(received) });
      assert.deepEqual((await read()).requirements[0], received);

      await read({
        ...requirement,
        ...revision(received),
        kind: "edit_requirement",
        description: "Final guests and meal preferences",
        notes: received.notes,
      });
      const revised = (await read()).requirements[0];
      assert.equal(revised.description, "Final guests and meal preferences");
      assert.equal(revised.receivedAt, received.receivedAt);

      const reopenRequirement = {
        kind: "set_completion",
        target: "requirement",
        ...revision(revised),
        completed: false,
      } as const;
      await reject(404, reopenRequirement, { bookingId: legacy.id });
      const reopened = (await read(reopenRequirement, { runtime: edge }))
        .requirements[0];
      assert.equal(reopened.receivedAt, null);
      assert.equal(reopened.notes, revised.notes);
      assert.equal(reopened.description, revised.description);
      assert.equal(reopened.dueAt, revised.dueAt);
      assert.equal(reopened.isRequired, revised.isRequired);
      assert.ok(reopened.updatedAt > revised.updatedAt);
      await reject(409, { ...reopenRequirement, ...revision(reopened) });
      await reject(409, { ...reopenRequirement, completed: true });
      const receivedAgain = (
        await read({
          ...reopenRequirement,
          ...revision(reopened),
          completed: true,
        })
      ).requirements[0];
      assert.ok(receivedAgain.receivedAt);
      assert.deepEqual((await read()).requirements[0], receivedAgain);
    },
  );

  await t.test(
    "keeps timelines separate and validates edits without mutating the operational schedule",
    async () => {
      const originalSchedule = await call(schedulePath, 200, admin);
      assert.deepEqual(
        originalSchedule.eventDays.map(
          ({ id, canPrepare }: { id: string; canPrepare: boolean }) => [
            id,
            canPrepare,
          ],
        ),
        [
          [first.id, true],
          [second.id, true],
          [legacyDay.id, true],
        ],
      );
      const originalBooking = await db
        .selectFrom("booking_requests")
        .selectAll()
        .where("id", "=", booking.id)
        .executeTakeFirstOrThrow();
      const originalHandoff = await db
        .selectFrom("inquiry_event_briefs")
        .selectAll()
        .where("booking_request_id", "=", booking.id)
        .executeTakeFirstOrThrow();
      const originalQuotation = await db
        .selectFrom("event_days_quotations")
        .selectAll()
        .where("id", "=", quote.dayId)
        .executeTakeFirstOrThrow();
      const sharedLists = await read();

      const activity = {
        kind: "add_activity",
        eventDayId: first.id,
        activity: "Staff arrival",
        description: null,
        scheduledAt: "2000-02-29T16:15:00.000Z",
      } as const;
      await reject(400, {
        ...activity,
        scheduledAt: "2000-03-01T16:00:00.000Z",
      });
      await reject(404, { ...activity, eventDayId: foreignDay.id });
      await reject(409, { ...activity, eventDayId: cancelled.id });
      await reject(409, { ...activity, eventDayId: requested.id });
      await read({
        ...activity,
        eventDayId: second.id,
        activity: "Pack supplies",
        scheduledAt: "2000-03-02T03:00:00.000Z",
      });
      await read({
        ...activity,
        activity: "Decorate venue",
        scheduledAt: "2000-03-01T04:00:00.000Z",
      });
      const prepared = await read(activity);
      assert.deepEqual(
        prepared.days.map((item) => item.id),
        [first.id, second.id],
      );
      assert.deepEqual(
        prepared.activities.map((item) => [
          item.eventDayId,
          item.activity,
          item.status,
        ]),
        [
          [first.id, "Staff arrival", "pending"],
          [first.id, "Decorate venue", "pending"],
          [second.id, "Pack supplies", "pending"],
        ],
      );
      assert.deepEqual(prepared.tasks, sharedLists.tasks);
      assert.deepEqual(prepared.requirements, sharedLists.requirements);

      const [pending] = prepared.activities;
      const edit = {
        ...activity,
        ...revision(pending),
        kind: "edit_activity",
        description: "Use the side entrance",
      } as const;
      await reject(409, { ...edit, eventDayId: second.id });
      await reject(409, { ...edit, eventDayId: foreignDay.id });
      await reject(409, { kind: "reopen_activity", ...revision(pending) });
      await reject(
        404,
        { kind: "complete_activity", ...revision(pending) },
        { bookingId: legacy.id },
      );
      const edited = (await read(edit)).activities[0];
      assert.equal(edited.description, edit.description);
      await reject(409, { kind: "complete_activity", ...revision(pending) });
      const beforeCompletion = Date.now();
      const completed = (
        await read({
          kind: "set_completion",
          target: "activity",
          completed: true,
          ...revision(edited),
        })
      ).activities[0];
      assert.equal(completed.status, "completed");
      assert.ok(
        completed.finishedAt &&
          Date.parse(completed.finishedAt) >= beforeCompletion,
      );
      assert.ok(Date.parse(completed.finishedAt) <= Date.now());
      await reject(409, { kind: "complete_activity", ...revision(completed) });

      const earlyFinish = "2000-02-29T16:00:00.000Z";
      await reject(400, {
        kind: "edit_finish_time",
        ...revision(completed),
        finishedAt: earlyFinish,
      });
      await reject(400, {
        ...edit,
        ...revision(completed),
        finishedAt: earlyFinish,
      });
      assert.equal(completed.scheduledAt, activity.scheduledAt);
      assert.deepEqual((await read()).activities[0], completed);
      const reopened = (
        await read({
          kind: "set_completion",
          target: "activity",
          completed: false,
          ...revision(completed),
        })
      ).activities[0];
      assert.equal(reopened.status, "pending");
      assert.equal(reopened.finishedAt, null);
      assert.deepEqual((await read()).activities[0], reopened);

      for (const [status, finishedAt] of [
        ["completed", null],
        ["pending", earlyFinish],
      ])
        await assert.rejects(
          pool.query(
            "UPDATE event_timeline_items SET status = $1, finished_at = $2 WHERE id = $3",
            [status, finishedAt, reopened.id],
          ),
          { code: "23514" },
        );

      await assert.rejects(
        pool.query(
          "UPDATE event_timeline_items SET status = 'past_due' WHERE id = $1",
          [reopened.id],
        ),
        { code: "22P02" },
      );
      assert.deepEqual(await call(schedulePath, 200, admin), originalSchedule);
      assert.deepEqual(
        await db
          .selectFrom("booking_requests")
          .selectAll()
          .where("id", "=", booking.id)
          .executeTakeFirstOrThrow(),
        originalBooking,
      );
      assert.deepEqual(
        await db
          .selectFrom("inquiry_event_briefs")
          .selectAll()
          .where("booking_request_id", "=", booking.id)
          .executeTakeFirstOrThrow(),
        originalHandoff,
      );
      assert.deepEqual(
        await db
          .selectFrom("event_days_quotations")
          .selectAll()
          .where("id", "=", quote.dayId)
          .executeTakeFirstOrThrow(),
        originalQuotation,
      );

      await db
        .updateTable("event_days")
        .set({ status: "cancelled" })
        .where("id", "=", first.id)
        .execute();
      await reject(409, { kind: "complete_activity", ...revision(reopened) });
      assert.deepEqual(
        (await read()).activities.map((item) => item.eventDayId),
        [second.id],
      );
    },
  );

  await t.test(
    "shares only explicitly visible preparation and preserves state",
    async () => {
      const initial = await read();
      assert.ok(initial.tasks.every((item) => !item.isCustomerVisible));
      assert.ok(initial.requirements.every((item) => !item.isCustomerVisible));
      assert.ok(initial.activities.every((item) => !item.isCustomerVisible));
      const taskBefore = initial.tasks[0];
      const taskShared = (
        await read({
          kind: "set_visibility",
          target: "task",
          ...revision(taskBefore),
          isCustomerVisible: true,
        })
      ).tasks[0];
      assert.equal(taskShared.isCustomerVisible, true);
      assert.equal(taskShared.completedAt, taskBefore.completedAt);
      await reject(409, {
        kind: "set_visibility",
        target: "task",
        ...revision(taskBefore),
        isCustomerVisible: false,
      });
      const reqBefore = initial.requirements[0];
      const reqShared = (
        await read({
          kind: "set_visibility",
          target: "requirement",
          ...revision(reqBefore),
          isCustomerVisible: true,
        })
      ).requirements[0];
      assert.equal(reqShared.receivedAt, reqBefore.receivedAt);
      const activityBefore = initial.activities[0];
      const activityShared = (
        await read({
          kind: "set_visibility",
          target: "activity",
          ...revision(activityBefore),
          isCustomerVisible: true,
        })
      ).activities[0];
      assert.equal(activityShared.finishedAt, activityBefore.finishedAt);
      const conversation = await db
        .insertInto("conversations")
        .values({
          organizer_id: organizer.id,
          customer_id: customer.id,
          booking_request_id: booking.id,
        })
        .returning("id")
        .executeTakeFirstOrThrow();
      const path = `/v1/messages/conversations/${conversation.id}/preparation`;
      const response = await app.request(path, {
        headers: { Cookie: customer.cookie },
      });
      assert.equal(response.status, 200);
      assert.equal(response.headers.get("Cache-Control"), "private, no-store");
      const data = await response.json();
      assert.deepEqual(data, {
        timeZone: "Asia/Manila",
        tasks: [
          {
            task: taskShared.task,
            isRequired: taskShared.isRequired,
            dueAt: taskShared.dueAt,
            completed: taskShared.completedAt !== null,
          },
        ],
        requirements: [
          {
            requirement: reqShared.requirement,
            description: reqShared.description,
            isRequired: reqShared.isRequired,
            dueAt: reqShared.dueAt,
            received: reqShared.receivedAt !== null,
          },
        ],
        activities: [
          {
            eventDayId: activityShared.eventDayId,
            eventDay: "2000-03-02",
            scheduledAt: activityShared.scheduledAt,
            activity: activityShared.activity,
            description: activityShared.description,
          },
        ],
      });
      assert.equal(
        (await app.request(path, { headers: { Cookie: otherAdmin.cookie } }))
          .status,
        404,
      );
      await read({
        kind: "set_visibility",
        target: "task",
        ...revision(taskShared),
        isCustomerVisible: false,
      });
      const hidden = await app.request(path, {
        headers: { Cookie: customer.cookie },
      });
      assert.deepEqual((await hidden.json()).tasks, []);

      const created = (
        await read({
          ...requirement,
          requirement: "Shared on creation",
          isCustomerVisible: true,
        })
      ).requirements.find((item) => item.requirement === "Shared on creation");

      assert.ok(created?.isCustomerVisible);

      const edited = (
        await read({
          kind: "edit_requirement",
          ...revision(created),
          requirement: created.requirement,
          description: "Edited description",
          notes: created.notes,
          dueAt: created.dueAt,
          isRequired: created.isRequired,
        })
      ).requirements.find((item) => item.id === created.id);

      assert.ok(edited?.isCustomerVisible);
      assert.equal(edited.description, "Edited description");
    },
  );

  await t.test(
    "shares exactly one day and revokes staff links without changing progress",
    async () => {
      const [day, sibling, unrelated] = await db
        .insertInto("event_days")
        .values(
          [
            {
              booking_request_id: booking.id,
              starts_at: "2000-03-07T00:00:00Z",
              ends_at: "2000-03-07T03:00:00Z",
            },
            {
              booking_request_id: booking.id,
              starts_at: "2000-03-07T04:00:00Z",
              ends_at: "2000-03-07T06:00:00Z",
            },
            {
              booking_request_id: foreign.id,
              starts_at: "2000-03-07T00:00:00Z",
              ends_at: "2000-03-07T03:00:00Z",
            },
          ].map((fields) => ({
            ...fields,
            event_date: "2000-03-07",
            status: "scheduled",
          })),
        )
        .returning("id")
        .execute();

      const [activity, unrelatedActivity] = await db
        .insertInto("event_timeline_items")
        .values([
          {
            event_day_id: day.id,
            activity: "Sound check",
            description: "Private activity notes",
            is_customer_visible: true,
            scheduled_at: "2000-03-07T00:30:00Z",
          },
          {
            event_day_id: unrelated.id,
            activity: "Other booking activity",
            scheduled_at: "2000-03-07T00:30:00Z",
          },
        ])
        .returningAll()
        .execute();

      async function manage(
        action: string,
        {
          actor = admin,
          eventDayId = day.id,
          scope = organizer.id,
          runtime = app,
        } = {},
      ) {
        return runtime.request(
          `/v1/organizer-operations/inquiries/${booking.id}/preparation/days/${eventDayId}/staff-link`,
          {
            method: "POST",
            headers: {
              Cookie: actor.cookie,
              "X-Organizer-Id": scope,
              "Content-Type": "application/json",
            },
            body: JSON.stringify({ action }),
          },
        );
      }

      async function publicRequest(
        token?: string,
        action?: unknown,
        runtime = app,
      ) {
        return runtime.request("/v1/staff-timeline", {
          method: action === undefined ? "GET" : "POST",
          headers: {
            ...(token ? { Authorization: `Bearer ${token}` } : {}),
            ...(action === undefined
              ? {}
              : { "Content-Type": "application/json" }),
          },
          body: action === undefined ? undefined : JSON.stringify(action),
        });
      }

      async function link(response: Response) {
        assert.equal(response.status, 200);
        assert.equal(
          response.headers.get("Cache-Control"),
          "private, no-store",
        );
        const { url } = await response.json();
        const parsed = new URL(url);
        assert.equal(parsed.pathname, "/staff-timeline");
        assert.equal(parsed.search, "");

        const token = parsed.hash.slice(1);
        assert.ok(/^[A-Za-z0-9_-]{43}$/.test(token));
        assert.equal(Buffer.from(token, "base64url").byteLength, 32);

        return token;
      }

      assert.equal((await manage("create", { actor: customer })).status, 403);
      assert.equal((await manage("create", { actor: otherAdmin })).status, 403);
      assert.equal(
        (await manage("create", { actor: otherAdmin, scope: other.id })).status,
        404,
      );
      assert.equal(
        (await manage("create", { actor: { ...admin, cookie: "" } })).status,
        401,
      );
      assert.equal(
        (await manage("create", { eventDayId: unrelated.id })).status,
        404,
      );
      assert.equal((await publicRequest()).status, 404);
      assert.equal((await manage("copy")).status, 409);
      assert.equal(
        (await read()).days.find((item) => item.id === day.id)?.hasStaffLink,
        false,
      );

      for (const credential of [day.id, randomBytes(32).toString("base64url")])
        assert.equal((await publicRequest(credential)).status, 404);

      const [token, duplicate] = await Promise.all([
        manage("create", { actor: owner }).then(link),
        manage("create", { runtime: edge }).then(link),
      ]);
      assert.ok(token === duplicate);
      assert.ok(token === (await manage("copy").then(link)));
      assert.ok(token === (await manage("copy", { runtime: edge }).then(link)));
      assert.equal(
        (await app.request(`/v1/staff-timeline?token=${token}`)).status,
        404,
      );
      assert.equal(
        (await read()).days.find((item) => item.id === day.id)?.hasStaffLink,
        true,
      );
      assert.equal(
        (await read()).days.find((item) => item.id === sibling.id)
          ?.hasStaffLink,
        false,
      );

      const response = await publicRequest(token, undefined, edge);
      assert.equal(response.status, 200);
      assert.equal(response.headers.get("Cache-Control"), "no-store");
      const payload = await response.json();
      assert.deepEqual(Object.keys(payload).sort(), [
        "activities",
        "day",
        "endsAt",
        "eventType",
        "startsAt",
        "timeZone",
      ]);
      const shared = staffTimelineSchema.parse(payload);
      assert.equal(shared.day, "2000-03-07");
      assert.equal(shared.eventType, "Wedding");
      assert.deepEqual(
        shared.activities.map(({ id }) => id),
        [activity.id],
      );
      assert.deepEqual(Object.keys(payload.activities[0]).sort(), [
        "activity",
        "finishedAt",
        "id",
        "scheduledAt",
        "status",
        "updatedAt",
      ]);

      const emptyToken = await manage("create", {
        eventDayId: sibling.id,
      }).then(link);
      const empty = staffTimelineSchema.parse(
        await (await publicRequest(emptyToken)).json(),
      );
      assert.deepEqual(empty.activities, []);
      const change = { ...revision(shared.activities[0]), completed: true };
      assert.equal((await publicRequest(undefined, change)).status, 404);
      assert.equal((await publicRequest(emptyToken, change)).status, 404);
      assert.equal(
        (await publicRequest(token, { ...change, id: unrelatedActivity.id }))
          .status,
        404,
      );

      for (const fields of [
        { finishedAt: shared.startsAt },
        { scheduledAt: shared.startsAt },
        { activity: "Edited" },
        { kind: "set_completion", target: "task" },
        { position: 0 },
      ])
        assert.equal(
          (await publicRequest(token, { ...change, ...fields })).status,
          400,
        );

      const writes = await Promise.all([
        publicRequest(token, change),
        publicRequest(token, change, edge),
      ]);
      assert.deepEqual(writes.map(({ status }) => status).sort(), [200, 409]);

      const saved = await writes.find((result) => result.ok)!.json();

      assert.ok(saved.finishedAt);
      assert.equal(saved.scheduledAt, shared.activities[0].scheduledAt);
      assert.equal(
        (await read()).activities.find((item) => item.id === activity.id)
          ?.finishedAt,
        saved.finishedAt,
      );

      async function waitForBookingWriters(expected: number) {
        const deadline = Date.now() + 5_000;

        do {
          const {
            rows: [row],
          } = await pool.query(
            `select count(*)::int as waiting
             from pg_stat_activity
             where datname = current_database()
               and wait_event_type = 'Lock'
               and query like '%for update of "b"%'`,
          );

          if (row.waiting === expected) return;

          await new Promise((resolve) => setTimeout(resolve, 20));
        } while (Date.now() < deadline);

        assert.fail(
          `Expected ${expected} requests waiting on the booking lock`,
        );
      }

      const blocker = await pool.connect();
      let rotation: Promise<Response> | undefined;
      let inFlight: Promise<Response> | undefined;

      try {
        await blocker.query("begin");
        await blocker.query(
          "select id from booking_requests where id = $1 for update",
          [booking.id],
        );
        rotation = manage("replace", { actor: owner });
        await waitForBookingWriters(1);
        inFlight = publicRequest(token, {
          ...revision(saved),
          completed: false,
        });
        await waitForBookingWriters(2);
      } finally {
        await blocker.query("rollback");
        blocker.release();
      }

      const replacement = await rotation!.then(link);

      assert.equal((await inFlight!).status, 404);
      assert.ok(replacement !== token);
      const unavailable = await publicRequest(token);
      assert.equal(unavailable.status, 404);
      assert.deepEqual(await unavailable.json(), {
        error: "Staff link unavailable",
      });
      assert.equal(
        (await publicRequest(token, { ...revision(saved), completed: false }))
          .status,
        404,
      );
      assert.equal(
        (await (await publicRequest(replacement)).json()).activities[0]
          .finishedAt,
        saved.finishedAt,
      );

      const reopened = await publicRequest(replacement, {
        ...revision(saved),
        completed: false,
      });
      assert.equal(reopened.status, 200);
      assert.equal((await reopened.json()).finishedAt, null);
      assert.equal((await publicRequest(replacement, change)).status, 409);
      assert.equal((await manage("delete")).status, 200);
      assert.equal((await publicRequest(replacement)).status, 404);
      assert.equal((await publicRequest(replacement, change)).status, 404);
      assert.equal((await manage("copy")).status, 409);
      const fresh = await manage("create").then(link);
      assert.ok(fresh !== token && fresh !== replacement);

      for (const old of [token, replacement, `${fresh.slice(0, -1)}!`])
        assert.equal((await publicRequest(old)).status, 404);

      await db
        .updateTable("event_days")
        .set({ status: "cancelled" })
        .where("id", "=", day.id)
        .execute();
      assert.equal((await publicRequest(fresh)).status, 404);
      assert.equal((await manage("create")).status, 404);
      assert.equal((await publicRequest(emptyToken)).status, 200);

      await db
        .updateTable("booking_requests")
        .set({ status: "cancelled" })
        .where("id", "=", booking.id)
        .execute();
      assert.equal((await publicRequest(emptyToken)).status, 404);
      assert.equal(
        (await manage("copy", { eventDayId: sibling.id })).status,
        404,
      );
    },
  );

  const openapi = await app.request("/openapi.json");
  assert.equal(openapi.status, 200, await openapi.clone().text());
  const { paths } = await openapi.json();
  const path = paths["/v1/organizer-operations/inquiries/{id}/preparation"];
  assert.ok(path.get.responses["200"]);
  assert.ok(path.post.responses["200"]);
  assert.ok(path.post.requestBody.content["application/json"].schema.oneOf);
  assert.ok(paths["/v1/staff-timeline"].get.responses["200"]);
  assert.equal(
    paths["/v1/staff-timeline"].post.requestBody.content["application/json"]
      .schema.additionalProperties,
    false,
  );
});
