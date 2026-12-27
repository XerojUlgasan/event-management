import assert from "node:assert/strict";
import test from "node:test";
import {
  clearBookingDraft,
  readBookingDraft,
  saveBookingDraft,
  type BookingDraft,
} from "../../src/lib/services/booking-requests/booking-draft";

test("package-free draft restores each day's identity and details", () => {
  const storage = new Map<string, string>();
  Object.defineProperty(globalThis, "sessionStorage", {
    configurable: true,
    value: {
      getItem: (key: string) => storage.get(key) ?? null,
      setItem: (key: string, value: string) => storage.set(key, value),
      removeItem: (key: string) => storage.delete(key),
    },
  });
  const draft: BookingDraft = {
    item: null,
    fields: {
      eventType: "Wedding",
      customEventType: "",
      contactName: "Customer",
      phoneNumber: "+639123456789",
      specialRequests: "",
      budget: "50000",
      timeZone: "Asia/Manila",
      submissionKey: "retry-key",
      attemptCustomerId: "customer",
      days: [
        {
          key: "second",
          date: "2027-02-02",
          guestCount: "80",
          notes: "Evening setup",
          package: null,
          venue: { id: "venue-b", name: "Hall B" },
          services: [
            {
              service: {
                id: "dj",
                name: "DJ",
              } as BookingDraft["fields"]["days"][number]["services"][number]["service"],
              hours: "6",
              notes: "Quiet arrival",
            },
          ],
        },
        {
          key: "first",
          date: "2027-02-01",
          guestCount: "40",
          notes: "Lunch setup",
          package: null,
          venue: null,
          services: [],
        },
      ],
    },
  };
  draft.wizard = {
    dayChoiceVersion: 2,
    fields: {
      eventType: "Wedding",
      contactName: "Customer",
      phoneNumber: "09171234567",
      details: "",
      budget: "",
      timeZone: "Asia/Manila",
    },
    days: [
      {
        id: "day-one",
        date: "2099-06-12",
        startsAt: "2099-06-12T22:00:00+08:00",
        guestCount: "65",
        notes: "",
        selections: {
          package: { id: "package", name: "Reception" },
          packageAddons: [{ addonId: "hour", quantity: 2 }],
          venue: { id: "venue", name: "Hall" },
          venueHours: "7",
          services: [{ id: "booth", name: "Photo booth", requestedPax: "60" }],
        },
      },
    ],
  };
  saveBookingDraft(draft);
  assert.deepEqual(readBookingDraft(), draft);
  saveBookingDraft(draft, "conversation-a");
  assert.deepEqual(readBookingDraft("conversation-a"), draft);
  assert.equal(readBookingDraft("conversation-b"), null);
  clearBookingDraft("conversation-a");
  assert.deepEqual(readBookingDraft(), draft);
  const [key, value] = [...storage.entries()][0];
  const incomplete = JSON.parse(value);
  delete incomplete.fields.days[0].notes;
  storage.set(key, JSON.stringify(incomplete));
  assert.equal(readBookingDraft(), null);
  const incompleteService = JSON.parse(value);
  delete incompleteService.fields.days[0].services[0].notes;
  storage.set(key, JSON.stringify(incompleteService));
  assert.equal(readBookingDraft(), null);
  const brokenWizard = JSON.parse(value);
  brokenWizard.wizard.days[0].selections.services.unshift(null, {
    name: "Missing ID",
  });
  brokenWizard.wizard.days[0].selections.packageAddons.unshift({ quantity: 1 });
  storage.set(key, JSON.stringify(brokenWizard));
  assert.equal(readBookingDraft(), null);
  delete brokenWizard.fields.attemptCustomerId;
  storage.set(key, JSON.stringify(brokenWizard));
  assert.deepEqual(
    readBookingDraft()?.wizard?.days[0].selections,
    draft.wizard.days[0].selections,
  );
  saveBookingDraft(draft);
  clearBookingDraft();
  assert.equal(readBookingDraft(), null);
  delete (globalThis as { sessionStorage?: Storage }).sessionStorage;
});
