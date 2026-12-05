import type { OrganizerDetails } from "@event-management/contracts/organizer-details";
import { telHref } from "../../../lib/utils/business-information/display";

export const organizerContactId = "organizer-contact";

export function hasOrganizerContact(details: OrganizerDetails | null) {
  return Boolean(
    details?.primaryContact ||
    details?.backupContact ||
    details?.inquiryHours ||
    details?.replyTime,
  );
}

function ContactLink({
  contact,
}: {
  contact: NonNullable<OrganizerDetails["primaryContact"]>;
}) {
  switch (contact.type) {
    case "email":
      return (
        <a href={`mailto:${encodeURIComponent(contact.value)}`}>
          {contact.value}
        </a>
      );
    case "phone":
      return <a href={telHref(contact.value) ?? undefined}>{contact.value}</a>;
    case "url":
      return <a href={contact.value}>Send a direct message</a>;
  }
}

export function OrganizerStorefrontFooter({
  name,
  details,
  showIntroduction,
}: {
  name: string;
  details: OrganizerDetails | null;
  showIntroduction: boolean;
}) {
  const hasContact = hasOrganizerContact(details);
  const hasServiceArea = details?.serviceArea || details?.outOfTownGuidance;
  const hasVisit =
    details?.officeAddress ||
    details?.mapUrl ||
    details?.appointmentInstructions;

  return (
    <footer className="salikha-footer organizer-storefront-footer">
      <div className="salikha-wrap organizer-storefront-footer-details">
        <div>
          <strong>{name}</strong>
          {showIntroduction && details?.introduction && (
            <p>{details.introduction}</p>
          )}
        </div>
        {details && hasContact && (
          <section aria-labelledby={organizerContactId}>
            <h2 id={organizerContactId} tabIndex={-1}>
              Contact
            </h2>
            {details.primaryContact && (
              <p>
                <ContactLink contact={details.primaryContact} />
              </p>
            )}
            {details.backupContact && (
              <p>
                Backup contact: <ContactLink contact={details.backupContact} />
              </p>
            )}
            {details.inquiryHours && (
              <p>
                <strong>Inquiry hours</strong> {details.inquiryHours}
              </p>
            )}
            {details.replyTime && (
              <p>
                <strong>Typical reply time</strong> {details.replyTime}
              </p>
            )}
          </section>
        )}
        {details && hasServiceArea && (
          <section aria-labelledby="organizer-service-area">
            <h2 id="organizer-service-area">Service Area</h2>
            {details.serviceArea && <p>{details.serviceArea}</p>}
            {details.outOfTownGuidance && <p>{details.outOfTownGuidance}</p>}
          </section>
        )}
        {details && hasVisit && (
          <section aria-labelledby="organizer-office">
            <h2 id="organizer-office">Office Visits</h2>
            {details.officeAddress && <p>{details.officeAddress}</p>}
            {details.mapUrl && (
              <p>
                <a href={details.mapUrl}>View on map</a>
              </p>
            )}
            {details.appointmentInstructions && (
              <p>{details.appointmentInstructions}</p>
            )}
          </section>
        )}
        {details && details.socialLinks.length > 0 && (
          <section aria-labelledby="organizer-social">
            <h2 id="organizer-social">Social Links</h2>
            <ul>
              {details.socialLinks.map(({ label, url }, index) => (
                <li key={index}>
                  <a href={url}>{label}</a>
                </li>
              ))}
            </ul>
          </section>
        )}
      </div>
      <div className="salikha-wrap organizer-storefront-footer-nav">
        <nav aria-label="Storefront footer">
          <a href="/organizers">Explore SALIKHA organizers</a>
        </nav>
      </div>
    </footer>
  );
}
