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
  status: "accepted",
  updatedAt: "revision",
  eventDays: [
    { id: "day-1", status: "scheduled" },
    { id: "day-2", status: "requested" },
  ],
};

async function render(day) {
  globalThis.quotationBoundaryProps = undefined;
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  await act(async () =>
    root.render(
      React.createElement(InquiryQuotations, {
        inquiry,
        organizer: { id: "org", slug: "org" },
        eventDayId: day,
      }),
    ),
  );

  return { container, root };
}

test("only selected requested day is editable", async () => {
  let view = await render("day-2");
  assert.equal(globalThis.quotationBoundaryProps.eventDayId, "day-2");
  assert.equal(globalThis.quotationBoundaryProps.readOnly, false);
  await act(async () => view.root.unmount());
  view.container.remove();
  view = await render("day-1");
  assert.equal(globalThis.quotationBoundaryProps.eventDayId, "day-1");
  assert.equal(globalThis.quotationBoundaryProps.readOnly, true);
  await act(async () => view.root.unmount());
  view.container.remove();
});
test("missing day does not render a quotation editor", async () => {
  const view = await render("unknown");
  assert.match(view.container.textContent, /event day is unavailable/);
  assert.equal(globalThis.quotationBoundaryProps, undefined);
  await act(async () => view.root.unmount());
  view.container.remove();
});
