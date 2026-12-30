import { useEffect, useRef, useState, type ReactNode } from "react";
import { Button, Dialog, Tabs } from "@event-management/ui";
import { ApiError } from "../../lib/http/request";
import type {
  AdminService,
  ServiceContent,
} from "../../lib/data/catalog/services";
import { catalogMediaSrc } from "../../lib/data/catalog/media";
import { EVENT_TYPE_LABELS } from "@event-management/contracts/catalog-filters";
import {
  serviceTerms,
  serviceTermsExcessLabel,
  serviceTermsPriceLabel,
} from "../../lib/utils/catalog/service-terms";
import { useGallery } from "../../lib/services/catalog/use-gallery";
import { validateServiceDetails } from "../../lib/utils/catalog/details-validation";
import {
  serviceTermsFieldErrors,
  validateServiceTerms,
} from "../../lib/utils/catalog/service-terms";
import { CatalogStudioEditor } from "./CatalogStudioEditor";
import { CatalogCard } from "./CatalogCard";
import { ServiceDetail } from "./CatalogContent";
import type { PackageContent } from "@event-management/contracts/catalog";
import type {
  PackageAddon,
  PackageContents,
} from "@event-management/contracts/catalog-service-terms";
import {
  PackageInclusionsFields,
  PackageExclusionsFields,
  PackageAddonsFields,
} from "./PackageContentsFields";
import { NumberField, baseExcessUnit } from "./PricingFields";
import { CatalogPhotosField } from "./CatalogPhotosField";
import {
  ServiceDetailsFields,
  type ServiceDraft,
} from "./ServiceDetailsFields";

type ServiceEditorDraft = ServiceDraft & {
  contents?: PackageContents;
  addons?: PackageAddon[];
};

const content = (version: AdminService | null): ServiceEditorDraft => ({
  contents: (version as (AdminService & { contents?: PackageContents }) | null)
    ?.contents ?? { inclusions: [], exclusions: [] },
  addons:
    (version as (AdminService & { addons?: PackageAddon[] }) | null)?.addons ??
    [],
  name: version?.name ?? "",
  description: version?.description ?? "",
  eventType: version?.eventType ?? null,
  category: version?.category ?? null,
  providerType: version?.providerType ?? "in_house",
  availableQuantity: version?.availableQuantity ?? null,
  availableUnit: version?.availableUnit ?? null,
  minimumLeadDays: version?.minimumLeadDays,
  ...(version ? serviceTerms(version) : {}),
  ...(version?.pricingMode === "base_excess" &&
  version.includedPax != null &&
  version.includedMinutes != null
    ? { pricingChoice: "both" as const }
    : {}),
});

/** Request body with only the fields the chosen pricing uses. */
function writable(
  form: ServiceDraft,
  galleryMediaIds: string[] | undefined,
): ServiceContent {
  const mode = form.pricingMode ?? "base_excess";
  const rateUnit = mode === "rate" ? (form.rateUnit ?? "pax") : null;

  const { pricingChoice: _pricingChoice, ...values } = form;

  return {
    ...values,
    pricingMode: mode,
    rateUnit,
    ...(galleryMediaIds ? { galleryMediaIds } : {}),
  };
}

function serviceMetadata(item: ServiceContent) {
  const excess = serviceTermsExcessLabel(item);

  return [
    { label: "Price", value: serviceTermsPriceLabel(item) },
    ...(excess ? [{ label: "Terms", value: excess }] : []),
  ];
}

export function ServiceCard({
  item,
  action,
}: {
  item: ServiceContent & { imageUrl?: string | null };
  action?: ReactNode;
}) {
  return (
    <CatalogCard
      image={item.imageUrl ? catalogMediaSrc(item.imageUrl) : undefined}
      eyebrow="Event service"
      title={item.name || "Untitled service"}
      description={item.description}
      metadata={serviceMetadata(item)}
      eventTypeBadge={item.eventType ? EVENT_TYPE_LABELS[item.eventType] : null}
      action={action}
    />
  );
}

export function ServiceEditor({
  blockedReason,
  initial,
  onSave,
  onClose,
  onSaved,
  organizerSlug,
}: {
  blockedReason?: string;
  initial: AdminService | null;
  organizerSlug?: string;
  catalogScope?: "organizer";
  onSave: (
    form: ServiceContent,
    thumbnailId: string | null | undefined,
    confirmedPackageIds?: string[],
  ) => Promise<void>;
  onClose: () => void;
  onSaved: () => void;
}) {
  const [draft] = useState(() => content(initial));

  const [tab, setTab] = useState("overview");

  const gallery = useGallery(initial, organizerSlug);
  const [packages, setPackages] = useState<
    { id: string; name: string }[] | null
  >(null);
  const [changed, setChanged] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const pending = useRef<{
    resolve: () => void;
    reject: (error: Error) => void;
    save: (ids: string[]) => Promise<void>;
  } | null>(null);
  const sending = useRef(false);
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;

    return () => {
      mounted.current = false;
      pending.current?.reject(
        new Error("Not saved. Your changes are still here."),
      );
      pending.current = null;
    };
  }, []);

  const cancelConfirmation = () => {
    if (sending.current) return;

    pending.current?.reject(
      new Error("Not saved. Your changes are still here."),
    );
    pending.current = null;
    setPackages(null);
  };

  const confirm = async () => {
    if (!pending.current || !packages || sending.current) return;

    sending.current = true;
    setConfirming(true);

    try {
      await pending.current.save(packages.map((pkg) => pkg.id));
      pending.current?.resolve();
      pending.current = null;
      setPackages(null);
    } catch (error) {
      if (
        error instanceof ApiError &&
        error.code === "PACKAGES_AFFECTED" &&
        error.packages
      ) {
        setPackages(error.packages);
        setChanged(true);
      } else {
        pending.current?.reject(
          error instanceof Error
            ? error
            : new Error("Could not save. Try again."),
        );
        pending.current = null;
        setPackages(null);
      }
    } finally {
      sending.current = false;
      setConfirming(false);
    }
  };

  return (
    <>
      <CatalogStudioEditor<ServiceEditorDraft>
        blockedReason={blockedReason}
        initial={draft}
        entity="service"
        isNew={!initial}
        onClose={onClose}
        onSaved={onSaved}
        gallery={gallery}
        onSave={async (form) => {
          const values = writable(form, gallery.galleryMediaIds);
          const photo = gallery.mediaId;

          try {
            await onSave(values, photo);
          } catch (error) {
            if (
              !(error instanceof ApiError) ||
              error.code !== "PACKAGES_AFFECTED" ||
              !error.packages
            )
              throw error;

            if (!mounted.current)
              throw new Error("Not saved. Your changes are still here.");

            setChanged(false);
            setPackages(error.packages);
            await new Promise<void>((resolve, reject) => {
              pending.current = {
                resolve,
                reject,
                save: (ids) => onSave(values, photo, ids),
              };
            });
          }
        }}
        validate={(form) =>
          validateServiceDetails(form) ??
          (form.contents?.inclusions.some((item) =>
            item.type === "item"
              ? !item.name.trim()
              : item.type === "note"
                ? !item.text.trim()
                : false,
          )
            ? "Complete each inclusion."
            : undefined) ??
          (form.contents?.exclusions.some((item) => !item.trim())
            ? "Complete each exclusion."
            : undefined) ??
          (form.addons?.some((item) => !item.label.trim())
            ? "Every add-on needs a name."
            : undefined) ??
          validateServiceTerms({ ...form, rateUnit: form.rateUnit ?? "pax" }) ??
          (!initial && !gallery.coverId ? "Add at least one photo." : undefined)
        }
        renderFields={(form, setForm) => {
          const packageForm = form as unknown as PackageContent;

          const setPackage = (next: PackageContent) =>
            setForm({ ...form, contents: next.contents, addons: next.addons });

          const unit = baseExcessUnit(form);
          const rateErrors = serviceTermsFieldErrors(form);

          return (
            <>
              <Tabs
                role="tablist"
                className="pes-tabs"
                aria-label="Service sections"
                active={tab}
                onChange={setTab}
                items={[
                  { value: "overview", label: "Overview" },
                  {
                    value: "inclusions",
                    label: "Inclusions",
                    count: form.contents?.inclusions.length ?? 0,
                  },
                  {
                    value: "exclusions",
                    label: "Exclusions",
                    count: form.contents?.exclusions.length ?? 0,
                  },
                  {
                    value: "addons",
                    label: "Add-ons",
                    count:
                      (form.addons?.length ?? 0) +
                      (form.pricingMode === "base_excess"
                        ? Number(form.extraPaxRateMinor != null) +
                          Number(form.extraHourRateMinor != null)
                        : 0),
                  },
                ].map((item) => ({
                  ...item,
                  id: `service-tab-${item.value}`,
                  panelId: "service-panel",
                }))}
              />
              <div
                id="service-panel"
                role="tabpanel"
                aria-labelledby={`service-tab-${tab}`}
              >
                {tab === "overview" ? (
                  <ServiceDetailsFields
                    content={form}
                    onChange={(next) => setForm({ ...form, ...next })}
                    photos={
                      <CatalogPhotosField gallery={gallery} name={form.name} />
                    }
                  />
                ) : tab === "inclusions" ? (
                  <PackageInclusionsFields
                    content={packageForm}
                    onChange={setPackage}
                    contentOnly
                    pricingTypes={{}}
                    onPricingTypeChange={() => {}}
                  />
                ) : tab === "exclusions" ? (
                  <PackageExclusionsFields
                    content={packageForm}
                    onChange={setPackage}
                  />
                ) : (
                  <>
                    {(form.pricingMode ?? "base_excess") === "base_excess" && (
                      <section className="pes-section">
                        <h3>Excess rates</h3>
                        <div className="form-grid">
                          {(unit === "pax" || unit === "both") && (
                            <NumberField
                              money
                              label="Excess rate per guest"
                              error={rateErrors.extraPaxRateMinor}
                              value={form.extraPaxRateMinor}
                              onChange={(value) =>
                                setForm({ ...form, extraPaxRateMinor: value })
                              }
                            />
                          )}
                          {(unit === "hour" || unit === "both") && (
                            <NumberField
                              money
                              label="Excess rate per hour"
                              error={rateErrors.extraHourRateMinor}
                              value={form.extraHourRateMinor}
                              onChange={(value) =>
                                setForm({ ...form, extraHourRateMinor: value })
                              }
                            />
                          )}
                        </div>
                      </section>
                    )}
                    <PackageAddonsFields
                      content={packageForm}
                      onChange={setPackage}
                      itemsOnly
                    />
                  </>
                )}
              </div>
            </>
          );
        }}
        renderPreview={(form) => (
          <ServiceDetail
            preview
            item={{ ...writable(form, undefined), ...gallery.preview }}
          />
        )}
      />
      {packages && (
        <Dialog
          title="Packages use this service"
          intro="These packages keep their current version until you update them."
          onClose={cancelConfirmation}
          actions={
            <>
              <Button
                variant="secondary"
                disabled={confirming}
                onClick={cancelConfirmation}
              >
                Cancel
              </Button>
              <Button
                pending={confirming}
                disabled={confirming}
                onClick={() => void confirm()}
              >
                Save service
              </Button>
            </>
          }
        >
          {changed && <p>The package list changed. Please review it again.</p>}
          <ul style={{ maxHeight: "40vh", overflowY: "auto" }}>
            {packages.map((pkg) => (
              <li key={pkg.id}>{pkg.name}</li>
            ))}
          </ul>
        </Dialog>
      )}
    </>
  );
}
