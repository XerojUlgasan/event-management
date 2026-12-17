import {
  testOrganizerId,
  testOrganizerOptions,
} from "./helpers/test-organizer.js";
import {
  prepareLegacyOrganizer,
  grantLegacyAdmin,
} from "./helpers/legacy-admin-fixture.js";
import "dotenv/config";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFile, readdir } from "node:fs/promises";
import { after, before, test } from "node:test";
import { Pool } from "pg";
import { MockLanguageModelV4, MockProviderV4 } from "ai/test";
import { humanHandoffAcknowledgement } from "../src/data/messages/request-human-handoff.js";
import { threadSchema } from "../src/controllers/messages/schemas.js";
import { hashSessionToken } from "../src/utils/session.js";
import { runAssistantTurnService } from "../src/services/ai/run-assistant-turn.js";
import { setTestConfig, testDatabaseUrl } from "./helpers/set-test-config.js";

const database = `em_guest_test_${randomUUID().replaceAll("-", "")}`;

const modelId = "fixture/text-model";
let admin: Pool;
let pool: Pool;
let app: typeof import("../src/app.js").app;
let db: typeof import("../src/db/client.js").db;
let customer: { id: string; cookie: string };
let other: { id: string; cookie: string };
let team: { id: string; cookie: string };
let platformAdmin: { id: string; cookie: string };
let model: MockLanguageModelV4;
let packageId: string;

function useReply(
  text: string,
  suggestions: string[] = ["What can I do next?"],
) {
  model = new MockLanguageModelV4({
    doGenerate: async () => ({
      content: [
        {
          type: "text",
          text: JSON.stringify({
            message: text,
            suggested_replies: suggestions,
          }),
        },
      ],
      finishReason: { unified: "stop", raw: undefined },
      usage: {
        inputTokens: {
          total: 1,
          noCache: 1,
          cacheRead: undefined,
          cacheWrite: undefined,
        },
        outputTokens: { total: 1, text: 1, reasoning: undefined },
      },
      warnings: [],
    }),
  });
  globalThis.AI_SDK_DEFAULT_PROVIDER = new MockProviderV4({
    languageModels: { [modelId]: model },
  });
}

before(async () => {
  const host = process.env.DB_HOST ?? "localhost";
  assert.ok(["localhost", "127.0.0.1", "::1"].includes(host));
  const connection = {
    host,
    port: Number(process.env.DB_PORT ?? 5432),
    user: process.env.DB_USER,
    password: process.env.DB_PASSWORD,
  };
  admin = new Pool({ ...connection, database: process.env.DB_NAME });
  await admin.query(`CREATE DATABASE "${database}"`);
  pool = new Pool({ ...connection, database, options: testOrganizerOptions });
  const root = new URL("../prisma/migrations/", import.meta.url);

  for (const entry of (await readdir(root, { withFileTypes: true }))
    .filter((entry) => entry.isDirectory())
    .sort((a, b) => a.name.localeCompare(b.name))) {
    await pool.query(
      await readFile(new URL(`${entry.name}/migration.sql`, root), "utf8"),
    );
  }

  await prepareLegacyOrganizer(pool);
  await pool.query(
    "insert into ai_agent_settings (id, organizer_id) values (1, $1)",
    [testOrganizerId],
  );
  await pool.query(
    "insert into business_information (id, organizer_id) values (1, $1)",
    [testOrganizerId],
  );
  setTestConfig({ SUPABASE_DB_URL: testDatabaseUrl(database) });
  setTestConfig({ AI_GATEWAY_API_KEY: "fixture-key" });
  setTestConfig({ TEXT_MODEL: modelId });
  setTestConfig({ EMBEDDING_MODEL: "google/gemini-embedding-2" });
  useReply("Hello from AMAC AI");
  ({ app } = await import("../src/app.js"));
  ({ db } = await import("../src/db/client.js"));
  async function session(role: "customer" | "admin" | "super_admin") {
    const token = randomUUID();
    const user = await db
      .insertInto("users")
      .values({
        email: `${randomUUID()}@example.test`,
        role,
        password_hash: "unused",
      })
      .returning("id")
      .executeTakeFirstOrThrow();
    await db
      .insertInto("sessions")
      .values({
        user_id: user.id,
        token_hash: hashSessionToken(token),
        expires_at: new Date(Date.now() + 3600000),
      })
      .execute();

    if (role === "admin") await grantLegacyAdmin(pool, user.id);

    return { id: user.id, cookie: `em_session=${token}` };
  }
  customer = await session("customer");
  other = await session("customer");
  team = await session("admin");
  platformAdmin = await session("super_admin");
  packageId = (
    await db
      .insertInto("packages")
      .values({
        slug: `ai-context-${randomUUID()}`,
        name: "Private package marker",
        max_guests: 100,
        price: 1000,
      })
      .returning("id")
      .executeTakeFirstOrThrow()
  ).id;
});

after(async () => {
  delete globalThis.AI_SDK_DEFAULT_PROVIDER;
  await db?.destroy();
  await pool?.end();

  if (admin) {
    // Let closing pool sockets finish instead of force-terminating them after end().
    await admin.query(`DROP DATABASE IF EXISTS "${database}"`);
    await admin.end();
  }
});

function call(path: string, cookie: string, body?: unknown) {
  return app.request(`/v1${path}`, {
    method: body === undefined ? "GET" : "POST",
    headers: {
      Cookie: cookie,
      ...(body === undefined ? {} : { "Content-Type": "application/json" }),
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
}

async function read(response: Response, status: number) {
  const value: any = await response.json();
  assert.equal(response.status, status, JSON.stringify(value));

  return value;
}

async function guest(cookie = "", organizerSlug = "test-organizer") {
  const response = await call("/guest/conversation", cookie, { organizerSlug });
  const value = await read(response, 200);

  return {
    ...value,
    cookie: response.headers.get("set-cookie")!.split(";")[0],
  };
}

function send(
  thread: any,
  body = "Hello",
  requestId = randomUUID(),
  cookie = thread.cookie,
) {
  return call(
    `/guest/conversations/${thread.conversation.id}/messages`,
    cookie,
    { body, requestId },
  );
}

async function expired(thread: any) {
  const id = thread.conversation.id;
  await pool.query(
    "UPDATE conversations SET created_at = clock_timestamp() - interval '25 hours' WHERE id = $1",
    [id],
  );
  await pool.query(
    "UPDATE messages SET created_at = clock_timestamp() - interval '25 hours' WHERE conversation_id = $1",
    [id],
  );
}

test("bootstrap issues opaque httponly cookies, rejects caller-chosen identities, and reuses one active conversation under concurrency", async () => {
  const first = await guest("em_guest=attacker-chosen");
  assert.match(first.cookie, /^em_guest=[A-Za-z0-9_-]{43}$/);
  assert.equal(first.conversation.customerId, null);
  assert.equal(first.conversation.customerEmail, null);
  assert.equal(first.conversation.customerName, "Guest");
  threadSchema.parse(first);

  const results = await Promise.all(
    Array.from({ length: 8 }, () => guest(first.cookie)),
  );

  assert.ok(
    results.every((result) => result.conversation.id === first.conversation.id),
  );
  assert.equal(
    (
      await db
        .selectFrom("conversations")
        .select("id")
        .where("guest_identity_id", "is not", null)
        .execute()
    ).length,
    1,
  );
  const unknown = await guest(`em_guest=${"A".repeat(43)}`);
  assert.notEqual(unknown.cookie, `em_guest=${"A".repeat(43)}`);
});

for (const operation of ["read", "bootstrap"] as const) {
  test(`${operation} refreshes activity after waiting for a conversation lock`, async () => {
    const thread = await guest();
    const id = thread.conversation.id;
    await expired(thread);
    const client = await pool.connect();

    try {
      await client.query("BEGIN");
      await client.query(
        "SELECT id FROM conversations WHERE id = $1 FOR UPDATE",
        [id],
      );
      const pending =
        operation === "read"
          ? call(`/guest/conversations/${id}`, thread.cookie)
          : call("/guest/conversation", thread.cookie, {
              organizerSlug: "test-organizer",
            });
      const deadline = Date.now() + 5000;
      let blocked = false;
      const {
        rows: [{ pid }],
      } = await client.query<{ pid: number }>("SELECT pg_backend_pid() AS pid");

      while (Date.now() < deadline) {
        const result = await pool.query(
          "SELECT EXISTS (SELECT 1 FROM pg_stat_activity WHERE $1 = ANY(pg_blocking_pids(pid))) AS blocked",
          [pid],
        );

        if (result.rows[0].blocked) {
          blocked = true;
          break;
        }

        await new Promise((resolve) => setTimeout(resolve, 10));
      }

      assert.ok(blocked, "request must wait for the locked conversation");
      await client.query(
        "INSERT INTO messages (conversation_id, sender_role, body) VALUES ($1, 'assistant', 'Recent reply')",
        [id],
      );
      await client.query("COMMIT");
      const response = await read(await pending, 200);
      assert.equal(response.conversation.id, id);
      assert.equal(response.messages.at(-1).body, "Recent reply");
    } finally {
      await client.query("ROLLBACK").catch(() => {});
      client.release();
    }
  });
}

test("guest browse and suggested replies survive a thread read and replay without running tools twice", async () => {
  useReply("Browse our packages and services below.", [
    "Show me wedding packages",
  ]);
  const generate = model.doGenerate.bind(model);
  model.doGenerate = async (...args) => {
    const result = await generate(...args);

    if (model.doGenerateCalls.length > 1) return result;

    return {
      ...result,
      content: [
        {
          type: "tool-call",
          toolCallId: "guest-catalog-browse",
          toolName: "attachCatalogBrowse",
          input: JSON.stringify({ categories: ["services", "packages"] }),
        },
      ],
      finishReason: { unified: "tool-calls", raw: undefined },
    };
  };
  const thread = await guest();
  const requestId = randomUUID();
  const prompt = "Can I browse your catalog?";
  const response = await read(await send(thread, prompt, requestId), 201);
  const reply = response.assistantMessage;
  assert.ok(reply);
  assert.deepEqual(reply.catalogBrowse, ["packages", "services"]);
  assert.deepEqual(reply.suggestedReplies, ["Show me wedding packages"]);
  assert.equal(reply.catalogRecommendations, undefined);
  assert.equal(response.message.catalogBrowse, undefined);

  const row = await db
    .selectFrom("ai_tool_calls")
    .selectAll()
    .where("customer_message_id", "=", response.message.id)
    .executeTakeFirstOrThrow();
  assert.equal(row.tool_name, "attachCatalogBrowse");
  assert.equal(row.status, "succeeded");
  assert.equal(row.assistant_message_id, reply.id);
  assert.deepEqual(row.output, {
    status: "attached",
    categories: ["packages", "services"],
  });

  const replay = await read(await send(thread, prompt, requestId), 201);
  assert.deepEqual(replay.assistantMessage, reply);
  const history = threadSchema.parse(
    await read(
      await call(
        `/guest/conversations/${thread.conversation.id}`,
        thread.cookie,
      ),
      200,
    ),
  );
  const saved = history.messages.at(-1);
  assert.equal(saved?.id, reply.id);
  assert.deepEqual(saved?.catalogBrowse, reply.catalogBrowse);
  assert.deepEqual(saved?.suggestedReplies, reply.suggestedReplies);
  assert.equal(model.doGenerateCalls.length, 2);
  const calls = await db
    .selectFrom("ai_tool_calls")
    .select("id")
    .where("customer_message_id", "=", response.message.id)
    .execute();
  assert.equal(calls.length, 1);
});

test("guest recommendations and suggested replies survive a thread read and replay without running tools twice", async () => {
  useReply("Here are the catalog options", ["Tell me about the first option"]);
  const generate = model.doGenerate.bind(model);
  model.doGenerate = async (...args) => {
    const result = await generate(...args);

    const step = model.doGenerateCalls.length;

    if (step > 2) return result;

    return {
      ...result,
      content: [
        {
          type: "tool-call",
          toolCallId:
            step === 1 ? "guest-catalog-call" : "guest-catalog-attachment",
          toolName:
            step === 1 ? "searchPublicCatalog" : "attachCatalogRecommendations",
          input: JSON.stringify(
            step === 1
              ? { catalogType: "package" }
              : { items: [{ catalogType: "package", id: packageId }] },
          ),
        },
      ],
      finishReason: { unified: "tool-calls", raw: undefined },
    };
  };
  const thread = await guest();
  const requestId = randomUUID();
  const prompt = "Recommend a package under PHP 3,000 for 50 people";
  const response = await read(await send(thread, prompt, requestId), 201);
  assert.ok(response.assistantMessage);
  assert.equal(response.assistantMessage.catalogBrowse, undefined);
  assert.equal(
    response.assistantMessage.catalogRecommendations?.[0]?.id,
    packageId,
  );
  const row = await db
    .selectFrom("ai_tool_calls")
    .selectAll()
    .where("customer_message_id", "=", response.message.id)
    .where("tool_name", "=", "searchPublicCatalog")
    .executeTakeFirstOrThrow();
  assert.equal(row.tool_name, "searchPublicCatalog");
  assert.equal(row.tool_call_id, "guest-catalog-call");
  assert.equal(row.assistant_message_id, response.assistantMessage.id);
  const message = await db
    .selectFrom("messages")
    .select("sender_id")
    .where("id", "=", row.customer_message_id)
    .executeTakeFirstOrThrow();
  assert.equal(message.sender_id, null);
  const replay = await read(await send(thread, prompt, requestId), 201);
  assert.deepEqual(
    replay.assistantMessage.catalogRecommendations,
    response.assistantMessage.catalogRecommendations,
  );
  const restored = threadSchema.parse(
    await read(
      await call(
        `/guest/conversations/${thread.conversation.id}`,
        thread.cookie,
      ),
      200,
    ),
  );
  assert.deepEqual(
    restored.messages.at(-1)?.catalogRecommendations,
    response.assistantMessage.catalogRecommendations,
  );
  assert.deepEqual(response.assistantMessage.suggestedReplies, [
    "Tell me about the first option",
  ]);
  assert.deepEqual(
    replay.assistantMessage.suggestedReplies,
    response.assistantMessage.suggestedReplies,
  );
  assert.deepEqual(
    restored.messages.at(-1)?.suggestedReplies,
    response.assistantMessage.suggestedReplies,
  );
  assert.equal(model.doGenerateCalls.length, 3);
  assert.equal(
    (
      await db
        .selectFrom("ai_tool_calls")
        .select("id")
        .where("customer_message_id", "=", response.message.id)
        .execute()
    ).length,
    2,
  );
});

test("guests receive public catalog details as Markdown with owned audit records", async () => {
  useReply("Here are the package details");
  const generate = model.doGenerate.bind(model);
  model.doGenerate = async (...args) => {
    const result = await generate(...args);

    if (model.doGenerateCalls.length !== 1) return result;

    return {
      ...result,
      content: [
        {
          type: "tool-call",
          toolCallId: "guest-detail-call",
          toolName: "getPublicCatalogItem",
          input: JSON.stringify({ catalogType: "package", id: packageId }),
        },
      ],
      finishReason: { unified: "tool-calls", raw: undefined },
    };
  };
  const thread = await guest();
  const requestId = randomUUID();
  const result = await read(
    await send(thread, "Read package details", requestId),
    201,
  );
  assert.ok(result.assistantMessage);

  const toolMessage = model.doGenerateCalls[1].prompt.find(
    (message) => message.role === "tool",
  );

  assert.ok(toolMessage);

  const part = toolMessage.content.find((item) => item.type === "tool-result");

  assert.ok(part && part.type === "tool-result");
  assert.equal(part.output.type, "text");

  if (part.output.type !== "text") throw new Error("Expected Markdown detail");

  assert.match(part.output.value, /PHP 1000 per package/);
  const record = await db
    .selectFrom("ai_tool_calls")
    .selectAll()
    .where("customer_message_id", "=", result.message.id)
    .executeTakeFirstOrThrow();
  assert.equal(record.tool_name, "getPublicCatalogItem");
  assert.equal(record.status, "succeeded");
  assert.equal(record.assistant_message_id, result.assistantMessage.id);
  await read(await send(thread, "Read package details", requestId), 201);
  assert.equal(model.doGenerateCalls.length, 2);
});

test("guests can use current public business information in a reply", async () => {
  await pool.query(
    "UPDATE business_information SET information = $1 WHERE id = 1",
    [
      JSON.stringify({
        about: { name: "Clemora Events" },
        contact: { phone: "12345" },
      }),
    ],
  );
  useReply("unused");
  const generate = model.doGenerate.bind(model);
  model.doGenerate = async (...args) => {
    const result = await generate(...args);

    if (model.doGenerateCalls.length === 1)
      return {
        ...result,
        content: [
          {
            type: "tool-call",
            toolCallId: "guest-business",
            toolName: "getBusinessInformation",
            input: "{}",
          },
        ],
        finishReason: { unified: "tool-calls", raw: undefined },
      };

    const toolMessage = args[0].prompt.find(
      (message) => message.role === "tool",
    );

    assert.ok(toolMessage);

    const part = toolMessage.content.find(
      (item) =>
        item.type === "tool-result" &&
        item.toolName === "getBusinessInformation",
    );

    assert.ok(
      part && part.type === "tool-result" && part.output.type === "json",
    );
    assert.deepEqual(part.output.value, {
      status: "found",
      information: { name: "Clemora Events", phone: "12345" },
    });
    const value = part.output.value as {
      information: { name: string; phone: string };
    };

    return {
      ...result,
      content: [
        {
          type: "text",
          text: JSON.stringify({
            message: `${value.information.name}: ${value.information.phone}`,
            suggested_replies: [],
          }),
        },
      ],
    };
  };
  const thread = await guest();
  const sent = await read(await send(thread, "How can I contact you?"), 201);
  assert.equal(sent.assistantMessage?.body, "Clemora Events: 12345");
  const audit = await db
    .selectFrom("ai_tool_calls")
    .selectAll()
    .where("customer_message_id", "=", sent.message.id)
    .executeTakeFirstOrThrow();
  assert.equal(audit.tool_name, "getBusinessInformation");
  assert.equal(audit.status, "succeeded");
  assert.deepEqual(audit.input, {});
  assert.deepEqual(audit.output, {
    status: "found",
    fields: ["name", "phone"],
  });
  assert.equal(audit.assistant_message_id, sent.assistantMessage.id);
});

test("guest turns can select supporting document search and audit the result", async () => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async () =>
    Response.json({
      embeddings: [[1, ...Array<number>(767).fill(0)]],
      warnings: [],
    });

  try {
    useReply("I checked the supporting documents.");
    const generate = model.doGenerate.bind(model);
    model.doGenerate = async (...args) => {
      const result = await generate(...args);

      if (model.doGenerateCalls.length !== 1) return result;

      return {
        ...result,
        content: [
          {
            type: "tool-call",
            toolCallId: "guest-document-call",
            toolName: "searchSupportingDocuments",
            input: JSON.stringify({ query: "venue access" }),
          },
        ],
        finishReason: { unified: "tool-calls", raw: undefined },
      };
    };
    const response = await read(
      await send(await guest(), "Search the venue handbook"),
      201,
    );
    assert.ok(response.assistantMessage);
    assert.ok(
      model.doGenerateCalls[0].tools?.some(
        ({ name }) => name === "searchSupportingDocuments",
      ),
    );
    assert.match(
      JSON.stringify(model.doGenerateCalls[1].prompt),
      /"results":\[\]/,
    );
    const row = await db
      .selectFrom("ai_tool_calls")
      .selectAll()
      .where("customer_message_id", "=", response.message.id)
      .executeTakeFirstOrThrow();
    assert.equal(row.tool_name, "searchSupportingDocuments");
    assert.equal(row.status, "succeeded");
    assert.equal(row.assistant_message_id, response.assistantMessage.id);
    assert.deepEqual((row.output as { matches: unknown[] }).matches, []);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("guests can answer directly and receive public catalog and handoff tools", async () => {
  useReply("Hello from AMAC AI");
  const thread = await guest();
  const response = await read(await send(thread, "Hello"), 201);
  assert.equal(response.assistantError, null);
  assert.equal(response.assistantMessage?.body, "Hello from AMAC AI");
  assert.equal(model.doGenerateCalls.length, 1);
  assert.deepEqual(model.doGenerateCalls[0].toolChoice, { type: "auto" });
  assert.deepEqual(
    model.doGenerateCalls[0].tools?.map((entry) => entry.name).sort(),
    [
      "attachCatalogBrowse",
      "attachCatalogRecommendations",
      "getBusinessInformation",
      "getPublicCatalogItem",
      "requestHumanHandoff",
      "searchPublicCatalog",
      "searchSupportingDocuments",
      "updateBookingDraft",
      "updateConversationMemory",
    ].sort(),
  );
  const calls = await db
    .selectFrom("ai_tool_calls")
    .select("id")
    .where("customer_message_id", "=", response.message.id)
    .execute();
  assert.equal(calls.length, 0);
});

test("guest draft tool cannot write after the conversation is claimed", async () => {
  let release!: () => void;
  let entered!: () => void;

  const held = new Promise<void>((resolve) => {
    release = resolve;
  });

  const started = new Promise<void>((resolve) => {
    entered = resolve;
  });

  useReply("unused");
  const generate = model.doGenerate.bind(model);
  model.doGenerate = async (...args) => {
    const result = await generate(...args);

    if (model.doGenerateCalls.length !== 1) return result;

    entered();
    await held;

    return {
      ...result,
      content: [
        {
          type: "tool-call",
          toolCallId: "delayed-draft",
          toolName: "updateBookingDraft",
          input: JSON.stringify({ eventType: "Birthday" }),
        },
      ],
      finishReason: { unified: "tool-calls", raw: undefined },
    };
  };
  const thread = await guest();
  const pending = send(thread, "Please plan a birthday");
  await started;
  await read(
    await call(
      `/guest/conversations/${thread.conversation.id}/claim`,
      `${customer.cookie}; ${thread.cookie}`,
      {},
    ),
    200,
  );
  release();
  await read(await pending, 201);
  const row = await pool.query(
    "SELECT 1 FROM conversations WHERE id = $1 AND booking_request_id IS NOT NULL",
    [thread.conversation.id],
  );
  assert.equal(row.rowCount, 0);
});

test("a guest turn waiting on claim cannot read a customer's new draft", async () => {
  useReply("Continuing");
  const thread = await guest();
  const id = thread.conversation.id;
  const original = await db
    .selectFrom("conversations")
    .select(["guest_identity_id", "ai_version"])
    .where("id", "=", id)
    .executeTakeFirstOrThrow();
  const message = await db
    .insertInto("messages")
    .values({
      conversation_id: id,
      sender_id: null,
      sender_role: "customer",
      guest_origin: true,
      body: "Please help",
    })
    .returning("id")
    .executeTakeFirstOrThrow();
  const marker = `private-${randomUUID()}`;
  const client = await pool.connect();

  try {
    await client.query("BEGIN");
    await client.query(
      "SELECT id FROM conversations WHERE id = $1 FOR UPDATE",
      [id],
    );
    await client.query(
      "UPDATE conversations SET customer_id = $2, claimed_guest_identity_id = guest_identity_id, guest_identity_id = NULL WHERE id = $1",
      [id, customer.id],
    );
    const draft = await client.query(
      "INSERT INTO booking_requests (customer_id, event_type, submitted_at, reference) VALUES ($1, $2, NULL, $3) RETURNING id",
      [customer.id, marker, `BR-${randomUUID()}`],
    );
    await client.query(
      "UPDATE conversations SET booking_request_id = $2 WHERE id = $1",
      [id, draft.rows[0].id],
    );
    const {
      rows: [{ pid }],
    } = await client.query<{ pid: number }>("SELECT pg_backend_pid() AS pid");
    const pending = runAssistantTurnService({
      db,
      conversationId: id,
      customerId: null,
      customerMessageId: message.id,
      aiVersion: original.ai_version,
      guestIdentityId: original.guest_identity_id!,
    });
    let blocked = false;
    const deadline = Date.now() + 5000;

    while (Date.now() < deadline && !blocked) {
      const result = await pool.query(
        "SELECT EXISTS (SELECT 1 FROM pg_stat_activity WHERE $1 = ANY(pg_blocking_pids(pid))) AS blocked",
        [pid],
      );
      blocked = result.rows[0].blocked;

      if (!blocked) await new Promise((resolve) => setTimeout(resolve, 20));
    }

    assert.ok(blocked);
    await client.query("COMMIT");
    await pending;
    assert.doesNotMatch(
      JSON.stringify(model.doGenerateCalls[0].prompt),
      new RegExp(marker),
    );
    assert.ok(
      !model.doGenerateCalls[0].tools?.some(
        (entry) => entry.name === "updateBookingDraft",
      ),
    );
  } finally {
    await client.query("ROLLBACK");
    client.release();
  }
});

test("guest conversation memory follows the conversation through claim", async () => {
  const marker = `guest-memory-${randomUUID()}`;
  useReply("Remembered");
  const generate = model.doGenerate.bind(model);
  model.doGenerate = async (...args) => {
    const result = await generate(...args);

    if (model.doGenerateCalls.length !== 1) return result;

    return {
      ...result,
      content: [
        {
          type: "tool-call",
          toolCallId: "guest-memory",
          toolName: "updateConversationMemory",
          input: JSON.stringify({ markdown: marker }),
        },
      ],
      finishReason: { unified: "tool-calls", raw: undefined },
    };
  };
  const thread = await guest();
  const id = thread.conversation.id;
  const sent = await read(
    await send(thread, "Please remember my preference"),
    201,
  );
  assert.ok(sent.assistantMessage);
  const row = await pool.query<{ conversation_memory: string | null }>(
    "SELECT conversation_memory FROM conversations WHERE id = $1",
    [id],
  );
  assert.equal(row.rows[0].conversation_memory, marker);
  assert.doesNotMatch(JSON.stringify(sent), new RegExp(marker));
  await read(
    await call(
      `/guest/conversations/${id}/claim`,
      `${customer.cookie}; ${thread.cookie}`,
      {},
    ),
    200,
  );
  useReply("Continuing");
  const response = await read(
    await call("/messages/conversation/messages", customer.cookie, {
      conversationId: id,
      body: "Continue",
    }),
    201,
  );
  assert.ok(response.assistantMessage);
  assert.match(
    JSON.stringify(model.doGenerateCalls[0].prompt),
    new RegExp(marker),
  );
  assert.doesNotMatch(JSON.stringify(response), new RegExp(marker));
});

test("five customer writes and five AI replies are allowed; sixth is readable login_required; replay never calls provider again", async () => {
  useReply("Guest reply");
  const thread = await guest();
  let fifth: any;
  const requestId = randomUUID();

  for (let index = 0; index < 5; index++) {
    const result = await read(
      await send(
        thread,
        `Question ${index}`,
        index === 4 ? requestId : randomUUID(),
      ),
      201,
    );
    assert.equal(result.guest.remainingMessages, 4 - index);
    assert.equal(result.assistantMessage?.body, "Guest reply");
    assert.equal(
      Date.parse(result.guest.expiresAt),
      Date.parse(result.assistantMessage.createdAt) + 24 * 60 * 60 * 1000,
    );
    fifth = result;
  }

  assert.equal(fifth.guest.loginRequired, true);
  assert.equal(fifth.message.id, requestId);
  assert.equal(fifth.message.processing, null);
  assert.equal(
    (
      await db
        .selectFrom("background_jobs")
        .select("id")
        .where("dedupe_key", "=", requestId)
        .execute()
    ).length,
    0,
  );
  assert.equal(model.doGenerateCalls.length, 5);
  const replay = await read(await send(thread, "Question 4", requestId), 201);
  assert.equal(replay.message.id, fifth.message.id);
  assert.equal(replay.assistantMessage.id, fifth.assistantMessage.id);
  assert.equal(model.doGenerateCalls.length, 5);
  assert.equal(
    (await read(await send(thread, "Sixth"), 409)).code,
    "login_required",
  );
  assert.equal(
    (await read(await send(thread, "Changed", requestId), 409)).code,
    "request_conflict",
  );
  const readable = await read(
    await call(`/guest/conversations/${thread.conversation.id}`, thread.cookie),
    200,
  );
  assert.equal(readable.messages.length, 10);
  assert.equal("status" in readable.conversation, false);
  const provenance = await db
    .selectFrom("messages")
    .select(["sender_id", "guest_origin"])
    .where("conversation_id", "=", thread.conversation.id)
    .where("sender_role", "=", "customer")
    .execute();
  assert.ok(
    provenance.every((row) => row.sender_id === null && row.guest_origin),
  );
  const prompt = JSON.stringify(model.doGenerateCalls[0].prompt);
  assert.ok(!prompt.includes("Private package marker"));
  assert.ok(prompt.includes("bookingRequest"));
});

test("quota races serialize and concurrent request replays create one history entry and provider call", async () => {
  useReply("Race reply");
  const thread = await guest();
  const requestId = randomUUID();

  const duplicates = await Promise.all(
    Array.from({ length: 5 }, () => send(thread, "Same request", requestId)),
  );

  const values = await Promise.all(
    duplicates.map((response) => read(response, 201)),
  );

  assert.equal(new Set(values.map((value) => value.message.id)).size, 1);
  assert.equal(values[0].message.id, requestId);
  assert.ok(values.every((value) => value.guest.customerMessageCount === 1));
  assert.equal(model.doGenerateCalls.length, 1);

  const responses = await Promise.all(
    Array.from({ length: 8 }, (_, index) =>
      send(thread, `Concurrent ${index}`),
    ),
  );

  assert.equal(
    responses.filter((response) => response.status === 201).length,
    4,
  );
  assert.equal(
    responses.filter((response) => response.status === 409).length,
    4,
  );
  assert.equal(
    (
      await db
        .selectFrom("messages")
        .select("id")
        .where("conversation_id", "=", thread.conversation.id)
        .where("sender_role", "=", "customer")
        .execute()
    ).length,
    5,
  );
});

test("guest request IDs preserve historical reservations and reject global collisions without consuming quota", async () => {
  useReply("Collision test reply");
  const first = await guest();
  const second = await guest();
  const oldRequestId = randomUUID();
  const oldMessageId = randomUUID();
  await db
    .insertInto("messages")
    .values({
      id: oldMessageId,
      conversation_id: first.conversation.id,
      sender_id: null,
      sender_role: "customer",
      guest_origin: true,
      body: "Historical guest message",
    })
    .execute();
  await db
    .insertInto("guest_message_requests")
    .values({
      conversation_id: first.conversation.id,
      request_id: oldRequestId,
      message_id: oldMessageId,
      completed: true,
    })
    .execute();
  await db
    .updateTable("conversations")
    .set({ guest_customer_message_count: 1 })
    .where("id", "=", first.conversation.id)
    .execute();
  const historical = await read(
    await send(first, "Historical guest message", oldRequestId),
    201,
  );
  assert.equal(historical.message.id, oldMessageId);
  assert.equal(historical.guest.customerMessageCount, 1);
  assert.equal(model.doGenerateCalls.length, 0);

  const customerConversation = await db
    .insertInto("conversations")
    .values({ organizer_id: testOrganizerId, customer_id: customer.id })
    .returning("id")
    .executeTakeFirstOrThrow();
  const signedId = randomUUID();
  await db
    .insertInto("messages")
    .values({
      id: signedId,
      conversation_id: customerConversation.id,
      sender_id: customer.id,
      sender_role: "customer",
      body: "Private signed message",
    })
    .execute();
  const signedCollision = await read(
    await send(second, "Attempt", signedId),
    409,
  );
  assert.equal(signedCollision.code, "request_conflict");
  assert.ok(
    !JSON.stringify(signedCollision).includes("Private signed message"),
  );
  assert.equal(
    (
      await db
        .selectFrom("conversations")
        .select("guest_customer_message_count")
        .where("id", "=", second.conversation.id)
        .executeTakeFirstOrThrow()
    ).guest_customer_message_count,
    0,
  );

  const sharedId = randomUUID();
  const collisions = await Promise.all([
    send(first, "Guest collision", sharedId),
    send(second, "Guest collision", sharedId),
  ]);
  assert.deepEqual(
    collisions.map((response) => response.status).sort(),
    [201, 409],
  );
  const conflict = await read(
    collisions[collisions[0].status === 409 ? 0 : 1],
    409,
  );
  assert.equal(conflict.code, "request_conflict");
  const counts = await db
    .selectFrom("conversations")
    .select(["id", "guest_customer_message_count"])
    .where("id", "in", [first.conversation.id, second.conversation.id])
    .execute();
  const loserId =
    collisions[0].status === 409
      ? first.conversation.id
      : second.conversation.id;
  assert.equal(
    counts.find((row) => row.id === loserId)?.guest_customer_message_count,
    loserId === first.conversation.id ? 1 : 0,
  );
  assert.equal(model.doGenerateCalls.length, 1);
  assert.equal(
    (
      await db
        .selectFrom("messages")
        .select("id")
        .where("id", "=", sharedId)
        .execute()
    ).length,
    1,
  );
});

test("provider failure is persisted and replay does not make another call or lose the saved message", async () => {
  useReply("unused");
  let calls = 0;
  model.doGenerate = async () => {
    calls++;
    throw Error("fixture failure");
  };
  const thread = await guest();
  const requestId = randomUUID();
  const first = await read(await send(thread, "Save me", requestId), 201);
  assert.equal(first.assistantMessage, null);
  assert.ok(first.assistantError);
  const replay = await read(await send(thread, "Save me", requestId), 201);
  assert.equal(replay.message.id, first.message.id);
  assert.equal(replay.assistantError, first.assistantError);
  assert.equal(calls, 1);
});

test("reads and AI preferences do not extend inactivity; messages from customer, assistant and admin do; expiration starts a fresh five", async () => {
  useReply("Sliding reply");
  const thread = await guest();
  const id = thread.conversation.id;
  const activity = new Date(Date.now() - 23 * 3600000);
  const early = new Date(activity.getTime() + 24 * 3600000);
  await db
    .updateTable("conversations")
    .set({ created_at: activity })
    .where("id", "=", id)
    .execute();
  const readThread = await read(
    await call(`/guest/conversations/${id}`, thread.cookie),
    200,
  );
  assert.equal(readThread.guest.expiresAt, early.toISOString());
  await db
    .insertInto("messages")
    .values({
      conversation_id: id,
      sender_role: "customer",
      guest_origin: true,
      body: "Earlier guest message",
      created_at: activity,
    })
    .execute();
  await read(
    await app.request(`/v1/admin/conversations/${id}/ai`, {
      method: "PATCH",
      headers: { Cookie: team.cookie, "Content-Type": "application/json" },
      body: JSON.stringify({ aiEnabled: false, expectedAiVersion: 0 }),
    }),
    200,
  );
  assert.equal(
    (await read(await call(`/guest/conversations/${id}`, thread.cookie), 200))
      .guest.expiresAt,
    early.toISOString(),
  );
  const sent = await read(await send(thread), 201);
  assert.ok(Date.parse(sent.guest.expiresAt) > early.getTime());
  await read(
    await call(`/admin/conversations/${id}/messages`, team.cookie, {
      body: "Team reply",
    }),
    201,
  );
  const row = await db
    .selectFrom("conversations")
    .selectAll()
    .where("id", "=", id)
    .executeTakeFirstOrThrow();
  const afterAdmin = await read(
    await call(`/guest/conversations/${id}`, thread.cookie),
    200,
  );
  assert.ok(Date.parse(afterAdmin.guest.expiresAt) > early.getTime());
  assert.equal(row.created_at.toISOString(), activity.toISOString());
  await expired(thread);
  assert.equal(
    (await read(await call(`/guest/conversations/${id}`, thread.cookie), 410))
      .code,
    "guest_expired",
  );
  assert.equal((await read(await send(thread), 410)).code, "guest_expired");
  await read(
    await call(`/admin/conversations/${id}/messages`, team.cookie, {
      body: "Too late",
    }),
    409,
  );
  const replacement = await guest(thread.cookie);
  assert.notEqual(replacement.conversation.id, id);
  assert.equal(replacement.guest.remainingMessages, 5);
  assert.equal(replacement.cookie, thread.cookie);

  const replacements = await Promise.all(
    Array.from({ length: 6 }, () => guest(thread.cookie)),
  );

  assert.ok(
    replacements.every(
      (value) => value.conversation.id === replacement.conversation.id,
    ),
  );
});

test("admin inbox includes guests without fabricated email and normal admin response takes over", async () => {
  useReply("AI reply");
  const thread = await guest();
  await read(await send(thread), 201);
  const list = await read(
    await call("/admin/conversations?limit=50", team.cookie),
    200,
  );

  const entry = list.conversations.find(
    (value: any) => value.id === thread.conversation.id,
  );

  assert.equal(entry.customerName, "Guest");
  assert.equal(entry.customerEmail, null);
  const result = await read(
    await call(
      `/admin/conversations/${thread.conversation.id}/messages`,
      team.cookie,
      { body: "Human reply" },
    ),
    201,
  );
  assert.equal(result.aiEnabled, false);
  const count = model.doGenerateCalls.length;
  const next = await read(await send(thread, "Thanks"), 201);
  assert.equal(next.assistantMessage, null);
  assert.equal(model.doGenerateCalls.length, count);
});

test("claim requires both cookies, preserves IDs/history/provenance, revokes guest reads and writes, and is account-bound idempotent", async () => {
  useReply("Claim reply");
  const thread = await guest();
  const id = thread.conversation.id;
  const sent = await read(await send(thread), 201);
  const path = `/guest/conversations/${id}/claim`;
  await read(await call(path, thread.cookie, {}), 401);
  await read(await call(path, customer.cookie, {}), 404);
  await read(
    await call(path, `${platformAdmin.cookie}; ${thread.cookie}`, {}),
    403,
  );

  const claims = await Promise.all(
    Array.from({ length: 4 }, () =>
      call(path, `${customer.cookie}; ${thread.cookie}`, {}),
    ),
  );

  for (const response of claims)
    assert.equal((await read(response, 200)).conversationId, id);

  await read(await call(path, `${other.cookie}; ${thread.cookie}`, {}), 404);
  await read(await call(`/guest/conversations/${id}`, thread.cookie), 404);
  await read(await send(thread), 404);
  const owned = await read(
    await call(`/messages/conversations/${id}`, customer.cookie),
    200,
  );
  assert.equal(owned.conversation.customerId, customer.id);
  assert.equal(owned.messages[0].id, sent.message.id);
  assert.equal(owned.messages[0].senderId, null);
  assert.equal(owned.messages[0].senderName, "Guest");
  await expired(thread);
  await read(await call(`/messages/conversations/${id}`, customer.cookie), 200);
  await read(
    await call("/messages/conversation/messages", customer.cookie, {
      conversationId: id,
      body: "Still available after claim",
    }),
    201,
  );
  await read(await call(`/messages/conversations/${id}`, other.cookie), 404);
  assert.equal((await guest(thread.cookie)).messages.length, 0);
  const row = await db
    .selectFrom("conversations")
    .selectAll()
    .where("id", "=", id)
    .executeTakeFirstOrThrow();
  assert.equal(row.guest_identity_id, null);
});

test("claim races choose one account; expired chats cannot be claimed", async () => {
  const thread = await guest();
  const path = `/guest/conversations/${thread.conversation.id}/claim`;

  const results = await Promise.all(
    [customer, other].map((account) =>
      call(path, `${account.cookie}; ${thread.cookie}`, {}),
    ),
  );

  assert.deepEqual(
    results.map((response) => response.status).sort(),
    [200, 404],
  );
  const old = await guest();
  await expired(old);
  assert.equal(
    (
      await read(
        await call(
          `/guest/conversations/${old.conversation.id}/claim`,
          `${customer.cookie}; ${old.cookie}`,
          {},
        ),
        410,
      )
    ).code,
    "guest_expired",
  );
});

test("in-flight guest AI remains guest-scoped after claim; takeover suppresses it and pending replay never duplicates calls", async () => {
  let release!: () => void;
  let entered!: () => void;

  const enteredPromise = new Promise<void>((resolve) => {
    entered = resolve;
  });

  const held = new Promise<void>((resolve) => {
    release = resolve;
  });

  useReply("unused");
  let calls = 0;
  let capturedPrompt: unknown;
  let capturedTools: unknown;
  model.doGenerate = async (options) => {
    calls++;
    capturedPrompt = options.prompt;
    capturedTools = options.tools;
    entered();
    await held;

    return {
      content: [
        {
          type: "text",
          text: JSON.stringify({
            message: "Delayed guest reply",
            suggested_replies: ["Tell me more."],
          }),
        },
      ],
      finishReason: { unified: "stop", raw: undefined },
      usage: {
        inputTokens: {
          total: 1,
          noCache: 1,
          cacheRead: undefined,
          cacheWrite: undefined,
        },
        outputTokens: { total: 1, text: 1, reasoning: undefined },
      },
      warnings: [],
    };
  };
  const thread = await guest();
  const id = thread.conversation.id;
  const requestId = randomUUID();
  const pending = send(thread, "First guest question", requestId);
  await enteredPromise;
  const replay = await read(
    await send(thread, "First guest question", requestId),
    201,
  );
  assert.equal(replay.assistantMessage, null);
  await read(
    await call(
      `/guest/conversations/${id}/claim`,
      `${customer.cookie}; ${thread.cookie}`,
      {},
    ),
    200,
  );
  release();
  const completed = await read(await pending, 201);
  assert.equal(completed.assistantMessage.body, "Delayed guest reply");
  const prompt = JSON.stringify(capturedPrompt);
  assert.ok(!prompt.includes("Private package marker"));
  assert.doesNotMatch(
    JSON.stringify(capturedTools),
    /getMyPackage|getLatestQuotation|getBookingDetails/,
  );
  const owned = await read(
    await call(`/messages/conversations/${id}`, customer.cookie),
    200,
  );
  assert.equal(owned.messages.length, 2);
  assert.equal(calls, 1);
});

test("guest takeover invalidates a delayed AI reply through an off/on cycle without extending expiry", async () => {
  let release!: () => void;
  let entered!: () => void;
  let calls = 0;

  const started = new Promise<void>((resolve) => {
    entered = resolve;
  });

  const held = new Promise<void>((resolve) => {
    release = resolve;
  });

  useReply("unused");
  model.doGenerate = async () => {
    calls++;
    entered();
    await held;

    return {
      content: [
        {
          type: "text",
          text: JSON.stringify({
            message: "Must not appear",
            suggested_replies: ["Tell me more."],
          }),
        },
      ],
      finishReason: { unified: "stop", raw: undefined },
      usage: {
        inputTokens: {
          total: 1,
          noCache: 1,
          cacheRead: undefined,
          cacheWrite: undefined,
        },
        outputTokens: { total: 1, text: 1, reasoning: undefined },
      },
      warnings: [],
    };
  };
  const thread = await guest();
  const id = thread.conversation.id;
  const pending = send(thread, "Please help");
  await started;
  const reply = await read(
    await call(`/admin/conversations/${id}/messages`, team.cookie, {
      body: "Human taking over",
    }),
    201,
  );
  const expiry = (
    await read(await call(`/guest/conversations/${id}`, thread.cookie), 200)
  ).guest.expiresAt;
  await read(
    await app.request(`/v1/admin/conversations/${id}/ai`, {
      method: "PATCH",
      headers: { Cookie: team.cookie, "Content-Type": "application/json" },
      body: JSON.stringify({
        aiEnabled: true,
        expectedAiVersion: reply.aiVersion,
      }),
    }),
    200,
  );
  release();
  const completed = await read(await pending, 201);
  assert.equal(completed.assistantMessage, null);
  assert.equal(completed.assistantError, null);
  assert.equal(calls, 1);
  const current = await read(
    await call(`/guest/conversations/${id}`, thread.cookie),
    200,
  );
  assert.equal(current.guest.expiresAt, expiry);
  assert.deepEqual(
    current.messages.map((message: any) => message.body),
    ["Please help", "Human taking over"],
  );
});

test("guest database invariants reject ambiguous ownership, over-quota counts and human impersonation; new tables deny direct clients", async () => {
  const thread = await guest();
  const id = thread.conversation.id;
  await assert.rejects(
    pool.query("UPDATE conversations SET customer_id=$1 WHERE id=$2", [
      customer.id,
      id,
    ]),
    /conversations_owner_check/,
  );
  await assert.rejects(
    pool.query(
      "UPDATE conversations SET guest_customer_message_count=6 WHERE id=$1",
      [id],
    ),
    /conversations_guest_count_check/,
  );
  await assert.rejects(
    pool.query(
      "INSERT INTO messages(conversation_id,sender_role,body) VALUES($1,'customer','Anonymous without provenance')",
      [id],
    ),
    /messages_sender_role_matches_id_check/,
  );
  await assert.rejects(
    pool.query(
      "INSERT INTO messages(conversation_id,sender_id,sender_role,guest_origin,body) VALUES($1,$2,'customer',true,'Impersonation')",
      [id, customer.id],
    ),
    /messages_sender_role_matches_id_check/,
  );
  const security = (
    await pool.query(
      "SELECT relname,relrowsecurity FROM pg_class WHERE relname IN ('guest_chat_identities','guest_message_requests') AND relnamespace='public'::regnamespace ORDER BY relname",
    )
  ).rows;
  assert.equal(security.length, 2);
  assert.ok(security.every((row) => row.relrowsecurity));
  assert.equal(
    (
      await pool.query(
        "SELECT count(*)::int AS count FROM pg_class c CROSS JOIN LATERAL aclexplode(c.relacl) acl WHERE c.relname IN ('guest_chat_identities','guest_message_requests') AND acl.grantee=0",
      )
    ).rows[0].count,
    0,
  );

  for (const { rolname } of (
    await pool.query(
      "SELECT rolname FROM pg_roles WHERE rolname IN ('anon','authenticated')",
    )
  ).rows) {
    for (const table of ["guest_chat_identities", "guest_message_requests"])
      assert.equal(
        (
          await pool.query(
            "SELECT has_table_privilege($1,$2,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE') AS allowed",
            [rolname, table],
          )
        ).rows[0].allowed,
        false,
      );
  }
});

test("claimed guest conversation retains its history when a catalog request binds to it", async () => {
  useReply("Guest response");
  const thread = await guest();
  const id = thread.conversation.id;
  const sent = await read(await send(thread, "I need an event"), 201);
  await read(
    await call(`/admin/conversations/${id}/messages`, team.cookie, {
      body: "Let us help",
    }),
    201,
  );
  await read(
    await call(
      `/guest/conversations/${id}/claim`,
      `${customer.cookie}; ${thread.cookie}`,
      {},
    ),
    200,
  );
  const created = await read(
    await call("/booking-requests", customer.cookie, {
      conversationId: id,
      packageId,
      eventType: "Wedding",
      requestedDays: [{ date: "2099-07-01" }],
      timeZone: "Asia/Manila",
      contactName: "Customer",
      phoneNumber: "09123456789",
    }),
    201,
  );
  assert.equal(created.bookingRequest.packageId, packageId);
  assert.equal(created.bookingRequest.inquiryDetails.contact.name, "Customer");
  assert.equal(created.bookingRequest.requestedDayCount, 1);
  assert.equal(created.bookingRequest.requestedDays[0].date, "2099-07-01");
  const row = await db
    .selectFrom("conversations")
    .selectAll()
    .where("id", "=", id)
    .executeTakeFirstOrThrow();
  assert.equal(row.booking_request_id, created.bookingRequest.id);
  assert.equal(row.customer_id, customer.id);
  assert.equal(row.guest_identity_id, null);
  assert.equal(row.ai_enabled, false);
  const owned = await read(
    await call(`/messages/conversations/${id}`, customer.cookie),
    200,
  );
  assert.ok(
    owned.messages.some(
      (message: { id: string }) => message.id === sent.message.id,
    ),
  );
  await read(await call(`/guest/conversations/${id}`, thread.cookie), 404);
  await read(await send(thread), 404);
  assert.equal(
    (
      await db
        .selectFrom("conversations")
        .select("id")
        .where("booking_request_id", "=", created.bookingRequest.id)
        .execute()
    ).length,
    1,
  );
});

function useHandoff(beforeTool?: () => Promise<void>) {
  useReply("No answer should be generated after handoff");
  const generate = model.doGenerate.bind(model);
  model.doGenerate = async (...args) => {
    const result = await generate(...args);

    if (model.doGenerateCalls.length !== 1)
      throw new Error("Generation continued after handoff");

    await beforeTool?.();

    return {
      ...result,
      content: [
        {
          type: "tool-call",
          toolCallId: "guest-handoff",
          toolName: "requestHumanHandoff",
          input: JSON.stringify({
            reason: "customer_requested",
            summary: "Guest requests an AMAC team reply.",
          }),
        },
      ],
      finishReason: { unified: "tool-calls", raw: undefined },
    };
  };
}

test("guest handoff persists one acknowledgement, audit and private admin state and replays it safely", async () => {
  const thread = await guest();
  useHandoff();
  const requestId = randomUUID();
  const sent = await read(
    await send(thread, "Please get a person", requestId),
    201,
  );
  assert.equal(
    sent.assistantMessage?.body,
    humanHandoffAcknowledgement.replace("SALIKHA", "Test Organizer"),
  );
  assert.equal(sent.assistantMessage?.handoffAcknowledgement, true);
  assert.equal(sent.assistantError, null);
  assert.deepEqual(sent.assistantMessage?.suggestedReplies, [
    "What information can I share with the team?",
  ]);
  assert.equal(
    model.doGenerateCalls.filter(({ tools }) => tools?.length).length,
    1,
  );
  const state = await db
    .selectFrom("conversations")
    .select(["ai_handoff", "ai_enabled", "ai_version"])
    .where("id", "=", thread.conversation.id)
    .executeTakeFirstOrThrow();
  assert.deepEqual(state, {
    ai_enabled: false,
    ai_version: 1,
    ai_handoff: {
      reason: "customer_requested",
      summary: "Guest requests an AMAC team reply.",
      pending: true,
    },
  });
  const audit = await db
    .selectFrom("ai_tool_calls")
    .selectAll()
    .where("customer_message_id", "=", sent.message.id)
    .executeTakeFirstOrThrow();
  assert.equal(audit.status, "succeeded");
  assert.equal(audit.assistant_message_id, sent.assistantMessage.id);
  const replay = await read(
    await send(thread, "Please get a person", requestId),
    201,
  );
  assert.equal(replay.assistantMessage.id, sent.assistantMessage.id);
  assert.equal(replay.assistantMessage.handoffAcknowledgement, true);
  assert.equal(
    model.doGenerateCalls.filter(({ tools }) => tools?.length).length,
    1,
  );
  const visible = await read(
    await call(`/guest/conversations/${thread.conversation.id}`, thread.cookie),
    200,
  );
  assert.equal("aiHandoff" in visible.conversation, false);
  assert.equal(visible.messages.at(-1).handoffAcknowledgement, true);
  assert.doesNotMatch(
    JSON.stringify(visible),
    /Guest requests an AMAC team reply/,
  );
  const adminView = await read(
    await call(`/admin/conversations/${thread.conversation.id}`, team.cookie),
    200,
  );
  assert.deepEqual(adminView.conversation.aiHandoff, state.ai_handoff);
});

test("a guest conversation expiring before handoff commits receives no handoff mutation or acknowledgement", async () => {
  const thread = await guest();
  useHandoff(() => expired(thread));
  const sent = await read(await send(thread, "Please get a person"), 201);
  assert.equal(sent.assistantMessage, null);
  const state = await db
    .selectFrom("conversations")
    .select(["ai_handoff", "ai_enabled", "ai_version"])
    .where("id", "=", thread.conversation.id)
    .executeTakeFirstOrThrow();
  assert.deepEqual(state, {
    ai_handoff: null,
    ai_enabled: true,
    ai_version: 0,
  });
  const audit = await db
    .selectFrom("ai_tool_calls")
    .selectAll()
    .where("customer_message_id", "=", sent.message.id)
    .executeTakeFirstOrThrow();
  assert.equal(audit.status, "failed");
  assert.equal(audit.assistant_message_id, null);
});

test("storefront chat resumes per organizer and customer, with guest claim", async () => {
  const firstSlug = "test-organizer";
  const secondSlug = "second-chat-organizer";
  const privateSlug = "private-chat-organizer";
  await db
    .insertInto("organizers")
    .values([
      { slug: secondSlug, name: "Second Organizer", published_at: new Date() },
      { slug: privateSlug, name: "Private Organizer" },
    ])
    .execute();

  await read(
    await call("/guest/conversation", "", { organizerSlug: privateSlug }),
    404,
  );
  await read(
    await call(
      `/messages/conversation?organizerSlug=${privateSlug}`,
      customer.cookie,
    ),
    404,
  );
  await read(
    await call("/guest/conversation", "", { organizerId: randomUUID() }),
    400,
  );

  const first = await guest("", firstSlug);
  const second = await guest(first.cookie, secondSlug);
  const defaultGuest = await guest(second.cookie);
  assert.equal(second.cookie, first.cookie);
  assert.notEqual(second.conversation.id, first.conversation.id);
  assert.equal(defaultGuest.conversation.id, first.conversation.id);
  assert.equal(
    (await guest(second.cookie, firstSlug)).conversation.id,
    first.conversation.id,
  );
  assert.equal(
    (await guest(first.cookie, secondSlug)).conversation.id,
    second.conversation.id,
  );
  assert.equal(second.conversation.organizerName, "Second Organizer");
  assert.equal(second.conversation.isOrganizerAssistant, false);
  await read(
    await call(
      `/guest/conversations/${first.conversation.id}`,
      (await guest()).cookie,
    ),
    404,
  );

  const customerChat = async (slug: string) =>
    read(
      await call(
        `/messages/conversation?organizerSlug=${slug}`,
        customer.cookie,
      ),
      200,
    );

  const [original, concurrent, elsewhere] = await Promise.all([
    customerChat(firstSlug),
    customerChat(firstSlug),
    customerChat(secondSlug),
  ]);
  assert.equal(concurrent.conversation.id, original.conversation.id);
  assert.notEqual(elsewhere.conversation.id, original.conversation.id);

  const id = first.conversation.id;
  await db
    .updateTable("conversations")
    .set({ ai_enabled: false })
    .where("id", "=", id)
    .execute();
  const sent = await read(
    await send(first, "Keep this organizer question"),
    201,
  );
  const claim = await read(
    await call(
      `/guest/conversations/${id}/claim`,
      `${customer.cookie}; ${first.cookie}`,
      {},
    ),
    200,
  );
  assert.equal(claim.conversationId, id);
  assert.equal(claim.organizerSlug, firstSlug);
  const claimed = await customerChat(firstSlug);
  assert.equal(claimed.conversation.id, id);
  assert.equal(claimed.messages[0].id, sent.message.id);
  assert.equal(
    (await customerChat(secondSlug)).conversation.id,
    elsewhere.conversation.id,
  );
  assert.equal(
    (await read(await call("/messages/conversation", customer.cookie), 200))
      .conversation.isOrganizerAssistant,
    false,
  );

  await read(await call(`/guest/conversations/${id}`, first.cookie), 404);
  await read(await call(`/messages/conversations/${id}`, other.cookie), 404);
  await read(await call(`/admin/conversations/${id}`, team.cookie), 403);
  await read(
    await call(`/admin/conversations/${id}/read`, team.cookie, {
      messageId: sent.message.id,
    }),
    403,
  );
  await read(
    await call(
      `/organizer-workspaces/${firstSlug}/conversations/${id}`,
      team.cookie,
    ),
    200,
  );
});

test("validation, foreign cookie isolation, body caps, OpenAPI and Edge route registration match", async () => {
  const thread = await guest();
  const another = await guest();
  await read(
    await call(
      `/guest/conversations/${thread.conversation.id}`,
      another.cookie,
    ),
    404,
  );
  await read(
    await call(`/guest/conversations/${thread.conversation.id}`, ""),
    404,
  );
  await read(
    await call(
      `/guest/conversations/${thread.conversation.id}?cursor=invalid`,
      thread.cookie,
    ),
    400,
  );
  await read(
    await call(
      `/guest/conversations/${thread.conversation.id}/messages`,
      thread.cookie,
      { body: "Hello", requestId: "bad" },
    ),
    400,
  );
  assert.equal(
    (
      await call(
        `/guest/conversations/${thread.conversation.id}/messages`,
        thread.cookie,
        { body: "x".repeat(17000), requestId: randomUUID() },
      )
    ).status,
    413,
  );
  const spec: any = await (await app.request("/openapi.json")).json();

  for (const [path, method] of [
    ["/v1/guest/conversation", "post"],
    ["/v1/guest/conversations/{id}", "get"],
    ["/v1/guest/conversations/{id}/messages", "post"],
    ["/v1/guest/conversations/{id}/claim", "post"],
  ])
    assert.ok(spec.paths[path][method]);

  const { matchRouteFamily } = await import("../src/edge/match-route.js");
  assert.equal(matchRouteFamily("/v1/guest/conversation"), "guest-chat");
  const edge = (await import("../src/edge/server.js")).app;
  const response = await edge.request("/v1/guest/conversation", {
    method: "POST",
    headers: { Cookie: thread.cookie, "Content-Type": "application/json" },
    body: JSON.stringify({ organizerSlug: "test-organizer" }),
  });
  assert.equal(
    (await read(response, 200)).conversation.id,
    thread.conversation.id,
  );
  assert.equal(
    (
      await edge.request(
        `/v1/guest/conversations/${thread.conversation.id}/messages`,
        {
          method: "POST",
          headers: {
            Cookie: thread.cookie,
            "Content-Type": "application/json",
          },
          body: JSON.stringify({
            body: "x".repeat(17000),
            requestId: randomUUID(),
          }),
        },
      )
    ).status,
    413,
  );
  await (await import("../src/db/client.js")).db.destroy();
});
