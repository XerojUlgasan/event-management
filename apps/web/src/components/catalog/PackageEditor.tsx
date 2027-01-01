import { useEffect, useState } from "react";
import {
  validatePackageServiceTerms,
  type PackageServiceInput,
} from "@event-management/contracts/catalog-service-terms";
import type { PackageContent } from "@event-management/contracts/catalog";
import { EVENT_TYPE_LABELS } from "@event-management/contracts/catalog-filters";
import { Badge, Tabs } from "@event-management/ui";
import { CatalogCreateDialog } from "./CatalogCreateDialog";
import {
  PackageAddonsFields,
  PackageExclusionsFields,
  PackageInclusionsFields,
} from "./PackageContentsFields";
import { PackageDetailsFields } from "./PackageDetailsFields";
import { CatalogPhotosField } from "./CatalogPhotosField";
import { validatePackageDetails } from "../../lib/utils/catalog/details-validation";
import { CatalogStudioEditor } from "./CatalogStudioEditor";
import { CatalogCard } from "./CatalogCard";
import {
  createPackage,
  updatePackage,
  packageImageSrc,
  type AdminPackage,
} from "../../lib/data/catalog/packages";
import { priceLabel } from "../../lib/utils/formatting/money";
import { PackageDetail } from "./CatalogContent";
import {
  packageReferenceOptions,
  type PackageReferences,
} from "../../lib/utils/catalog/package-references";
import {
  normalizeCustomRow,
  pinnedService,
  type PricingType,
} from "../../lib/utils/catalog/package-service-settings";
import { serviceTerms } from "../../lib/utils/catalog/service-terms";
import { useGallery } from "../../lib/services/catalog/use-gallery";
import { ApiError } from "../../lib/http/request";
import { listAdminOrganizerCatalog } from "../../lib/data/catalog/organizer-catalog";
import { getAdminServices } from "../../lib/data/catalog/services";
import "../../styles/catalog/package-editor.css";

const blank = (): PackageContent => ({
  name: "",
  description: "",
  maxGuests: 100,
  price: { kind: "fixed", currency: "PHP", amountMinor: 0 },
  eventType: null,
  contents: { inclusions: [], exclusions: [] },
  addons: [],
});

const toContent = (
  item: AdminPackage,
): PackageContent & { venueIds: string[] } => ({
  name: item.name,
  description: item.description,
  maxGuests: item.maxGuests,
  price: item.price,
  eventType: item.eventType ?? null,
  durationMinutes: item.durationMinutes ?? null,
  defaultDownPaymentMinor: item.defaultDownPaymentMinor ?? null,
  venueId: item.venueId ?? null,
  venueIds:
    (item as AdminPackage & { venueIds?: string[] }).venueIds ??
    (item.venueId ? [item.venueId] : []),
  venueIsOptional: item.venueIsOptional ?? false,
  contents: item.contents ?? { inclusions: [], exclusions: [] },
  addons: item.addons ?? [],
  services: [...(item.services ?? [])]
    .sort((a, b) => a.sortOrder - b.sortOrder)
    .map((service): PackageServiceInput =>
      normalizeCustomRow({
        addPriceMinor: service.addPriceMinor ?? 0,
        serviceId: service.serviceId,
        // Organizer and admin responses always name the pinned version.
        serviceVersionId: service.serviceVersionId!,
        useStandaloneConfig: service.useStandaloneConfig,
        pricingMode: service.pricingMode,
        rateUnit: service.rateUnit,
        basePriceMinor: service.basePriceMinor,
        includedPax: service.includedPax,
        includedMinutes: service.includedMinutes,
        allowExtraGuests: service.allowExtraGuests,
        extraPaxRateMinor: service.extraPaxRateMinor,
        allowExtraHours: service.allowExtraHours,
        extraHourRateMinor: service.extraHourRateMinor,
        sortOrder: service.sortOrder,
      }),
    ),
});

/** Resolves picker names so the preview reads like the published package. */
const previewDetails = (
  content: PackageContent,
  references?: PackageReferences,
) => {
  const ids = content.venueIds ?? (content.venueId ? [content.venueId] : []);

  const venues = ids.flatMap((id) => {
    const venue = references?.venues.find((option) => option.id === id);

    if (!venue?.maxGuests) return [];

    return [
      {
        id,
        name: venue.name,
        maxGuests: venue.maxGuests,
        slug: "",
        location: venue.location ?? null,
        imageUrl: venue.imageUrl ?? null,
        fixedPricePesos: null,
      },
    ];
  });

  return {
    inclusions: content.contents?.inclusions ?? [],
    venues,
    venue: venues[0] ?? null,
  };
};

export function PackageCard({
  item,
  action,
}: {
  item: Pick<
    PackageContent,
    "name" | "description" | "price" | "maxGuests" | "eventType"
  > & { imageUrl?: string | null };
  action?: React.ReactNode;
}) {
  return (
    <CatalogCard
      image={packageImageSrc(item.imageUrl ?? null) || undefined}
      eyebrow="Event package"
      title={item.name || "Untitled package"}
      description={item.description}
      metadata={[
        {
          label: "Package price",
          value: priceLabel(item.price).replace(/ total$/, ""),
        },
        {
          label: "Guests included",
          value: `${item.maxGuests} guests included`,
        },
      ]}
      eventTypeBadge={item.eventType ? EVENT_TYPE_LABELS[item.eventType] : null}
      action={action}
    />
  );
}

export function PackageEditor({
  blockedReason,
  initial,
  onClose,
  onSaved,
  onSave,
  saveCustom,
  organizerSlug,
  references,
}: {
  blockedReason?: string;
  initial: AdminPackage | null;
  organizerSlug?: string;
  catalogScope?: "organizer";
  onClose: () => void;
  onSaved: () => void;
  onSave?: (
    content: PackageContent,
    thumbnailMediaId: string | null | undefined,
  ) => Promise<void>;
  saveCustom?: (
    content: PackageContent,
    thumbnailMediaId?: string | null,
  ) => Promise<void>;
  /** Same-organizer services/venues for inclusion and venue pickers. */
  references?: PackageReferences;
}) {
  const [draft, setDraft] = useState(blank);
  const [prepared, setPrepared] = useState(false);
  const [tab, setTab] = useState("overview");
  const [loadedReferences, setLoadedReferences] = useState<PackageReferences>();
  const [referenceError, setReferenceError] = useState("");
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  // Kept here because switching tabs removes the inclusion fields.
  const [pricingTypes, setPricingTypes] = useState<
    Record<string, PricingType | undefined>
  >({});

  useEffect(() => {
    if (references) return;

    let active = true;

    const load = async () => {
      if (organizerSlug) {
        const catalog = await listAdminOrganizerCatalog(organizerSlug);

        return packageReferenceOptions(catalog.items);
      }

      const services: PackageReferences["services"] = [];
      let cursor: string | undefined;

      do {
        const page = await getAdminServices({ archived: "active", cursor });
        services.push(
          ...page.services.flatMap((service) =>
            service.serviceVersionId
              ? [
                  {
                    id: service.id,
                    name: service.name,
                    imageUrl: service.imageUrl,
                    addons: service.addons,
                    serviceVersionId: service.serviceVersionId,
                    standalone: {
                      ...serviceTerms(service),
                      basePriceMinor: service.basePriceMinor ?? 0,
                    },
                  },
                ]
              : [],
          ),
        );
        cursor = page.nextCursor ?? undefined;
      } while (cursor);

      return { services, venues: [] };
    };

    void load()
      .then((result) => {
        if (active) setLoadedReferences(result);
      })
      .catch(() => {
        if (active) setReferenceError("Could not load services. Try again.");
      });

    return () => {
      active = false;
    };
  }, [references, organizerSlug]);

  const packageReferences = references ?? loadedReferences;

  const gallery = useGallery(initial, organizerSlug);

  /** Shows each service problem beside its field and stops the save. */
  const checkServices = (content: PackageContent) => {
    const problems = (content.services ?? []).flatMap((row) => {
      if (
        row.addPriceMinor === undefined ||
        !Number.isSafeInteger(row.addPriceMinor) ||
        row.addPriceMinor < 0
      )
        return [
          [
            `services.${row.serviceId}.addPriceMinor`,
            "Enter a positive price for the optional service.",
          ],
        ];

      const { terms } = pinnedService(
        row,
        initial?.services?.find((item) => item.serviceId === row.serviceId),
        packageReferences?.services.find((item) => item.id === row.serviceId),
      );

      return validatePackageServiceTerms(
        { pricingMode: terms?.pricingMode ?? "fixed" },
        row,
      ).map(({ field, message }) => [
        `services.${row.serviceId}.${field}`,
        message,
      ]);
    });

    setFieldErrors(Object.fromEntries(problems));

    if (!problems.length) return undefined;

    setTab("inclusions");

    return "Check the highlighted service settings.";
  };

  const cancel = () => {
    gallery.cancelAndCleanup(!!blockedReason);
    onClose();
  };

  if (saveCustom && !initial && !prepared) {
    return (
      <CatalogCreateDialog
        entity="package"
        privateProposal
        initial={draft}
        uploading={gallery.uploading}
        onClose={cancel}
        onContinue={(content) => {
          setDraft(content);
          setPrepared(true);
        }}
        validate={validatePackageDetails}
        renderDetails={(content, setContent) => (
          <PackageDetailsFields
            content={content}
            onChange={setContent}
            privateProposal
            showName={false}
            photos={
              <CatalogPhotosField gallery={gallery} name={content.name} />
            }
          />
        )}
      />
    );
  }

  return (
    <CatalogStudioEditor<PackageContent>
      blockedReason={blockedReason}
      badge={saveCustom && <Badge tone="warning">Private</Badge>}
      initial={initial ? toContent(initial) : draft}
      entity="package"
      isNew={!initial}
      saveLabel={saveCustom ? "Save private package" : "Save changes"}
      onClose={onClose}
      onSaved={onSaved}
      onDiscard={() => {
        setFieldErrors({});
        setPricingTypes({});
      }}
      gallery={gallery}
      validate={(content) =>
        validatePackageDetails(content) ??
        ((
          (content as PackageContent & { venueIds?: string[] }).venueIds ??
          (content.venueId ? [content.venueId] : [])
        ).some((id) => {
          const venue = packageReferences?.venues.find(
            (item) => item.id === id,
          );

          return (
            !venue ||
            venue.maxGuests == null ||
            venue.maxGuests < content.maxGuests
          );
        })
          ? "Check included venues: each must fit the included guests."
          : undefined) ??
        checkServices(content) ??
        (!initial && !saveCustom && !gallery.coverId
          ? "Add at least one photo."
          : undefined)
      }
      onSave={async (values) => {
        const content: PackageContent = {
          ...values,
          ...(gallery.galleryMediaIds
            ? { galleryMediaIds: gallery.galleryMediaIds }
            : {}),
        };
        const thumbnailId = gallery.mediaId;

        setFieldErrors({});

        try {
          if (saveCustom) {
            try {
              await saveCustom(content, thumbnailId);
            } catch (error) {
              if (error instanceof ApiError && error.status === 409)
                gallery.cancelAndCleanup(!!blockedReason);

              throw error;
            }
          } else if (onSave) {
            await onSave(content, thumbnailId);
          } else if (initial)
            await updatePackage(
              initial.id,
              content,
              initial.updatedAt,
              thumbnailId,
              organizerSlug,
            );
          else await createPackage(content, thumbnailId, organizerSlug);
        } catch (error) {
          if (error instanceof ApiError && error.fieldErrors) {
            setFieldErrors(error.fieldErrors);
            setTab("inclusions");
          }

          throw error;
        }
      }}
      renderFields={(content, setContent) => {
        const props = { content, onChange: setContent };
        const tabs = [
          { value: "overview", label: "Overview" },
          {
            value: "inclusions",
            label: "Inclusions",
            count:
              (content.contents?.inclusions.length ?? 0) +
              (content.services?.length ?? 0),
          },
          {
            value: "exclusions",
            label: "Exclusions",
            count: content.contents?.exclusions.length ?? 0,
          },
          {
            value: "addons",
            label: "Add-ons",
            count: content.addons?.length ?? 0,
          },
        ];

        return (
          <>
            {referenceError && <p role="alert">{referenceError}</p>}
            <Tabs
              role="tablist"
              className="pes-tabs"
              aria-label="Package sections"
              active={tab}
              onChange={setTab}
              items={tabs.map((item) => ({
                ...item,
                id: `package-tab-${item.value}`,
                panelId: "package-panel",
              }))}
            />
            <div
              id="package-panel"
              role="tabpanel"
              aria-labelledby={`package-tab-${tab}`}
            >
              {tab === "overview" ? (
                <PackageDetailsFields
                  {...props}
                  privateProposal={!!saveCustom}
                  photos={
                    <CatalogPhotosField gallery={gallery} name={content.name} />
                  }
                />
              ) : tab === "inclusions" ? (
                <PackageInclusionsFields
                  {...props}
                  references={packageReferences}
                  savedServices={initial?.services}
                  fieldErrors={fieldErrors}
                  pricingTypes={pricingTypes}
                  onPricingTypeChange={(serviceId, type) =>
                    setPricingTypes((current) => ({
                      ...current,
                      [serviceId]: type,
                    }))
                  }
                  onClearFieldErrors={(serviceId, fields) =>
                    setFieldErrors((current) => {
                      const next = { ...current };

                      for (const field of fields)
                        delete next[`services.${serviceId}.${field}`];

                      return next;
                    })
                  }
                />
              ) : tab === "exclusions" ? (
                <PackageExclusionsFields {...props} />
              ) : (
                <PackageAddonsFields {...props} />
              )}
            </div>
          </>
        );
      }}
      renderPreview={(content) => (
        <PackageDetail
          preview
          item={{
            ...content,
            ...gallery.preview,
            details: previewDetails(content, packageReferences),
            services: (content.services ?? []).flatMap((row) => {
              const saved = initial?.services?.find(
                (item) => item.serviceId === row.serviceId,
              );

              const reference = packageReferences?.services.find(
                (item) => item.id === row.serviceId,
              );

              const { terms } = pinnedService(row, saved, reference);
              const source =
                saved?.serviceVersionId === row.serviceVersionId
                  ? saved
                  : reference;

              if (!terms || !source) return [];

              return [
                {
                  ...row,
                  standalone: terms,
                  name: source.name,
                  imageUrl: source.imageUrl ?? null,
                  slug: saved?.slug ?? "",
                  addons: source.addons ?? [],
                },
              ];
            }),
          }}
        />
      )}
    />
  );
}
