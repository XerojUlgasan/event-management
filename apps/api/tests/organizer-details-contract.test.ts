import assert from "node:assert/strict";
import test from "node:test";
import {
  organizerDetailsSaveSchema,
  organizerDetailsSchema,
} from "@event-management/contracts/organizer-details";

test("organizer details trim and validate contact channels and links", () => {
  const empty = organizerDetailsSchema.parse({ name: " Business " });
  assert.equal(empty.name, "Business");
  assert.equal(empty.primaryContact, null);
  const complete = {
    ...empty,
    introduction: "Event planning and styling.",
    serviceArea: "Davao Region",
  };

  const save = (primaryContact: unknown, mapUrl = "") =>
    organizerDetailsSaveSchema.safeParse({
      details: { ...complete, primaryContact, mapUrl },
      expectedVersion: "version",
    });

  const result = save({ type: "email", value: " owner@example.com " });
  assert.equal(result.success, true);

  if (result.success)
    assert.equal(
      result.data.details.primaryContact?.value,
      "owner@example.com",
    );

  assert.equal(save(null).success, false);

  for (const key of ["name", "introduction", "serviceArea"] as const) {
    assert.equal(
      organizerDetailsSaveSchema.safeParse({
        details: {
          ...complete,
          [key]: "  ",
          primaryContact: { type: "email", value: "owner@example.com" },
        },
        expectedVersion: "version",
      }).success,
      false,
    );
  }

  assert.equal(save({ type: "email", value: "invalid" }).success, false);
  assert.equal(save({ type: "phone", value: "123" }).success, false);
  assert.equal(
    save({ type: "url", value: "https:example.com" }).success,
    false,
  );
  assert.equal(
    save({ type: "url", value: "https://user:pass@example.com" }).success,
    false,
  );
  assert.equal(
    save({ type: "url", value: "javascript:alert(1)" }).success,
    false,
  );
  assert.equal(
    save(
      { type: "phone", value: "+63 917 123 4567" },
      "https://maps.example.com",
    ).success,
    true,
  );
  assert.equal(
    save({ type: "email", value: "owner@example.com" }, "javascript:alert(1)")
      .success,
    false,
  );
});
