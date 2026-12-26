import assert from "node:assert/strict";
import { test } from "node:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { Window } from "happy-dom";
import { createServer } from "vite";

test("storefront guest chat keeps recovery through polling and can retry, switch accounts or exit", async () => {
  const browser = new Window({ url: "http://localhost/organizers/party" });

  for (const name of [
    "window",
    "document",
    "navigator",
    "HTMLElement",
    "Element",
    "Node",
    "Event",
    "MouseEvent",
  ])
    Object.defineProperty(globalThis, name, {
      value: browser[name],
      configurable: true,
      writable: true,
    });

  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  const cacheDir = await mkdtemp(join(tmpdir(), "clemora-guest-sign-in-"));
  const ui = fileURLToPath(
    new URL("../../../../packages/ui/src/atoms/", import.meta.url),
  );

  const server = await createServer({
    root: fileURLToPath(new URL("../../", import.meta.url)),
    cacheDir,
    configFile: false,
    appType: "custom",
    server: { middlewareMode: true },
    esbuild: { jsx: "automatic" },
    logLevel: "silent",
    plugins: [
      {
        name: "guest-boundary-stubs",
        enforce: "pre",
        resolveId(id) {
          if (id === "@event-management/ui") return "\0test-ui";

          if (id.endsWith("/messages/guest")) return "\0test-guest";

          if (id.endsWith("/data/auth/session")) return "\0test-session";

          if (id.endsWith("/auth/AuthProvider")) return "\0test-auth";

          if (id.endsWith("/auth/AuthDialog")) return "\0test-dialog";

          if (
            /\/messages\/(MessageImages|MessageProcessing|CatalogRecommendations|CatalogBrowseActions|SuggestedReplies)$/.test(
              id,
            )
          )
            return "\0test-messages";
        },
        load(id) {
          const stub = {
            "\0test-ui": `
            export { Button } from "${ui}Button.tsx";
            export { Icon } from "${ui}Icon.tsx";
            export { Textarea } from "${ui}Textarea.tsx";
            export function AssistantTyping() {}
            export function Markdown() {}
          `,
            "\0test-guest": `
            export const startGuestChat = (...args) => globalThis.guestTest.open(...args);
            export const getGuestChat = (...args) => globalThis.guestTest.poll(...args);
            export const claimGuestChat = (...args) => globalThis.guestTest.claim(...args);
            export function sendGuestMessage() {}
            export function retryGuestMessageProcessing() {}
          `,
            "\0test-session": `
            import { ApiError } from "/src/lib/http/request.ts";
            export async function getMe() { throw new ApiError("Not signed in", 401); }
          `,
            "\0test-auth": `export const useAuth = () => ({ signOut: () => globalThis.guestTest.signOut() });`,
            "\0test-dialog": `
            import { createElement } from "react";
            export const AuthDialog = ({ title, onAuthenticated }) => createElement("div", { role: "dialog", "aria-label": title },
              createElement("button", { onClick: () => onAuthenticated(globalThis.guestTest.profile) }, "Submit sign-in"));
          `,
            "\0test-messages": `
            export function MessageAttachments() {}
            export function MessageImages() {}
            export function MessageProcessing() {}
            export function CatalogRecommendations() {}
            export function CatalogBrowseActions() {}
            export function SuggestedReplies() {}
          `,
          };

          return stub[id];
        },
      },
    ],
  });

  const { act, createElement } = await import("react");
  const { createRoot } = await import("react-dom/client");
  const { default: PublicChat } = await server.ssrLoadModule(
    "/src/components/public/site/PublicChat.tsx",
  );
  const { ApiError } = await server.ssrLoadModule("/src/lib/http/request.ts");
  const container = browser.document.createElement("div");
  browser.document.body.append(container);
  const root = createRoot(container);
  const customer = {
    id: "customer",
    role: "customer",
    organizerMemberships: [],
  };
  let thread = {
    conversation: {
      id: "guest/chat",
      aiEnabled: false,
      organizerSlug: "party",
      organizerId: "organizer",
    },
    guest: { remainingMessages: 2, loginRequired: false },
    messages: [],
    nextCursor: null,
  };
  const claims = [];
  const navigations = [];
  let polls = 0;
  let poll;

  let claim = async () => {
    throw new Error("offline");
  };

  const browserInterval = browser.setInterval.bind(browser);

  browser.location.assign = (href) => navigations.push(href);
  browser.setInterval = (callback, delay) => {
    if (delay === 5000) {
      poll = callback;

      return 0;
    }

    return browserInterval(callback, delay);
  };
  globalThis.guestTest = {
    open: async () => thread,
    poll: async () => {
      polls++;

      return thread;
    },
    claim: (id) => {
      claims.push(id);

      return claim();
    },
    signOut: async () => {
      throw new Error("offline");
    },
    profile: customer,
  };

  const button = (label) =>
    [...container.querySelectorAll("button")].find(
      (item) => item.textContent === label,
    );

  const click = async (label) => {
    const control = button(label);
    assert.ok(control, label);
    await act(async () => control.click());
  };

  try {
    await act(async () =>
      root.render(
        createElement(PublicChat, {
          organizerSlug: "party",
          organizerId: "organizer",
          organizerName: "Party",
        }),
      ),
    );
    await click("Chat with us");

    const anchors = container.querySelectorAll('a[href="/login"]');
    assert.equal(anchors.length, 1);
    assert.equal(
      anchors[0].dataset.loginDestination,
      "/login?guest=guest%2Fchat",
    );

    const draft = container.querySelector("textarea");
    assert.ok(draft);
    await act(async () => {
      Object.getOwnPropertyDescriptor(
        browser.HTMLTextAreaElement.prototype,
        "value",
      ).set.call(draft, "My unsent draft");
      draft.dispatchEvent(new browser.Event("input", { bubbles: true }));
      anchors[0].click();
    });
    await click("Submit sign-in");
    assert.match(container.textContent, /could not attach this conversation/);
    assert.deepEqual(claims, ["guest/chat"]);

    await act(async () => poll());
    assert.equal(polls, 1);
    assert.match(container.textContent, /could not attach this conversation/);

    await act(async () =>
      container.querySelector('[aria-label="Close chat"]').click(),
    );
    await click("Chat with us");
    assert.match(container.textContent, /could not attach this conversation/);

    await click("Sign in with another account");
    assert.match(container.textContent, /Unable to sign out/);
    assert.ok(button("Retry"));

    globalThis.guestTest.signOut = async () => {};
    await click("Sign in with another account");
    assert.ok(
      container.querySelector(
        '[role="dialog"][aria-label="Continue your conversation"]',
      ),
    );
    assert.doesNotMatch(
      container.textContent,
      /could not attach|Unable to sign out/,
    );
    assert.equal(container.querySelector("textarea")?.value, "My unsent draft");

    await click("Submit sign-in");
    let finish;
    claim = () =>
      new Promise((resolve) => {
        finish = resolve;
      });
    const retry = button("Retry");
    assert.ok(retry);
    await act(async () => {
      retry.click();
      retry.click();
    });
    assert.deepEqual(claims, ["guest/chat", "guest/chat", "guest/chat"]);
    await act(async () =>
      finish({ conversationId: "customer-chat", organizerSlug: "party" }),
    );
    assert.deepEqual(navigations, [
      "/app/messages?conversation=customer-chat&storefront=party",
    ]);
    assert.ok(!button("Retry"));

    thread = { ...thread, guest: { ...thread.guest, loginRequired: true } };
    await act(async () => poll());
    const limitLinks = container.querySelectorAll('a[href="/login"]');
    assert.equal(limitLinks.length, 2);

    for (const link of limitLinks)
      assert.equal(link.dataset.loginDestination, "/login?guest=guest%2Fchat");

    globalThis.guestTest.profile = {
      id: "admin",
      role: "admin",
      organizerMemberships: [],
    };
    await act(async () => limitLinks[1].click());
    await click("Submit sign-in");
    assert.match(container.textContent, /continued with a customer account/);
    assert.ok(!button("Retry"));
    assert.equal(claims.length, 3);
    await click("Continue to workspace");
    assert.equal(navigations.at(-1), "/app/overview");

    globalThis.guestTest.poll = async () => {
      throw new ApiError("Conversation expired", 410);
    };
    await act(async () => poll());
    thread = {
      ...thread,
      conversation: { ...thread.conversation, id: "new-chat" },
      guest: { ...thread.guest, loginRequired: false },
    };
    await click("Start a new chat");
    assert.doesNotMatch(
      container.textContent,
      /continued with a customer account/,
    );
    assert.equal(
      container.querySelector('a[href="/login"]')?.dataset.loginDestination,
      "/login?guest=new-chat",
    );
  } finally {
    await act(async () => root.unmount());
    await server.close();
    browser.close();
    await rm(cacheDir, { recursive: true, force: true });
    delete globalThis.guestTest;
  }
});
