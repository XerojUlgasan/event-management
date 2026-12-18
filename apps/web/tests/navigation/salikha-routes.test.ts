import assert from "node:assert/strict";
import test from "node:test";
import {
  organizerBookingHref,
  organizerConversationHref,
  organizerMessagesLocation,
  organizerPreparationHref,
  organizerRecordSelection,
  organizerWorkspaceHref,
  organizerWorkspaceSegments,
  platformOrganizerHref,
} from "../../src/lib/navigation/salikha-routes";

test("both preparation links share a booking path and Schedule selects the exact day", () => {
  const workspace = organizerWorkspaceHref("example");
  const path = organizerPreparationHref(workspace, "booking / one");
  assert.equal(path, "/app/organizers/example/preparation/booking%20%2F%20one");
  const url = new URL(
    organizerPreparationHref(workspace, "booking / one", "day & two"),
    "https://example.test",
  );
  assert.equal(url.pathname, path);
  assert.equal(url.searchParams.get("tab"), "timeline");
  assert.equal(url.searchParams.get("day"), "day & two");
});

test("record links encode IDs and explicit selections remain explicit", () => {
  const workspace = organizerWorkspaceHref("example");
  const booking = organizerBookingHref(workspace, "id / one");
  const message = organizerConversationHref(workspace, "id / one");
  const planning = new URL(
    organizerBookingHref(workspace, "id / one", "planning", "two & three"),
    "https://example.test",
  );
  assert.equal(planning.searchParams.get("eventDayId"), "two & three");
  assert.equal(planning.searchParams.get("panel"), "planning");
  assert.equal(booking, "/app/organizers/example/messages?inquiry=id+%2F+one");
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

test("old view links resolve to the same inbox and preserve the selected record", () => {
  assert.deepEqual(
    organizerMessagesLocation("?inquiry=record&conversation=thread&view=all"),
    {
      inquiryId: "record",
      conversationId: null,
    },
  );
  assert.deepEqual(
    organizerMessagesLocation("?view=inquiries&conversation=thread"),
    {
      inquiryId: null,
      conversationId: "thread",
    },
  );
  assert.equal(organizerMessagesLocation("?inquiry=").inquiryId, "");
});
