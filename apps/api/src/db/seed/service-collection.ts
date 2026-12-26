export const curatedServices = [
  {
    name: "Reception Grazing Table",
    description:
      "An attended spread of cheeses, fruit and savoury bites for up to 40 guests during the reception welcome.",
    basePriceMinor: 1_480_000,
    includedMinutes: 4 * 60,
    extraHourRateMinor: 180_000,
    images: [
      {
        file: "services/grazing-table.jpg",
      },
      {
        file: "services/grazing-wedding-spread.jpg",
      },
      {
        file: "services/grazing-board.jpg",
      },
    ],
  },
  {
    name: "Mini Dessert Station",
    description:
      "A staffed dessert display with 90 bite-size sweets, menu labels and space for your celebration cake.",
    basePriceMinor: 980_000,
    includedMinutes: 4 * 60,
    extraHourRateMinor: 120_000,
    images: [
      {
        file: "services/dessert-station.jpg",
      },
      {
        file: "services/dessert-pastry-trays.jpg",
      },
      {
        file: "services/dessert-celebration-cake.jpg",
      },
    ],
  },
  {
    name: "Espresso Coffee Cart",
    description:
      "A mobile barista station serving up to 60 hot or iced espresso drinks at a reception, workshop or launch.",
    basePriceMinor: 1_050_000,
    includedMinutes: 4 * 60,
    extraHourRateMinor: 150_000,
    images: [
      {
        file: "services/coffee-barista-station.jpg",
      },
      {
        file: "services/coffee-portafilter.jpg",
      },
      {
        file: "services/coffee-latte-serve.jpg",
      },
    ],
  },
  {
    name: "Cocktail and Mocktail Bar",
    description:
      "A staffed drinks counter with a short cocktail and alcohol-free menu, planned for up to 50 guests.",
    basePriceMinor: 1_550_000,
    includedMinutes: 5 * 60,
    extraHourRateMinor: 220_000,
    images: [
      {
        file: "services/bar-mixing-station.jpg",
      },
      {
        file: "services/bar-cocktail-pour.jpg",
      },
      {
        file: "services/bar-finished-drinks.jpg",
      },
    ],
  },
  {
    name: "Live Acoustic Duo",
    description:
      "Hourly live vocals and acoustic guitar for arrival, dinner or a short feature set at a reception.",
    rateUnit: "hour" as const,
    basePriceMinor: 550_000,
    includedMinutes: null,
    extraHourRateMinor: null,
    images: [
      {
        file: "services/acoustic-wedding-duo.jpg",
      },
      {
        file: "services/acoustic-outdoor-set.jpg",
      },
      {
        file: "services/acoustic-guitar-detail.jpg",
      },
    ],
  },
  {
    name: "Reception Emcee",
    description:
      "Hourly microphone hosting for names, entrances, toasts and transitions at family celebrations.",
    rateUnit: "hour" as const,
    basePriceMinor: 280_000,
    includedMinutes: null,
    extraHourRateMinor: null,
    images: [
      {
        file: "services/emcee-reception-mic.jpg",
      },
      {
        file: "services/emcee-cue-sheet.jpg",
      },
      {
        file: "services/emcee-program-notes.jpg",
      },
    ],
  },
  {
    name: "Speech and PA Support",
    description:
      "Two speakers, wireless microphones and an operator for speeches, audience questions and playback in one room.",
    basePriceMinor: 950_000,
    includedMinutes: 6 * 60,
    extraHourRateMinor: 150_000,
    images: [
      {
        file: "services/audio-mixing-desk.jpg",
      },
      {
        file: "services/audio-speaker-stand.jpg",
      },
      {
        file: "services/audio-room-microphone.jpg",
      },
    ],
  },
  {
    name: "Reception Table Florals",
    description:
      "Seasonal floral arrangements for up to six guest tables and one head table, installed and collected on site.",
    basePriceMinor: 1_680_000,
    includedMinutes: 6 * 60,
    extraHourRateMinor: 160_000,
    images: [
      {
        file: "services/florals-long-reception-table.jpg",
      },
      {
        file: "services/florals-vase-detail.jpg",
      },
      {
        file: "services/florals-round-table-layout.jpg",
      },
    ],
  },
  {
    name: "Floral Portrait Backdrop",
    description:
      "One freestanding floral frame for guest portraits, with delivery, styling and dismantling.",
    basePriceMinor: 1_350_000,
    includedMinutes: 6 * 60,
    extraHourRateMinor: 170_000,
    images: [
      {
        file: "services/backdrop-floral-frame.jpg",
      },
      {
        file: "services/backdrop-draped-arch.jpg",
      },
      {
        file: "services/backdrop-portrait-use.jpg",
      },
    ],
  },
  {
    name: "Welcome and Wayfinding Signs",
    description:
      "A coordinated welcome board, seating guide and two directional signs placed before guests arrive.",
    basePriceMinor: 720_000,
    includedMinutes: 5 * 60,
    extraHourRateMinor: 95_000,
    images: [
      {
        file: "services/signage-welcome-board.jpg",
      },
      {
        file: "services/signage-framed-guide.jpg",
      },
      {
        file: "services/signage-ceremony-arrow.jpg",
      },
    ],
  },
];
