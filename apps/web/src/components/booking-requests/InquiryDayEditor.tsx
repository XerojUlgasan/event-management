import { formatQuotationMoney } from "../../lib/utils/formatting/money";
import {
  resolvePackageServiceTerms,
  type PackageAddon,
} from "@event-management/contracts/catalog-service-terms";
import {
  deriveDayEndsAt,
  packageEventMinutes,
  packageServiceTimeError,
  separateVenueMinutes,
  venueExcessMinutes,
} from "@event-management/contracts/booking-day-choices";
import {
  getAdminOrganizerPackage,
  getAdminOrganizerService,
  getAdminVenue,
} from "../../lib/data/catalog/organizer-catalog";
import "../../styles/booking-requests/booking-flow-dialog.css";
import { calendarDateInTimeZone } from "@event-management/contracts/calendar-date";
import { formatEnPh } from "../../lib/utils/formatting/dates";
import { VenueArrangementFields } from "./VenueArrangementFields";
import { customerVenueSchema } from "@event-management/contracts/booking-requests";
import { InquiryDatePicker } from "./InquiryDatePicker";
import { InquiryCatalogThumbnail } from "./InquiryCatalogThumbnail";
import { InquiryServiceRow, type DayEditorService } from "./InquiryServiceRow";
import { PlanningItemIdentity } from "./PlanningItemIdentity";
import "../../styles/workspaces/organizer/inquiry-day-editor.css";
import "../../styles/workspaces/organizer/inquiry-planning.css";
import {
  useEffect,
  useImperativeHandle,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
  type Ref,
  type SubmitEvent,
} from "react";
import {
  Button,
  Dialog,
  FormField,
  PriceSummaryCard,
  PriceSummaryRow,
  QuantityStepper,
  Input,
  Icon,
  Textarea,
} from "@event-management/ui";
import {
  eventDayPlanSchema,
  type InquiryWorkflow,
  type InquiryWorkflowAction,
  type UseLatestDaySelectionVersionInput,
} from "@event-management/contracts/inquiry-workflow";
import {
  MAX_BOOKING_ADDON_SERVICES,
  MAX_PACKAGE_ADDON_QUANTITY,
  MAX_SPECIAL_REQUESTS_LENGTH,
  MAX_VENUE_MINUTES,
} from "@event-management/contracts/limits/booking-requests";
import type { InquiryCatalogItem } from "@event-management/contracts/inquiry-desk";
import type {
  OrganizerCatalog,
  OrganizerCatalogItem,
} from "@event-management/contracts/organizer-catalog";
import type { EventDayPlan } from "@event-management/contracts/inquiry-workflow";
import type { CatalogPackage } from "@event-management/contracts/catalog";
import { getBookingPackage } from "../../lib/data/booking-requests/packages";
import {
  localInput,
  zonedInstant,
} from "../../lib/utils/event-days/event-day-time";
import { InquiryCatalogDialog } from "./InquiryCatalogDialog";
import { focusPlanningControl } from "./planning-focus";

const durations = [2, 3, 4, 6];

export type DayEditorNavigation = {
  requestLeave: (proceed: () => void) => void;
};

type Day = InquiryWorkflow["days"][number];

type Service = DayEditorService;

type PackageService = CatalogPackage["services"][number];

function packageService(row: PackageService, existing?: Service): Service {
  const terms = resolvePackageServiceTerms(row.standalone, row);

  return {
    ...existing,
    serviceId: row.serviceId,
    name: row.name,
    included: true,
    addPriceMinor: row.addPriceMinor ?? 0,
    includedPax: terms.includedPax,
    includedMinutes: terms.includedMinutes,
    requestedPax: existing?.requestedPax ?? terms.includedPax,
    requestedHours: existing?.requestedHours ?? null,
    notes: existing?.notes ?? null,
    allowExtraGuests: terms.allowExtraGuests,
    allowExtraHours: terms.allowExtraHours,
    extraPaxRateMinor: terms.extraPaxRateMinor,
    extraHourRateMinor: terms.extraHourRateMinor,
    addons: row.addons ?? existing?.addons,
    addonQuantities: existing?.addonQuantities ?? [],
  };
}

function savedAddonQuantities(day?: Day) {
  return Object.fromEntries(
    (day?.packageAddons ?? []).map(({ id, quantity }) => [id, quantity]),
  );
}

function formatVenueHours(minutes: number) {
  return Number((minutes / 60).toFixed(4));
}

function venueMinutesFromHours(hours: string) {
  return hours === "" ? null : Math.round(Number(hours) * 60);
}

function readTime(
  date: string,
  time: string | null,
  zone: string,
  saved: string | null,
) {
  if (!time) return null;

  const input = `${date}T${time}`;

  return saved && localInput(saved, zone) === input
    ? saved
    : zonedInstant(input, zone);
}

function publicPackage(item: OrganizerCatalogItem): CatalogPackage {
  return {
    id: item.id,
    name: item.name,
    slug: item.slug,
    description: item.description,
    maxGuests: item.maxGuests ?? 1,
    price: {
      kind: "fixed",
      currency: "PHP",
      amountMinor: (item.pricePesos ?? 0) * 100,
    },
    packageType: "catalog",
    customForBookingRequestId: null,
    imageUrl: item.imageUrl,
    archivedAt: item.archivedAt,
    publishedAt: item.publishedAt,
    createdAt: "",
    updatedAt: "",
    eventType: item.eventType ?? null,
    durationMinutes: item.durationMinutes ?? null,
    defaultDownPaymentMinor: null,
    venueIds: item.packageVenueIds ?? [],
    venueId: item.packageVenueId ?? null,
    venueIsOptional: true,
    contents: item.contents ?? { inclusions: [], exclusions: [] },
    services: item.packageServices ?? [],
    gallery: [],
    addons: item.packageAddons ?? [],
  };
}

export function InquiryDayEditor({
  organizerId,
  organizerSlug,
  inquiryId,
  day,
  move,
  state,
  pending,
  feedback,
  manageBlocked,
  onSave,
  onUseLatestVersion,
  onCancel,
  navigationRef,
  customerCatalog,
  onReview,
  initialPlan,
}: {
  organizerId: string;
  organizerSlug?: string;
  inquiryId: string;
  day?: Day;
  move: boolean;
  state: Pick<InquiryWorkflow, "bookingTimeZone" | "dayDecisions">;
  customerCatalog?: OrganizerCatalog;
  onReview?: (plan: EventDayPlan) => void;
  initialPlan?: EventDayPlan;
  pending: boolean;
  feedback: ReactNode;
  manageBlocked: string | undefined;
  onSave: (action: InquiryWorkflowAction) => void;
  onUseLatestVersion?: (input: UseLatestDaySelectionVersionInput) => void;
  onCancel: () => void;
  navigationRef?: Ref<DayEditorNavigation>;
}) {
  const submitId = useId();
  const zone = state.bookingTimeZone;
  const timeErrorId = useId();

  const initialVenue =
    initialPlan?.venueId !== day?.venueId
      ? customerCatalog?.items.find(
          (item) =>
            item.collection === "venues" && item.id === initialPlan?.venueId,
        )
      : undefined;

  const initialPackage =
    initialPlan?.packageId !== day?.packageId
      ? customerCatalog?.items.find(
          (item) =>
            item.collection === "packages" &&
            item.id === initialPlan?.packageId,
        )
      : undefined;

  const [venue, setVenue] = useState({
    id: initialPlan ? initialPlan.venueId : (day?.venueId ?? null),
    name:
      initialPlan && initialPlan.venueId !== day?.venueId
        ? (initialVenue?.name ?? "")
        : (day?.venueName ?? ""),
    includedMinutes:
      initialVenue?.includedMinutes ?? day?.venueIncludedMinutes ?? null,
    maxGuests: initialVenue?.maxGuests ?? day?.venueMaxGuests ?? null,
  });
  const [arrangement, setArrangement] = useState<
    "catalog" | "customer_provided" | "help_requested" | "none"
  >(
    initialPlan?.venueKind === "customer_provided" ||
      initialPlan?.venueKind === "help_requested"
      ? initialPlan.venueKind
      : initialPlan && !initialPlan.venueId
        ? "none"
        : initialPlan?.venueId
          ? "catalog"
          : day?.venueKind === "customer_provided" ||
              day?.venueKind === "help_requested"
            ? day.venueKind
            : day?.venueId
              ? "catalog"
              : "none",
  );
  const [customerVenue, setCustomerVenue] = useState({
    name:
      (initialPlan && "customerVenue" in initialPlan
        ? initialPlan.customerVenue?.name
        : day?.customerVenue?.name) ?? "",
    address:
      (initialPlan && "customerVenue" in initialPlan
        ? initialPlan.customerVenue?.address
        : day?.customerVenue?.address) ?? "",
    instructions:
      (initialPlan && "customerVenue" in initialPlan
        ? initialPlan.customerVenue?.instructions
        : day?.customerVenue?.instructions) ?? "",
  });
  const [venueDraft, setVenueDraft] = useState<typeof customerVenue | null>(
    null,
  );
  const [validateVenueDraft, setValidateVenueDraft] = useState(false);
  const venueFields = useRef<HTMLDivElement>(null);
  const [selectedPackage, setSelectedPackage] = useState({
    id: initialPlan ? initialPlan.packageId : (day?.packageId ?? null),
    name:
      initialPackage?.name ??
      (initialPlan && initialPlan.packageId !== day?.packageId
        ? ""
        : (day?.packageName ?? "")),
  });
  const [loadedPackage, setLoadedPackage] = useState<CatalogPackage | null>(
    initialPackage ? publicPackage(initialPackage) : null,
  );
  const [venueOptions, setVenueOptions] = useState<
    Awaited<ReturnType<typeof getAdminVenue>>[]
  >([]);
  const [pendingChoice, setPendingChoice] = useState(false);
  const [venueNotice, setVenueNotice] = useState("");
  const prefillVenue = useRef(false);
  const allowInitialVenuePrefill = useRef(!day);

  const [addonQuantities, setAddonQuantities] = useState(() =>
    initialPlan?.packageAddons
      ? Object.fromEntries(
          initialPlan.packageAddons.map(({ addonId, quantity }) => [
            addonId,
            quantity,
          ]),
        )
      : savedAddonQuantities(day),
  );

  const [addonsEdited, setAddonsEdited] = useState(false);
  const [venueHoursInput, setVenueHoursInput] = useState<string | undefined>(
    initialPlan?.venueMinutes == null
      ? undefined
      : String(formatVenueHours(initialPlan.venueMinutes)),
  );
  const [loadingSelection, setLoadingSelection] = useState(false);

  const [services, setServices] = useState<Service[]>(() => {
    if (!initialPlan?.services) return day?.services ?? [];

    return initialPlan.services.flatMap((choice) => {
      const saved = day?.services.find(
        (entry) => entry.serviceId === choice.serviceId,
      );

      const item = customerCatalog?.items.find(
        (entry) =>
          entry.collection === "services" && entry.id === choice.serviceId,
      );

      const included = initialPackage?.packageServices?.find(
        (entry) => entry.serviceId === choice.serviceId,
      );

      const pricing = item?.pricing;
      const packageChanged = initialPlan.packageId !== day?.packageId;
      const pinned =
        saved && (!packageChanged || !saved.included) ? saved : undefined;
      const base: Service | undefined =
        (packageChanged && included ? packageService(included) : pinned) ??
        (included
          ? packageService(included)
          : item
            ? {
                serviceId: item.id,
                name: item.name,
                included: false,
                addons: item.serviceAddons ?? [],
                addonQuantities: [],
                requestedHours: null,
                requestedPax: null,
                notes: null,
                includedPax: pricing?.includedPax ?? null,
                includedMinutes: pricing?.includedMinutes ?? null,
                allowExtraGuests: pricing?.extraPaxRateMinor != null,
                allowExtraHours: pricing?.extraHourRateMinor != null,
                extraPaxRateMinor: pricing?.extraPaxRateMinor ?? null,
                extraHourRateMinor: pricing?.extraHourRateMinor ?? null,
              }
            : undefined);

      return base
        ? [
            {
              ...base,
              requestedHours: choice.requestedHours ?? null,
              requestedPax: choice.requestedPax ?? null,
              notes: choice.notes ?? null,
              addonQuantities: choice.addonQuantities ?? [],
            },
          ]
        : [];
    });
  });

  const [privatePackage, setPrivatePackage] = useState<CatalogPackage | null>(
    null,
  );
  const [packageError, setPackageError] = useState("");
  const [packageAttempt, setPackageAttempt] = useState(0);
  const today = calendarDateInTimeZone(new Date(), zone);
  const [date, setDate] = useState(
    move ? "" : (initialPlan?.date ?? day?.date ?? ""),
  );
  const [endDate, setEndDate] = useState(
    move
      ? ""
      : localInput(
          initialPlan ? initialPlan.endsAt : (day?.endsAt ?? null),
          zone,
        ).slice(0, 10) || date,
  );
  const [start, setStart] = useState(
    localInput(
      initialPlan ? initialPlan.startsAt : (day?.startsAt ?? null),
      zone,
    ).slice(11),
  );
  const [end, setEnd] = useState(
    localInput(
      initialPlan ? initialPlan.endsAt : (day?.endsAt ?? null),
      zone,
    ).slice(11),
  );
  const [note, setNote] = useState(
    customerCatalog
      ? ""
      : initialPlan
        ? (initialPlan.notes ?? "")
        : (day?.notes ?? ""),
  );
  const [catalog, setCatalog] = useState<Record<string, InquiryCatalogItem>>(
    {},
  );
  const [pickKind, setPickKind] = useState<"venue" | "service" | "package">();
  const pickerOpener = useRef<HTMLElement | null>(null);
  const [error, setError] = useState("");
  const [guests, setGuests] = useState(
    String(
      initialPlan ? (initialPlan.guestCount ?? "") : (day?.guestCount ?? ""),
    ),
  );
  const [dirty, setDirty] = useState(false);
  const [dateRequired, setDateRequired] = useState(false);

  const [discard, setDiscard] = useState<{ proceed: () => void }>();
  const heading = useRef<HTMLHeadingElement>(null);
  const calendarError = useRef<HTMLParagraphElement>(null);
  const endField = useRef<HTMLInputElement>(null);
  const opener = useRef(
    typeof document === "undefined" ? null : document.activeElement,
  );

  useLayoutEffect(() => {
    if (dateRequired) calendarError.current?.focus();
  }, [dateRequired]);

  function requestLeave(proceed: () => void) {
    if (pending) return;

    if (dirty) setDiscard({ proceed });
    else proceed();
  }

  useImperativeHandle(navigationRef, () => ({
    requestLeave: (proceed) =>
      requestLeave(() => {
        onCancel();
        proceed();
      }),
  }));

  useLayoutEffect(() => {
    const trigger = opener.current;
    heading.current?.focus();

    return () => {
      if (trigger instanceof HTMLElement && trigger.isConnected)
        trigger.focus();
    };
  }, []);

  useEffect(() => {
    if (!day) return;

    let current = true;
    setPackageError("");
    getBookingPackage(
      inquiryId,
      day.id,
      !customerCatalog,
      customerCatalog ? undefined : organizerId,
    ).then(
      (result) => {
        if (current) {
          setPrivatePackage(result.customPackage ?? null);
          setLoadedPackage(
            (loaded) =>
              loaded ?? result.package ?? result.customPackage ?? null,
          );
        }
      },
      (cause: unknown) => {
        if (current)
          setPackageError(
            cause instanceof Error
              ? cause.message
              : "Unable to load private package.",
          );
      },
    );

    return () => {
      current = false;
    };
  }, [day?.id, inquiryId, organizerId, packageAttempt, customerCatalog]);

  const pkg = loadedPackage?.id === selectedPackage.id ? loadedPackage : null;
  const originalPackage =
    selectedPackage.id != null && selectedPackage.id === day?.packageId;
  const includedGuests =
    (originalPackage ? day?.packageMaxGuests : pkg?.maxGuests) ?? null;
  const packageVenueIds =
    (pkg as (CatalogPackage & { venueIds?: string[] }) | null)?.venueIds ??
    (originalPackage
      ? (day as (Day & { packageVenueIds?: string[] }) | undefined)
          ?.packageVenueIds
      : undefined) ??
    ((originalPackage ? day?.packageVenueId : pkg?.venueId)
      ? [(originalPackage ? day?.packageVenueId : pkg?.venueId)!]
      : []);
  const separateVenue = !!venue.id && !packageVenueIds.includes(venue.id);
  const venueCapacity = venue.maxGuests;
  const requiredCapacity = Math.max(Number(guests) || 0, includedGuests ?? 0);
  const requiredCapacityRef = useRef(requiredCapacity);
  requiredCapacityRef.current = requiredCapacity;

  useEffect(() => {
    if (!organizerSlug || !selectedPackage.id || !pkg) {
      setVenueOptions([]);

      return;
    }

    let active = true;
    const prefilling = prefillVenue.current;
    Promise.all(
      packageVenueIds.map((id) =>
        customerCatalog
          ? Promise.resolve(
              customerCatalog.items.find(
                (item) => item.id === id && item.collection === "venues",
              ) as unknown as Awaited<ReturnType<typeof getAdminVenue>>,
            )
          : getAdminVenue(organizerSlug, id),
      ),
    )
      .then((options) => {
        if (!active) return;

        options = options.filter(Boolean);
        setVenueOptions(options);

        if (prefillVenue.current) {
          prefillVenue.current = false;

          const fitting = options.filter(
            (option) =>
              option.maxGuests != null &&
              option.maxGuests >= requiredCapacityRef.current,
          );

          setPendingChoice(fitting.length > 1);

          if (fitting.length === 1) {
            const option = fitting[0];
            setArrangement("catalog");
            setVenue({
              id: option.id,
              name: option.name,
              includedMinutes: option.includedMinutes ?? null,
              maxGuests: option.maxGuests,
            });
            setPendingChoice(false);
            setVenueNotice("");
          } else {
            setVenue({
              id: null,
              name: "",
              includedMinutes: null,
              maxGuests: null,
            });
            setVenueNotice(
              fitting.length
                ? "Choose an included venue or No venue."
                : "No included venue fits. No venue selected.",
            );
          }
        }
      })
      .catch(() => {
        if (active) {
          setVenueOptions([]);

          if (prefilling && !prefillVenue.current) return;

          prefillVenue.current = false;
          setPendingChoice(true);
          setVenueNotice(
            "Unable to load included venues. Choose No venue or retry.",
          );
        }
      });

    return () => {
      active = false;
    };
  }, [
    organizerSlug,
    selectedPackage.id,
    pkg,
    packageVenueIds.join("|"),
    customerCatalog,
  ]);

  const guestRate = pkg?.addons?.find(
    ({ unit }) => unit === "guest",
  )?.priceMinor;

  const extraGuests = Math.max(0, Number(guests) - (includedGuests ?? 0));

  const addons = (
    pkg?.addons ??
    (originalPackage ? day?.packageAddons : []) ??
    []
  ).filter(({ unit }) => unit !== "guest");

  const packageAddons = addons.flatMap(({ id }) =>
    addonQuantities[id] > 0
      ? [{ addonId: id, quantity: addonQuantities[id] }]
      : [],
  );

  const durationMinutes =
    (originalPackage ? day?.packageIncludedMinutes : pkg?.durationMinutes) ??
    null;
  const packageMinutes = packageEventMinutes(
    { durationMinutes, addons },
    packageAddons,
  );
  const savedVenueMinutes =
    venue.id === day?.venueId && day?.venueIncludedMinutes != null
      ? day.venueIncludedMinutes + (day.venueExcessMinutes ?? 0)
      : null;
  const venueMinutes = separateVenue
    ? separateVenueMinutes(
        venue,
        venueHoursInput === undefined
          ? savedVenueMinutes
          : venueMinutesFromHours(venueHoursInput),
        null,
      )
    : null;

  const plannedMinutes = selectedPackage.id ? packageMinutes : venueMinutes;

  function setDerivedEnd(nextStart: string, nextMinutes: number | null) {
    if (!date || !nextStart || nextMinutes === null) return;

    try {
      const derived = deriveDayEndsAt(
        readTime(date, nextStart, zone, day?.startsAt ?? null),
        nextMinutes,
      );
      const local = localInput(derived, zone);
      setEnd(local.slice(11));
      setEndDate(local.slice(0, 10));
    } catch {
      // The schedule fields report invalid wall-clock times.
    }
  }

  useEffect(() => {
    if (!selectedPackage.id) return;

    if (!date || !start || packageMinutes === null) {
      setEnd("");
      setEndDate(date);

      return;
    }

    setDerivedEnd(start, packageMinutes);
  }, [selectedPackage.id, date, start, packageMinutes, zone]);

  function changeAddon(id: string, unit: string, value: string) {
    const quantity = Number(value);
    const next = { ...addonQuantities, [id]: quantity };
    setAddonQuantities(next);
    setAddonsEdited(true);

    if (customerCatalog) setDirty(true);

    if (
      unit === "hour" &&
      Number.isInteger(quantity) &&
      quantity >= 0 &&
      quantity <= MAX_PACKAGE_ADDON_QUANTITY
    ) {
      setDerivedEnd(
        start,
        packageEventMinutes(
          { durationMinutes, addons },
          addons.flatMap(({ id: addonId }) =>
            next[addonId] > 0 ? [{ addonId, quantity: next[addonId] }] : [],
          ),
        ),
      );
    }
  }

  const range = date !== endDate;

  const label = (value: string) =>
    value
      ? formatEnPh(new Date(value), {
          timeZone: "UTC",
          month: "short",
          day: "numeric",
          year:
            date.slice(0, 4) !== endDate.slice(0, 4) ? "numeric" : undefined,
        })
      : "";

  const dateLabel = range ? label(date) + " – " + label(endDate) : label(date);
  function changeDates(next: string, reset = false) {
    if (selectedPackage.id || reset || range || next <= date || !date)
      setDate(next);

    setEndDate(next);
    setDateRequired(false);
    setDirty(true);
    setError("");
  }
  let startsAt: string | null = null;
  let endsAt: string | null = null;
  let timeError = "";

  if (date) {
    try {
      startsAt = readTime(date, start, zone, day?.startsAt ?? null);
      endsAt = readTime(endDate, end, zone, day?.endsAt ?? null);

      if (range && !end)
        timeError = "Enter an end time for the selected end date.";

      if (startsAt && endsAt && Date.parse(endsAt) <= Date.parse(startsAt))
        timeError =
          "End must follow start. Select a later date for overnight events.";
    } catch (cause) {
      timeError =
        cause instanceof Error ? cause.message : "Enter valid event times.";
    }
  }

  const minutes =
    startsAt && endsAt && !timeError
      ? Math.round((Date.parse(endsAt) - Date.parse(startsAt)) / 60000)
      : 0;
  function openPicker(
    kind: NonNullable<typeof pickKind>,
    trigger: HTMLElement,
  ) {
    pickerOpener.current = trigger;
    setPickKind(kind);
  }

  function closePicker() {
    const trigger = pickerOpener.current;
    setPickKind(undefined);

    window.requestAnimationFrame(() => {
      if (!focusPlanningControl(trigger)) heading.current?.focus();
    });
  }

  function remember(items: InquiryCatalogItem[]) {
    setCatalog((current) => ({
      ...current,
      ...Object.fromEntries(items.map((item) => [item.id, item])),
    }));
    setDirty(true);
  }
  function submit(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault();

    if (manageBlocked || pending || loadingSelection) return;

    setError("");

    if (!date) {
      setDateRequired(true);

      return;
    }

    if (selectedPackage.id && (pendingChoice || prefillVenue.current)) {
      setError("Choose an included venue or No venue.");

      return;
    }

    if (venue.id && venueCapacity != null && requiredCapacity > venueCapacity) {
      setError("Choose a venue that fits the expected guests.");

      return;
    }

    const tooLong = services.find(
      (service) =>
        service.included &&
        packageServiceTimeError(packageMinutes, service.requestedHours),
    );

    if (tooLong) {
      setError(
        `${tooLong.name}: ${packageServiceTimeError(packageMinutes, tooLong.requestedHours)}`,
      );

      return;
    }

    if (timeError) {
      endField.current?.focus();

      return;
    }

    if (
      arrangement === "customer_provided" &&
      (!customerVenue.name.trim() || !customerVenue.address.trim())
    ) {
      setVenueDraft({ ...customerVenue });
      setValidateVenueDraft(true);
      setError("Enter a venue name and address.");
      window.requestAnimationFrame(() =>
        venueFields.current
          ?.querySelector<HTMLInputElement>('[aria-invalid="true"]')
          ?.focus(),
      );

      return;
    }

    const parsed = eventDayPlanSchema.safeParse({
      date,
      startsAt,
      endsAt,
      guestCount: guests ? Number(guests) : null,
      ...(arrangement === "customer_provided"
        ? {
            venueKind: "customer_provided",
            venueId: null,
            customerVenue: {
              name: customerVenue.name.trim(),
              address: customerVenue.address.trim(),
              instructions: customerVenue.instructions.trim() || null,
            },
          }
        : arrangement === "help_requested"
          ? { venueKind: "help_requested", venueId: null }
          : {
              venueId: venue.id,
              venueKind: venue.id
                ? separateVenue
                  ? "separate"
                  : "included"
                : "none",
            }),
      ...((addonsEdited ||
        !originalPackage ||
        !(day?.unavailablePackageAddonCount ?? 0)) && { packageAddons }),
      ...(separateVenue &&
        (venueHoursInput !== undefined || venue.id !== day?.venueId) && {
          venueMinutes,
        }),
      packageId: selectedPackage.id,
      setup: initialPlan ? initialPlan.setup : (day?.setup ?? null),
      notes: customerCatalog ? null : note.trim() || null,
      services: services.map(
        ({ serviceId, requestedHours, requestedPax, notes }) => ({
          serviceId,
          ...(requestedHours !== null && { requestedHours }),
          ...(requestedPax != null && { requestedPax }),
          ...(!customerCatalog && notes?.trim() && { notes: notes.trim() }),
        }),
      ),
    });

    if (!parsed.success) {
      setValidateVenueDraft(true);
      setError(parsed.error.issues[0]?.message ?? "Check the day details.");

      return;
    }

    const savedDay = {
      ...parsed.data,
      services: (parsed.data.services ?? []).map((entry) => ({
        ...entry,
        addonQuantities:
          services.find((service) => service.serviceId === entry.serviceId)
            ?.addonQuantities ?? [],
      })),
    };

    if (onReview) {
      onReview(savedDay);

      return;
    }

    if (move && day) {
      if (!startsAt || !endsAt) {
        setError("Enter the replacement start and end times.");

        return;
      }

      onSave({ kind: "move_day", eventDayId: day.id, day: savedDay });

      return;
    }

    onSave({ kind: "save_day", eventDayId: day?.id ?? null, day: savedDay });
  }

  const context = { organizerId, inquiryId };
  const dayTitle =
    day &&
    formatEnPh(new Date(day.date), {
      day: "numeric",
      month: "long",
      weekday: "long",
      timeZone: "UTC",
    });

  const confirmed =
    day &&
    state.dayDecisions.some(
      ({ eventDayId, confirmedAt }) => eventDayId === day.id && confirmedAt,
    );

  function choosePackage(next: CatalogPackage) {
    if (next.id !== selectedPackage.id) {
      prefillVenue.current =
        allowInitialVenuePrefill.current &&
        !!organizerSlug &&
        (next.venueIds?.length ?? (next.venueId ? 1 : 0)) > 0;
      allowInitialVenuePrefill.current = false;
      setVenueHoursInput(undefined);
      setVenueNotice("");
      setPendingChoice(false);
      const quantities =
        next.id === day?.packageId ? savedAddonQuantities(day) : {};

      setAddonQuantities(quantities);
      setAddonsEdited(false);
      setDerivedEnd(
        start,
        packageEventMinutes(
          {
            durationMinutes: next.durationMinutes ?? null,
            addons: next.addons ?? [],
          },
          Object.entries(quantities).map(([addonId, quantity]) => ({
            addonId,
            quantity,
          })),
        ),
      );
    }

    if (next.id !== selectedPackage.id) {
      setServices((current) => {
        const included = (next.services ?? [])
          .filter((row) => (row.addPriceMinor ?? 0) === 0)
          .map((row) =>
            packageService(
              row,
              current.find((service) => service.serviceId === row.serviceId),
            ),
          );

        return [
          ...included,
          ...current.filter(
            (service) =>
              !service.included &&
              !next.services?.some(
                (item) => item.serviceId === service.serviceId,
              ),
          ),
        ];
      });
    }

    setLoadedPackage(next);
    setSelectedPackage({ id: next.id, name: next.name });
  }

  async function loadSelection(
    items: InquiryCatalogItem[],
    apply: () => Promise<void>,
  ) {
    closePicker();
    setError("");
    setLoadingSelection(true);

    try {
      await apply();
      remember(items);
      window.requestAnimationFrame(() =>
        focusPlanningControl(pickerOpener.current),
      );
    } catch (cause) {
      setError(
        cause instanceof Error
          ? cause.message
          : "Unable to load the selected catalog item.",
      );
    } finally {
      setLoadingSelection(false);
    }
  }

  function versionAction(
    kind: UseLatestDaySelectionVersionInput["kind"],
    itemId: string | null,
    name: string,
    pinned: string | null | undefined,
    latest: string | null | undefined,
  ) {
    if (
      !day ||
      day.status !== "requested" ||
      move ||
      !onUseLatestVersion ||
      !itemId ||
      !pinned ||
      !latest ||
      pinned === latest
    )
      return null;

    return (
      <Button
        type="button"
        size="small"
        variant="secondary"
        aria-label={`Use latest version of ${name}`}
        aria-describedby={manageBlocked ? submitId : undefined}
        disabled={!!manageBlocked || pending || loadingSelection || dirty}
        onClick={() =>
          onUseLatestVersion({
            eventDayId: day.id,
            kind,
            itemId,
            expectedDayUpdatedAt: day.updatedAt,
          })
        }
      >
        Use latest version
      </Button>
    );
  }

  function selection(kind: "package" | "venue") {
    const selected = kind === "package" ? selectedPackage : venue;

    return (
      <section className="planning-editor-selection">
        <h3>{kind === "package" ? "Package" : "Venue"}</h3>
        {selected.id || kind === "venue" ? (
          <div
            className={`planning-catalog-card${kind === "venue" ? " planning-venue-card" : ""}`}
          >
            <PlanningItemIdentity
              entity={kind}
              id={selected.id}
              name={selected.name}
            >
              <InquiryCatalogThumbnail
                customer={!!customerCatalog}
                {...context}
                {...(kind === "package"
                  ? { kind, eventDayId: day?.id ?? "" }
                  : { kind })}
                id={selected.id}
                name={selected.name}
                item={selected.id ? catalog[selected.id] : undefined}
              />
              <div>
                <strong>
                  {selected.id
                    ? selected.name
                    : pendingChoice
                      ? "Choose a venue"
                      : arrangement === "customer_provided"
                        ? customerVenue.name
                        : arrangement === "help_requested"
                          ? "Help finding a venue requested"
                          : "No venue"}
                </strong>
                {kind === "venue" && arrangement === "customer_provided" && (
                  <small>{customerVenue.address}</small>
                )}
                {kind === "venue" && selected.id && (
                  <small>
                    {separateVenue
                      ? "Chosen separately"
                      : "Included in package"}
                  </small>
                )}
              </div>
            </PlanningItemIdentity>
            <Button
              variant="secondary"
              size="icon"
              icon="edit"
              className="planning-selection-change"
              aria-label={
                kind === "venue" && !selected.id
                  ? "Change venue"
                  : `Replace ${kind} ${selected.name}`
              }
              title={kind === "venue" ? "Change venue" : "Change package"}
              onClick={(event) => openPicker(kind, event.currentTarget)}
            />
            {kind === "package" && (
              <Button
                variant="secondary"
                size="icon"
                icon="trash"
                aria-label={`Remove ${kind} ${selected.name}`}
                onClick={() => {
                  setDirty(true);

                  prefillVenue.current = false;
                  setPendingChoice(false);
                  setVenueNotice("");

                  setServices((current) =>
                    current.filter((item) => !item.included),
                  );
                  setSelectedPackage({ id: null, name: "" });
                  setAddonQuantities({});
                  setAddonsEdited(false);
                  setDerivedEnd(
                    start,
                    separateVenueMinutes(
                      venue,
                      venueMinutes ?? savedVenueMinutes,
                      null,
                    ),
                  );
                }}
              />
            )}
          </div>
        ) : (
          <Button
            variant="secondary"
            className="planning-add-catalog"
            icon="plus"
            aria-haspopup="dialog"
            onClick={(event) => openPicker(kind, event.currentTarget)}
          >
            Add {kind}
          </Button>
        )}
        {kind === "package" &&
          selected.id === day?.packageId &&
          versionAction(
            kind,
            selected.id,
            selected.name,
            day?.packageVersionId,
            day?.latestPackageVersionId,
          )}
        {kind === "venue" &&
          selected.id === day?.venueId &&
          versionAction(
            kind,
            selected.id,
            selected.name,
            day?.venueVersionId,
            day?.latestVenueVersionId,
          )}
        {kind === "package" &&
          privatePackage &&
          privatePackage.id !== selected.id && (
            <Button
              variant="secondary"
              size="small"
              onClick={() => {
                setDirty(true);

                choosePackage(privatePackage);
              }}
            >
              Use private package
            </Button>
          )}
        {kind === "venue" && (
          <>
            {venueNotice && <p role="status">{venueNotice}</p>}
            {separateVenue && venue.includedMinutes !== null && (
              <FormField
                label="Total venue time (hours)"
                description={`${formatVenueHours(venue.includedMinutes)} hr included + ${formatVenueHours(venueExcessMinutes(venueMinutes, venue.includedMinutes))} hr overtime`}
              >
                {(field) => (
                  <Input
                    {...field}
                    type="number"
                    min={1 / 60}
                    max={MAX_VENUE_MINUTES / 60}
                    step="any"
                    name="venueHours"
                    value={
                      venueHoursInput ??
                      (venueMinutes === null
                        ? ""
                        : formatVenueHours(venueMinutes))
                    }
                    onChange={(event) => {
                      const input = event.currentTarget;
                      setVenueHoursInput(input.value);

                      if (!selectedPackage.id && input.validity.valid) {
                        setDerivedEnd(
                          start,
                          separateVenueMinutes(
                            venue,
                            venueMinutesFromHours(input.value),
                            null,
                          ),
                        );
                      }
                    }}
                  />
                )}
              </FormField>
            )}
            {venueCapacity != null && Number(guests) > venueCapacity && (
              <p
                role="status"
                className="planning-decision planning-decision-warning"
              >
                Venue capacity is {venueCapacity} guests. Choose a venue that
                fits.
              </p>
            )}
          </>
        )}
        {kind === "package" &&
          customerCatalog &&
          (addons.length > 0 ||
            pkg?.addons?.some((addon) => addon.unit === "guest")) && (
            <PriceSummaryCard title="Package add-ons" headingLevel={3}>
              {pkg?.addons
                ?.filter((addon) => addon.unit === "guest")
                .map((addon) => (
                  <PriceSummaryRow
                    key={addon.id}
                    label={addon.label}
                    hint={`${formatQuotationMoney(addon.priceMinor)} per guest`}
                  >
                    <span>Set using total guests</span>
                  </PriceSummaryRow>
                ))}
              {addons.map(({ id, label, unit, priceMinor }) => (
                <PriceSummaryRow
                  key={id}
                  label={label}
                  hint={`${formatQuotationMoney(priceMinor)} per ${unit}`}
                >
                  <QuantityStepper
                    label={label}
                    value={addonQuantities[id] ?? 0}
                    max={MAX_PACKAGE_ADDON_QUANTITY}
                    disabled={
                      originalPackage &&
                      (day?.unavailablePackageAddonCount ?? 0) > 0
                    }
                    onChange={(value) => changeAddon(id, unit, String(value))}
                  />
                </PriceSummaryRow>
              ))}
            </PriceSummaryCard>
          )}
        {kind === "package" &&
          !customerCatalog &&
          addons.map(({ id, label, unit }) => (
            <FormField
              key={id}
              label={
                unit === "hour"
                  ? `${label} (additional package hours)`
                  : `${label} (quantity)`
              }
            >
              {(field) => (
                <Input
                  {...field}
                  name={`addon-${id}`}
                  disabled={
                    !!customerCatalog &&
                    originalPackage &&
                    (day?.unavailablePackageAddonCount ?? 0) > 0
                  }
                  type="number"
                  min="0"
                  step="1"
                  max={MAX_PACKAGE_ADDON_QUANTITY}
                  value={addonQuantities[id] ?? 0}
                  onChange={(event) =>
                    changeAddon(id, unit, event.target.value)
                  }
                />
              )}
            </FormField>
          ))}
        {kind === "package" &&
          originalPackage &&
          !addonsEdited &&
          (day?.unavailablePackageAddonCount ?? 0) > 0 && (
            <div
              className="planning-decision planning-decision-warning"
              role="status"
            >
              <p>
                {day?.unavailablePackageAddonCount === 1
                  ? "1 selected add-on is no longer available in this package."
                  : `${day?.unavailablePackageAddonCount} selected add-ons are no longer available in this package.`}
              </p>
              {!customerCatalog && (
                <Button
                  type="button"
                  variant="secondary"
                  size="small"
                  onClick={() => {
                    setAddonsEdited(true);
                    setDirty(true);
                  }}
                >
                  Clear unavailable add-ons
                </Button>
              )}
              {customerCatalog && (
                <p>
                  Ask your organizer to update these add-ons before changing
                  them.
                </p>
              )}
            </div>
          )}
        {kind === "package" && packageError && (
          <div role="alert">
            <p>{packageError}</p>
            <Button
              variant="secondary"
              size="small"
              onClick={() => setPackageAttempt((value) => value + 1)}
            >
              Retry loading private package
            </Button>
          </div>
        )}
      </section>
    );
  }

  return (
    <>
      <form
        className="planning-day-editor"
        onSubmit={submit}
        onChange={() => setDirty(true)}
      >
        <header>
          <h2 ref={heading} tabIndex={-1}>
            {move
              ? `Move ${dayTitle}`
              : day
                ? `Edit ${dayTitle}`
                : "Add event day"}
          </h2>
          {move ? (
            <p className="planning-muted">
              Moving schedules the new date right away.
            </p>
          ) : (
            confirmed && (
              <p className="planning-muted">
                Saving a change asks you to confirm this day again.
              </p>
            )
          )}
        </header>
        <fieldset
          disabled={pending || loadingSelection}
          className="planning-editor-fields"
        >
          <div className="planning-editor-schedule">
            <div className="planning-editor-calendar">
              <InquiryDatePicker
                date={date}
                today={today}
                label="Event dates"
                name="date"
                range={
                  selectedPackage.id && date
                    ? undefined
                    : {
                        end: endDate,
                        label: dateLabel,
                        initialMonth: day?.date ?? today,
                        onShortcut: (value) => changeDates(value, true),
                      }
                }
                onChange={changeDates}
              />
              {dateRequired && (
                <p
                  className="planning-validation"
                  ref={calendarError}
                  role="alert"
                  tabIndex={-1}
                >
                  Select an event date.
                </p>
              )}
              <p className="planning-muted">
                {selectedPackage.id
                  ? "The end date follows the package duration."
                  : range
                    ? "Select a date to start a new range."
                    : date
                      ? "Select a later date if the event ends another day."
                      : "Select the event date."}
              </p>
            </div>
            <div className="planning-editor-timing">
              <div className="planning-editor-pair">
                <FormField
                  label="Start time"
                  description={range ? label(date) : undefined}
                >
                  {(field) => (
                    <Input
                      {...field}
                      type="time"
                      name="start"
                      value={start}
                      onChange={(event) => {
                        setStart(event.target.value);
                        setDerivedEnd(event.target.value, plannedMinutes);
                      }}
                    />
                  )}
                </FormField>
                <FormField
                  label="End time"
                  description={range ? label(endDate) : undefined}
                >
                  {(field) => (
                    <Input
                      {...field}
                      ref={endField}
                      type="time"
                      name="end"
                      readOnly={!!selectedPackage.id}
                      aria-invalid={!!timeError}
                      aria-describedby={
                        [field["aria-describedby"], timeError && timeErrorId]
                          .filter(Boolean)
                          .join(" ") || undefined
                      }
                      value={end}
                      onChange={(event) => setEnd(event.target.value)}
                    />
                  )}
                </FormField>
              </div>
              {timeError && (
                <p
                  id={timeErrorId}
                  className="planning-validation"
                  role="alert"
                >
                  {timeError}
                </p>
              )}
              {!selectedPackage.id && (
                <div className="planning-duration">
                  <strong>Duration</strong>
                  <div role="group" aria-label="Set end time by duration">
                    {durations.map((hours) => (
                      <Button
                        key={hours}
                        variant="secondary"
                        aria-pressed={minutes === hours * 60}
                        disabled={!startsAt}
                        onClick={() => {
                          if (!startsAt) return;

                          const next = localInput(
                            new Date(
                              Date.parse(startsAt) + hours * 3_600_000,
                            ).toISOString(),
                            zone,
                          );
                          setEnd(next.slice(11));
                          setEndDate(next.slice(0, 10));
                          setDirty(true);
                        }}
                      >
                        {hours} hr
                      </Button>
                    ))}
                  </div>
                </div>
              )}
              <div className="planning-editor-pair">
                <FormField
                  label="Expected guests"
                  description={
                    includedGuests === null
                      ? undefined
                      : `${includedGuests} included`
                  }
                >
                  {(field) => (
                    <Input
                      {...field}
                      type="number"
                      name="guestCount"
                      min="1"
                      max="2147483647"
                      value={guests}
                      onChange={(event) => {
                        const value = event.target.value;
                        setGuests(value);

                        if (
                          venue.id &&
                          venue.maxGuests != null &&
                          Math.max(Number(value) || 0, includedGuests ?? 0) >
                            venue.maxGuests
                        ) {
                          setVenue({
                            id: null,
                            name: "",
                            includedMinutes: null,
                            maxGuests: null,
                          });
                          setVenueHoursInput(undefined);
                          setPendingChoice(
                            venueOptions.some(
                              (option) =>
                                option.maxGuests != null &&
                                option.maxGuests >=
                                  Math.max(
                                    Number(event.currentTarget.value),
                                    includedGuests ?? 0,
                                  ),
                            ),
                          );
                          setVenueNotice(
                            "The previous venue does not fit the expected guests. Choose another venue or No venue.",
                          );
                        }
                      }}
                    />
                  )}
                </FormField>
                {includedGuests !== null && (
                  <FormField
                    label="Additional guests"
                    description={
                      guests && Number(guests) < includedGuests
                        ? "The full package price still applies."
                        : extraGuests > 0
                          ? `${includedGuests} included · ${extraGuests} extra · ${guestRate == null ? "Price on request" : formatQuotationMoney(guestRate * extraGuests)}`
                          : `${includedGuests} included · 0 extra`
                    }
                  >
                    {(field) => (
                      <Input
                        {...field}
                        type="number"
                        name="additionalGuests"
                        min="0"
                        max={
                          venue.id && venue.maxGuests != null
                            ? Math.max(0, venue.maxGuests - includedGuests)
                            : 2147483647 - includedGuests
                        }
                        step="1"
                        value={
                          guests
                            ? Math.max(0, Number(guests) - includedGuests)
                            : ""
                        }
                        onChange={(event) => {
                          const input = event.currentTarget;

                          if (input.value === "") {
                            setGuests("");

                            return;
                          }

                          if (input.validity.valid)
                            setGuests(
                              String(includedGuests + input.valueAsNumber),
                            );
                        }}
                      />
                    )}
                  </FormField>
                )}
                <div className="ui-field planning-editor-zone">
                  <span>Time zone</span>
                  <span className="planning-editor-zone-value">
                    {zone === "Asia/Manila" ? "Manila time" : zone}
                  </span>
                </div>
              </div>
              {!customerCatalog && (
                <FormField label="Note (optional)">
                  {(field) => (
                    <Textarea
                      {...field}
                      rows={3}
                      maxLength={MAX_SPECIAL_REQUESTS_LENGTH}
                      value={note}
                      onChange={(event) => setNote(event.target.value)}
                    />
                  )}
                </FormField>
              )}
            </div>
          </div>
          <div className="planning-catalog-pair">
            {selection("package")}
            {selection("venue")}
          </div>
          <section>
            <h3>Services</h3>
            {services.length > 0 && (
              <ul className="planning-editor-services">
                {services.map((service) => {
                  const saved = day?.services.find(
                    (item) => item.serviceId === service.serviceId,
                  );

                  return (
                    <InquiryServiceRow
                      customer={!!customerCatalog}
                      key={service.serviceId}
                      {...context}
                      service={service}
                      packageMinutes={service.included ? packageMinutes : null}
                      item={catalog[service.serviceId]}
                      versionAction={
                        saved &&
                        !saved.included &&
                        versionAction(
                          "service",
                          service.serviceId,
                          service.name,
                          saved.serviceVersionId,
                          saved.latestServiceVersionId,
                        )
                      }
                      onChange={(patch) => {
                        setDirty(true);
                        setServices((current) =>
                          current.map((item) =>
                            item.serviceId === service.serviceId
                              ? { ...item, ...patch }
                              : item,
                          ),
                        );
                      }}
                      onRemove={() => {
                        setDirty(true);
                        setServices((current) =>
                          current.filter(
                            (item) => item.serviceId !== service.serviceId,
                          ),
                        );
                      }}
                    />
                  );
                })}
              </ul>
            )}
            {pkg?.services
              .filter(
                (row) =>
                  (row.addPriceMinor ?? 0) > 0 &&
                  !services.some(
                    (service) => service.serviceId === row.serviceId,
                  ),
              )
              .map((row) => (
                <Button
                  key={row.serviceId}
                  variant="secondary"
                  disabled={services.length >= MAX_BOOKING_ADDON_SERVICES}
                  icon="plus"
                  className="planning-add-catalog"
                  onClick={() => {
                    setDirty(true);
                    setServices((current) =>
                      current.some(
                        (service) => service.serviceId === row.serviceId,
                      )
                        ? current
                        : [...current, packageService(row)],
                    );
                  }}
                >
                  Add {row.name} ({formatQuotationMoney(row.addPriceMinor!)})
                </Button>
              ))}
            <Button
              variant="secondary"
              icon="plus"
              className="planning-add-catalog"
              aria-haspopup="dialog"
              onClick={(event) => openPicker("service", event.currentTarget)}
            >
              Add services
            </Button>
          </section>
        </fieldset>
        {loadingSelection && <p role="status">Loading catalog details…</p>}
        {error && <p role="alert">{error}</p>}
        {feedback}
        <div className="planning-editor-footer">
          <Button
            variant="secondary"
            disabled={pending}
            onClick={() => requestLeave(onCancel)}
          >
            Cancel
          </Button>
          {manageBlocked && <p id={submitId}>{manageBlocked}</p>}
          <Button
            aria-describedby={manageBlocked ? submitId : undefined}
            type="submit"
            pending={pending}
            disabled={!!manageBlocked || loadingSelection}
          >
            {onReview
              ? "Review changes"
              : move
                ? "Move day"
                : day
                  ? "Save changes"
                  : "Add day"}
          </Button>
        </div>
      </form>
      {pickKind && (
        <InquiryCatalogDialog
          customerCatalog={customerCatalog}
          {...context}
          dayLabel={dateLabel}
          onClose={closePicker}
          daySelection={
            pickKind === "service"
              ? {
                  kind: "service",
                  selectedIds: services.map(({ serviceId }) => serviceId),
                  lockedIds: customerCatalog
                    ? services
                        .filter(
                          (service) =>
                            service.included &&
                            (service.addPriceMinor ?? 0) === 0,
                        )
                        .map((service) => service.serviceId)
                    : undefined,
                  customCount: 0,
                  apply: (removed, added) => {
                    void loadSelection(added, async () => {
                      const details = customerCatalog
                        ? added.map(({ id }) => {
                            const item = customerCatalog.items.find(
                              (entry) =>
                                entry.id === id &&
                                entry.collection === "services",
                            );

                            return item
                              ? {
                                  ...item,
                                  addons: item.serviceAddons,
                                  includedPax:
                                    item.pricing?.includedPax ?? null,
                                  includedMinutes:
                                    item.pricing?.includedMinutes ?? null,
                                }
                              : undefined;
                          })
                        : organizerSlug
                          ? await Promise.all(
                              added.map(({ id }) =>
                                getAdminOrganizerService(organizerSlug, id),
                              ),
                            )
                          : [];

                      setServices((current) => [
                        ...current.filter(
                          ({ serviceId }) => !removed.includes(serviceId),
                        ),
                        ...added.map(({ id, name }, index): Service => {
                          const packageRow = pkg?.services.find(
                            (row) => row.serviceId === id,
                          );

                          if (packageRow) return packageService(packageRow);

                          const record = details[index];
                          const pricing = record?.pricing;
                          const paxRate =
                            pricing?.pricingMode === "rate" &&
                            pricing.rateUnit === "pax"
                              ? pricing.basePriceMinor
                              : (pricing?.extraPaxRateMinor ?? null);
                          const hourRate =
                            pricing?.pricingMode === "rate" &&
                            pricing.rateUnit === "hour"
                              ? pricing.basePriceMinor
                              : (pricing?.extraHourRateMinor ?? null);

                          return {
                            serviceId: id,
                            name,
                            addons: (
                              record as typeof record & {
                                addons?: PackageAddon[];
                              }
                            )?.addons,
                            addonQuantities: [],
                            requestedHours: null,
                            requestedPax: null,
                            notes: null,
                            included: false,
                            allowExtraGuests: paxRate !== null,
                            allowExtraHours: hourRate !== null,
                            extraPaxRateMinor: paxRate,
                            extraHourRateMinor: hourRate,
                            includedPax:
                              record?.pricing?.includedPax ??
                              record?.includedPax ??
                              null,
                            includedMinutes:
                              record?.pricing?.includedMinutes ??
                              record?.includedMinutes ??
                              null,
                          };
                        }),
                      ]);
                    });
                  },
                }
              : {
                  kind: pickKind,
                  selectedId: (pickKind === "package" ? selectedPackage : venue)
                    .id,
                  ...(pickKind === "venue"
                    ? {
                        includedVenueIds: venueOptions.map(
                          (option) => option.id,
                        ),
                        venueChoices: (
                          <div className="planning-venue-choices">
                            <Button
                              variant="secondary"
                              aria-pressed={
                                arrangement === "none" && !pendingChoice
                              }
                              onClick={() => {
                                prefillVenue.current = false;
                                allowInitialVenuePrefill.current = false;
                                setVenue({
                                  id: null,
                                  name: "",
                                  includedMinutes: null,
                                  maxGuests: null,
                                });
                                setArrangement("none");
                                setCustomerVenue({
                                  name: "",
                                  address: "",
                                  instructions: "",
                                });
                                setVenueHoursInput(undefined);
                                setPendingChoice(false);
                                setVenueNotice("");
                                setDirty(true);
                                closePicker();
                              }}
                            >
                              {arrangement === "none" && !pendingChoice && (
                                <Icon name="check" size={16} />
                              )}
                              No venue
                            </Button>
                            <Button
                              variant="secondary"
                              aria-pressed={arrangement === "customer_provided"}
                              onClick={() => {
                                setVenueDraft(
                                  arrangement === "customer_provided"
                                    ? { ...customerVenue }
                                    : {
                                        name: "",
                                        address: "",
                                        instructions: "",
                                      },
                                );
                                setValidateVenueDraft(false);
                                setPickKind(undefined);
                              }}
                            >
                              {arrangement === "customer_provided" && (
                                <Icon name="check" size={16} />
                              )}
                              External venue
                            </Button>
                            {(!customerCatalog ||
                              day?.status === "requested" ||
                              day?.venueKind === "help_requested") && (
                              <Button
                                variant="secondary"
                                aria-pressed={arrangement === "help_requested"}
                                onClick={() => {
                                  allowInitialVenuePrefill.current = false;
                                  prefillVenue.current = false;
                                  setArrangement("help_requested");
                                  setCustomerVenue({
                                    name: "",
                                    address: "",
                                    instructions: "",
                                  });
                                  setVenue({
                                    id: null,
                                    name: "",
                                    includedMinutes: null,
                                    maxGuests: null,
                                  });
                                  setVenueHoursInput(undefined);
                                  setPendingChoice(false);
                                  setVenueNotice("");
                                  setDirty(true);
                                  closePicker();
                                }}
                              >
                                {arrangement === "help_requested" && (
                                  <Icon name="check" size={16} />
                                )}
                                Help requested
                              </Button>
                            )}
                            {venueOptions.length > 0 && (
                              <strong className="planning-included-heading">
                                Included in package
                              </strong>
                            )}
                            {venueOptions.map((option) => (
                              <Button
                                key={option.id}
                                variant="secondary"
                                disabled={
                                  option.maxGuests != null &&
                                  option.maxGuests < requiredCapacity
                                }
                                aria-pressed={venue.id === option.id}
                                onClick={() => {
                                  allowInitialVenuePrefill.current = false;
                                  prefillVenue.current = false;
                                  setArrangement("catalog");
                                  setCustomerVenue({
                                    name: "",
                                    address: "",
                                    instructions: "",
                                  });
                                  setVenue({
                                    id: option.id,
                                    name: option.name,
                                    includedMinutes:
                                      option.includedMinutes ?? null,
                                    maxGuests: option.maxGuests,
                                  });
                                  setVenueHoursInput(undefined);
                                  setPendingChoice(false);
                                  setVenueNotice("");
                                  setDirty(true);
                                  closePicker();
                                }}
                              >
                                {venue.id === option.id && (
                                  <Icon name="check" size={16} />
                                )}
                                {option.name}
                                {option.maxGuests != null &&
                                  option.maxGuests < requiredCapacity &&
                                  ` (capacity ${option.maxGuests}; requires ${requiredCapacity})`}
                              </Button>
                            ))}
                          </div>
                        ),
                      }
                    : {}),
                  ...(pickKind === "venue" && organizerSlug
                    ? {
                        capacity: { organizerSlug, required: requiredCapacity },
                      }
                    : {}),
                  select: (item) => {
                    if (item.kind === "venue") {
                      allowInitialVenuePrefill.current = false;
                      prefillVenue.current = false;
                    } else if (!organizerSlug) {
                      allowInitialVenuePrefill.current = false;
                    }

                    void loadSelection([item], async () => {
                      if (customerCatalog) {
                        const selected = customerCatalog.items.find(
                          (entry) => entry.id === item.id,
                        );

                        if (!selected)
                          throw new Error(
                            "This listing is no longer available.",
                          );

                        if (item.kind === "package")
                          choosePackage(publicPackage(selected));
                        else {
                          if (
                            selected.maxGuests != null &&
                            selected.maxGuests < requiredCapacity
                          )
                            throw new Error(
                              "Choose a venue that fits the expected guests.",
                            );

                          setPendingChoice(false);
                          setVenueNotice("");
                          setArrangement("catalog");
                          setCustomerVenue({
                            name: "",
                            address: "",
                            instructions: "",
                          });
                          setVenue({
                            id: selected.id,
                            name: selected.name,
                            includedMinutes: selected.includedMinutes ?? null,
                            maxGuests: selected.maxGuests,
                          });
                          setVenueHoursInput(undefined);

                          if (!selectedPackage.id)
                            setDerivedEnd(
                              start,
                              selected.includedMinutes ?? null,
                            );
                        }

                        return;
                      }

                      if (!organizerSlug) {
                        if (item.kind === "package") {
                          setSelectedPackage({ id: item.id, name: item.name });
                          setAddonQuantities({});
                          setAddonsEdited(false);
                        } else {
                          setArrangement("catalog");
                          setCustomerVenue({
                            name: "",
                            address: "",
                            instructions: "",
                          });
                          setVenue({
                            id: item.id,
                            name: item.name,
                            includedMinutes: null,
                            maxGuests: null,
                          });
                          setVenueHoursInput(undefined);
                        }

                        return;
                      }

                      if (item.kind === "package") {
                        const next = await getAdminOrganizerPackage(
                          organizerSlug,
                          item.id,
                        );
                        choosePackage(next);
                      } else {
                        const next = await getAdminVenue(
                          organizerSlug,
                          item.id,
                        );

                        if (
                          next.maxGuests != null &&
                          next.maxGuests < requiredCapacity
                        ) {
                          setVenueNotice(
                            `Venue capacity is ${next.maxGuests}; ${requiredCapacity} guests require a larger venue.`,
                          );

                          return;
                        }

                        setPendingChoice(false);
                        setVenueNotice("");
                        setArrangement("catalog");
                        setCustomerVenue({
                          name: "",
                          address: "",
                          instructions: "",
                        });
                        setVenue({
                          ...next,
                          includedMinutes: next.includedMinutes ?? null,
                        });
                        setVenueHoursInput(undefined);

                        if (!selectedPackage.id) {
                          setDerivedEnd(start, next.includedMinutes ?? null);
                        }
                      }
                    });
                  },
                }
          }
        />
      )}
      {venueDraft && (
        <Dialog
          className="planning-external-venue-dialog"
          title="External venue"
          onClose={() => {
            setVenueDraft(null);
            window.requestAnimationFrame(() =>
              focusPlanningControl(pickerOpener.current),
            );
          }}
          actions={
            <>
              <Button
                variant="secondary"
                onClick={() => {
                  setVenueDraft(null);
                  window.requestAnimationFrame(() =>
                    focusPlanningControl(pickerOpener.current),
                  );
                }}
              >
                Cancel
              </Button>
              <Button
                onClick={() => {
                  const parsed = customerVenueSchema.safeParse(venueDraft);

                  if (!parsed.success) {
                    setValidateVenueDraft(true);
                    window.requestAnimationFrame(() =>
                      venueFields.current
                        ?.querySelector<HTMLInputElement>(
                          '[aria-invalid="true"]',
                        )
                        ?.focus(),
                    );

                    return;
                  }

                  allowInitialVenuePrefill.current = false;
                  prefillVenue.current = false;
                  setArrangement("customer_provided");
                  setCustomerVenue({
                    name: venueDraft.name.trim(),
                    address: venueDraft.address.trim(),
                    instructions: venueDraft.instructions.trim(),
                  });
                  setVenue({
                    id: null,
                    name: "",
                    includedMinutes: null,
                    maxGuests: null,
                  });
                  setVenueHoursInput(undefined);
                  setPendingChoice(false);
                  setVenueNotice("");
                  setDirty(true);
                  setVenueDraft(null);
                  window.requestAnimationFrame(() =>
                    focusPlanningControl(pickerOpener.current),
                  );
                }}
              >
                Save venue
              </Button>
            </>
          }
        >
          <div ref={venueFields}>
            <VenueArrangementFields
              value={venueDraft}
              onChange={setVenueDraft}
              validate={validateVenueDraft}
            />
          </div>
        </Dialog>
      )}
      {discard && (
        <Dialog
          className="booking-flow-dialog"
          title="Discard changes?"
          intro="Your unsaved day changes will be lost."
          onClose={() => setDiscard(undefined)}
          actions={
            <>
              <Button variant="secondary" onClick={() => setDiscard(undefined)}>
                Keep editing
              </Button>
              <Button
                variant="danger"
                onClick={() => {
                  setDirty(false);
                  setDiscard(undefined);
                  discard.proceed();
                }}
              >
                Discard changes
              </Button>
            </>
          }
        />
      )}
    </>
  );
}
