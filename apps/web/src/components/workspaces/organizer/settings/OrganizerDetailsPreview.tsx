import { useEffect, useState } from "react";
import {
  organizerDetailsSchema,
  organizerSocialPlatforms,
  type OrganizerDetails,
} from "@event-management/contracts/organizer-details";
import { Button, CatalogThumbnail, Icon } from "@event-management/ui";
import { getPublicOrganizerCatalog } from "../../../../lib/data/catalog/public-discovery";
import { catalogMediaSrc } from "../../../../lib/data/catalog/media";

function contactText(contact: OrganizerDetails["primaryContact"]) {
  if (!contact?.value.trim()) return null;

  return contact.type === "url" ? "Send a direct message" : contact.value;
}

export function OrganizerDetailsPreview({
  details,
  catalogSlug,
  expanded,
  onToggle,
}: {
  details: OrganizerDetails;
  catalogSlug?: string;
  expanded: boolean;
  onToggle: () => void;
}) {
  const [photo, setPhoto] = useState<string>();

  useEffect(() => {
    if (!catalogSlug) return;

    let active = true;

    getPublicOrganizerCatalog(catalogSlug).then(
      (catalog) => {
        const image = catalog?.items.find((item) => item.imageUrl)?.imageUrl;

        if (active && image) setPhoto(catalogMediaSrc(image));
      },
      () => {
        // The public catalog is optional. A failed photo read must not block editing.
        if (active) setPhoto(undefined);
      },
    );

    return () => {
      active = false;
    };
  }, [catalogSlug]);

  const primary = contactText(details.primaryContact);
  const backup = contactText(details.backupContact);
  const {
    inquiryHours,
    replyTime,
    serviceArea,
    outOfTownGuidance,
    officeAddress,
    mapUrl,
    appointmentInstructions,
  } = details;

  const links = details.socialLinks.filter(
    (link) =>
      organizerDetailsSchema.shape.socialLinks.unwrap().element.safeParse(link)
        .success,
  );

  const showPhoto = catalogSlug && photo;

  return (
    <aside className="details-preview" aria-label="Storefront preview">
      <div className="details-preview-card">
        <div className="details-preview-header">
          <h2>
            <Icon name="eye" /> Storefront preview
          </h2>
          <Button variant="plain" onClick={onToggle} aria-expanded={expanded}>
            {expanded ? (
              <>
                <Icon name="chevronLeft" size={15} /> Back to edit
              </>
            ) : (
              <>
                Expand <Icon name="arrowUpRight" size={15} />
              </>
            )}
          </Button>
        </div>
        {showPhoto && (
          <CatalogThumbnail
            className="details-cover"
            src={photo}
            onImageError={() => setPhoto(undefined)}
          />
        )}
        <div className="details-preview-name">
          <h3>{details.name.trim() || "Your business name"}</h3>
          {details.introduction.trim() && <p>{details.introduction}</p>}
        </div>
        <div className="details-preview-footer">
          {(primary || backup || inquiryHours || replyTime) && (
            <section>
              <h3>Contact</h3>
              {primary && <p className="details-preview-link">{primary}</p>}
              {backup && <p>Backup contact · {backup}</p>}
              {inquiryHours && <p>{inquiryHours}</p>}
              {replyTime && <p>Typical reply · {replyTime}</p>}
            </section>
          )}
          {(serviceArea || outOfTownGuidance) && (
            <section>
              <h3>Service area</h3>
              {serviceArea && <p>{serviceArea}</p>}
              {outOfTownGuidance && <p>{outOfTownGuidance}</p>}
            </section>
          )}
          {(officeAddress || mapUrl || appointmentInstructions) && (
            <section>
              <h3>Office visits</h3>
              {officeAddress && <p>{officeAddress}</p>}
              {mapUrl &&
                organizerDetailsSchema.shape.mapUrl.safeParse(mapUrl)
                  .success && (
                  <p className="details-preview-link">View on map</p>
                )}
              {appointmentInstructions && <p>{appointmentInstructions}</p>}
            </section>
          )}
          {links.length > 0 && (
            <section>
              <h3>Connect with us</h3>
              <div className="details-preview-links">
                {links.map(({ platform, label }, index) =>
                  platform ? (
                    <span
                      key={index}
                      title={organizerSocialPlatforms[platform]}
                      role="img"
                      aria-label={organizerSocialPlatforms[platform]}
                    >
                      <Icon name={platform} />
                    </span>
                  ) : (
                    <span key={index}>
                      <Icon name="link" size={16} />
                      {label}
                    </span>
                  ),
                )}
              </div>
            </section>
          )}
        </div>
      </div>
      <p className="details-caption">
        Preview of your public details.
        {showPhoto && " The photo comes from your catalog."}
      </p>
    </aside>
  );
}
