import assert from "node:assert/strict";
import { test } from "node:test";
import {
  getDefaultOrganizerBrand,
  parseOrganizerBrand,
} from "../../src/lib/services/organizers/branding.ts";

const defaults = getDefaultOrganizerBrand("amac");

const savedIdentity = {
  name: "Garden Events",
  logoUrl: "data:image/png;base64,AA==",
  primary: "#112233",
  secondary: "#445566",
  tertiary: "#778899",
  description: "A saved introduction.",
  email: "hello@example.test",
  phone: "+63 900 000 0000",
  address: "Saved address",
};

test("older branding presets keep their identity and inherit the sample email", () => {
  const brand = parseOrganizerBrand(JSON.stringify(savedIdentity), "amac");

  assert.deepEqual(brand, {
    ...savedIdentity,
    emailSubject: defaults.emailSubject,
    emailMessage: defaults.emailMessage,
  });
});

test("an invalid email field preserves the saved identity and the other email field", () => {
  const emailMessage = "First paragraph.\n\nSecond paragraph.";
  const brand = parseOrganizerBrand(
    JSON.stringify({ ...savedIdentity, emailSubject: " ", emailMessage }),
    "amac",
  );

  assert.deepEqual(brand, {
    ...savedIdentity,
    emailSubject: defaults.emailSubject,
    emailMessage,
  });
});
