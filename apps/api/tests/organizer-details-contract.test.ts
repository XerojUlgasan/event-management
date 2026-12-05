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

const profile = organizerDetailsSchema.parse({
  name: "Business",
  introduction: "Event planning and styling.",
  serviceArea: "Davao Region",
  primaryContact: { type: "email", value: "owner@example.com" },
});

const legacyLink = {
  label: "Facebook",
  url: "https://example.com/portfolio?source=legacy",
};

const facebookLink = {
  platform: "facebook",
  label: "Facebook",
  url: "https://www.facebook.com/example",
};

function saveSocialLinks(socialLinks: unknown[]) {
  return organizerDetailsSaveSchema.safeParse({
    details: { ...profile, socialLinks },
    expectedVersion: "version",
  });
}

test("organizer details round-trip mixed legacy and selected social links", () => {
  const socialLinks = [
    legacyLink,
    facebookLink,
    {
      platform: "linkedin",
      label: "LinkedIn",
      url: "https://linkedin.com/company/example",
    },
    {
      platform: "instagram",
      label: "Instagram",
      url: "https://instagram.com/example",
    },
    {
      platform: "youtube",
      label: "YouTube",
      url: "https://youtube.com/@example",
    },
  ];
  const saved = organizerDetailsSaveSchema.parse({
    details: { ...profile, replyTime: "One day", socialLinks },
    expectedVersion: "version",
  });

  const reloaded = organizerDetailsSchema.parse(
    JSON.parse(JSON.stringify(saved.details)),
  );
  assert.deepEqual(reloaded.socialLinks, socialLinks);
  assert.equal(saveSocialLinks([legacyLink, legacyLink]).success, true);
  assert.equal(saveSocialLinks([facebookLink]).success, true);
});

test("organizer details reject duplicate platforms and unsafe or mismatched profile URLs", () => {
  const duplicate = saveSocialLinks([legacyLink, facebookLink, facebookLink]);
  assert.ok(!duplicate.success);
  assert.deepEqual(duplicate.error.issues[0]?.path, [
    "details",
    "socialLinks",
    2,
    "platform",
  ]);

  for (const url of [
    "https://facebook.com.example.com/example",
    "https://notfacebook.com/example",
    "https://example.com/facebook.com",
    "https://instagram.com/example",
    "https://user@facebook.com/example",
    "https://facebook.com:8443/example",
    "javascript:alert(1)",
  ]) {
    const result = saveSocialLinks([{ ...facebookLink, url }]);
    assert.ok(!result.success, url);
    assert.deepEqual(result.error.issues[0]?.path, [
      "details",
      "socialLinks",
      0,
      "url",
    ]);
  }

  assert.equal(
    saveSocialLinks([{ ...legacyLink, url: "javascript:alert(1)" }]).success,
    false,
  );
});
