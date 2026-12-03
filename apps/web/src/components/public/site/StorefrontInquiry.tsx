import { useEffect, useRef, useState, type SubmitEvent } from "react";
import {
  ActionLink,
  Button,
  Dialog,
  FormField,
  Input,
  Textarea,
  Toast,
} from "@event-management/ui";
import { calendarDateInTimeZone } from "@event-management/contracts/calendar-date";
import { getMe } from "../../../lib/data/auth/session";
import { submitStorefrontInquiry } from "../../../lib/data/booking-requests/organizer-operations";
import { ApiError } from "../../../lib/http/request";
import { customerConversationPath } from "../../../lib/navigation/workspace-navigation";
import {
  clearStorefrontInquiryDraft,
  readStorefrontInquiryDraft,
  saveStorefrontInquiryDraft,
  storefrontIntentHref,
  type DemoStorefrontIntent,
  type StorefrontInquiryFields,
} from "../../../lib/services/salikha/storefront-intent";

const timeZone = "Asia/Manila";

const initialFields = { name: "", event: "", details: "", date: "", phone: "" };

export function StorefrontInquiry({
  organizer,
  listing,
  intent,
  resume = false,
}: {
  organizer: { id: string; slug: string | null; name: string };
  listing?: string;
  intent?: DemoStorefrontIntent;
  resume?: boolean;
}) {
  const [fields, setFields] = useState<StorefrontInquiryFields>(initialFields);
  const [open, setOpen] = useState(false);
  const [conversationId, setConversationId] = useState<string>();
  const [error, setError] = useState("");
  const [session, setSession] = useState<
    "checking" | "customer" | "signed-out" | "other" | "unavailable"
  >("checking");
  const [submitting, setSubmitting] = useState(false);
  const requestId = useRef<string | undefined>(undefined);
  const collection = intent?.collection;
  const listingSlug = intent?.listingSlug;
  const organizerSlug = organizer.slug ?? "";
  const liveIntent = {
    organizerId: organizer.id,
    organizerSlug,
    collection,
    listingSlug,
  };
  const loginHref = storefrontIntentHref(liveIntent);

  useEffect(() => {
    if (!resume) return;

    const draft = readStorefrontInquiryDraft({
      organizerId: organizer.id,
      organizerSlug,
      collection,
      listingSlug,
    });

    if (draft) {
      setFields(draft);
      setOpen(true);
    }
  }, [resume, organizer.id, organizerSlug, collection, listingSlug]);

  useEffect(() => {
    if (!open) return;

    let current = true;
    getMe().then(
      (profile) => {
        if (current)
          setSession(profile.role === "customer" ? "customer" : "other");
      },
      (cause: unknown) => {
        if (current)
          setSession(
            cause instanceof ApiError && cause.status === 401
              ? "signed-out"
              : "unavailable",
          );
      },
    );

    return () => {
      current = false;
    };
  }, [open]);

  function change(field: keyof StorefrontInquiryFields, value: string) {
    setFields((previous) => ({ ...previous, [field]: value }));
    requestId.current = undefined;
    setError("");
  }

  async function submit(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault();

    if (submitting || !loginHref) return;

    if (session === "signed-out") {
      if (!saveStorefrontInquiryDraft(liveIntent, fields)) {
        setError(
          "This tab couldn’t keep your draft. Sign in and reopen the inquiry to enter your details.",
        );

        return;
      }

      window.location.assign(loginHref);

      return;
    }

    if (session !== "customer") return;

    const id = requestId.current ?? crypto.randomUUID();
    requestId.current = id;
    setSubmitting(true);
    setError("");

    try {
      const result = await submitStorefrontInquiry(organizerSlug, {
        requestId: id,
        eventType: fields.event,
        contactName: fields.name,
        details: fields.details,
        date: fields.date ?? "",
        phoneNumber: fields.phone ?? "",
        timeZone,
        ...(collection && listingSlug
          ? { listing: { collection, slug: listingSlug } }
          : {}),
      });
      clearStorefrontInquiryDraft(liveIntent);
      setConversationId(result.conversationId);
    } catch (cause) {
      if (cause instanceof ApiError && cause.status === 401)
        setSession("signed-out");

      setError(
        cause instanceof ApiError
          ? cause.message
          : "Unable to send your inquiry. Please try again.",
      );
    } finally {
      setSubmitting(false);
    }
  }

  function close() {
    if (submitting) return;

    setOpen(false);
    setSession("checking");
    setError("");

    if (conversationId) {
      setConversationId(undefined);
      setFields(initialFields);
      requestId.current = undefined;
    }
  }

  if (!loginHref) return null;

  return (
    <>
      <Button
        className="salikha-primary"
        icon="message"
        onClick={() => setOpen(true)}
      >
        Send an inquiry
      </Button>
      {open && (
        <Dialog
          onClose={close}
          title={conversationId ? "Inquiry sent" : `Contact ${organizer.name}`}
          intro={
            conversationId
              ? "Open Messages to follow up with the organizer."
              : listing
                ? `Inquire about ${listing}.`
                : undefined
          }
        >
          {conversationId ? (
            <ActionLink
              variant="solid"
              href={customerConversationPath(conversationId)}
            >
              Open Messages
            </ActionLink>
          ) : (
            <form
              className="salikha-form"
              onSubmit={(event) => void submit(event)}
            >
              <FormField label="Your name">
                {(props) => (
                  <Input
                    {...props}
                    autoComplete="name"
                    value={fields.name}
                    onChange={(event) => change("name", event.target.value)}
                    required
                    maxLength={100}
                    disabled={submitting}
                  />
                )}
              </FormField>
              <FormField label="Phone number">
                {(props) => (
                  <Input
                    {...props}
                    type="tel"
                    autoComplete="tel"
                    value={fields.phone}
                    onChange={(event) => change("phone", event.target.value)}
                    required
                    maxLength={100}
                    disabled={submitting}
                  />
                )}
              </FormField>
              <FormField label="Event type">
                {(props) => (
                  <Input
                    {...props}
                    value={fields.event}
                    onChange={(event) => change("event", event.target.value)}
                    required
                    maxLength={120}
                    disabled={submitting}
                  />
                )}
              </FormField>
              <FormField label="Preferred date">
                {(props) => (
                  <Input
                    {...props}
                    type="date"
                    min={calendarDateInTimeZone(new Date(), timeZone)}
                    value={fields.date}
                    onChange={(event) => change("date", event.target.value)}
                    required
                    disabled={submitting}
                  />
                )}
              </FormField>
              <FormField label="Event details">
                {(props) => (
                  <Textarea
                    {...props}
                    value={fields.details}
                    onChange={(event) => change("details", event.target.value)}
                    rows={4}
                    required
                    maxLength={1500}
                    disabled={submitting}
                  />
                )}
              </FormField>
              {session === "checking" && (
                <p role="status">Checking your session…</p>
              )}
              {session === "other" && (
                <Toast tone="info" placement="inline">
                  Sign in with a customer account to submit an inquiry.
                </Toast>
              )}
              {session === "unavailable" && (
                <Toast tone="danger" placement="inline">
                  Unable to check your session. Reopen the inquiry to try again.
                </Toast>
              )}
              {error && (
                <Toast tone="danger" placement="inline">
                  {error}
                </Toast>
              )}
              {(session === "signed-out" || session === "customer") && (
                <Button
                  type="submit"
                  disabled={submitting}
                  className="salikha-primary"
                >
                  {submitting
                    ? "Sending…"
                    : session === "signed-out"
                      ? "Sign in or create an account"
                      : "Send inquiry"}
                </Button>
              )}
            </form>
          )}
        </Dialog>
      )}
    </>
  );
}
