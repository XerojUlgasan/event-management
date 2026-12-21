import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { Window } from "happy-dom";
import { createServer } from "vite";

test("Escape closes only the open date picker", async () => {
  const browser = new Window({ url: "http://localhost/app" });
  const cache = await mkdtemp(join(tmpdir(), "date-picker-"));
  const server = await createServer({
    root: fileURLToPath(new URL("../../", import.meta.url)),
    cacheDir: cache,
    configFile: false,
    server: { middlewareMode: true, hmr: false, watch: null },
    appType: "custom",
    esbuild: { jsx: "automatic" },
    ssr: { noExternal: ["@event-management/ui"] },
    logLevel: "silent",
  });
  let root;
  let act;

  try {
    for (const name of [
      "window",
      "document",
      "navigator",
      "HTMLElement",
      "Element",
      "Node",
      "Event",
      "KeyboardEvent",
      "MutationObserver",
    ])
      Object.defineProperty(globalThis, name, {
        value: browser[name],
        configurable: true,
        writable: true,
      });

    globalThis.IS_REACT_ACT_ENVIRONMENT = true;
    const react = await import("react");
    act = react.act;
    const { createElement, useState } = react;
    const { createRoot } = await import("react-dom/client");
    const datePickerPath = fileURLToPath(
      new URL(
        "../../../../packages/ui/src/molecules/DatePicker.tsx",
        import.meta.url,
      ),
    );
    const { DatePicker } = await server.ssrLoadModule(`/@fs${datePickerPath}`);

    let dialogEscapes = 0;

    function Harness() {
      const [date, setDate] = useState("2099-03-01");

      return createElement(
        "div",
        {
          onKeyDown: (event) => {
            if (event.key === "Escape") dialogEscapes += 1;
          },
        },
        createElement(DatePicker, {
          key: "end",
          date,
          today: "2099-03-01",
          label: "End date",
          presentation: "disclosure",
          clearable: true,
          onChange: setDate,
        }),
        createElement(
          "button",
          { key: "other", type: "button" },
          "Other field",
        ),
        createElement(DatePicker, {
          key: "follow-up",
          defaultDate: "2099-03-02",
          today: "2099-03-01",
          label: "Follow-up date",
          presentation: "disclosure",
        }),
      );
    }

    const host = document.createElement("div");
    document.body.append(host);
    root = createRoot(host);
    await act(async () => root.render(createElement(Harness)));

    const trigger = host.querySelector("button[aria-expanded]");
    const grid = document.getElementById(trigger.getAttribute("aria-controls"));

    assert.ok(trigger);
    assert.ok(grid);
    assert.equal(grid.hidden, true);

    await act(async () => {
      trigger.focus();
      trigger.click();
    });
    assert.equal(trigger.getAttribute("aria-expanded"), "true");
    assert.equal(grid.hidden, false);
    assert.equal(document.activeElement, trigger);

    const press = async (target) =>
      act(async () =>
        target.dispatchEvent(
          new browser.KeyboardEvent("keydown", {
            key: "Escape",
            bubbles: true,
            cancelable: true,
          }),
        ),
      );

    // The trigger keeps focus while the popup is open. Escape must collapse the
    // picker and return focus instead of reaching the enclosing dialog.
    await press(trigger);
    assert.equal(trigger.getAttribute("aria-expanded"), "false");
    assert.equal(grid.hidden, true);
    assert.equal(document.activeElement, trigger);
    assert.equal(dialogEscapes, 0);

    // Escape while focus is inside the popup also closes only the picker.
    await act(async () => trigger.click());

    const shortcut = [...grid.querySelectorAll("button")].find(
      (item) => item.textContent === "Tomorrow",
    );

    assert.ok(shortcut);
    await act(async () => shortcut.focus());
    await press(shortcut);
    assert.equal(trigger.getAttribute("aria-expanded"), "false");
    assert.equal(grid.hidden, true);
    assert.equal(document.activeElement, trigger);
    assert.equal(dialogEscapes, 0);

    // Escape inside a day cell also closes only the picker.
    await act(async () => trigger.click());
    const dayCell = grid.querySelector('[role="grid"] button');
    assert.ok(dayCell);
    await act(async () => dayCell.focus());
    await press(dayCell);
    assert.equal(trigger.getAttribute("aria-expanded"), "false");
    assert.equal(grid.hidden, true);
    assert.equal(document.activeElement, trigger);
    assert.equal(dialogEscapes, 0);

    // Escape from an unrelated control in the same dialog is left to the
    // dialog: the open picker must not swallow it or steal focus.
    await act(async () => trigger.click());

    const other = [...host.querySelectorAll("button")].find(
      (item) => item.textContent === "Other field",
    );

    assert.ok(other);
    await act(async () => other.focus());
    await press(other);
    assert.equal(dialogEscapes, 1);
    assert.equal(trigger.getAttribute("aria-expanded"), "true");
    assert.equal(grid.hidden, false);
    assert.equal(document.activeElement, other);
    await press(trigger);
    assert.equal(trigger.getAttribute("aria-expanded"), "false");
    assert.equal(document.activeElement, trigger);

    // With two pickers open, only the one owning the Escape target closes.
    const followUpTrigger = host.querySelectorAll("button[aria-expanded]")[1];
    assert.ok(followUpTrigger);
    const followUpGrid = document.getElementById(
      followUpTrigger.getAttribute("aria-controls"),
    );
    await act(async () => {
      trigger.focus();
      trigger.click();
    });
    await act(async () => {
      followUpTrigger.focus();
      followUpTrigger.click();
    });
    assert.equal(trigger.getAttribute("aria-expanded"), "true");
    assert.equal(followUpTrigger.getAttribute("aria-expanded"), "true");
    await press(followUpTrigger);
    assert.equal(followUpTrigger.getAttribute("aria-expanded"), "false");
    assert.equal(followUpGrid.hidden, true);
    assert.equal(trigger.getAttribute("aria-expanded"), "true");
    assert.equal(grid.hidden, false);
    assert.equal(document.activeElement, followUpTrigger);
    assert.equal(dialogEscapes, 1);
    await press(trigger);
    assert.equal(trigger.getAttribute("aria-expanded"), "false");
    assert.equal(dialogEscapes, 1);

    // Escape originating from a separate nested dialog is left alone.
    await act(async () => trigger.click());
    const nestedDialog = document.createElement("dialog");
    const nestedButton = document.createElement("button");
    nestedDialog.append(nestedButton);
    host.append(nestedDialog);
    let nestedEscapes = 0;
    nestedDialog.addEventListener("keydown", (event) => {
      if (event.key === "Escape") nestedEscapes += 1;
    });
    await press(nestedButton);
    assert.equal(nestedEscapes, 1);
    assert.equal(trigger.getAttribute("aria-expanded"), "true");
    nestedDialog.remove();

    // Collapse via trigger, then confirm closed picker leaves Escape alone.
    await press(trigger);
    assert.equal(trigger.getAttribute("aria-expanded"), "false");
    await press(trigger);
    assert.equal(dialogEscapes, 2);
  } finally {
    if (root) await act(async () => root.unmount());

    await server.close();
    await browser.happyDOM.close();
    await rm(cache, { recursive: true, force: true });
  }
});
