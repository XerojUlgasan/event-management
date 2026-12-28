import assert from "node:assert/strict";

/** Puts a screen under a real SubscriptionProvider and changes its status. */
export async function subscriptionHarness(
  server,
  { createElement, act },
  id = "org",
) {
  const root = "/src/components/workspaces/organizer";
  const { SubscriptionProvider, SubscriptionNotice } =
    await server.ssrLoadModule(`${root}/subscription/SubscriptionContext.tsx`);
  const { useWriteAccess } = await server.ssrLoadModule(
    `${root}/subscription/write-access.ts`,
  );
  let status = "active";

  const member = () => ({
    id,
    name: "Synthetic Organizer",
    role: "owner",
    status,
    expiresAt: "2099-01-01T00:00:00Z",
    graceEndsAt: "2099-01-08T00:00:00Z",
  });

  const initial = member();

  const tick = () => new Promise((resolve) => setTimeout(resolve, 20));

  const wrap = (element) =>
    createElement(SubscriptionProvider, { organizerId: id, initial }, element);

  const off = (control) =>
    control.matches(":disabled") ||
    control.getAttribute("aria-disabled") === "true";

  return {
    wrap,
    off,
    SubscriptionNotice,
    gate(render) {
      const Gate = () => render(useWriteAccess());

      return wrap(createElement(Gate));
    },
    async set(next) {
      status = next;
      const original = globalThis.fetch;

      globalThis.fetch = async (input, init) => {
        const url = new URL(String(input), "http://localhost");

        if (!url.pathname.endsWith("/me")) return original(input, init);

        const profile = {
          organizerMemberships: [member()],
          organizerInquiryMemberships: [],
        };

        return Response.json({ ...profile, profile });
      };

      await act(async () => {
        globalThis.window.dispatchEvent(
          new globalThis.window.Event("clemora:subscription-inactive"),
        );
        await tick();
      });
      globalThis.fetch = original;
    },
    /** Off, with exactly one linked reason line. */
    blocked(control, reason = "Renew to continue.") {
      assert.ok(control, "missing control");
      const label = control.getAttribute("aria-label") ?? control.textContent;

      assert.equal(off(control), true, `${label} is still on`);
      const lineId = control.getAttribute("aria-describedby");

      assert.ok(lineId, `${label} has no reason`);
      const lines = control.ownerDocument.querySelectorAll(`[id="${lineId}"]`);

      assert.equal(lines.length, 1, `${label}: ${lines.length} lines`);
      assert.equal(lines[0].textContent, reason, label);
    },
    /** Click and submit the form; neither may send a write. */
    async noWrite(control) {
      const writes = [];
      const original = globalThis.fetch;
      const view = control.ownerDocument.defaultView;

      globalThis.fetch = (input, init) => {
        if ((init?.method ?? "GET") !== "GET")
          writes.push(`${init.method} ${String(input)}`);

        return original(input, init);
      };
      await act(async () => {
        const form = control.form ?? control.closest("form");

        control.click();
        form?.dispatchEvent(
          new view.Event("submit", { bubbles: true, cancelable: true }),
        );
        await tick();
      });
      globalThis.fetch = original;
      assert.deepEqual(writes, []);
    },
  };
}
