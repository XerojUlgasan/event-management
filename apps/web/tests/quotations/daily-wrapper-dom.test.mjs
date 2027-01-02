import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { fileURLToPath } from "node:url";
import { Window } from "happy-dom";
import { createServer } from "vite";

let window, server, React, act, createRoot, InquiryQuotations;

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
  ])
    Object.defineProperty(globalThis, name, {
      value: window[name],
      configurable: true,
      writable: true,
    });

  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  React = await import("react");
  ({ act } = React);
  ({ createRoot } = await import("react-dom/client"));
  server = await createServer({
    root: fileURLToPath(new URL("../../", import.meta.url)),
    configFile: false,
    appType: "custom",
    server: { middlewareMode: true },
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
    plugins: [
      {
        name: "quotation-boundary",
        enforce: "pre",
        resolveId(id) {
          if (id === "../../../quotations/Quotations")
            return "\0quotation-boundary";
        },
        load(id) {
          if (id === "\0quotation-boundary")
            return 'import React from "react"; export function Quotations(props) { globalThis.quotationBoundaryProps = props; return React.createElement("p", null, "Quote boundary"); }';
        },
      },
    ],
    logLevel: "silent",
  });
  ({ InquiryQuotations } = await server.ssrLoadModule(
    "/src/components/workspaces/organizer/operations/InquiryQuotations.tsx",
  ));
});
after(async () => {
  await server.close();
  window.close();
  delete globalThis.quotationBoundaryProps;
});

const inquiry = {
  id: "inquiry",
  status: "under_review",
  updatedAt: "revision",
  eventDays: [
    { id: "day-1", date: "2099-07-08", status: "scheduled" },
    { id: "day-2", date: "2099-07-09", status: "requested" },
  ],
};

async function render(overrides = {}) {
  globalThis.quotationBoundaryProps = undefined;
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  await act(async () =>
    root.render(
      React.createElement(InquiryQuotations, {
        inquiry,
        organizerId: "org",
        readOnly: false,
        ...overrides,
      }),
    ),
  );

  return { container, root };
}

async function cleanup(view) {
  await act(async () => view.root.unmount());
  view.container.remove();
}

test("wrapper forwards all event days and booking scope", async () => {
  const view = await render({ planningRevision: 3 });
  const props = globalThis.quotationBoundaryProps;
  assert.equal(props.bookingId, inquiry.id);
  assert.equal(props.organizerId, "org");
  assert.equal(props.admin, true);
  assert.deepEqual(props.days, inquiry.eventDays);
  assert.equal(props.readOnly, false);
  assert.equal(props.planningRevision, 3);
  assert.equal(props.eventDayId, undefined);
  assert.match(view.container.textContent, /Quote boundary/);
  await cleanup(view);
});

test("read-only mode and saved day decisions reach the quotation", async () => {
  const dayDecisions = [
    { eventDayId: "day-2", confirmedAt: "2099-07-01T00:00:00Z" },
  ];
  const workflow = { days: inquiry.eventDays, dayDecisions };
  const view = await render({ workflow, readOnly: true });
  assert.equal(globalThis.quotationBoundaryProps.readOnly, true);
  assert.deepEqual(
    globalThis.quotationBoundaryProps.dayDecisions,
    dayDecisions,
  );
  await cleanup(view);
});

test("wrapper forwards navigation and change callbacks", async () => {
  let changes = 0;
  let opened;
  let editing;
  const draftNavigationRef = React.createRef();

  const view = await render({
    draftNavigationRef,
    onChange: () => changes++,
    onEditingChange: (value) => {
      editing = value;
    },
    onOpenPlanning: (day) => {
      opened = day;
    },
  });

  const props = globalThis.quotationBoundaryProps;
  assert.equal(props.draftNavigationRef, draftNavigationRef);
  props.onQuotationSent();
  props.onOpenPlanning("day-2");
  props.onEditingChange(true);
  assert.equal(editing, true);
  assert.equal(changes, 1);
  assert.equal(opened, "day-2");
  await cleanup(view);
});

test("opening Planning from Quotes loads and selects a newly requested day", async () => {
  const { InquiryDetails } = await server.ssrLoadModule(
    "/src/components/workspaces/organizer/operations/InquiryDetails.tsx",
  );
  const uiPath = fileURLToPath(
    new URL("../../../../packages/ui/src/index.ts", import.meta.url),
  );
  const { NotificationProvider } = await server.ssrLoadModule(`/@fs${uiPath}`);
  const originalFetch = globalThis.fetch;

  const eventDays = inquiry.eventDays.map((day) => ({
    ...day,
    guestCount: 25,
    services: [],
  }));

  const added = {
    id: "day-3",
    date: "2099-07-10",
    status: "requested",
    startsAt: "2099-07-10T06:00:00Z",
    endsAt: "2099-07-10T09:00:00Z",
    guestCount: 25,
    services: [],
  };
  let days = eventDays;
  let workflowReads = 0;
  const container = document.createElement("div");
  document.body.append(container);
  const view = { container, root: createRoot(container) };

  globalThis.fetch = async (url) => {
    const { pathname } = new URL(url);

    if (pathname.endsWith("/confirmation"))
      return Response.json({ bookingRequestId: inquiry.id });

    assert.ok(pathname.endsWith("/workflow"), `Unexpected request ${pathname}`);
    workflowReads++;

    return Response.json({
      bookingTimeZone: "Asia/Manila",
      timeZone: "Asia/Manila",
      canManageDays: true,
      terminalState: null,
      days,
      dayDecisions: days
        .filter(({ status }) => status === "requested")
        .map(({ id }) => ({
          eventDayId: id,
          confirmedAt: null,
          blockedReason: null,
        })),
      consultations: [],
      history: [],
      historyNextCursor: null,
    });
  };

  try {
    await act(async () =>
      view.root.render(
        React.createElement(
          NotificationProvider,
          null,
          React.createElement(InquiryDetails, {
            inquiry: {
              bookingRequest: {
                ...inquiry,
                eventDays,
                inquiryDetails: { contact: { name: "Customer" } },
              },
            },
            organizerId: "org",
            organizerSlug: "organizer",
            canQuote: true,
            initialTab: "quotes",
            onChange() {},
            onClose() {},
          }),
        ),
      ),
    );
    assert.equal(workflowReads, 1);

    days = [...eventDays, added];
    await act(async () =>
      globalThis.quotationBoundaryProps.onOpenPlanning(added.id),
    );

    assert.equal(workflowReads, 2);
    assert.equal(
      container.querySelector("[data-planning-day]")?.dataset.planningDay,
      added.id,
    );

    const confirm = [...container.querySelectorAll("button")].find(
      (button) => button.textContent.trim() === "Confirm day",
    );

    assert.equal(confirm?.disabled, false);
  } finally {
    await cleanup(view);
    globalThis.fetch = originalFetch;
  }
});
