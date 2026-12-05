import assert from "node:assert/strict";
import { test } from "node:test";
import { organizerSupportingDocumentsClient } from "../../src/lib/data/ai/supporting-documents";

test("organizer document operations stay scoped and preserve request contracts", async () => {
  const originalFetch = globalThis.fetch;
  const calls: { url: string; init: RequestInit }[] = [];
  globalThis.fetch = async (url, init) => {
    calls.push({ url: String(url), init: init ?? {} });

    return new Response(JSON.stringify({ documents: [], results: [] }), {
      status: 200,
      headers: { "Content-Type": "application/json" },
    });
  };

  try {
    const client = organizerSupportingDocumentsClient("a/b");
    const file = new File(["pdf"], "test.pdf", { type: "application/pdf" });
    await client.list();
    await client.upload(file);
    await client.retry("id/1");
    await client.delete("id/1");
    await client.search("venue");

    const base =
      "http://localhost:3000/v1/organizer-workspaces/a%2Fb/supporting-documents";
    assert.deepEqual(
      calls.map(({ url, init }) => [url, init.method]),
      [
        [base, "GET"],
        [base, "POST"],
        [`${base}/id%2F1/retry`, "POST"],
        [`${base}/id%2F1`, "DELETE"],
        [`${base}/search`, "POST"],
      ],
    );
    assert.equal((calls[1].init.body as FormData).get("file"), file);
    assert.deepEqual(JSON.parse(calls[4].init.body as string), {
      query: "venue",
    });
    assert.ok(calls.every(({ init }) => init.credentials === "include"));
  } finally {
    globalThis.fetch = originalFetch;
  }
});
