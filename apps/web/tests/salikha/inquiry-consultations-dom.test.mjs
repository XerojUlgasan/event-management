import assert from "node:assert/strict";
import { subscriptionHarness } from "../../test-support/subscription-access.mjs";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { Window } from "happy-dom";
import { createServer } from "vite";

const rootDir = fileURLToPath(new URL("../../", import.meta.url));

test("nested consultation editor preserves actions, drafts and permissions", async () => {
  const browser = new Window({ url: "http://localhost/app" });
  const cache = await mkdtemp(join(tmpdir(), "salikha-consultations-"));
  const server = await createServer({
    root: rootDir,
    cacheDir: cache,
    configFile: false,
    server: { middlewareMode: true, ws: false },
    appType: "custom",
    esbuild: { jsx: "automatic" },
    resolve: { external: ["@babel/runtime"] },
    ssr: {
      noExternal: [
        "@event-management/ui",
        "@uiw/react-markdown-preview",
        "@uiw/react-md-editor",
      ],
    },
    logLevel: "silent",
  });
  let unmount;

  try {
    for (const name of [
      "window",
      "document",
      "navigator",
      "HTMLElement",
      "HTMLDialogElement",
      "HTMLInputElement",
      "HTMLTextAreaElement",
      "Element",
      "Node",
      "Event",
      "FormData",
    ])
      Object.defineProperty(globalThis, name, {
        value: browser[name],
        configurable: true,
        writable: true,
      });

    globalThis.IS_REACT_ACT_ENVIRONMENT = true;
    const { act, createElement } = await import("react");
    const { createRoot } = await import("react-dom/client");
    const { InquiryConsultations } = await server.ssrLoadModule(
      "/src/components/workspaces/organizer/operations/InquiryConsultations.tsx",
    );
    const { Dialog } = await server.ssrLoadModule("@event-management/ui");
    const { saveInquiryWorkflowSchema } = await server.ssrLoadModule(
      "@event-management/contracts/inquiry-workflow",
    );

    const container = document.createElement("div");
    document.body.append(container);
    const root = createRoot(container);
    unmount = () => act(async () => root.unmount());

    const scheduledCall = {
      id: crypto.randomUUID(),
      kind: "call",
      date: "2099-02-28",
      time: "10:00",
      timeZone: "Asia/Manila",
      location: "https://meet.example.test/team",
      status: "scheduled",
      decisions: null,
    };
    const scheduledVisit = {
      ...scheduledCall,
      id: crypto.randomUUID(),
      kind: "visit",
      time: "11:00",
      location: "Garden reception hall",
    };
    const state = {
      terminalState: null,
      timeZone: "America/New_York",
      followUp: { action: "Call venue", dueOn: null },
      consultations: [],
    };
    const actions = [];
    let pending = false;
    let error = null;
    let fail = false;

    const access = await subscriptionHarness(server, { createElement, act });

    const render = () =>
      root.render(
        createElement(
          Dialog,
          {
            title: "Inquiry Overview",
            onClose: () => assert.fail("Outer dialog dismissed"),
          },
          access.wrap(
            createElement(InquiryConsultations, {
              state: { ...state },
              pending,
              save,
              feedback: (id) =>
                error && id === error.id
                  ? createElement("p", { role: "alert" }, error.message)
                  : null,
            }),
          ),
        ),
      );

    async function save(action) {
      const parsed = saveInquiryWorkflowSchema.parse({
        requestId: crypto.randomUUID(),
        expectedRevision: 1,
        expectedBookingRevision: "2026-12-06T02:00:00.000001Z",
        action,
      });
      actions.push(parsed.action);

      if (fail) {
        error = {
          id: action.consultationId,
          message: "Save failed. Try again.",
        };
        render();

        return;
      }

      error = null;

      if (action.kind === "schedule_consultation") {
        state.consultations.push(scheduledCall, scheduledVisit);
      } else {
        state.consultations = state.consultations
          .map((item) => {
            if (item.id !== action.consultationId) return item;

            if (action.kind === "reschedule_consultation")
              return { ...item, date: action.date, time: action.time };

            if (action.kind === "cancel_consultation")
              return { ...item, status: "cancelled" };

            state.followUp = { action: action.nextAction, dueOn: action.dueOn };

            return {
              ...item,
              status: "completed",
              decisions: action.decisions,
            };
          })
          .reverse();
      }

      render();

      return true;
    }

    const section = () => container.querySelector(".inquiry-consultations");

    const dialog = () => container.querySelector("dialog dialog");

    const button = (parent, label) => {
      const match = [...parent.querySelectorAll("button")].find(
        (control) =>
          !control.closest("[hidden]") &&
          (control.getAttribute("aria-label") ?? control.textContent) === label,
      );

      assert.ok(match, `Missing button '${label}'`);

      return match;
    };

    const click = (target) =>
      act(async () => {
        target.focus();
        target.click();
      });

    const field = (name) => {
      const control = [...dialog().querySelectorAll(`[name="${name}"]`)].find(
        (input) => !input.closest("[hidden]"),
      );

      assert.ok(control, `Missing field '${name}'`);

      return control;
    };

    const type = (name, text) =>
      act(async () => {
        const input = field(name);
        const setter = Object.getOwnPropertyDescriptor(
          Object.getPrototypeOf(input),
          "value",
        ).set;
        setter.call(input, text);
        input.dispatchEvent(new Event("input", { bubbles: true }));
      });

    const submit = () =>
      act(async () => {
        const form = [...dialog().querySelectorAll("form")].find(
          (item) => !item.closest("[hidden]"),
        );

        form.dispatchEvent(
          new Event("submit", { bubbles: true, cancelable: true }),
        );
      });

    const edit = (title) => {
      const control = section().querySelector(
        `[aria-label^="Edit ${title} on"]`,
      );
      assert.ok(control);

      return control;
    };

    await act(async () => render());
    assert.match(section().textContent, /No consultations scheduled/);
    const add = button(section(), "Add consultation");
    await click(add);
    assert.equal(dialog().open, true);

    const escape = () =>
      dialog().dispatchEvent(
        new Event("cancel", { bubbles: true, cancelable: true }),
      );

    pending = true;
    await act(async () => render());
    await act(async () => {
      escape();
    });
    assert.ok(dialog(), "Pending submission guards dismissal");
    pending = false;
    await act(async () => render());
    await act(async () => {
      escape();
    });
    assert.ok(!dialog());
    assert.ok(document.activeElement === add);

    await click(add);
    const date = field("date").value;
    assert.equal(
      button(dialog(), "Tomorrow").getAttribute("aria-pressed"),
      "true",
    );
    await click(button(dialog(), "In a week"));
    assert.notEqual(field("date").value, date);
    await click(button(dialog(), "Tomorrow"));
    assert.equal(field("date").value, date);
    assert.match(dialog().textContent, /America\/New_York/);
    assert.equal(field("location").tagName, "TEXTAREA");
    await click(dialog().querySelector('[value="call"]'));
    await type("location", scheduledCall.location);
    await click(dialog().querySelector('[value="visit"]'));
    assert.equal(field("location").tagName, "TEXTAREA");
    await type("location", scheduledVisit.location);
    await click(dialog().querySelector('[value="call"]'));
    assert.equal(field("location").value, scheduledCall.location);
    await click(button(dialog(), "9:00 AM"));
    assert.equal(field("time").value, "09:00");
    await type("time", "09:25");
    assert.equal(
      button(dialog(), "9:00 AM").getAttribute("aria-pressed"),
      "false",
    );

    fail = true;
    await submit();
    assert.match(dialog().textContent, /Save failed/);
    assert.equal(field("time").value, "09:25");
    assert.equal(field("location").value, scheduledCall.location);
    fail = false;
    await submit();
    assert.deepEqual(actions.at(-1), {
      kind: "schedule_consultation",
      type: "call",
      date,
      time: "09:25",
      location: scheduledCall.location,
    });
    assert.ok(!dialog());
    assert.equal(section().querySelectorAll("li").length, 2);

    await click(edit("Video call"));
    assert.match(dialog().textContent, /Asia\/Manila/);
    const focusedDay = dialog().querySelector(
      '[role="grid"] button[tabindex="0"]',
    );
    await act(async () => {
      focusedDay.focus();
      focusedDay.dispatchEvent(
        new browser.KeyboardEvent("keydown", {
          key: "ArrowRight",
          bubbles: true,
        }),
      );
    });
    assert.match(
      document.activeElement.getAttribute("aria-label"),
      /March 1, 2099/,
    );
    assert.equal(field("date").value, scheduledCall.date);
    await click(document.activeElement);
    assert.equal(field("date").value, "2099-03-01");
    await click(button(dialog(), "2:00 PM"));
    await submit();
    assert.deepEqual(actions.at(-1), {
      kind: "reschedule_consultation",
      consultationId: scheduledCall.id,
      type: "call",
      date: "2099-03-01",
      time: "14:00",
      location: scheduledCall.location,
    });

    await click(edit("Video call"));
    await click(button(dialog(), "Cancel consultation"));
    const beforeCancel = actions.length;
    await click(button(dialog(), "Keep consultation"));
    assert.equal(actions.length, beforeCancel);
    await click(button(dialog(), "Cancel consultation"));
    await click(button(dialog(), "Cancel consultation"));
    assert.deepEqual(actions.at(-1), {
      kind: "cancel_consultation",
      consultationId: scheduledCall.id,
    });
    assert.match(section().textContent, /Cancelled/);
    assert.ok(document.activeElement === add);

    await click(edit("Site visit"));
    await click(button(dialog(), "Record outcome"));
    assert.match(
      dialog().textContent,
      /This replaces the current next action, Call venue/,
    );
    await type("decisions", "Private access notes");
    await type("nextAction", "Send quote");
    await submit();
    assert.deepEqual(actions.at(-1), {
      kind: "record_consultation_outcome",
      consultationId: scheduledVisit.id,
      decisions: "Private access notes",
      nextAction: "Send quote",
      dueOn: null,
    });
    assert.match(section().textContent, /Completed.*Private access notes/s);
    assert.equal(section().querySelectorAll('[aria-label^="Edit "]').length, 0);

    await click(add);
    state.terminalState = "confirmed";
    await act(async () => render());
    assert.ok(!dialog());
    assert.equal(section().querySelectorAll("button").length, 0);
    assert.ok(document.activeElement === section().querySelector("h2"));
    assert.equal(container.querySelector("dialog").open, true);

    // An appointment form opened before the subscription ended.
    pending = false;
    state.terminalState = null;
    state.consultations = [];
    await act(async () => render());
    await act(async () =>
      section().querySelector('button[aria-haspopup="dialog"]').click(),
    );

    const submitForm = () => dialog().querySelector('button[type="submit"]');

    const sent = actions.length;

    await access.set("expired");
    access.blocked(submitForm());
    await access.noWrite(submitForm());
    assert.equal(actions.length, sent);
  } finally {
    await unmount?.();
    await server.close();
    await browser.happyDOM.close();
    await rm(cache, { recursive: true, force: true });
  }
});
