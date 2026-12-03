import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { Window } from "happy-dom";
import { createServer } from "vite";

const rootDir = fileURLToPath(new URL("../../", import.meta.url));

const base = "/app/organizers/styled-by-amac";

const inquiries = [
  {
    id: "first",
    organizerId: "styled-by-amac",
    name: "Alice",
    event: "Wedding",
    details: "First inquiry",
    date: "2026-12-01T00:00:00Z",
    status: "new",
  },
  {
    id: "second",
    organizerId: "styled-by-amac",
    name: "Bob",
    event: "Birthday",
    details: "Second inquiry",
    date: "2026-12-02T00:00:00Z",
    status: "new",
  },
];

let browser,
  server,
  cache,
  act,
  createElement,
  createRoot,
  Operations,
  organizer,
  root,
  container;

before(async () => {
  browser = new Window({ url: `http://localhost${base}/bookings/missing` });

  for (const name of [
    "window",
    "document",
    "navigator",
    "HTMLElement",
    "HTMLInputElement",
    "HTMLTextAreaElement",
    "Element",
    "Node",
    "Event",
    "MouseEvent",
    "MutationObserver",
    "getComputedStyle",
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
  cache = await mkdtemp(join(tmpdir(), "salikha-operations-"));
  server = await createServer({
    root: rootDir,
    cacheDir: cache,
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
    logLevel: "silent",
  });
  ({ DemoOrganizerOperations: Operations } = await server.ssrLoadModule(
    "/src/components/workspaces/organizer/operations/DemoOrganizerOperations.tsx",
  ));
  ({
    seedOrganizers: [organizer],
  } = await server.ssrLoadModule("/src/demo/salikha/organizers.ts"));
});

after(async () => {
  if (root) await act(async () => root.unmount());

  await server?.close();
  browser?.close();

  if (cache) await rm(cache, { recursive: true, force: true });
});

async function mount(section, path) {
  if (root) await act(async () => root.unmount());

  container?.remove();
  browser.localStorage.setItem(
    "salikha.demo.inquiries.v1",
    JSON.stringify(inquiries),
  );
  browser.history.replaceState(null, "", path);
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
  await act(async () =>
    root.render(
      createElement(Operations, { organizer, section, workspaceHref: base }),
    ),
  );
}

async function clickLink(text) {
  const link = [...container.querySelectorAll("a")].find((node) =>
    node.textContent.includes(text),
  );

  assert.ok(link, `Missing link ${text}`);
  await act(async () =>
    link.dispatchEvent(
      new MouseEvent("click", { bubbles: true, cancelable: true, button: 0 }),
    ),
  );
}

async function changeDraft(value) {
  const textarea = container.querySelector("textarea");
  assert.ok(textarea);
  const setter = Object.getOwnPropertyDescriptor(
    HTMLTextAreaElement.prototype,
    "value",
  ).set;
  await act(async () => {
    setter.call(textarea, value);
    textarea.dispatchEvent(new Event("input", { bubbles: true }));
  });
}

async function goBack() {
  await act(async () => {
    browser.history.back();
    await browser.happyDOM.waitUntilComplete();
  });
}

test("stale inquiry never shows actions for another record, and selection follows history", async () => {
  await mount("bookings", `${base}/bookings/missing`);
  assert.match(container.textContent, /This inquiry is unavailable/);
  assert.doesNotMatch(container.textContent, /Mark reviewed|Prepare quotation/);
  assert.deepEqual(
    JSON.parse(browser.localStorage.getItem("salikha.demo.inquiries.v1")),
    inquiries,
  );
  await clickLink("Alice");
  assert.match(container.textContent, /First inquiry/);
  await clickLink("Bob");
  assert.match(container.textContent, /Second inquiry/);
  assert.equal(browser.location.pathname, `${base}/bookings/second`);
  await goBack();
  assert.equal(browser.location.pathname, `${base}/bookings/first`);
  assert.match(container.textContent, /First inquiry/);

  const review = [...container.querySelectorAll("button")].find((button) =>
    button.textContent.includes("Mark reviewed"),
  );

  await act(async () => review.click());
  const saved = JSON.parse(
    browser.localStorage.getItem("salikha.demo.inquiries.v1"),
  );
  assert.equal(saved[0].status, "reviewed");
  assert.equal(saved[1].status, "new");
});

test("stale conversations hide composer and drafts follow their selected conversation", async () => {
  await mount("messages", `${base}/messages?conversation=missing`);
  assert.match(container.textContent, /This conversation is unavailable/);
  assert.equal(container.querySelector("textarea"), null);
  await clickLink("Alice");
  await changeDraft("Draft for Alice");
  await clickLink("Bob");
  assert.equal(container.querySelector("textarea").value, "");
  await changeDraft("Draft for Bob");
  await goBack();
  assert.equal(container.querySelector("textarea").value, "Draft for Alice");
  await clickLink("Bob");
  assert.equal(container.querySelector("textarea").value, "Draft for Bob");
});
