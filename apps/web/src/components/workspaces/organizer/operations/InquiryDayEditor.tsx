import {
  additionalGuests,
  deriveDayEndsAt,
  isSeparateVenue,
  packageEventMinutes,
  separateVenueMinutes,
  venueExcessMinutes,
} from "@event-management/contracts/booking-day-choices";
import {
  getAdminOrganizerPackage,
  getAdminOrganizerService,
  getAdminVenue,
} from "../../../../lib/data/catalog/organizer-catalog";
import "../../../../styles/booking-requests/booking-flow-dialog.css";
import { calendarDateInTimeZone } from "@event-management/contracts/calendar-date";
import { formatEnPh } from "../../../../lib/utils/formatting/dates";
import { InquiryDatePicker } from "../../../booking-requests/InquiryDatePicker";
import { InquiryCatalogThumbnail } from "../../../booking-requests/InquiryCatalogThumbnail";
import { InquiryServiceRow, type DayEditorService } from "./InquiryServiceRow";
import "../../../../styles/workspaces/organizer/inquiry-day-editor.css";
import "../../../../styles/workspaces/organizer/inquiry-planning.css";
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
  Input,
  Textarea,
} from "@event-management/ui";
import {
  DailyCapacityCount,
  DailyCapacityWarning,
} from "./DailyCapacityNotice";
import {
  eventDayPlanSchema,
  type InquiryWorkflow,
  type InquiryWorkflowAction,
  type UseLatestDaySelectionVersionInput,
} from "@event-management/contracts/inquiry-workflow";
import {
  MAX_PACKAGE_ADDON_QUANTITY,
  MAX_SPECIAL_REQUESTS_LENGTH,
  MAX_VENUE_MINUTES,
} from "@event-management/contracts/limits/booking-requests";
import type { InquiryCatalogItem } from "@event-management/contracts/inquiry-desk";
import type { CatalogPackage } from "@event-management/contracts/catalog";
import { getBookingPackage } from "../../../../lib/data/booking-requests/packages";
import {
  localInput,
  zonedInstant,
} from "../../../../lib/utils/event-days/event-day-time";
import {
  isOverDailyLimit,
  type DailyCapacityAdvisory,
  type DailyCapacityStatus,
} from "@event-management/contracts/daily-capacity";
import { getVenueDailyCapacity } from "../../../../lib/data/booking-requests/daily-capacity";
import { InquiryCatalogDialog } from "./InquiryCatalogDialog";
import { focusPlanningControl } from "./planning-focus";
import { useWriteAccess } from "../subscription/write-access";

const durations = [2, 3, 4, 6];

export type DayEditorNavigation = {
  requestLeave: (proceed: () => void) => void;
};

type Day = InquiryWorkflow["days"][number];

type Service = DayEditorService;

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

export function InquiryDayEditor({
  organizerId,
  organizerSlug,
  inquiryId,
  day,
  move,
  state,
  pending,
  capacityAdvisories,
  onCapacityTargetChange,
  feedback,
  onSave,
  onUseLatestVersion,
  onCancel,
  navigationRef,
}: {
  organizerId: string;
  organizerSlug?: string;
  inquiryId: string;
  day?: Day;
  move: boolean;
  state: InquiryWorkflow;
  pending: boolean;
  capacityAdvisories?: DailyCapacityAdvisory[];
  onCapacityTargetChange?: () => void;
  feedback: ReactNode;
  onSave: (action: InquiryWorkflowAction) => void;
  onUseLatestVersion?: (input: UseLatestDaySelectionVersionInput) => void;
  onCancel: () => void;
  navigationRef?: Ref<DayEditorNavigation>;
}) {
  const submitId = useId();
  const { manageBlocked } = useWriteAccess();
  const zone = state.bookingTimeZone;
  const timeErrorId = useId();
  const [venue, setVenue] = useState({
    id: day?.venueId ?? null,
    name: day?.venueName ?? "",
    includedMinutes: day?.venueIncludedMinutes ?? null,
    maxGuests: day?.venueMaxGuests ?? null,
  });
  const [selectedPackage, setSelectedPackage] = useState({
    id: day?.packageId ?? null,
    name: day?.packageName ?? "",
  });
  const [loadedPackage, setLoadedPackage] = useState<CatalogPackage | null>(
    null,
  );
  const [packageVenue, setPackageVenue] = useState<Awaited<
    ReturnType<typeof getAdminVenue>
  > | null>(null);

  const [addonQuantities, setAddonQuantities] = useState(() =>
    savedAddonQuantities(day),
  );

  const [addonsEdited, setAddonsEdited] = useState(false);
  const [venueHoursInput, setVenueHoursInput] = useState<string>();
  const [loadingSelection, setLoadingSelection] = useState(false);
  const [services, setServices] = useState<Service[]>(day?.services ?? []);
  const [privatePackage, setPrivatePackage] = useState<CatalogPackage | null>(
    null,
  );
  const [packageError, setPackageError] = useState("");
  const [packageAttempt, setPackageAttempt] = useState(0);
  const today = calendarDateInTimeZone(new Date(), zone);
  const [date, setDate] = useState(move ? "" : (day?.date ?? ""));
  const [endDate, setEndDate] = useState(
    move ? "" : localInput(day?.endsAt ?? null, zone).slice(0, 10) || date,
  );
  const [start, setStart] = useState(
    localInput(day?.startsAt ?? null, zone).slice(11),
  );
  const [end, setEnd] = useState(
    localInput(day?.endsAt ?? null, zone).slice(11),
  );
  const [note, setNote] = useState(day?.notes ?? "");
  const [catalog, setCatalog] = useState<Record<string, InquiryCatalogItem>>(
    {},
  );
  const [pickKind, setPickKind] = useState<"venue" | "service" | "package">();
  const pickerOpener = useRef<HTMLElement | null>(null);
  const [error, setError] = useState("");
  const [guests, setGuests] = useState(String(day?.guestCount ?? ""));
  const [dirty, setDirty] = useState(false);
  const [dateRequired, setDateRequired] = useState(false);
  const [capacityAttempt, setCapacityAttempt] = useState(0);
  const [capacityLookup, setCapacityLookup] = useState<{
    target: string;
    attempt: number;
    statuses: DailyCapacityStatus[];
    failedIds: string[];
  }>();
  const [capacityAck, setCapacityAck] = useState(false);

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
    getBookingPackage(inquiryId, day.id, true, organizerId).then(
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
  }, [day?.id, inquiryId, organizerId, packageAttempt]);

  const pkg = loadedPackage?.id === selectedPackage.id ? loadedPackage : null;
  const originalPackage =
    selectedPackage.id != null && selectedPackage.id === day?.packageId;
  const includedGuests =
    (originalPackage ? day?.packageMaxGuests : pkg?.maxGuests) ?? null;
  const packageVenueId =
    (originalPackage ? day?.packageVenueId : pkg?.venueId) ?? null;
  const packageVenueName = originalPackage
    ? day?.packageVenueName
    : (packageVenue?.name ?? pkg?.details?.venue?.name);
  const separateVenue =
    (venue.id != null && venue.id === day?.venueId) ||
    isSeparateVenue(venue.id, { venueId: packageVenueId });
  const venueCapacity = separateVenue
    ? venue.maxGuests
    : originalPackage
      ? day?.packageVenueMaxGuests
      : packageVenue?.maxGuests;

  const capacityVenueIds = [
    ...new Set(
      [separateVenue ? venue.id : null, packageVenueId].filter(
        (id): id is string => Boolean(id),
      ),
    ),
  ];

  const capacityVenueKey = capacityVenueIds.join(",");
  const capacityTarget = [organizerId, inquiryId, date, capacityVenueKey].join(
    ":",
  );

  useEffect(() => {
    onCapacityTargetChange?.();
  }, [date, capacityVenueKey, selectedPackage.id, onCapacityTargetChange]);

  useEffect(() => {
    if (!date || !capacityVenueKey) return;

    let current = true;
    const venueIds = capacityVenueKey.split(",");

    Promise.all(
      venueIds.map(async (venueId) => {
        const status = await getVenueDailyCapacity(
          organizerId,
          venueId,
          date,
          inquiryId,
        ).catch(() => null);

        return status?.venueId === venueId && status.date === date
          ? status
          : null;
      }),
    ).then((results) => {
      if (!current) return;

      setCapacityLookup({
        target: capacityTarget,
        attempt: capacityAttempt,
        statuses: results.filter((status) => status !== null),
        failedIds: venueIds.filter((_, index) => results[index] === null),
      });
    });

    return () => {
      current = false;
    };
  }, [
    date,
    capacityVenueKey,
    inquiryId,
    organizerId,
    capacityTarget,
    capacityAttempt,
  ]);

  const lookup =
    capacityLookup?.target === capacityTarget ? capacityLookup : undefined;

  // A move conflict returns every limited venue, including those below the limit.
  const serverCapacity = capacityAdvisories?.filter(
    (advisory) => move && advisory.date === date,
  );

  const visibleCapacityStatuses = serverCapacity?.length
    ? serverCapacity
    : (lookup?.statuses ?? []);
  const failedIds = serverCapacity?.length ? [] : (lookup?.failedIds ?? []);
  const failedVenueName =
    failedIds.length === 1 && capacityVenueIds.length > 1
      ? failedIds[0] === venue.id
        ? venue.name
        : packageVenueName
      : null;

  const overCapacity = visibleCapacityStatuses.filter(
    (status): status is DailyCapacityAdvisory =>
      move &&
      status.limit !== null &&
      status.acknowledgement !== null &&
      isOverDailyLimit({ ...status, limit: status.limit }),
  );

  const overCapacityKey = overCapacity
    .map((advisory) => advisory.acknowledgement)
    .join("|");

  useEffect(() => {
    setCapacityAck(false);
  }, [overCapacityKey]);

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

  function changeAddon(id: string, unit: string, value: string) {
    const quantity = Number(value);
    const next = { ...addonQuantities, [id]: quantity };
    setAddonQuantities(next);
    setAddonsEdited(true);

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
    if (reset || range || next <= date || !date) setDate(next);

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

    if (timeError) {
      endField.current?.focus();

      return;
    }

    const parsed = eventDayPlanSchema.safeParse({
      date,
      startsAt,
      endsAt,
      guestCount: guests ? Number(guests) : null,
      venueId: separateVenue ? venue.id : null,
      ...(addonsEdited && { packageAddons }),
      ...(separateVenue &&
        (venueHoursInput !== undefined || venue.id !== day?.venueId) && {
          venueMinutes,
        }),
      packageId: selectedPackage.id,
      setup: day?.setup ?? null,
      notes: note.trim() || null,
      services: services.map(
        ({ serviceId, requestedHours, requestedPax, notes }) => ({
          serviceId,
          ...(requestedHours !== null && { requestedHours }),
          ...(requestedPax != null && { requestedPax }),
          ...(notes?.trim() && { notes: notes.trim() }),
        }),
      ),
    });

    if (!parsed.success) {
      setError(parsed.error.issues[0]?.message ?? "Check the day details.");

      return;
    }

    if (move && day) {
      if (!startsAt || !endsAt) {
        setError("Enter the replacement start and end times.");

        return;
      }

      if (overCapacity.length && !capacityAck) return;

      onSave({
        kind: "move_day",
        eventDayId: day.id,
        day: parsed.data,
        ...(overCapacity.length
          ? {
              acknowledgedDailyCapacity: overCapacity.map(
                (advisory) => advisory.acknowledgement,
              ),
            }
          : {}),
      });

      return;
    }

    onSave({ kind: "save_day", eventDayId: day?.id ?? null, day: parsed.data });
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

  function choosePackage(
    next: CatalogPackage,
    linkedVenue: typeof packageVenue = null,
  ) {
    if (next.id !== selectedPackage.id) {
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

    setLoadedPackage(next);
    setSelectedPackage({ id: next.id, name: next.name });
    setPackageVenue(linkedVenue);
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
    const selected =
      kind === "package"
        ? selectedPackage
        : separateVenue
          ? venue
          : { id: null, name: "" };

    return (
      <section className="planning-editor-selection">
        <h3>{kind === "package" ? "Package" : "Venue"}</h3>
        {selected.id ? (
          <div className="planning-catalog-card">
            <InquiryCatalogThumbnail
              {...context}
              {...(kind === "package"
                ? { kind, eventDayId: day?.id ?? "" }
                : { kind })}
              id={selected.id}
              name={selected.name}
              item={catalog[selected.id]}
            />
            <strong>{selected.name}</strong>
            <Button
              variant="secondary"
              size="icon"
              icon="edit"
              aria-label={`Replace ${kind} ${selected.name}`}
              onClick={(event) => openPicker(kind, event.currentTarget)}
            />
            <Button
              variant="secondary"
              size="icon"
              icon="trash"
              aria-label={`Remove ${kind} ${selected.name}`}
              onClick={() => {
                setDirty(true);

                if (kind === "package") {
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
                } else {
                  setVenue({
                    id: null,
                    name: "",
                    includedMinutes: null,
                    maxGuests: null,
                  });
                  setVenueHoursInput(undefined);
                }
              }}
            />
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

                if (
                  !organizerSlug ||
                  !privatePackage.venueId ||
                  privatePackage.id === day?.packageId
                ) {
                  choosePackage(privatePackage);

                  return;
                }

                void loadSelection([], async () => {
                  const linkedVenue = await getAdminVenue(
                    organizerSlug,
                    privatePackage.venueId!,
                  );
                  choosePackage(privatePackage, linkedVenue);
                });
              }}
            >
              Use private package
            </Button>
          )}
        {kind === "venue" && (
          <>
            {separateVenue ? (
              <p>Chosen separately</p>
            ) : (
              packageVenueId && (
                <p>
                  Included in package
                  {packageVenueName && ` · ${packageVenueName}`}
                </p>
              )
            )}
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
                Venue capacity is {venueCapacity} guests. You can still save
                this day.
              </p>
            )}
            {failedIds.length > 0 && (
              <div className="planning-decision planning-decision-warning daily-capacity-row">
                <span role="alert">
                  Daily booking count unavailable
                  {failedVenueName ? ` for ${failedVenueName}` : ""}.
                </span>
                <Button
                  type="button"
                  variant="secondary"
                  size="small"
                  disabled={pending}
                  pending={lookup?.attempt !== capacityAttempt}
                  onClick={() => setCapacityAttempt((value) => value + 1)}
                >
                  Retry
                </Button>
              </div>
            )}
            {visibleCapacityStatuses
              .filter(
                (status) =>
                  !overCapacity.some(
                    (warning) => warning.venueId === status.venueId,
                  ),
              )
              .map((status) => (
                <DailyCapacityCount
                  key={status.venueId}
                  status={status}
                  showVenue={capacityVenueIds.length > 1}
                />
              ))}
            <DailyCapacityWarning
              advisories={overCapacity}
              action="move"
              checked={capacityAck}
              disabled={pending}
              onChange={setCapacityAck}
            />
          </>
        )}
        {kind === "package" &&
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
                range={{
                  end: endDate,
                  label: dateLabel,
                  initialMonth: day?.date ?? today,
                  onShortcut: (value) => changeDates(value, true),
                }}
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
                {range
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
              <div className="planning-editor-pair">
                {includedGuests === null ? (
                  <FormField label="Guests">
                    {(field) => (
                      <Input
                        {...field}
                        type="number"
                        name="guestCount"
                        min="1"
                        max="2147483647"
                        value={guests}
                        onChange={(event) => setGuests(event.target.value)}
                      />
                    )}
                  </FormField>
                ) : (
                  <FormField
                    label="Additional guests"
                    description={`${guests ? `${guests} guests` : "Not set"} · ${includedGuests} included`}
                  >
                    {(field) => (
                      <Input
                        {...field}
                        type="number"
                        name="additionalGuests"
                        min="0"
                        max={2147483647 - includedGuests}
                        value={
                          guests
                            ? additionalGuests(Number(guests), includedGuests)
                            : ""
                        }
                        onChange={(event) =>
                          setGuests(
                            event.target.value === ""
                              ? ""
                              : String(
                                  includedGuests + event.target.valueAsNumber,
                                ),
                          )
                        }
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
                      key={service.serviceId}
                      {...context}
                      service={service}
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
            disabled={
              !!manageBlocked ||
              loadingSelection ||
              (overCapacity.length > 0 && !capacityAck)
            }
          >
            {move ? "Move day" : day ? "Save changes" : "Add day"}
          </Button>
        </div>
      </form>
      {pickKind && (
        <InquiryCatalogDialog
          {...context}
          dayLabel={dateLabel}
          onClose={closePicker}
          daySelection={
            pickKind === "service"
              ? {
                  kind: "service",
                  selectedIds: services.map(({ serviceId }) => serviceId),
                  customCount: 0,
                  apply: (removed, added) => {
                    void loadSelection(added, async () => {
                      const details = organizerSlug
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
                  select: (item) => {
                    void loadSelection([item], async () => {
                      if (!organizerSlug) {
                        if (item.kind === "package") {
                          setSelectedPackage({ id: item.id, name: item.name });
                          setAddonQuantities({});
                          setAddonsEdited(false);
                        } else {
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
                        const linkedVenue = next.venueId
                          ? await getAdminVenue(organizerSlug, next.venueId)
                          : null;
                        choosePackage(next, linkedVenue);
                      } else {
                        const next = await getAdminVenue(
                          organizerSlug,
                          item.id,
                        );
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
