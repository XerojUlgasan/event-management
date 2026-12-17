import {
  Button,
  FormField,
  Icon,
  Input,
  InputGroup,
  NativeDialog,
  Select,
  Textarea,
  useNotifications,
} from "@event-management/ui";
import type { CreateBookingRequestInput } from "@event-management/contracts/booking-requests";
import {
  MAX_CONTACT_NAME_LENGTH,
  MAX_EVENT_TYPE_LENGTH,
  MAX_SPECIAL_REQUESTS_LENGTH,
} from "@event-management/contracts/limits/booking-requests";
import {
  personNameValidationMessage,
  sanitizePersonNameInput,
} from "@event-management/contracts/person-name";
import {
  PH_MOBILE_COUNTRY_CODE,
  formatPhilippineMobileDisplay,
  formatPhilippineMobileStorage,
  parsePhilippineMobileDigits,
  philippineMobileValidationMessage,
  sanitizePhilippineMobileDigitInput,
} from "@event-management/contracts/philippine-mobile";
import { useEffect, useId, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { ApiError } from "../../lib/http/request";
import { AuthProvider } from "../../lib/auth/AuthProvider";
import { getMe, type Profile } from "../../lib/data/auth/session";
import { createBookingRequest } from "../../lib/data/booking-requests/requests";
import {
  getPackage,
  type PublicPackage,
} from "../../lib/data/catalog/packages";
import { getService } from "../../lib/data/catalog/services";
import { getPublicOrganizerDirectory } from "../../lib/data/catalog/public-discovery";
import { getStorefrontCatalog } from "../../lib/data/salikha/storefront";
import {
  clearBookingDraft,
  readBookingDraft,
  saveBookingDraft,
  type BookingDraftFields,
} from "../../lib/services/booking-requests/booking-draft";
import { canUseCustomerWorkspace } from "../app/routes";
import { AuthDialog } from "../auth/AuthDialog";
import { ManualBookingDays } from "./ManualBookingDays";
import {
  manualDayError,
  manualDayPayload,
  newManualDay,
} from "./manual-booking-days";

const OTHER = "__other__";

const EVENT_TYPES = ["Birthday", "Wedding", "Corporate"];

type Fields = BookingDraftFields;

type Props = {
  item: PublicPackage | null;
  organizerName?: string | null;
  conversationId?: string;
  onSubmitted?: () => void;
  resume?: boolean;
  onClose: () => void;
};

export function BookingRequestDialog({
  item: initialItem,
  organizerName,
  conversationId,
  onSubmitted,
  resume = false,
  onClose,
}: Props) {
  const { notify, notifyError } = useNotifications();
  const saved = resume ? readBookingDraft() : null;

  const [fields, setFields] = useState<Fields>(() => {
    const old = saved?.fields;

    return {
      eventType: old?.eventType ?? "",
      customEventType: old?.customEventType ?? "",
      contactName: old?.contactName ?? "",
      phoneNumber: parsePhilippineMobileDigits(old?.phoneNumber ?? ""),
      specialRequests: old?.specialRequests ?? "",
      days: old?.days?.length ? old.days : [newManualDay(initialItem)],
      budget: old?.budget ?? "",
      timeZone:
        old?.timeZone ?? Intl.DateTimeFormat().resolvedOptions().timeZone,
      submissionKey: old?.submissionKey ?? crypto.randomUUID(),
      attemptCustomerId: old?.attemptCustomerId,
    };
  });

  const timeZone = fields.timeZone;
  const [step, setStep] = useState(saved ? 3 : 1);
  const [auth, setAuth] = useState<
    "loading" | "customer" | "signed-out" | "admin" | "error"
  >("loading");
  const [profile, setProfile] = useState<Profile | null>(null);
  const [busy, setBusy] = useState(false);
  const [submitted, setSubmitted] = useState(false);
  const [signInOpen, setSignInOpen] = useState(false);
  const [error, setError] = useState("");
  const [venues, setVenues] = useState<{ id: string; name: string }[]>([]);
  const [venueError, setVenueError] = useState("");
  const [venueRetry, setVenueRetry] = useState(0);
  const [venueReady, setVenueReady] = useState(false);
  const dialog = useRef<HTMLDialogElement>(null);
  const lock = useRef(false);
  const heading = useRef<HTMLHeadingElement>(null);
  const title = useId();

  useEffect(() => {
    const trigger = document.activeElement as HTMLElement | null;
    dialog.current?.showModal();

    return () => {
      dialog.current?.close();
      trigger?.focus();
    };
  }, []);
  function applyProfile(next: Profile) {
    setProfile(next);
    setAuth(canUseCustomerWorkspace(next) ? "customer" : "admin");
    setFields((current) => ({
      ...current,
      contactName: current.contactName || next.displayName || "",
    }));
  }
  function checkAuth() {
    setAuth("loading");
    getMe()
      .then(applyProfile)
      .catch((cause) =>
        setAuth(
          cause instanceof ApiError && cause.status === 401
            ? "signed-out"
            : "error",
        ),
      );
  }
  useEffect(() => {
    checkAuth();
  }, []);
  useEffect(() => {
    let active = true;
    setVenueError("");
    setVenueReady(false);
    void (async () => {
      const directory = await getPublicOrganizerDirectory();

      // Manual booking POST uses this fixed organizer ID on the server.
      const organizer = directory.find(
        (entry) => entry.id === "00000000-0000-4000-8000-000000000001",
      );

      if (!organizer) throw new Error("Organizer unavailable");

      const catalog = await getStorefrontCatalog(organizer.slug);

      if (active) {
        setVenues(
          catalog.items
            .filter((item) => item.collection === "venues")
            .map(({ id, name }) => ({ id, name })),
        );
        setVenueReady(true);
      }
    })().catch(() => {
      if (active)
        setVenueError(
          "Venues are unavailable. You can retry or continue without one.",
        );
    });

    return () => {
      active = false;
    };
  }, [venueRetry]);
  useEffect(() => {
    heading.current?.focus();
  }, [step]);

  function update(changes: Partial<Fields>) {
    setFields((current) => ({ ...current, ...changes }));
  }
  function persist(next: Fields) {
    saveBookingDraft({ item: initialItem, fields: next });

    return true;
  }
  useEffect(() => {
    if (submitted) return;

    try {
      persist(fields);
    } catch {
      setError(
        "This tab could not save your request. Check browser storage before continuing.",
      );
    }
  }, [fields, submitted]);
  function validate() {
    const event =
      fields.eventType === OTHER
        ? fields.customEventType.trim()
        : fields.eventType.trim();

    if (!event || event.length > MAX_EVENT_TYPE_LENGTH)
      return "Enter an event type.";

    const dayError = manualDayError(fields.days);

    if (dayError) return dayError;

    if (
      fields.days.some(
        (day) =>
          day.venue &&
          (!venueReady || !venues.some((venue) => venue.id === day.venue?.id)),
      )
    )
      return "A selected venue is unavailable. Retry the venue list or remove it.";

    if (
      personNameValidationMessage(fields.contactName) ||
      fields.contactName.trim().length > MAX_CONTACT_NAME_LENGTH
    )
      return "Enter a valid contact name.";

    if (philippineMobileValidationMessage(fields.phoneNumber))
      return "Enter a valid Philippine mobile number.";

    if (
      fields.budget.trim().length > MAX_EVENT_TYPE_LENGTH ||
      fields.specialRequests.trim().length > MAX_SPECIAL_REQUESTS_LENGTH
    )
      return "Check the budget and note lengths.";

    return "";
  }
  function payload(): CreateBookingRequestInput {
    return {
      submissionKey: fields.submissionKey,
      ...(conversationId ? { conversationId } : {}),
      eventType: (fields.eventType === OTHER
        ? fields.customEventType
        : fields.eventType
      ).trim(),
      contactName: fields.contactName.trim(),
      phoneNumber: formatPhilippineMobileStorage(fields.phoneNumber),
      timeZone,
      ...(fields.specialRequests.trim()
        ? { specialRequests: fields.specialRequests.trim() }
        : {}),
      ...(fields.budget.trim() ? { budget: fields.budget.trim() } : {}),
      requestedDays: fields.days.map(manualDayPayload),
    };
  }
  async function submit() {
    if (lock.current || !profile || auth !== "customer") return;

    const invalid = validate();

    if (invalid) {
      setError(invalid);
      setStep(1);

      return;
    }

    if (fields.attemptCustomerId && fields.attemptCustomerId !== profile.id) {
      setError(
        "The signed-in account changed. Reopen the request with the original account.",
      );

      return;
    }

    lock.current = true;
    setBusy(true);
    setError("");
    let sent = false;

    try {
      const current = await getMe();

      if (current.id !== profile.id || !canUseCustomerWorkspace(current)) {
        setError("Your session changed. Sign in with the original account.");

        return;
      }

      if (!fields.attemptCustomerId) {
        for (const day of fields.days) {
          if (
            day.package &&
            (await getPackage(day.package.id)).updatedAt !==
              day.package.updatedAt
          )
            throw new Error(
              `${day.package.name} changed. Remove and choose it again.`,
            );

          for (const { service } of day.services)
            if ((await getService(service.id)).updatedAt !== service.updatedAt)
              throw new Error(
                `${service.name} changed. Remove and choose it again.`,
              );
        }
      }

      const next = { ...fields, attemptCustomerId: current.id };

      if (!persist(next) && !conversationId) {
        setError(
          "Your request cannot be saved for a safe retry. Please try again later.",
        );

        return;
      }

      setFields(next);
      sent = true;
      await createBookingRequest(payload());
      clearBookingDraft();
      setSubmitted(true);
      onSubmitted?.();
      notify("Booking request submitted. Your dates are not reserved.");
    } catch (cause) {
      if (cause instanceof ApiError && cause.status === 401)
        setAuth("signed-out");

      if (
        sent &&
        cause instanceof ApiError &&
        [400, 422].includes(cause.status)
      ) {
        const next = {
          ...fields,
          submissionKey: crypto.randomUUID(),
          attemptCustomerId: undefined,
        };
        persist(next);
        setFields(next);
      }

      setError(
        notifyError(
          cause,
          "Unable to submit request. Retry with the same details.",
        ),
      );
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }
  function continueForm(event: React.SubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    const invalid = validate();

    const eventName =
      fields.eventType === OTHER
        ? fields.customEventType.trim()
        : fields.eventType.trim();

    if (step === 1 && (!eventName || manualDayError(fields.days))) {
      setError(
        !eventName ? "Enter an event type." : manualDayError(fields.days),
      );

      return;
    }

    if (step === 2 && invalid) {
      setError(invalid);

      return;
    }

    setError("");

    if (step === 1) {
      setStep(2);

      return;
    }

    if (auth === "signed-out") {
      if (!persist(fields) && !conversationId) {
        setError(
          "This request cannot be saved for sign-in. Please try again later.",
        );

        return;
      }

      setSignInOpen(true);

      return;
    }

    if (auth === "customer") setStep(3);
  }
  function cancel() {
    if (!busy) {
      if (!fields.attemptCustomerId) clearBookingDraft();

      onClose();
    }
  }
  const frozen = !!fields.attemptCustomerId;

  return (
    <>
      {createPortal(
        <NativeDialog
          ref={dialog}
          className="booking-dialog"
          aria-labelledby={title}
          onCancel={(event) => {
            event.preventDefault();
            cancel();
          }}
        >
          <div className="booking-dialog-body">
            {!submitted && (
              <Button
                size="icon"
                variant="secondary"
                type="button"
                className="booking-close"
                onClick={cancel}
                disabled={busy}
                aria-label="Close booking request"
              >
                <Icon name="close" size={24} />
              </Button>
            )}
            <span className="booking-eyebrow">
              {organizerName ?? "SALIKHA"} / Booking request
            </span>
            <h2 id={title} ref={heading} tabIndex={-1}>
              {submitted
                ? "Your booking request has been submitted"
                : step === 1
                  ? "Event details"
                  : step === 2
                    ? "Contact"
                    : "Review your request"}
            </h2>
            {submitted ? (
              <>
                <p>
                  Our team will review your request and follow up in Messages.
                </p>
                <Button variant="secondary" onClick={cancel}>
                  Close
                </Button>
              </>
            ) : step === 3 ? (
              <>
                <dl className="booking-review">
                  <div>
                    <dt>Event</dt>
                    <dd>
                      {fields.eventType === OTHER
                        ? fields.customEventType
                        : fields.eventType}
                    </dd>
                  </div>
                  {fields.days.map((day, index) => (
                    <div key={day.key}>
                      <dt>
                        Day {index + 1} · {day.date}
                      </dt>
                      <dd>
                        Guests: {day.guestCount || "Not provided"}; venue:{" "}
                        {day.venue?.name || "None"}; package:{" "}
                        {day.package?.name || "None"}; services:{" "}
                        {day.services
                          .map(
                            ({ service, hours }) =>
                              `${service.name}${hours ? ` (${hours} hours)` : ""}`,
                          )
                          .join(", ") || "None"}
                        {day.notes.trim() && <p>Day notes: {day.notes}</p>}
                        {day.services.map(({ service, notes }) =>
                          notes.trim() ? (
                            <p key={service.id}>
                              Notes for {service.name}: {notes}
                            </p>
                          ) : null,
                        )}
                      </dd>
                    </div>
                  ))}
                  <div>
                    <dt>Contact</dt>
                    <dd>
                      {fields.contactName} ·{" "}
                      {formatPhilippineMobileStorage(fields.phoneNumber)}
                    </dd>
                  </div>
                  <div>
                    <dt>Time zone</dt>
                    <dd>{timeZone}</dd>
                  </div>
                  <div>
                    <dt>Budget</dt>
                    <dd>{fields.budget || "Not provided"}</dd>
                  </div>
                  <div>
                    <dt>Notes</dt>
                    <dd>{fields.specialRequests || "None"}</dd>
                  </div>
                </dl>
                <p>
                  Dates are not reserved. An administrator will review
                  availability and the final price.
                </p>
                {error && <p role="alert">{error}</p>}
                {auth === "signed-out" && (
                  <Button
                    type="button"
                    variant="secondary"
                    onClick={() => setSignInOpen(true)}
                  >
                    Sign in again
                  </Button>
                )}
                <div className="booking-actions">
                  <Button
                    variant="secondary"
                    disabled={busy || frozen}
                    onClick={() => setStep(1)}
                  >
                    Edit details
                  </Button>
                  <Button
                    variant="primary"
                    disabled={busy || auth !== "customer"}
                    onClick={() => void submit()}
                  >
                    {busy ? "Submitting…" : "Submit request"}
                  </Button>
                </div>
              </>
            ) : (
              <form onSubmit={continueForm} noValidate>
                <nav className="booking-steps" aria-label="Booking progress">
                  <ol>
                    {["Event details", "Contact", "Review"].map(
                      (label, index) => (
                        <li
                          key={label}
                          data-active={index + 1 === step}
                          data-complete={index + 1 < step}
                        >
                          <span>{index + 1}</span>
                          {label}
                        </li>
                      ),
                    )}
                  </ol>
                </nav>
                {step === 1 ? (
                  <div className="booking-fields">
                    <FormField label="Event type">
                      {(props) => (
                        <Select
                          {...props}
                          value={fields.eventType}
                          onChange={(event) =>
                            update({ eventType: event.target.value })
                          }
                        >
                          <option value="">Select event type</option>
                          {EVENT_TYPES.map((type) => (
                            <option key={type}>{type}</option>
                          ))}
                          <option value={OTHER}>Not on the list</option>
                        </Select>
                      )}
                    </FormField>
                    {fields.eventType === OTHER && (
                      <FormField label="Your event type">
                        {(props) => (
                          <Input
                            {...props}
                            value={fields.customEventType}
                            maxLength={MAX_EVENT_TYPE_LENGTH}
                            onChange={(event) =>
                              update({ customEventType: event.target.value })
                            }
                          />
                        )}
                      </FormField>
                    )}
                    <ManualBookingDays
                      days={fields.days}
                      onChange={(days) => update({ days })}
                      venues={venues}
                      venueError={venueError}
                    />
                    {venueError && (
                      <Button
                        type="button"
                        variant="secondary"
                        onClick={() => setVenueRetry((value) => value + 1)}
                      >
                        Retry venues
                      </Button>
                    )}
                    <FormField label="Budget (optional)">
                      {(props) => (
                        <Input
                          {...props}
                          value={fields.budget}
                          maxLength={MAX_EVENT_TYPE_LENGTH}
                          onChange={(event) =>
                            update({ budget: event.target.value })
                          }
                        />
                      )}
                    </FormField>
                    <FormField
                      label="Special requests (optional)"
                      className="booking-wide"
                    >
                      {(props) => (
                        <Textarea
                          {...props}
                          value={fields.specialRequests}
                          maxLength={MAX_SPECIAL_REQUESTS_LENGTH}
                          onChange={(event) =>
                            update({ specialRequests: event.target.value })
                          }
                        />
                      )}
                    </FormField>
                    <p className="booking-wide">
                      Your device time zone ({timeZone}) is saved with this
                      request.
                    </p>
                  </div>
                ) : (
                  <div className="booking-fields">
                    <FormField label="Contact person">
                      {(props) => (
                        <Input
                          {...props}
                          autoComplete="name"
                          value={fields.contactName}
                          maxLength={MAX_CONTACT_NAME_LENGTH}
                          onChange={(event) =>
                            update({
                              contactName: sanitizePersonNameInput(
                                event.target.value,
                              ),
                            })
                          }
                        />
                      )}
                    </FormField>
                    <FormField label="Mobile number">
                      {(props) => (
                        <InputGroup
                          leading={
                            <span aria-hidden>{PH_MOBILE_COUNTRY_CODE}</span>
                          }
                        >
                          <Input
                            {...props}
                            variant="plain"
                            type="tel"
                            inputMode="numeric"
                            autoComplete="tel-national"
                            value={formatPhilippineMobileDisplay(
                              fields.phoneNumber,
                            )}
                            onChange={(event) =>
                              update({
                                phoneNumber: sanitizePhilippineMobileDigitInput(
                                  event.target.value,
                                ),
                              })
                            }
                          />
                        </InputGroup>
                      )}
                    </FormField>
                  </div>
                )}
                {auth === "admin" && (
                  <p role="alert">
                    Sign in with a customer account to submit a request.
                  </p>
                )}
                {auth === "error" && (
                  <p role="alert">
                    Unable to check your session.{" "}
                    <Button variant="secondary" onClick={checkAuth}>
                      Try again
                    </Button>
                  </p>
                )}
                {error && <p role="alert">{error}</p>}
                <div className="booking-actions">
                  <Button variant="secondary" onClick={cancel}>
                    Cancel
                  </Button>
                  {step > 1 && (
                    <Button variant="secondary" onClick={() => setStep(1)}>
                      Back
                    </Button>
                  )}
                  <Button
                    type="submit"
                    disabled={
                      auth === "loading" || auth === "admin" || auth === "error"
                    }
                  >
                    {auth === "signed-out" && step === 2
                      ? "Sign in to continue"
                      : "Continue"}
                  </Button>
                </div>
              </form>
            )}
          </div>
        </NativeDialog>,
        document.body,
      )}
      {signInOpen && (
        <AuthProvider>
          <AuthDialog
            title="Continue your booking request"
            intro="Sign in with a customer account to review your request."
            onClose={() => setSignInOpen(false)}
            onAuthenticated={(next) => {
              setSignInOpen(false);
              applyProfile(next);

              if (canUseCustomerWorkspace(next)) setStep(3);
            }}
          />
        </AuthProvider>
      )}
    </>
  );
}
