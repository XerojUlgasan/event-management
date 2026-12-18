import { useEffect, useRef, useState } from "react";
import { Button, Dialog, useNotifications } from "@event-management/ui";
import type { CreateBookingRequestInput } from "@event-management/contracts/booking-requests";
import { formatPhilippineMobileStorage } from "@event-management/contracts/philippine-mobile";
import { ApiError } from "../../lib/http/request";
import { AuthProvider } from "../../lib/auth/AuthProvider";
import { endSession, getMe, type Profile } from "../../lib/data/auth/session";
import { createBookingRequest } from "../../lib/data/booking-requests/requests";
import type { PublicPackage } from "../../lib/data/catalog/packages";
import type { StorefrontListing } from "../../lib/data/salikha/storefront";
import {
  clearBookingDraft,
  readBookingDraft,
  saveBookingDraft,
  type BookingDraftFields,
} from "../../lib/services/booking-requests/booking-draft";
import {
  bookingSelectionEdit,
  initialBookingProgress,
} from "../../lib/services/booking-requests/booking-workflow";
import {
  loadManualBookingCatalog,
  manualPackageListing,
  resolveManualSelection,
} from "../../lib/services/booking-requests/manual-booking-catalog";
import {
  bookingTimeZone,
  inquiryFieldErrors,
  normalizeBookingMobile,
  type InquiryDay,
  type InquiryFields,
  type InquirySelection,
} from "../../lib/services/salikha/storefront-intent";
import { canUseCustomerWorkspace } from "../app/routes";
import { AuthDialog } from "../auth/AuthDialog";
import { BookingWorkflow } from "./BookingWorkflow";
import {
  manualDayPayload,
  newManualDay,
  toInquiryDay,
} from "./manual-booking-days";

type Props = {
  item: PublicPackage | null;
  organizerName?: string | null;
  conversationId?: string;
  onSubmitted?: () => void;
  resume?: boolean;
  onClose: () => void;
};

function versioned(item: InquirySelection) {
  return { id: item.id, name: item.name, updatedAt: item.updatedAt ?? "" };
}

function manualDays(days: InquiryDay[]): BookingDraftFields["days"] {
  return days.map(({ id, selections, ...day }) => ({
    ...day,
    key: id,
    package: selections.package ? versioned(selections.package) : null,
    venue: selections.venue ?? null,
    services: selections.services.map((service) => ({
      service: versioned(service),
      hours: service.requestedHours ?? "",
      notes: service.notes ?? "",
    })),
  }));
}

export function BookingRequestDialog({
  item,
  organizerName,
  conversationId,
  onSubmitted,
  resume = false,
  onClose,
}: Props) {
  const { notify, notifyError } = useNotifications();

  const [initial] = useState(() => {
    const saved = readBookingDraft(conversationId);

    return resume ||
      conversationId ||
      saved?.fields.attemptCustomerId ||
      (item && saved?.item?.id === item.id)
      ? saved
      : null;
  });

  const [fields, setFields] = useState<BookingDraftFields>(() => {
    const old = initial?.fields;
    const legacyUnowned =
      old && old.ownerId === undefined && !old.attemptCustomerId;

    return {
      eventType:
        old?.eventType === "__other__"
          ? old.customEventType
          : (old?.eventType ?? ""),
      customEventType: "",
      contactName: legacyUnowned ? "" : (old?.contactName ?? ""),
      phoneNumber: legacyUnowned
        ? ""
        : normalizeBookingMobile(old?.phoneNumber ?? ""),
      specialRequests: old?.specialRequests ?? "",
      days: old?.days ?? [newManualDay(item)],
      budget: old?.budget ?? "",
      timeZone: old?.attemptCustomerId
        ? old.timeZone
        : bookingTimeZone(old?.timeZone),
      submissionKey: old?.submissionKey ?? crypto.randomUUID(),
      attemptCustomerId: old?.attemptCustomerId,
      ownerId: old?.ownerId ?? old?.attemptCustomerId ?? null,
      progress:
        old?.progress ??
        (old && resume && !legacyUnowned
          ? {
              ...initialBookingProgress(old.days.map(toInquiryDay)),
              step: "review",
            }
          : undefined),
    };
  });

  const [auth, setAuth] = useState<
    "loading" | "customer" | "signed-out" | "restricted" | "error"
  >("loading");
  const [profile, setProfile] = useState<Profile | null>(null);
  const [busy, setBusy] = useState(false);
  const [submitted, setSubmitted] = useState(false);
  const [signInOpen, setSignInOpen] = useState(false);
  const [error, setError] = useState("");
  const [catalog, setCatalog] = useState<{
    items: StorefrontListing[];
    venuesAvailable: boolean;
  }>();
  const [catalogError, setCatalogError] = useState(false);
  const [retry, setRetry] = useState(0);
  const [refreshedListings, setRefreshedListings] = useState(
    new Map<string, StorefrontListing>(),
  );
  const lock = useRef(false);
  const days = fields.days.map(toInquiryDay);
  const progress = fields.progress ?? initialBookingProgress(days);
  const pendingAttempt = Boolean(fields.attemptCustomerId);
  const ownerId = fields.ownerId ?? fields.attemptCustomerId;
  const accountMismatch = Boolean(ownerId && ownerId !== profile?.id);
  const contact: InquiryFields = {
    eventType: fields.eventType,
    contactName: fields.contactName,
    phoneNumber: fields.phoneNumber,
    details: fields.specialRequests,
    budget: fields.budget,
    timeZone: fields.timeZone,
  };
  const preselected = initial?.item ?? item;
  const items = catalog?.items ?? [];

  const available =
    preselected && !items.some(({ id }) => id === preselected.id)
      ? [manualPackageListing(preselected), ...items]
      : items;

  const listings = available.map(
    (listing) => refreshedListings.get(listing.id) ?? listing,
  );

  function applyProfile(next: Profile) {
    setProfile(next);
    setAuth(canUseCustomerWorkspace(next) ? "customer" : "restricted");

    if (canUseCustomerWorkspace(next))
      setFields((current) => {
        const owner = current.ownerId ?? current.attemptCustomerId;

        if (owner && owner !== next.id) return current;

        return {
          ...current,
          ownerId: next.id,
          contactName: current.contactName || next.displayName || "",
        };
      });
  }

  function checkAuth() {
    setAuth("loading");
    void getMe()
      .then(applyProfile)
      .catch((cause: unknown) => {
        setAuth(
          cause instanceof ApiError && cause.status === 401
            ? "signed-out"
            : "error",
        );
      });
  }

  useEffect(checkAuth, []);
  useEffect(() => {
    let active = true;
    setCatalogError(false);
    void loadManualBookingCatalog().then(
      (value) => {
        if (active) setCatalog(value);
      },
      () => {
        if (active) setCatalogError(true);
      },
    );

    return () => {
      active = false;
    };
  }, [retry]);

  function persist(next: BookingDraftFields) {
    saveBookingDraft({ item: preselected, fields: next }, conversationId);
  }

  useEffect(() => {
    if (submitted || accountMismatch || auth === "loading") return;

    try {
      persist(fields);
    } catch {
      setError(
        "This tab could not save your request. Check browser storage before continuing.",
      );
    }
  }, [fields, submitted, accountMismatch, auth]);

  function payload(): CreateBookingRequestInput {
    return {
      submissionKey: fields.submissionKey,
      ...(conversationId ? { conversationId } : {}),
      eventType: fields.eventType.trim(),
      contactName: fields.contactName.trim(),
      phoneNumber: formatPhilippineMobileStorage(
        normalizeBookingMobile(fields.phoneNumber),
      ),
      timeZone: fields.timeZone,
      ...(fields.specialRequests.trim()
        ? { specialRequests: fields.specialRequests.trim() }
        : {}),
      ...(fields.budget.trim() ? { budget: fields.budget.trim() } : {}),
      requestedDays: fields.days.map((day) =>
        manualDayPayload(day, fields.timeZone),
      ),
    };
  }

  async function submit() {
    if (lock.current || !profile || auth !== "customer") return;

    if (
      !pendingAttempt &&
      Object.keys(inquiryFieldErrors(contact, days, { multi: progress.multi }))
        .length
    ) {
      setError("Check the event details before submitting.");
      setFields({ ...fields, progress: { ...progress, step: "details" } });

      return;
    }

    if (fields.attemptCustomerId && fields.attemptCustomerId !== profile.id) {
      setError("Sign in with the original account to retry this request.");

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

      if (!pendingAttempt) {
        const selections = days.flatMap(({ selections }) => [
          ...(selections.package
            ? [{ ...selections.package, collection: "packages" as const }]
            : []),
          ...selections.services.map((service) => ({
            ...service,
            collection: "services" as const,
          })),
        ]);

        const currentVersions = new Map<string, string | undefined>();

        for (const entry of selections) {
          if (!currentVersions.has(entry.id)) {
            const latest = await resolveManualSelection({
              ...entry,
              slug: "",
            }).catch(() => null);

            currentVersions.set(entry.id, latest?.selection.updatedAt);
          }

          if (
            currentVersions.get(entry.id) !== entry.updatedAt ||
            !entry.updatedAt
          ) {
            setError(
              `${entry.name} changed or is unavailable. Choose it again or remove it.`,
            );
            setFields({
              ...fields,
              progress: bookingSelectionEdit(days, progress, entry.id),
            });

            return;
          }
        }
      }

      const next = { ...fields, attemptCustomerId: current.id };
      persist(next);
      setFields(next);
      sent = true;
      await createBookingRequest(payload());
      setSubmitted(true);

      try {
        clearBookingDraft(conversationId);
      } catch {
        // The server accepted the request, even if browser storage is unavailable.
      }

      onSubmitted?.();
      notify("Booking request submitted. Your dates are not reserved.");
    } catch (cause) {
      if (cause instanceof ApiError && cause.status === 401)
        setAuth("signed-out");

      if (
        sent &&
        cause instanceof ApiError &&
        ([400, 422].includes(cause.status) ||
          cause.code === "listing_unavailable")
      ) {
        setFields({
          ...fields,
          submissionKey: crypto.randomUUID(),
          attemptCustomerId: undefined,
          progress: bookingSelectionEdit(days, progress, cause.resourceId),
        });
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

  async function signIn() {
    if (accountMismatch && profile) {
      try {
        await endSession();
        setProfile(null);
        setAuth("signed-out");
      } catch (cause) {
        setError(
          notifyError(cause, "Unable to sign out of the current account."),
        );

        return;
      }
    }

    try {
      if (!accountMismatch) persist(fields);

      setSignInOpen(true);
    } catch {
      setError(
        "This request could not be saved for sign-in. Check browser storage and try again.",
      );
    }
  }

  return (
    <>
      {submitted ? (
        <Dialog
          title="Booking request sent"
          intro="Our team will review your request and follow up in Messages."
          onClose={onClose}
          actions={<Button onClick={onClose}>Close</Button>}
        />
      ) : accountMismatch ? (
        <Dialog
          title="Saved booking request"
          onClose={onClose}
          intro="Sign in with the original customer account to open this request."
          actions={
            <Button disabled={auth === "loading"} onClick={() => void signIn()}>
              Return to the original customer account
            </Button>
          }
        >
          {error && <p role="alert">{error}</p>}
        </Dialog>
      ) : (
        <BookingWorkflow
          organizer={organizerName ?? "SALIKHA"}
          days={days}
          fields={contact}
          progress={pendingAttempt ? { ...progress, step: "review" } : progress}
          items={listings}
          manual
          locked={pendingAttempt}
          busy={busy}
          submitError={error}
          catalogStatus={
            catalogError || (catalog && !catalog.venuesAvailable) ? (
              <p role="status">
                {catalogError
                  ? "The catalog is unavailable."
                  : "Venues are currently unavailable."}{" "}
                <Button
                  variant="link"
                  onClick={() => setRetry((value) => value + 1)}
                >
                  Retry catalog
                </Button>
              </p>
            ) : !catalog ? (
              <p role="status">Loading catalog…</p>
            ) : undefined
          }
          onClose={onClose}
          onChange={(nextDays, nextProgress) => {
            setError("");
            setFields({
              ...fields,
              days: manualDays(nextDays),
              progress: nextProgress,
            });
          }}
          onFields={(next) =>
            setFields({
              ...fields,
              eventType: next.eventType,
              contactName: next.contactName,
              phoneNumber: next.phoneNumber,
              budget: next.budget,
              specialRequests: next.details,
            })
          }
          resolveSelection={async (item) => {
            const { listing, selection } = await resolveManualSelection(item);
            setRefreshedListings((previous) =>
              new Map(previous).set(listing.id, listing),
            );

            return selection;
          }}
          submitAction={
            auth === "loading" ? (
              <p role="status">Checking your session…</p>
            ) : auth === "error" ? (
              <Button onClick={checkAuth}>Retry session check</Button>
            ) : auth === "signed-out" ? (
              <Button onClick={() => void signIn()}>Sign in to continue</Button>
            ) : auth === "restricted" ? (
              <p role="alert">
                Sign in with a customer account to submit a request.
              </p>
            ) : (
              <Button pending={busy} onClick={() => void submit()}>
                Submit booking request
              </Button>
            )
          }
        />
      )}
      {signInOpen && (
        <AuthProvider>
          <AuthDialog
            title="Continue your booking request"
            intro="Sign in with a customer account to submit your request."
            onClose={() => setSignInOpen(false)}
            onAuthenticated={(next) => {
              setSignInOpen(false);
              applyProfile(next);
            }}
          />
        </AuthProvider>
      )}
    </>
  );
}
