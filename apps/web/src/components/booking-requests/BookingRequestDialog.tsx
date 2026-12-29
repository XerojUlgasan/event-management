import { useEffect, useRef, useState } from "react";
import { Button, Dialog, useNotifications } from "@event-management/ui";
import type { CreateBookingRequestInput } from "@event-management/contracts/booking-requests";
import {
  formatPhilippineMobileStorage,
  parsePhilippineMobileDigits,
} from "@event-management/contracts/philippine-mobile";
import { ApiError } from "../../lib/http/request";
import { AuthProvider } from "../../lib/auth/AuthProvider";
import { getMe, type Profile } from "../../lib/data/auth/session";
import { createBookingRequest } from "../../lib/data/booking-requests/requests";
import type { PublicPackage } from "../../lib/data/catalog/packages";
import { getPublicOrganizerDirectory } from "../../lib/data/catalog/public-discovery";
import {
  getStorefrontCatalog,
  type StorefrontListing,
} from "../../lib/data/salikha/storefront";
import {
  clearBookingDraft,
  readBookingDraft,
  saveBookingDraft,
  type BookingDraft,
} from "../../lib/services/booking-requests/booking-draft";
import {
  inquiryPayload,
  type InquiryDraft,
} from "../../lib/services/salikha/storefront-intent";
import { canUseCustomerWorkspace } from "../app/routes";
import { AuthDialog } from "../auth/AuthDialog";
import { BookingWizard } from "./BookingWizard";
import { manualDayPayload, newManualDay } from "./manual-booking-days";

function initialDraft(
  item: PublicPackage | null,
  resume: boolean,
  conversationId?: string,
): BookingDraft {
  const saved = readBookingDraft(conversationId);

  if (saved && (resume || saved.item?.id === item?.id)) return saved;

  return {
    item,
    fields: {
      eventType: "",
      customEventType: "",
      contactName: "",
      phoneNumber: "",
      budget: "",
      specialRequests: "",
      timeZone: "Asia/Manila",
      submissionKey: crypto.randomUUID(),
      days: [newManualDay(item)],
    },
  };
}

function toWizard({ fields, wizard }: BookingDraft): InquiryDraft {
  if (wizard) return wizard;

  return {
    dayChoiceVersion: 2,
    fields: {
      eventType:
        fields.eventType === "__other__"
          ? fields.customEventType
          : fields.eventType,
      contactName: fields.contactName,
      phoneNumber:
        formatPhilippineMobileStorage(
          parsePhilippineMobileDigits(fields.phoneNumber),
        ) || fields.phoneNumber,
      budget: fields.budget,
      details: fields.specialRequests,
      timeZone: fields.timeZone,
    },
    days: fields.days.map((day) => ({
      id: day.key,
      date: day.date,
      guestCount: day.guestCount,
      notes: day.notes,
      selections: {
        package: day.package
          ? { id: day.package.id, name: day.package.name }
          : undefined,
        venue: day.venue ?? undefined,
        services: day.services.map(({ service, hours, pax, notes }) => ({
          id: service.id,
          name: service.name,
          requestedHours: hours || undefined,
          requestedPax: pax || undefined,
          notes,
        })),
      },
    })),
  };
}

function requestInput(
  draft: BookingDraft,
  customerId: string,
  conversationId?: string,
): CreateBookingRequestInput {
  const { fields } = draft;

  if (!draft.wizard) {
    // An in-flight request from the previous dialog must retry with its original payload.
    return {
      submissionKey: fields.submissionKey,
      conversationId,
      eventType: (fields.eventType === "__other__"
        ? fields.customEventType
        : fields.eventType
      ).trim(),
      contactName: fields.contactName.trim(),
      phoneNumber: formatPhilippineMobileStorage(
        parsePhilippineMobileDigits(fields.phoneNumber),
      ),
      timeZone: fields.timeZone,
      specialRequests: fields.specialRequests.trim() || undefined,
      budget: fields.budget.trim() || undefined,
      requestedDays: fields.days.map(manualDayPayload),
    };
  }

  const {
    notes,
    expectedCustomerId: _customer,
    ...payload
  } = inquiryPayload(draft.wizard, {
    customerId,
    submissionKey: fields.submissionKey,
  });

  return { ...payload, conversationId, specialRequests: notes };
}

export function BookingRequestDialog({
  item,
  organizerName,
  conversationId,
  onSubmitted,
  resume = false,
  onClose,
}: {
  item: PublicPackage | null;
  organizerName?: string | null;
  conversationId?: string;
  onSubmitted?: () => void;
  resume?: boolean;
  onClose: () => void;
}) {
  const { notify, notifyError } = useNotifications();

  const [draft, setDraft] = useState(() =>
    initialDraft(item, resume, conversationId),
  );

  const [profile, setProfile] = useState<Profile>();
  const [auth, setAuth] = useState<
    "loading" | "customer" | "signed-out" | "admin" | "error"
  >("loading");
  const [pending, setPending] = useState(false);
  const [submitted, setSubmitted] = useState(false);
  const [signIn, setSignIn] = useState(false);
  const [error, setError] = useState("");
  const [catalog, setCatalog] = useState<readonly StorefrontListing[]>();
  const [catalogSlug, setCatalogSlug] = useState("");
  const [catalogFailed, setCatalogFailed] = useState(false);
  const [catalogRetry, retryCatalog] = useState(0);
  const [wizardKey, resetWizard] = useState(0);
  const lock = useRef(false);
  const frozen = !!draft.fields.attemptCustomerId;

  function applyProfile(value: Profile) {
    setProfile(value);
    setAuth(canUseCustomerWorkspace(value) ? "customer" : "admin");
    setDraft((current) => {
      if (current.fields.attemptCustomerId) return current;

      const wizard = toWizard(current);

      if (wizard.fields.contactName || !value.displayName) return current;

      return {
        ...current,
        wizard: {
          ...wizard,
          fields: { ...wizard.fields, contactName: value.displayName },
        },
      };
    });
  }

  function checkAuth() {
    setAuth("loading");
    void getMe()
      .then(applyProfile)
      .catch((cause) =>
        setAuth(
          cause instanceof ApiError && cause.status === 401
            ? "signed-out"
            : "error",
        ),
      );
  }

  useEffect(checkAuth, []);
  useEffect(() => {
    let active = true;
    setCatalogFailed(false);
    void (async () => {
      // The legacy customer endpoint is scoped to the initial organizer.
      const organizer = (await getPublicOrganizerDirectory()).find(
        (entry) => entry.id === "00000000-0000-4000-8000-000000000001",
      );

      if (!organizer) throw new Error("Organizer unavailable");

      const result = await getStorefrontCatalog(organizer.slug);

      if (active) {
        setCatalogSlug(organizer.slug);
        setCatalog(result.items);
      }
    })().catch(() => {
      if (active) setCatalogFailed(true);
    });

    return () => {
      active = false;
    };
  }, [catalogRetry]);

  useEffect(() => {
    if (submitted) return;

    try {
      saveBookingDraft(draft, conversationId);
    } catch {
      setError(
        "This tab couldn’t save your request. Check that browser storage is available.",
      );
    }
  }, [draft, submitted, conversationId]);

  function close() {
    if (lock.current) return;

    onClose();
  }

  async function submit() {
    if (lock.current || !profile || auth !== "customer") return;

    if (
      draft.fields.attemptCustomerId &&
      draft.fields.attemptCustomerId !== profile.id
    ) {
      setError(
        "Sign in with the original customer account to retry this request.",
      );

      return;
    }

    lock.current = true;
    setPending(true);
    setError("");
    let sent = false;

    try {
      const current = await getMe();

      if (current.id !== profile.id || !canUseCustomerWorkspace(current)) {
        setError("Your session changed. Sign in with the original account.");

        return;
      }

      const input = requestInput(draft, current.id, conversationId);
      const next = {
        ...draft,
        fields: { ...draft.fields, attemptCustomerId: current.id },
      };
      saveBookingDraft(next, conversationId);
      setDraft(next);
      sent = true;
      await createBookingRequest(input);
      clearBookingDraft(conversationId);
      setSubmitted(true);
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
        const next = {
          ...draft,
          fields: {
            ...draft.fields,
            submissionKey: crypto.randomUUID(),
            attemptCustomerId: undefined,
          },
        };
        saveBookingDraft(next, conversationId);
        setDraft(next);

        if (cause.code === "listing_unavailable") {
          setCatalog(undefined);
          retryCatalog((value) => value + 1);
        }

        resetWizard((key) => key + 1);
      }

      setError(
        notifyError(
          cause,
          "Unable to submit request. Retry with the same details.",
        ),
      );
    } finally {
      lock.current = false;
      setPending(false);
    }
  }

  return (
    <>
      {submitted ? (
        <Dialog
          title="Booking request submitted"
          onClose={close}
          actions={<Button onClick={close}>Close</Button>}
        >
          <p>
            The organizer will review your request and follow up in Messages.
          </p>
        </Dialog>
      ) : (
        <BookingWizard
          key={wizardKey}
          draft={toWizard(draft)}
          items={catalog ?? []}
          organizerSlug={catalogSlug}
          organizerName={organizerName ?? "SALIKHA"}
          onClose={close}
          pending={pending}
          readOnly={frozen}
          error={error}
          onChange={(wizard) => {
            if (!frozen) setDraft((current) => ({ ...current, wizard }));
          }}
          selectionStatus={
            catalog ? undefined : catalogFailed ? (
              <Button
                variant="secondary"
                onClick={() => retryCatalog((value) => value + 1)}
              >
                Retry catalog
              </Button>
            ) : (
              <p role="status">Loading the organizer’s catalog…</p>
            )
          }
          reviewAction={
            auth === "loading" ? (
              <p role="status">Checking your session…</p>
            ) : auth === "error" ? (
              <Button onClick={checkAuth}>Retry session check</Button>
            ) : auth === "customer" ? (
              <Button pending={pending} onClick={() => void submit()}>
                Submit booking request
              </Button>
            ) : auth === "signed-out" ? (
              <Button onClick={() => setSignIn(true)}>
                Sign in to continue
              </Button>
            ) : (
              <p role="status">
                Use a customer account to submit your booking request.
              </p>
            )
          }
        />
      )}
      {signIn && (
        <AuthProvider>
          <AuthDialog
            title="Continue your booking request"
            onClose={() => setSignIn(false)}
            onAuthenticated={(value) => {
              applyProfile(value);
              setSignIn(false);
            }}
          />
        </AuthProvider>
      )}
    </>
  );
}
