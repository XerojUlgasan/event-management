import assert from "node:assert/strict";
import { subscriptionHarness } from "../../test-support/subscription-access.mjs";
import { randomUUID } from "node:crypto";
import { after, afterEach, before, test } from "node:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { Window } from "happy-dom";
import { createServer } from "vite";
import {
  eventPreparationSchema,
  preparationActionSchema,
} from "@event-management/contracts/event-preparation";

const rootDir = fileURLToPath(new URL("../../", import.meta.url));

const organizerId = "3e7746a7-79bd-4475-a160-db1a002c088a";
const bookingId = "ce6122b5-faa6-4dce-9c9a-0c0f0911199d";
const day1 = "11111111-1111-4111-8111-111111111111";
const day2 = "22222222-2222-4222-8222-222222222222";
const taskId = "33333333-3333-4333-8333-333333333333";
const requirementId = "44444444-4444-4444-8444-444444444444";
const activityId = "55555555-5555-4555-8555-555555555555";
const revision = "2026-12-01T00:00:00.000Z";
const workspaceHref = "/app/organizers/example";

const path = `${workspaceHref}/preparation/${bookingId}`;

const baseUrl = `http://localhost${path}?keep=yes#details`;

function fixture() {
  return {
    bookingId,
    eventType: "Wedding",
    contactName: "Morgan",
    timeZone: "Asia/Manila",
    days: [
      {
        id: day1,
        day: "2026-12-20",
        startsAt: "2026-12-20T01:00:00.000Z",
        endsAt: "2026-12-20T09:00:00.000Z",
        hasStaffLink: false,
      },
      {
        id: day2,
        day: "2026-12-21",
        startsAt: "2026-12-21T01:00:00.000Z",
        endsAt: "2026-12-21T09:00:00.000Z",
        hasStaffLink: false,
      },
    ],
    tasks: [
      {
        id: taskId,
        updatedAt: revision,
        task: "Confirm venue",
        notes: "Call owner",
        dueAt: "2020-12-10T02:00:00.000Z",
        isRequired: true,
        isCustomerVisible: false,
        completedAt: null,
      },
      {
        id: "66666666-6666-4666-8666-666666666666",
        updatedAt: revision,
        task: "Optional decorations",
        notes: null,
        dueAt: "2020-12-09T02:00:00.000Z",
        isRequired: false,
        isCustomerVisible: false,
        completedAt: null,
      },
      {
        id: "77777777-7777-4777-8777-777777777777",
        updatedAt: revision,
        task: "Undated task",
        notes: null,
        dueAt: null,
        isRequired: true,
        isCustomerVisible: false,
        completedAt: "2026-12-01T00:00:00.000Z",
      },
    ],
    requirements: [
      {
        id: requirementId,
        updatedAt: revision,
        requirement: "Guest list",
        description: "Final names",
        notes: "Keep private",
        dueAt: "2020-12-10T02:00:00.000Z",
        isRequired: true,
        isCustomerVisible: false,
        receivedAt: null,
      },
    ],
    activities: [
      {
        id: activityId,
        updatedAt: revision,
        eventDayId: day1,
        activity: "Staff arrival",
        description: "Brief crew",
        isCustomerVisible: false,
        scheduledAt: "2026-12-20T01:00:00.000Z",
        status: "pending",
        finishedAt: null,
      },
      {
        id: "88888888-8888-4888-8888-888888888888",
        updatedAt: revision,
        eventDayId: day2,
        activity: "Second day setup",
        description: null,
        isCustomerVisible: false,
        scheduledAt: "2026-12-21T02:00:00.000Z",
        status: "pending",
        finishedAt: null,
      },
    ],
  };
}

let browser,
  server,
  cache,
  act,
  createElement,
  createRoot,
  Page,
  StaffPage,
  NotificationProvider,
  root,
  originalFetch;

before(async () => {
  browser = new Window({ url: baseUrl });

  for (const name of [
    "window",
    "document",
    "navigator",
    "HTMLElement",
    "HTMLInputElement",
    "HTMLTextAreaElement",
    "HTMLDialogElement",
    "HTMLFormElement",
    "Element",
    "Node",
    "Event",
    "FormData",
    "MutationObserver",
  ]) {
    Object.defineProperty(globalThis, name, {
      value: browser[name],
      configurable: true,
      writable: true,
    });
  }

  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  ({ act, createElement } = await import("react"));
  ({ createRoot } = await import("react-dom/client"));
  cache = await mkdtemp(join(tmpdir(), "event-preparation-"));
  server = await createServer({
    root: rootDir,
    cacheDir: cache,
    configFile: false,
    appType: "custom",
    server: { middlewareMode: true },
    esbuild: { jsx: "automatic" },
    resolve: { external: ["@babel/runtime"] },
    ssr: {
      noExternal: [
        "@uiw/react-markdown-preview",
        "@uiw/react-md-editor",
        "@event-management/ui",
      ],
    },
    logLevel: "silent",
  });
  ({ EventPreparationPage: Page } = await server.ssrLoadModule(
    "/src/components/workspaces/organizer/preparation/EventPreparationPage.tsx",
  ));
  ({ StaffTimelinePage: StaffPage } = await server.ssrLoadModule(
    "/src/components/public/site/StaffTimelinePage.tsx",
  ));
  const uiPath = fileURLToPath(
    new URL("../../../../packages/ui/src/index.ts", import.meta.url),
  );
  ({ NotificationProvider } = await server.ssrLoadModule(`/@fs${uiPath}`));
  originalFetch = globalThis.fetch;
});
afterEach(async () => {
  if (root) await act(async () => root.unmount());

  root = undefined;
  document.body.replaceChildren();
  globalThis.fetch = originalFetch;
  window.history.replaceState(null, "", baseUrl);
});
after(async () => {
  await server?.close();
  browser?.close();

  if (cache) await rm(cache, { recursive: true, force: true });
});

function backend(state = fixture()) {
  const requests = [];
  let failGet = false,
    failWrite = false,
    staleWrite = false,
    writeGate;
  globalThis.fetch = async (url, options) => {
    assert.equal(
      new URL(url).pathname,
      `/v1/organizer-operations/inquiries/${bookingId}/preparation`,
    );
    assert.equal(options.headers["X-Organizer-Id"], organizerId);
    assert.equal(options.credentials, "include");
    const action = options.body
      ? preparationActionSchema.parse(JSON.parse(options.body))
      : null;
    requests.push({ method: options.method, action });

    if (options.method === "GET") {
      if (failGet) {
        failGet = false;

        return Response.json({ error: "Load failed" }, { status: 503 });
      }
    } else {
      assert.equal(options.method, "POST");

      if (writeGate) await writeGate;

      if (failWrite) {
        failWrite = false;

        return Response.json({ error: "Save failed" }, { status: 503 });
      }

      if (staleWrite) {
        staleWrite = false;

        return Response.json({ error: "Stale item" }, { status: 409 });
      }

      const item = [
        ...state.tasks,
        ...state.requirements,
        ...state.activities,
      ].find((entry) => entry.id === action.id);

      if (action.kind === "set_visibility")
        item.isCustomerVisible = action.isCustomerVisible;

      if (action.kind === "set_completion" && action.target === "task")
        item.completedAt = action.completed ? "2026-12-12T04:00:00.000Z" : null;

      if (action.kind === "set_completion" && action.target === "requirement")
        item.receivedAt = action.completed ? "2026-12-09T07:30:00.000Z" : null;

      if (action.kind === "set_completion" && action.target === "activity")
        Object.assign(item, {
          status: action.completed ? "completed" : "pending",
          finishedAt: action.completed ? "2026-12-12T04:00:00.000Z" : null,
        });

      const { kind, id, expectedUpdatedAt, ...fields } = action;

      if (
        kind === "edit_task" ||
        kind === "edit_requirement" ||
        kind === "edit_activity"
      )
        Object.assign(item, fields);

      if (kind === "add_task")
        state.tasks.push({
          id: randomUUID(),
          updatedAt: revision,
          completedAt: null,
          ...fields,
        });

      if (kind === "add_requirement")
        state.requirements.push({
          id: randomUUID(),
          updatedAt: revision,
          receivedAt: null,
          ...fields,
        });

      if (kind === "add_activity")
        state.activities.push({
          id: randomUUID(),
          updatedAt: revision,
          status: "pending",
          finishedAt: null,
          ...fields,
        });

      if (id) assert.equal(expectedUpdatedAt, item.updatedAt);
    }

    return Response.json(eventPreparationSchema.parse(state));
  };

  return {
    requests,
    state,
    failNextLoad() {
      failGet = true;
    },
    failNextWrite() {
      failWrite = true;
    },
    staleNextWrite() {
      staleWrite = true;
    },
    holdWrites() {
      let release;
      writeGate = new Promise((resolve) => {
        release = resolve;
      });

      return () => {
        writeGate = undefined;
        release();
      };
    },
  };
}

async function render(props = {}) {
  root ??= createRoot(document.body);
  await act(async () =>
    root.render(
      createElement(
        NotificationProvider,
        null,
        createElement(Page, {
          organizerId,
          bookingId,
          workspaceHref,
          ...props,
        }),
      ),
    ),
  );
}

function button(label, scope = document) {
  const match = [
    ...scope.querySelectorAll("button, input[type=checkbox]"),
  ].find(
    (node) =>
      (node.getAttribute("aria-label") ?? node.textContent.trim()) === label,
  );

  assert.ok(match, `Missing button: ${label}`);

  return match;
}

async function click(label, scope) {
  await act(async () => button(label, scope).click());
}

function field(label) {
  const labels = [...document.querySelectorAll("label")];

  const node = labels.find(
    (item) =>
      (item.querySelector("span")?.textContent ?? item.textContent).trim() ===
      label,
  );

  assert.ok(node, `Missing field: ${label}`);
  const input = node.control ?? node.querySelector("input, textarea, select");
  assert.ok(input, `Missing control: ${label}`);

  return input;
}

async function fill(label, value) {
  const input = field(label);
  await act(async () => {
    if (input.type === "checkbox") input.click();
    else {
      const prototype =
        input instanceof HTMLTextAreaElement
          ? HTMLTextAreaElement.prototype
          : HTMLInputElement.prototype;
      Object.getOwnPropertyDescriptor(prototype, "value").set.call(
        input,
        value,
      );
      input.dispatchEvent(new Event("input", { bubbles: true }));
      input.dispatchEvent(new Event("change", { bubbles: true }));
    }
  });
}

function lastAction(api) {
  return api.requests.at(-1).action;
}

function row(title) {
  return button(title).closest("li");
}

test("visibility switches save immediately for each item and preserve completion", async () => {
  const api = backend();
  await render();
  const taskSwitch = button("Show Confirm venue to customer");
  taskSwitch.focus();
  assert.equal(taskSwitch.getAttribute("role"), "switch");
  assert.equal(taskSwitch.getAttribute("aria-checked"), "false");
  await click("Show Confirm venue to customer");
  assert.ok(document.activeElement === taskSwitch);
  assert.deepEqual(lastAction(api), {
    kind: "set_visibility",
    target: "task",
    id: taskId,
    expectedUpdatedAt: revision,
    isCustomerVisible: true,
  });
  assert.equal(taskSwitch.getAttribute("aria-checked"), "true");
  assert.equal(api.state.tasks[0].completedAt, null);
  await click("Complete Confirm venue");
  assert.equal(
    button("Show Confirm venue to customer").getAttribute("aria-checked"),
    "true",
  );
  await click("Show Confirm venue to customer");
  assert.equal(api.state.tasks[0].isCustomerVisible, false);
  assert.ok(api.state.tasks[0].completedAt);

  await click("Customer Requirements");
  assert.match(row("Guest list").textContent, /Final names/);
  assert.doesNotMatch(row("Guest list").textContent, /Keep private/);
  await click("Show Guest list to customer");
  assert.equal(lastAction(api).target, "requirement");
  assert.equal(lastAction(api).isCustomerVisible, true);
  await click("Event Timeline");
  assert.match(row("Staff arrival").textContent, /Brief crew/);
  await click("Show Staff arrival to customer");
  assert.equal(lastAction(api).target, "activity");
  assert.equal(lastAction(api).isCustomerVisible, true);
  await act(async () => root.unmount());
  root = undefined;
  await render();
  await click("Customer Requirements");
  assert.equal(
    button("Show Guest list to customer").getAttribute("aria-checked"),
    "true",
  );
});

test("visibility save failures retain saved state and stale conflicts reload", async () => {
  const api = backend();
  await render();
  api.failNextWrite();
  await click("Show Confirm venue to customer");
  assert.match(document.body.textContent, /Save failed/);
  assert.equal(
    button("Show Confirm venue to customer").getAttribute("aria-checked"),
    "false",
  );
  api.staleNextWrite();
  await click("Show Confirm venue to customer");
  assert.match(document.body.textContent, /Stale item/);
  assert.equal(
    button("Show Confirm venue to customer").getAttribute("aria-checked"),
    "false",
  );
  await click("Reload preparation");
  assert.equal(
    button("Show Confirm venue to customer").getAttribute("aria-checked"),
    "false",
  );
  await click("Show Confirm venue to customer");
  assert.equal(
    button("Show Confirm venue to customer").getAttribute("aria-checked"),
    "true",
  );
});

test("visibility ignores repeated clicks while a save is pending", async () => {
  const api = backend();
  await render();
  const release = api.holdWrites();
  await click("Show Confirm venue to customer");
  const toggle = button("Show Confirm venue to customer");
  assert.equal(toggle.getAttribute("aria-disabled"), "true");
  await click("Show Confirm venue to customer");
  assert.equal(
    api.requests.filter(({ method }) => method === "POST").length,
    1,
  );
  await act(async () => release());
  assert.equal(toggle.getAttribute("aria-checked"), "true");
});

test("add and edit dialogs save explicit visibility for all item types", async () => {
  const api = backend();
  await render();
  await click("Add task");
  assert.equal(field("Show to customer").checked, false);
  await fill("Task", "Share task");
  await fill("Show to customer");
  await click("Save task");
  assert.equal(lastAction(api).isCustomerVisible, true);
  await click("Share task");
  assert.equal(field("Show to customer").checked, true);
  await click("Save task");
  assert.equal(lastAction(api).isCustomerVisible, true);

  await click("Customer Requirements");
  await click("Add requirement");
  assert.equal(field("Show to customer").checked, false);
  await fill("Requirement", "Share requirement");
  await fill("Show to customer");
  await click("Save requirement");
  assert.equal(lastAction(api).isCustomerVisible, true);
  await click("Share requirement");
  assert.equal(field("Show to customer").checked, true);
  await click("Save requirement");
  assert.equal(lastAction(api).isCustomerVisible, true);

  await click("Event Timeline");
  await click("Add activity");
  assert.equal(field("Show to customer").checked, false);
  await fill("Activity", "Share activity");
  await fill("Show to customer");
  await click("Save activity");
  assert.equal(lastAction(api).isCustomerVisible, true);
  await click("Share activity");
  assert.equal(field("Show to customer").checked, true);
  await click("Save activity");
  assert.equal(lastAction(api).isCustomerVisible, true);
});

test("the authorized page snapshot is immediately editable without a second read", async () => {
  const api = backend();
  await render({
    initialPreparation: {
      data: fixture(),
      tab: "checklist",
      loadedAt: Date.now(),
    },
  });
  assert.equal(api.requests.length, 0);
  await click("Complete Confirm venue");
  assert.deepEqual(
    api.requests.map(({ method }) => method),
    ["POST"],
  );
  assert.match(row("Confirm venue").textContent, /Completed/);
});

// URL state belongs to the page, while tasks and requirements belong to the booking.
test("tabs and days survive reload while booking lists stay shared", async () => {
  const api = backend();
  await render();
  assert.match(document.body.textContent, /Wedding/);
  assert.match(document.body.textContent, /Morgan/);
  assert.equal(
    document.querySelector(".page-head a").getAttribute("href"),
    `${workspaceHref}/messages?inquiry=${bookingId}&panel=booking`,
  );
  assert.equal(document.querySelectorAll("h1").length, 1);
  assert.match(document.body.textContent, /1 of 3 completed/);
  assert.match(document.body.textContent, /1 required outstanding/);
  assert.match(row("Optional decorations").textContent, /Overdue/);
  assert.match(row("Confirm venue").textContent, /Overdue/);
  assert.doesNotMatch(row("Undated task").textContent, /Overdue/);
  const text = document.body.textContent;
  assert.ok(
    text.indexOf("Optional decorations") < text.indexOf("Confirm venue"),
  );
  assert.ok(text.indexOf("Confirm venue") < text.indexOf("Undated task"));
  await click("Customer Requirements");
  assert.match(document.body.textContent, /Guest list/);
  assert.match(row("Guest list").textContent, /Overdue/);
  await click("Event Timeline");
  assert.match(document.body.textContent, /Staff arrival/);
  assert.doesNotMatch(document.body.textContent, /Second day setup/);

  const dayButton = [...document.querySelectorAll("button")].find(
    (node) =>
      /21/.test(node.textContent) && node.textContent !== "Event Timeline",
  );

  assert.ok(dayButton, "second day selector");
  await act(async () => dayButton.click());
  assert.match(document.body.textContent, /Second day setup/);
  assert.doesNotMatch(document.body.textContent, /Staff arrival/);
  assert.equal(new URL(window.location.href).searchParams.get("day"), day2);
  assert.equal(
    new URL(window.location.href).searchParams.get("tab"),
    "timeline",
  );
  assert.equal(new URL(window.location.href).searchParams.get("keep"), "yes");
  assert.equal(window.location.hash, "#details");
  await act(async () => root.unmount());
  root = undefined;
  await render();
  assert.match(document.body.textContent, /Second day setup/);
  await click("Checklist");
  assert.match(document.body.textContent, /Confirm venue/);
  await click("Customer Requirements");
  assert.match(document.body.textContent, /Guest list/);
  assert.equal(
    api.requests.filter((request) => request.method === "GET").length,
    2,
  );
});

test("an inactive day link requires a scheduled day choice and keeps booking-level lists", async () => {
  const state = fixture();
  state.days = state.days.filter(({ id }) => id !== day2);
  backend(state);
  window.history.replaceState(
    null,
    "",
    `${path}?tab=timeline&day=${day2}&keep=yes#details`,
  );
  await render();
  assert.match(
    document.body.textContent,
    /The linked day is no longer scheduled/,
  );
  assert.doesNotMatch(
    document.body.textContent,
    /Staff arrival|Second day setup|Add activity|Create & copy staff link/,
  );
  assert.equal(new URL(window.location.href).searchParams.get("day"), day2);
  const choice = document.querySelector(".preparation-day-picker button");
  await act(async () => choice.click());
  assert.match(document.body.textContent, /Staff arrival/);
  button("Create & copy staff link");
  assert.equal(new URL(window.location.href).searchParams.get("day"), day1);
  assert.equal(new URL(window.location.href).searchParams.get("keep"), "yes");
  assert.equal(window.location.hash, "#details");
  await act(async () => root.unmount());
  root = undefined;
  document.body.replaceChildren();
  state.days = [];
  backend(state);
  window.history.replaceState(null, "", `${path}?tab=timeline&day=${day2}`);
  await render({ initialDayId: day2 });
  assert.match(
    document.body.textContent,
    /No scheduled event days are available for this timeline\./,
  );
  assert.doesNotMatch(
    document.body.textContent,
    /Staff arrival|Second day setup/,
  );
  assert.equal(new URL(window.location.href).searchParams.get("day"), day2);
  await click("Checklist");
  assert.match(document.body.textContent, /Confirm venue/);
  await click("Customer Requirements");
  assert.match(document.body.textContent, /Guest list/);
});

test("checkbox writes immediately, updates counts and can reopen after reload", async () => {
  const api = backend();
  await render();
  await click("Complete Confirm venue");
  assert.deepEqual(lastAction(api), {
    kind: "set_completion",
    target: "task",
    id: taskId,
    expectedUpdatedAt: revision,
    completed: true,
  });
  assert.match(document.body.textContent, /2 of 3 completed/);
  assert.match(document.body.textContent, /0 required outstanding/);
  assert.doesNotMatch(row("Confirm venue").textContent, /Overdue/);
  assert.match(row("Optional decorations").textContent, /Overdue/);
  await act(async () => root.unmount());
  root = undefined;
  await render();
  await click("Reopen Confirm venue");
  assert.equal(lastAction(api).completed, false);
  assert.match(document.body.textContent, /1 of 3 completed/);
});

test("load failure retries and failed form submission retains values", async () => {
  const api = backend();
  api.failNextLoad();
  await render();
  assert.match(document.body.textContent, /Load failed/);
  await click("Retry");
  assert.match(document.body.textContent, /Confirm venue/);
  await click("Add task");
  await fill("Task", "Book florist");
  const note = field("Private note (optional)");
  assert.ok(note.closest("[hidden]"));
  await click("Add private note for this task");
  await fill("Private note (optional)", "Use local flowers");
  await click("Edit private note for this task");
  assert.ok(note.closest("[hidden]"));
  api.failNextWrite();
  await click("Save task");
  assert.match(document.body.textContent, /Save failed/);
  assert.equal(field("Task").value, "Book florist");
  assert.equal(note.value, "Use local flowers");
  const failed = lastAction(api);
  await click("Save task");
  assert.deepEqual(lastAction(api), failed);
  assert.equal(failed.kind, "add_task");
  assert.equal(failed.notes, "Use local flowers");
});

test("requirement checkbox records receipt and reopens after reload", async () => {
  const api = backend();
  await render();
  await click("Customer Requirements");
  assert.doesNotMatch(document.body.textContent, /Received via/);
  const checkbox = button("Mark received Guest list");
  checkbox.focus();
  await click("Mark received Guest list");
  assert.ok(!document.querySelector("dialog"));
  assert.ok(document.activeElement === checkbox);
  assert.equal(checkbox.checked, true);
  assert.equal(
    api.requests.filter(({ method }) => method === "POST").length,
    1,
  );
  assert.deepEqual(lastAction(api), {
    kind: "set_completion",
    target: "requirement",
    id: requirementId,
    expectedUpdatedAt: revision,
    completed: true,
  });
  assert.match(document.body.textContent, /1 of 1 received/);
  assert.match(document.body.textContent, /0 required outstanding/);
  assert.doesNotMatch(row("Guest list").textContent, /Overdue/);
  assert.match(row("Guest list").textContent, /Received at.*3:30 PM/);
  await click("Guest list");
  assert.equal(field("Private note (optional)").value, "Keep private");
  assert.ok(
    document.querySelector('dialog time[datetime="2026-12-09T07:30:00.000Z"]'),
  );
  await act(async () => root.unmount());
  root = undefined;
  await render();
  await click("Reopen Guest list");
  assert.deepEqual(lastAction(api), {
    kind: "set_completion",
    target: "requirement",
    id: requirementId,
    expectedUpdatedAt: revision,
    completed: false,
  });
  assert.equal(button("Mark received Guest list").checked, false);
  assert.match(document.body.textContent, /1 required outstanding/);
  assert.match(row("Guest list").textContent, /Overdue/);
  assert.equal(row("Guest list").querySelectorAll("time").length, 1);
});

test("a failed receipt leaves the requirement outstanding for retry", async () => {
  const api = backend();
  await render();
  await click("Customer Requirements");
  api.failNextWrite();
  await click("Mark received Guest list");
  assert.match(document.body.textContent, /Save failed/);
  assert.match(document.body.textContent, /1 required outstanding/);
  assert.equal(button("Mark received Guest list").checked, false);
  const failed = lastAction(api);
  await click("Mark received Guest list");
  assert.deepEqual(lastAction(api), failed);
  assert.match(document.body.textContent, /1 of 1 received/);
});

test("completed activities show a read-only finish time and can reopen", async () => {
  const api = backend();
  await render();
  await click("Event Timeline");
  const checkbox = button("Complete Staff arrival");
  checkbox.focus();
  await click("Complete Staff arrival");
  assert.ok(document.activeElement === checkbox);
  assert.equal(checkbox.checked, true);
  assert.deepEqual(lastAction(api), {
    kind: "set_completion",
    target: "activity",
    id: activityId,
    expectedUpdatedAt: revision,
    completed: true,
  });
  assert.doesNotMatch(row("Staff arrival").textContent, /Edit finish time/);
  assert.ok(
    row("Staff arrival").querySelector(
      'time[datetime="2026-12-20T01:00:00.000Z"]',
    ),
  );
  assert.ok(
    row("Staff arrival").querySelector(
      'time[datetime="2026-12-12T04:00:00.000Z"]',
    ),
  );
  await act(async () => root.unmount());
  root = undefined;
  await render();
  await click("Reopen Staff arrival");
  assert.deepEqual(lastAction(api), {
    kind: "set_completion",
    target: "activity",
    id: activityId,
    expectedUpdatedAt: revision,
    completed: false,
  });
  assert.equal(button("Complete Staff arrival").checked, false);
  assert.match(row("Staff arrival").textContent, /Time finished—/);
  assert.equal(row("Staff arrival").querySelectorAll("time").length, 1);
});

test("task and requirement editors send their fields in the event time zone", async () => {
  const api = backend();
  await render();
  await click("Confirm venue");
  assert.equal(field("Private note (optional)").value, "Call owner");
  await fill("Task", "Confirm venue access");
  await fill("Due date and time", "2026-12-11T10:15");
  await click("Save task");
  assert.deepEqual(lastAction(api), {
    kind: "edit_task",
    id: taskId,
    expectedUpdatedAt: revision,
    task: "Confirm venue access",
    notes: "Call owner",
    dueAt: "2026-12-11T02:15:00.000Z",
    isRequired: true,
    isCustomerVisible: false,
  });
  await click("Customer Requirements");
  await click("Guest list");
  await click("Edit private note for this requirement");
  assert.equal(field("Private note (optional)").value, "Keep private");
  await click("Edit private note for this requirement");
  await fill("Requirement", "Final guest list");
  await fill("Deadline", "2026-12-11T14:00");
  await click("Save requirement");
  assert.deepEqual(lastAction(api), {
    kind: "edit_requirement",
    id: requirementId,
    expectedUpdatedAt: revision,
    requirement: "Final guest list",
    description: "Final names",
    notes: "Keep private",
    dueAt: "2026-12-11T06:00:00.000Z",
    isRequired: true,
    isCustomerVisible: false,
  });
  await click("Add requirement");
  await fill("Requirement", "Table plan");
  await fill("Description", "Guest seating");
  await click("Save requirement");
  assert.equal(lastAction(api).kind, "add_requirement");
  assert.equal(lastAction(api).requirement, "Table plan");
  assert.equal(lastAction(api).description, "Guest seating");
});

test("activity editor schedules on the selected day and changes preserve description", async () => {
  const api = backend();
  await render({ initialDayId: day2 });
  await click("Event Timeline");
  await click("Add activity");
  await fill("Activity", "Sound check");
  await fill("Description", "Test microphones");
  assert.equal(field("Scheduled time").type, "time");
  await fill("Scheduled time", "13:30");
  await click("Save activity");
  assert.deepEqual(lastAction(api), {
    kind: "add_activity",
    eventDayId: day2,
    activity: "Sound check",
    description: "Test microphones",
    isCustomerVisible: false,
    scheduledAt: "2026-12-21T05:30:00.000Z",
  });
  await click("Second day setup");
  await fill("Activity", "Second day setup revised");
  await fill("Scheduled time", "11:45");
  await click("Save activity");
  assert.deepEqual(lastAction(api), {
    kind: "edit_activity",
    id: "88888888-8888-4888-8888-888888888888",
    expectedUpdatedAt: revision,
    eventDayId: day2,
    activity: "Second day setup revised",
    description: null,
    isCustomerVisible: false,
    scheduledAt: "2026-12-21T03:45:00.000Z",
  });
});

test("a failed direct completion leaves the task open and can be retried", async () => {
  const api = backend();
  await render();
  api.failNextWrite();
  await click("Complete Confirm venue");
  assert.match(document.body.textContent, /Save failed/);
  assert.match(document.body.textContent, /1 of 3 completed/);
  const failed = lastAction(api);
  await click("Complete Confirm venue");
  assert.deepEqual(lastAction(api), failed);
  assert.match(document.body.textContent, /2 of 3 completed/);
});

test("keyboard tabs activate panels and a dismissed dialog restores focus", async () => {
  backend();
  await render();
  const checklist = button("Checklist");
  checklist.focus();
  await act(async () =>
    checklist.dispatchEvent(
      new window.KeyboardEvent("keydown", {
        key: "ArrowRight",
        bubbles: true,
        cancelable: true,
      }),
    ),
  );
  const requirements = button("Customer Requirements");
  assert.ok(document.activeElement === requirements);
  assert.equal(requirements.getAttribute("aria-selected"), "true");
  assert.equal(
    new URL(window.location.href).searchParams.get("tab"),
    "requirements",
  );

  const add = button("Add requirement");
  add.focus();
  await click("Add requirement");
  assert.ok(document.activeElement === field("Requirement"));
  const dialog = document.querySelector("dialog");
  await act(async () =>
    dialog.dispatchEvent(new Event("cancel", { cancelable: true })),
  );
  assert.ok(!document.querySelector("dialog"));
  assert.ok(document.activeElement === add);
});

test("timeline sorts unsorted event days and activities and opens the requested day", async () => {
  const state = fixture();
  state.days.reverse();
  state.activities.push({
    ...state.activities[1],
    id: randomUUID(),
    activity: "Earlier check",
    scheduledAt: "2026-12-21T01:05:00.000Z",
  });
  backend(state);
  window.history.replaceState(null, "", `${path}?tab=timeline&day=${day2}`);
  await render();
  const dayButtons = [
    ...document.querySelectorAll(".preparation-day-picker button"),
  ];
  assert.deepEqual(
    dayButtons.map((day) => day.querySelector("time").dateTime),
    ["2026-12-20", "2026-12-21"],
  );
  assert.equal(dayButtons[1].getAttribute("aria-pressed"), "true");
  assert.deepEqual(
    [...document.querySelectorAll("ol .preparation-row-title")].map(
      (title) => title.textContent,
    ),
    ["Earlier check", "Second day setup"],
  );
  assert.doesNotMatch(document.body.textContent, /Staff arrival/);
});

test("a late share response updates its own day without copying after a day switch", async () => {
  const state = fixture();
  let finishShare;
  let copied = 0;
  const originalClipboard = Object.getOwnPropertyDescriptor(
    navigator,
    "clipboard",
  );
  Object.defineProperty(navigator, "clipboard", {
    value: {
      writeText: () => {
        copied++;
      },
    },
    configurable: true,
  });
  globalThis.fetch = async (url, options) => {
    assert.ok(new URL(url).pathname.endsWith(`/days/${day1}/staff-link`));
    assert.deepEqual(JSON.parse(options.body), { action: "create" });

    return new Promise((resolve) => {
      finishShare = resolve;
    });
  };

  try {
    window.history.replaceState(null, "", `${path}?tab=timeline&day=${day1}`);
    await render({
      initialPreparation: {
        data: state,
        tab: "timeline",
        loadedAt: Date.now(),
      },
    });
    await click("Create & copy staff link");
    const [, second] = document.querySelectorAll(
      ".preparation-day-picker button",
    );
    await act(async () => second.click());
    await act(async () =>
      finishShare(
        Response.json({ url: "http://localhost/staff-timeline#test" }),
      ),
    );
    assert.equal(copied, 0);
    button("Create & copy staff link");
    assert.doesNotMatch(document.body.textContent, /Staff link copied/);

    const [first] = document.querySelectorAll(".preparation-day-picker button");
    await act(async () => first.click());
    button("Copy staff link");
  } finally {
    if (originalClipboard)
      Object.defineProperty(navigator, "clipboard", originalClipboard);
    else Reflect.deleteProperty(navigator, "clipboard");
  }
});

test("staff keep confirmed state on failure, can refresh a conflict, and lose the timeline on revocation", async () => {
  const token = "test-staff-token";
  const { day, startsAt, endsAt } = fixture().days[0];
  const { id, activity, status, scheduledAt, finishedAt, updatedAt } =
    fixture().activities[0];
  const pending = { id, activity, status, scheduledAt, finishedAt, updatedAt };
  const complete = {
    ...pending,
    status: "completed",
    finishedAt: "2026-12-20T01:05:00.000Z",
  };
  let getStatus = 503;
  let saveStatus = 503;
  let saveError = {};
  let item = pending;

  globalThis.fetch = async (url, options) => {
    assert.equal(new URL(url).pathname, "/v1/staff-timeline");
    assert.equal(options.credentials, "omit");
    assert.equal(options.headers.Authorization, `Bearer ${token}`);

    if (options.method === "GET")
      return Response.json(
        {
          eventType: "Wedding",
          timeZone: "Asia/Manila",
          day,
          startsAt,
          endsAt,
          activities: [item],
        },
        { status: getStatus },
      );

    assert.deepEqual(JSON.parse(options.body), {
      id,
      completed: true,
      expectedUpdatedAt: updatedAt,
    });

    return Response.json(saveError, { status: saveStatus });
  };

  window.history.replaceState(null, "", `/staff-timeline#${token}`);
  root = createRoot(document.body);
  await act(async () => root.render(createElement(StaffPage)));
  assert.match(document.body.textContent, /Unable to load the timeline/);
  getStatus = 200;
  await click("Retry");
  assert.equal(button(activity).checked, false);

  await click(activity);
  assert.equal(button(activity).checked, false);
  assert.match(document.body.textContent, /Unable to save the change/);

  saveStatus = 403;
  saveError = {
    error: "This checklist is view-only right now.",
    code: "subscription_inactive",
  };
  await click(activity);
  assert.equal(button(activity).checked, false);
  assert.match(document.body.textContent, /This checklist is view-only/);
  assert.doesNotMatch(
    document.body.textContent,
    /to try again|Tap an activity/,
  );

  saveStatus = 409;
  saveError = {};
  await click(activity);
  assert.match(document.body.textContent, /This activity changed/);
  item = complete;
  await click("Reload timeline");
  assert.equal(button(activity).checked, true);
  assert.match(document.body.textContent, /1 of 1 completed/);

  getStatus = 404;
  await act(async () => document.dispatchEvent(new Event("visibilitychange")));
  assert.match(document.body.textContent, /Link unavailable/);
  assert.doesNotMatch(document.body.textContent, /Wedding|Staff arrival/);
  assert.ok(!document.querySelector("input[type=checkbox]"));
});

test("subscription: preparation actions and an open task dialog stop saving", async () => {
  const access = await subscriptionHarness(server, { createElement, act });

  backend();
  root = createRoot(document.body);
  await act(async () =>
    root.render(
      createElement(
        NotificationProvider,
        null,
        access.wrap(
          createElement(Page, { organizerId, bookingId, workspaceHref }),
        ),
      ),
    ),
  );
  await click("Add task");
  await fill("Task", "Kept task");
  await access.set("grace");
  access.blocked(button("Save task"));
  await access.noWrite(button("Save task"));
  access.blocked(button("Add task"));
  assert.equal(field("Task").value, "Kept task");
  await access.set("active");
  assert.equal(access.off(button("Save task")), false);
  assert.equal(field("Task").value, "Kept task");
  await click("Cancel");

  const timeline = [...document.querySelectorAll('[role="tab"]')].find((tab) =>
    tab.textContent.includes("Timeline"),
  );

  await act(async () => timeline.click());

  const link = () =>
    [...document.querySelectorAll("button")].find((item) =>
      item.textContent.includes("staff link"),
    );

  await access.set("expired");
  access.blocked(link());
  await access.noWrite(link());
});
