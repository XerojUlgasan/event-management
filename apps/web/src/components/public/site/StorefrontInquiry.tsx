import { useEffect, useState, type ChangeEvent, type SubmitEvent } from "react";
import {
  Button,
  Dialog,
  FormField,
  Input,
  Textarea,
  Toast,
} from "@event-management/ui";
import type { DemoOrganizer } from "../../../demo/salikha/organizers";
import { createDemoInquiry } from "../../../lib/services/salikha/organizers";
import {
  clearStorefrontInquiryDraft,
  readStorefrontInquiryDraft,
  saveStorefrontInquiryDraft,
  storefrontIntentHref,
  type DemoStorefrontIntent,
  type StorefrontInquiryFields,
} from "../../../lib/services/salikha/storefront-intent";

export function StorefrontInquiry({
  organizer,
  listing,
  intent = { organizerId: organizer.id },
  resume = false,
}: {
  organizer: DemoOrganizer;
  listing?: string;
  intent?: DemoStorefrontIntent;
  resume?: boolean;
}) {
  const initialFields = {
    name: "",
    event: listing ?? "",
    details: "",
  };
  const [fields, setFields] = useState<StorefrontInquiryFields>(initialFields);
  const [open, setOpen] = useState(false);
  const [sent, setSent] = useState(false);
  const [error, setError] = useState("");
  const loginHref = storefrontIntentHref(intent);

  useEffect(() => {
    const draft = readStorefrontInquiryDraft(intent);
    setFields(draft ?? initialFields);
    setOpen(resume && draft !== null);
  }, [
    organizer.id,
    intent.organizerId,
    intent.collection,
    intent.listingSlug,
    listing,
    resume,
  ]);

  function updateField(field: keyof StorefrontInquiryFields, value: string) {
    const next = { ...fields, [field]: value };
    setFields(next);
    saveStorefrontInquiryDraft(intent, next);
  }

  function handleChange(
    field: keyof StorefrontInquiryFields,
    event: ChangeEvent<HTMLInputElement | HTMLTextAreaElement>,
  ) {
    updateField(field, event.currentTarget.value);
  }

  function openInquiry() {
    setFields(readStorefrontInquiryDraft(intent) ?? fields);
    setOpen(true);
  }

  function submit(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    const name = fields.name.trim();
    const eventName = fields.event.trim();
    const details = fields.details.trim();

    if (!name || !eventName || !details) {
      setError("Fill in your name, event, and event details.");

      return;
    }

    try {
      createDemoInquiry({
        organizerId: organizer.id,
        ...(intent.collection && intent.listingSlug
          ? {
              collection: intent.collection,
              listingSlug: intent.listingSlug,
            }
          : {}),
        name,
        event: eventName,
        details,
      });
      clearStorefrontInquiryDraft(intent);
      setSent(true);
      setError("");
    } catch {
      setError(
        "This browser couldn't save your inquiry. Check the storefront and try again.",
      );
    }
  }

  function close() {
    setOpen(false);

    if (sent) setFields(initialFields);

    setSent(false);
    setError("");
  }

  return (
    <>
      <Button className="salikha-primary" icon="message" onClick={openInquiry}>
        Send an inquiry
      </Button>
      {open && (
        <Dialog
          onClose={close}
          title={sent ? "Inquiry saved" : `Contact ${organizer.name}`}
          intro={
            sent
              ? "Your demo inquiry is now in this organizer’s inbox on this browser."
              : "Tell the organizer a little about your event. Use sample details for this demo."
          }
        >
          {sent ? (
            <Button onClick={close}>Done</Button>
          ) : (
            <form className="salikha-form" onSubmit={submit}>
              <FormField label="Your name">
                {(props) => (
                  <Input
                    {...props}
                    name="name"
                    value={fields.name}
                    onChange={(event) => handleChange("name", event)}
                    required
                    maxLength={100}
                  />
                )}
              </FormField>
              <FormField label="Event">
                {(props) => (
                  <Input
                    {...props}
                    name="event"
                    value={fields.event}
                    onChange={(event) => handleChange("event", event)}
                    required
                    maxLength={120}
                  />
                )}
              </FormField>
              <FormField label="Event details">
                {(props) => (
                  <Textarea
                    {...props}
                    name="details"
                    value={fields.details}
                    onChange={(event) => handleChange("details", event)}
                    rows={4}
                    required
                    maxLength={1500}
                  />
                )}
              </FormField>
              {loginHref && (
                <Button
                  variant="link"
                  onClick={() => {
                    if (!saveStorefrontInquiryDraft(intent, fields)) {
                      setError(
                        "This browser couldn't save your inquiry details. You can still send the demo inquiry here.",
                      );

                      return;
                    }

                    window.location.assign(loginHref);
                  }}
                >
                  Sign in or create an account to continue
                </Button>
              )}
              {error && (
                <Toast tone="danger" placement="inline">
                  {error}
                </Toast>
              )}
              <Button type="submit" className="salikha-primary">
                Save demo inquiry
              </Button>
            </form>
          )}
        </Dialog>
      )}
    </>
  );
}
