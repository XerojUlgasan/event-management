import assert from "node:assert/strict";
import { test } from "node:test";
import { MockLanguageModelV4, MockProviderV4 } from "ai/test";
import {
  bookingLanguageSamples,
  localizeBookingReview,
} from "../../src/services/ai/localize-booking-chat.js";
import {
  bookingRequestReceipt,
  bookingReviewBody,
  bookingReviewPresets,
} from "../../src/services/booking-requests/booking-chat-messages.js";
import { setTestConfig } from "../helpers/set-test-config.js";

test("a submitted organizer inquiry links to its staff conversation", () => {
  const id = "7b25fd7a-2d17-4f7d-8cff-909a537dd592";
  const receipt = bookingRequestReceipt(
    { style: "taglish" },
    {
      organizerName: "Luna *Events*",
      conversationId: id,
    },
  );

  assert.ok(receipt.includes(String.raw`Luna \*Events\*`));
  assert.ok(
    receipt.includes(`[Buksan ang inquiry](/app/messages?conversation=${id})`),
  );
  assert.doesNotMatch(receipt, /AMAC/);
});

const history = [
  { sender_role: "customer", body: "Quiero organizar una fiesta." },
  { sender_role: "assistant", body: "What is your phone number?" },
  { sender_role: "customer", body: "+63 912 345 6789" },
];

test("a booking review keeps customer language and renders verified details", async (t) => {
  const oldProvider = globalThis.AI_SDK_DEFAULT_PROVIDER;
  const oldModel = process.env.TEXT_MODEL;
  const oldKey = process.env.AI_GATEWAY_API_KEY;
  const modelId = "fixture/translation";
  setTestConfig({ TEXT_MODEL: modelId });
  setTestConfig({ AI_GATEWAY_API_KEY: "fixture-key" });
  t.after(() => {
    globalThis.AI_SDK_DEFAULT_PROVIDER = oldProvider;

    if (oldModel === undefined) setTestConfig({ TEXT_MODEL: undefined });
    else setTestConfig({ TEXT_MODEL: oldModel });

    if (oldKey === undefined) setTestConfig({ AI_GATEWAY_API_KEY: undefined });
    else setTestConfig({ AI_GATEWAY_API_KEY: oldKey });
  });

  const spanishCopy = {
    introduction: "Revisa los datos de tu solicitud.",
    event: "Evento",
    duration: "Duración",
    oneDay: "Un día",
    multipleDays: "Varios días",
    dates: "Fechas solicitadas",
    timeZone: "Zona horaria del evento",
    contact: "Persona de contacto",
    phone: "Teléfono",
    guestCount: "Número de invitados",
    location: "Lugar preferido",
    package: "Paquete",
    packageCapacity: "[[capacity]] invitados incluidos",
    noPackage: "Sin paquete seleccionado",
    budget: "Presupuesto",
    specialRequests: "Peticiones especiales",
    services: "Servicios solicitados",
    oneHour: "[[hours]] hora",
    multipleHours: "[[hours]] horas",
    servicePax: "[[pax]] personas",
    included: "Incluido en el paquete",
    capacityWarning:
      "El número de invitados supera la capacidad del lugar de [[capacity]]. AMAC revisará el caso.",
    signIn: "Inicia sesión para revisar la solicitud antes de enviarla.",
    confirmation: "¿Quieres que envíe la solicitud a AMAC para que la revise?",
    corrections: "Dime si quieres cambiar algún detalle.",
  };
  let translations = 0;

  const model = new MockLanguageModelV4({
    doGenerate: async ({ abortSignal }) => {
      const attempt = ++translations;

      if (attempt === 7) throw new Error("provider unavailable");

      if (attempt === 8) {
        await new Promise<void>((_, reject) => {
          abortSignal?.addEventListener(
            "abort",
            () => reject(abortSignal.reason),
            { once: true },
          );
        });
      }

      const output =
        attempt >= 3 && attempt <= 5
          ? {
              style: (["taglish", "fil", "en"] as const)[attempt - 3],
              copy: null,
            }
          : attempt === 6
            ? { style: "other", copy: null }
            : {
                style: "other",
                copy: {
                  ...spanishCopy,
                  confirmation:
                    attempt === 1
                      ? spanishCopy.confirmation
                      : "¿Lo envío? ¿Está todo bien?",
                },
              };

      return {
        content: [{ type: "text", text: JSON.stringify(output) }],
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
    },
  });

  globalThis.AI_SDK_DEFAULT_PROVIDER = new MockProviderV4({
    languageModels: { [modelId]: model },
  });

  assert.deepEqual(bookingLanguageSamples(history), [history[0].body]);
  const signal = AbortSignal.timeout(1000);
  const copy = await localizeBookingReview(history, signal);
  assert.deepEqual(copy.copy, spanishCopy);
  assert.ok(copy.suggestedReplies.length);
  await assert.rejects(localizeBookingReview(history, signal));

  const taglishCopy = await localizeBookingReview(
    [
      { sender_role: "customer", body: "Mag-book sana ako ng birthday party." },
      history[2],
    ],
    signal,
  );
  assert.equal(
    taglishCopy.copy.confirmation,
    "I-send ko na sa SALIKHA team para ma-review?",
  );
  assert.equal(
    taglishCopy.copy.corrections,
    "Sabihin mo lang kung may papalitan.",
  );
  assert.deepEqual(
    (await localizeBookingReview(history, signal)).copy,
    bookingReviewPresets.fil,
  );
  assert.deepEqual(
    (await localizeBookingReview(history, signal)).copy,
    bookingReviewPresets.en,
  );
  await assert.rejects(localizeBookingReview(history, signal));
  assert.deepEqual(
    (await localizeBookingReview([history[2]], signal)).copy,
    bookingReviewPresets.en,
  );
  await assert.rejects(localizeBookingReview(history, signal));
  const deadline = new AbortController();

  const timer = setTimeout(() => deadline.abort(), 25);

  try {
    await assert.rejects(localizeBookingReview(history, deadline.signal));
  } finally {
    clearTimeout(timer);
  }

  const fields = {
    eventType: "Birthday *with karaoke*",
    requestedDays: [
      {
        eventDayId: "7b25fd7a-2d17-4f7d-8cff-909a537dd592",
        date: "2030-07-22",
        guestCount: 65,
      },
    ],
    timeZone: "Asia/Manila",
    contactName: "Rosa Rivera",
    phoneNumber: "09123456789",
    budget: "₱100,000 for everything",
  };
  const resolved: Parameters<typeof bookingReviewBody>[1] = {
    organizer: undefined,
    normalizedDays: [],
    venues: new Map(),
    invalidChoices: [],
    catalogFingerprint: "fixture",
    warnings: [],
    missingFields: [],
    unavailableListingIds: [],
    createInput: null,
    inquiryInput: null,
    days: [
      {
        eventDayId: "7b25fd7a-2d17-4f7d-8cff-909a537dd592",
        date: "2030-07-22",
        guestCount: 65,
        endsAt: null,
        venueId: null,
        venueMinutes: null,
        packageAddons: [],
        services: [],
        selectedPackage: {
          id: "package",
          name: "Garden Party",
          price: 70000,
          maxGuests: 50,
          addons: [],
          revision: "revision",
        },
        selectedVenue: null,
        venueCapacity: null,
        selectedServices: [
          {
            serviceId: "7b25fd7a-2d17-4f7d-8cff-909a537dd593",
            name: "bilingual host",
            requestedHours: 2,
            notes: "Spanish and Cebuano",
            revision: "revision",
            catalogPricing: {
              pricingMode: "fixed",
              basePriceMinor: "100000",
              rateUnit: null,
              minimumPax: null,
              includedPax: null,
              includedMinutes: null,
              extraPaxRateMinor: null,
              extraHourRateMinor: null,
            },
          },
        ],
      },
    ],
  };

  for (const preset of Object.values(bookingReviewPresets)) {
    const warning = preset.capacityWarning.split(".")[0];
    const review = bookingReviewBody(fields, resolved, false, preset);
    assert.match(review, /65/u);
    assert.ok(
      review.includes(preset.packageCapacity.replace("[[capacity]]", "50")),
    );
    assert.ok(!review.includes(warning.replace("[[capacity]]", "50")));

    const venueReview = bookingReviewBody(
      fields,
      {
        ...resolved,
        days: resolved.days.map((day) => ({ ...day, venueCapacity: 60 })),
      },
      false,
      preset,
    );

    assert.ok(venueReview.includes(warning.replace("[[capacity]]", "60")));
  }

  const body = bookingReviewBody(fields, resolved, false, copy.copy);
  assert.match(body, /\*\*Teléfono\*\* · 09123456789/u);
  assert.match(body, /Birthday \\\*with karaoke\\\*/u);
  assert.match(body, /2030\\-07\\-22/u);
  assert.match(body, /Garden Party/u);
  assert.match(body, /bilingual host · 2 horas · Spanish and Cebuano/u);
  assert.doesNotMatch(body, /supera la capacidad/u);
  assert.match(body, /₱100,000 for everything/u);
  assert.match(
    body,
    /¿Quieres que envíe la solicitud a SALIKHA para que la revise\?/u,
  );
  assert.equal(body.match(/\?/gu)?.length, 1);
});

test("a localized receipt retains organizer and change guidance", () => {
  assert.match(
    bookingRequestReceipt(
      { style: "en" },
      {
        organizerName: "Dapithapon",
      },
    ),
    /submitted for Dapithapon review/u,
  );

  for (const style of ["en", "taglish", "fil"] as const) {
    const receipt = bookingRequestReceipt({ style });
    assert.match(receipt, /SALIKHA/u);
    assert.match(receipt, /package/u);
    assert.match(receipt, /chat/u);
    assert.match(receipt, /add\\-on/u);
  }

  assert.match(
    bookingRequestReceipt({ style: "taglish" }),
    /SALIKHA team ang booking request para ma\\-review/u,
  );
  assert.match(
    bookingRequestReceipt({
      receipt: "Tu solicitud se envió a AMAC para su revisión.",
    }),
    /solicitud se envió a SALIKHA/u,
  );
  assert.match(
    bookingRequestReceipt({
      style: "other",
      receipt: "Tu solicitud se envió a AMAC para su revisión.",
      changesGuidance:
        "Para cambiar el paquete o los extras, escribe al equipo AMAC aquí en este chat.",
    }),
    /Para cambiar el paquete o los extras, escribe al equipo SALIKHA aquí en este chat/u,
  );
  assert.match(
    bookingRequestReceipt({
      style: "other",
      receipt: "Tu solicitud se envió a AMAC para su revisión.",
    }),
    /message SALIKHA staff here in this chat/u,
  );
  assert.match(
    bookingRequestReceipt({
      style: "other",
      receipt: "Tu solicitud se envió a AMAC para su revisión.",
      changesGuidance: "¿Cambiar el paquete?",
    }),
    /message SALIKHA staff here in this chat/u,
  );
  assert.throws(() => bookingRequestReceipt({ style: "other" }));
});
