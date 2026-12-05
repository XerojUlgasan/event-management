import {
  organizerSocialPlatforms,
  type OrganizerDetails,
} from "@event-management/contracts/organizer-details";
import { Icon } from "@event-management/ui";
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
        <div className="organizer-storefront-footer-identity">
          <h2>{name}</h2>
          {showIntroduction && details?.introduction && (
            <p>{details.introduction}</p>
          )}
          {details && details.socialLinks.length > 0 && (
            <section aria-labelledby="organizer-social">
              <h3 id="organizer-social">Connect with us</h3>
              <ul className="organizer-storefront-footer-social">
                {details.socialLinks.map(({ label, platform, url }, index) => (
                  <li key={index}>
                    <a
                      href={url}
                      aria-label={
                        platform && organizerSocialPlatforms[platform]
                      }
                      title={platform && organizerSocialPlatforms[platform]}
                    >
                      <Icon name={platform ?? "link"} size={18} />
                      {!platform && label}
                    </a>
                  </li>
                ))}
              </ul>
            </section>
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
        {details && (hasServiceArea || hasVisit) && (
          <div className="organizer-storefront-footer-location">
            {hasServiceArea && (
              <section aria-labelledby="organizer-service-area">
                <h2 id="organizer-service-area">Service area</h2>
                {details.serviceArea && <p>{details.serviceArea}</p>}
                {details.outOfTownGuidance && (
                  <p>{details.outOfTownGuidance}</p>
                )}
              </section>
            )}
            {hasVisit && (
              <section aria-labelledby="organizer-office">
                <h2 id="organizer-office">Office visits</h2>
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
          </div>
        )}
      </div>
      <div className="salikha-wrap organizer-storefront-footer-nav">
        <nav aria-label="Storefront footer">
          <a href="/organizers">
            Explore SALIKHA organizers <Icon name="arrow" size={16} />
          </a>
        </nav>
      </div>
    </footer>
  );
}
