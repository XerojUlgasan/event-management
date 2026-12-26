import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { fileURLToPath } from "node:url";
import { Window } from "happy-dom";
import { createServer } from "vite";

let server, window, React, act, createRoot, Panel;
let payload, confirmationResponse;

const requests = [];

const originalFetch = globalThis.fetch;

before(async () => {
  window = new Window({ url: "http://localhost/" });

  for (const name of [
    "window",
    "document",
    "navigator",
    "HTMLElement",
    "Element",
    "Node",
    "Event",
    "MouseEvent",
    "requestAnimationFrame",
  ]) {
    Object.defineProperty(globalThis, name, {
      value: window[name],
      configurable: true,
      writable: true,
    });
  }

  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  globalThis.fetch = async (url, options) => {
    requests.push({ url: String(url), ...options });

    return new Response(
      JSON.stringify(
        options.method === "POST" ? confirmationResponse : payload,
      ),
      { status: 200, headers: { "content-type": "application/json" } },
    );
  };
  React = await import("react");
  ({ act } = React);
  ({ createRoot } = await import("react-dom/client"));
  server = await createServer({
    root: fileURLToPath(new URL("../../", import.meta.url)),
    configFile: false,
    server: { middlewareMode: true },
    appType: "custom",
    esbuild: { jsx: "automatic" },
    resolve: {
      noExternal: ["@uiw/react-markdown-preview"],
      external: ["@babel/runtime"],
    },
    ssr: {
      noExternal: [
        "@uiw/react-markdown-preview",
        "@uiw/react-md-editor",
        "@event-management/ui",
      ],
    },
    logLevel: "silent",
  });
  ({ default: Panel } = await server.ssrLoadModule(
    "/src/components/workspaces/organizer/operations/InquiryConfirmationPanel.tsx",
  ));
});

test("confirmation submits and displays the selected sent version", async () => {
  const quote = {
    id: "quote-2",
    eventDayId: "day-2",
    version: 2,
    totalAmountMinor: 12300,
  };
  payload = {
    eventDayId: "day-2",
    currentQuote: quote,
    brief: null,
    blockers: [],
    canConfirm: true,
    readOnly: false,
  };
  confirmationResponse = {
    ...payload,
    canConfirm: false,
    brief: {
      day: {
        id: "day-2",
        date: "2027-01-01",
        startsAt: "2027-01-01T14:00:00Z",
        endsAt: "2027-01-01T18:00:00Z",
      },
      timeZone: "Asia/Manila",
      quotation: quote,
      tasks: [],
    },
  };
  let confirmed = false;
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  await act(async () => {
    root.render(
      React.createElement(Panel, {
        organizerId: "org",
        inquiryId: "inquiry",
        eventDayId: "day-2",
        onChange(value) {
          confirmed = value;
        },
      }),
    );
  });

  const button = [...container.querySelectorAll("button")].find(
    (item) => item.textContent === "Confirm day",
  );

  assert.ok(button);
  await act(async () => {
    button.click();
  });
  const request = requests.at(-1);
  assert.deepEqual(JSON.parse(request.body), {
    eventDayId: "day-2",
    quotationId: "quote-2",
  });
  assert.equal(confirmed, true);
  assert.match(container.textContent, /Day confirmed/);
  assert.match(container.textContent, /Quote version 2/);
  assert.match(
    container.textContent,
    /10:00 PM to Jan 2, 2027.*2:00 AM · Asia\/Manila/i,
  );
  await act(async () => root.unmount());
  container.remove();
});

test("a cancelled day never reads as confirmed or offers confirmation", async () => {
  const quote = {
    id: "quote-2",
    eventDayId: "day-2",
    version: 2,
    totalAmountMinor: 12300,
  };
  const brief = {
    day: {
      id: "day-2",
      date: "2027-01-01",
      startsAt: "2027-01-01T14:00:00Z",
      endsAt: "2027-01-01T18:00:00Z",
    },
    timeZone: "Asia/Manila",
    quotation: quote,
    tasks: [],
  };

  for (const confirmed of [true, false]) {
    payload = {
      eventDayId: "day-2",
      currentQuote: quote,
      brief: confirmed ? brief : null,
      blockers: [],
      canConfirm: false,
      readOnly: true,
    };
    const container = document.createElement("div");
    document.body.append(container);
    const root = createRoot(container);
    await act(async () => {
      root.render(
        React.createElement(Panel, {
          organizerId: "org",
          inquiryId: "inquiry",
          eventDayId: "day-2",
          cancelled: true,
          onChange() {},
        }),
      );
    });
    assert.match(container.textContent, /Day cancelled/);
    assert.doesNotMatch(
      container.textContent,
      /Day confirmed|Confirm event day|Confirm day/,
    );
    assert.equal(
      /Previous confirmation.*Quote version 2/.test(container.textContent),
      confirmed,
    );
    await act(async () => root.unmount());
    container.remove();
  }
});

after(async () => {
  globalThis.fetch = originalFetch;
  await server.close();
  window.happyDOM.abort();
});

test("wrong-day confirmation never exposes its quote or confirmation action", async () => {
  payload = {
    eventDayId: "day-1",
    currentQuote: { eventDayId: "day-1", version: 8, totalAmountMinor: 12300 },
    brief: null,
    blockers: [],
    canConfirm: true,
    readOnly: false,
  };
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  await act(async () => {
    root.render(
      React.createElement(Panel, {
        organizerId: "org",
        inquiryId: "inquiry",
        eventDayId: "day-2",
        onChange() {},
      }),
    );
  });
  assert.match(container.textContent, /belongs to another event day/);
  assert.doesNotMatch(container.textContent, /version 8|Confirm day/);
  assert.equal(
    new URL(requests.at(-1).url).searchParams.get("eventDayId"),
    "day-2",
  );
  await act(async () => root.unmount());
  container.remove();
});
