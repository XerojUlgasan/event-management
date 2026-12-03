import assert from "node:assert/strict";
import test from "node:test";
import {
  organizerBookingHref,
  organizerConversationHref,
  organizerRecordSelection,
  organizerWorkspaceHref,
  organizerWorkspaceSegments,
  platformOrganizerHref,
} from "../../src/lib/navigation/salikha-routes";

test("record links encode IDs and explicit selections remain explicit", () => {
  const workspace = organizerWorkspaceHref("example");
  const booking = organizerBookingHref(workspace, "id / one");
  const message = organizerConversationHref(workspace, "id / one");
  assert.equal(booking, "/app/organizers/example/bookings/id%20%2F%20one");
  assert.equal(
    organizerRecordSelection("bookings", booking, "", workspace),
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
