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
          package: null,
          venue: { id: "venue-b", name: "Hall B" },
          services: [],
        },
        {
          key: "first",
          date: "2027-02-01",
          guestCount: "40",
          package: null,
          venue: null,
          services: [],
        },
      ],
    },
  };
  saveBookingDraft(draft);
  assert.deepEqual(readBookingDraft(), draft);
  clearBookingDraft();
  assert.equal(readBookingDraft(), null);
  delete (globalThis as { sessionStorage?: Storage }).sessionStorage;
});
