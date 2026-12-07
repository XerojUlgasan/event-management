import assert from "node:assert/strict";
import test from "node:test";
import {
  organizerBookingHref,
  organizerConversationHref,
  organizerMessagesLocation,
  organizerRecordSelection,
  organizerWorkspaceHref,
  organizerWorkspaceSegments,
  platformOrganizerHref,
} from "../../src/lib/navigation/salikha-routes";

test("record links encode IDs and explicit selections remain explicit", () => {
  const workspace = organizerWorkspaceHref("example");
  const booking = organizerBookingHref(workspace, "id / one");
  const message = organizerConversationHref(workspace, "id / one");
  assert.equal(
    booking,
    "/app/organizers/example/messages?inquiry=id%20%2F%20one",
  );
  assert.equal(
    organizerMessagesLocation(new URL(booking, "https://example.test").search)
      .inquiryId,
    "id / one",
  );
  assert.equal(
    organizerRecordSelection(
      "bookings",
      `${workspace}/bookings`,
      "?inquiry=missing",
      workspace,
    ),
    "missing",
  );
  assert.equal(
    organizerRecordSelection(
      "bookings",
      `${workspace}/bookings`,
      "",
      workspace,
    ),
    null,
  );
  assert.equal(
    organizerRecordSelection(
      "bookings",
      "/app/organizers/styled%2dby-amac/bookings/missing%2fid",
      "",
      organizerWorkspaceHref("styled-by-amac"),
    ),
    "missing/id",
  );
  assert.equal(
    organizerRecordSelection(
      "bookings",
      "/app/organizers/styled-by-amac/bookings/%xx",
      "",
      organizerWorkspaceHref("styled-by-amac"),
    ),
    "%xx",
  );
  const url = new URL(message, "https://example.test");
  assert.equal(
    organizerRecordSelection("messages", url.pathname, url.search, workspace),
    "id / one",
  );
  assert.equal(
    organizerRecordSelection(
      "messages",
      url.pathname,
      "?conversation=",
      workspace,
    ),
    "",
  );
  assert.deepEqual(
    organizerWorkspaceSegments("/app/organizers/id%2Fone/bookings/a%2Fb"),
    ["id/one", "bookings", "a/b"],
  );
  assert.equal(
    platformOrganizerHref("id/one"),
    "/app/platform/organizers/id%2Fone",
  );
});

test("an inquiry selection takes precedence and the inbox view is independent", () => {
  assert.deepEqual(
    organizerMessagesLocation("?inquiry=record&conversation=thread&view=all"),
    {
      inquiryId: "record",
      conversationId: null,
      inquiryView: false,
    },
  );
  assert.deepEqual(
    organizerMessagesLocation("?view=inquiries&conversation=thread"),
    {
      inquiryId: null,
      conversationId: "thread",
      inquiryView: true,
    },
  );
  assert.equal(organizerMessagesLocation("?inquiry=").inquiryId, "");
});
