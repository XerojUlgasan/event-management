import {
  Button,
  FormField,
  Input,
  PageHeader,
  Textarea,
} from "@event-management/ui";
import { useEffect, useRef, useState, type SubmitEvent } from "react";
import {
  ORGANIZER_BRAND_LIMITS,
  ORGANIZER_LOGO_ACCEPT,
  ORGANIZER_LOGO_MAX_BYTES,
  getDefaultOrganizerBrand,
  getOrganizerBrand,
  organizerInk,
  readOrganizerLogo,
  resetOrganizerBrand,
  saveOrganizerBrand,
  validateOrganizerBrand,
  type OrganizerBrand,
  type OrganizerBusinessDetails,
  type OrganizerSlug,
} from "../../../../lib/services/organizers/branding";
import "../../../../styles/workspaces/admin/branding.css";

type BrandErrors = Partial<Record<keyof OrganizerBrand, string>>;

const colorFields = [
  { key: "primary", label: "Primary" },
  { key: "secondary", label: "Secondary" },
  { key: "tertiary", label: "Tertiary" },
] as const;

export function BrandingStudio({
  slug,
  fallbackName,
  defaultDetails,
}: {
  slug: OrganizerSlug;
  fallbackName?: string;
  defaultDetails?: Partial<OrganizerBusinessDetails>;
}) {
  const [brand, setBrand] = useState(() =>
    getOrganizerBrand(slug, fallbackName, defaultDetails),
  );

  const [errors, setErrors] = useState<BrandErrors>({});
  const [status, setStatus] = useState("");
  const [uploading, setUploading] = useState(false);
  const uploadVersion = useRef(0);

  useEffect(() => {
    uploadVersion.current += 1;
    setBrand(getOrganizerBrand(slug, fallbackName, defaultDetails));
    setErrors({});
    setStatus("");
    setUploading(false);
  }, [slug, fallbackName, defaultDetails]);

  function update<K extends keyof OrganizerBrand>(
    key: K,
    value: OrganizerBrand[K],
  ) {
    setBrand((current) => ({ ...current, [key]: value }));
    setErrors((current) => ({ ...current, [key]: undefined }));
    setStatus("");
  }

  async function uploadLogo(file: File | undefined) {
    if (!file) return;

    const version = ++uploadVersion.current;
    setUploading(true);
    setStatus("");

    try {
      const logo = await readOrganizerLogo(file);

      if (version === uploadVersion.current) update("logoUrl", logo);
    } catch (error) {
      if (version === uploadVersion.current) {
        setErrors((current) => ({
          ...current,
          logoUrl:
            error instanceof Error
              ? error.message
              : "Could not read this image. Please try another file.",
        }));
      }
    } finally {
      if (version === uploadVersion.current) setUploading(false);
    }
  }

  function save(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    const nextErrors = validateOrganizerBrand(brand);
    setErrors(nextErrors);

    if (Object.values(nextErrors).some(Boolean)) {
      const form = event.currentTarget;
      requestAnimationFrame(() =>
        form.querySelector<HTMLElement>("[aria-invalid=true]")?.focus(),
      );
      setStatus("Please correct the highlighted fields.");

      return;
    }

    try {
      saveOrganizerBrand(slug, brand);
      setStatus("Branding saved.");
    } catch (error) {
      setStatus(
        error instanceof Error
          ? error.message
          : "Could not save branding. Please try again.",
      );
    }
  }

  function reset() {
    try {
      resetOrganizerBrand(slug);
      uploadVersion.current += 1;
      setUploading(false);
      setBrand(getDefaultOrganizerBrand(slug, fallbackName, defaultDetails));
      setErrors({});
      setStatus("Default branding restored.");
    } catch (error) {
      setStatus(
        error instanceof Error
          ? error.message
          : "Could not restore defaults. Please try again.",
      );
    }
  }

  return (
    <div className="branding-studio">
      <PageHeader
        title="Branding studio"
        description="Branding changes are saved in this browser."
      />
      <form onSubmit={save} noValidate>
        <div className="branding-studio__layout">
          <div className="branding-studio__editor">
            <section
              className="branding-studio__section"
              aria-labelledby="brand-identity-title"
            >
              <div className="branding-studio__section-heading">
                <h2 id="brand-identity-title">Brand identity</h2>
              </div>
              <FormField label="Brand name" error={errors.name}>
                {(field) => (
                  <Input
                    {...field}
                    value={brand.name}
                    maxLength={ORGANIZER_BRAND_LIMITS.name}
                    onChange={(event) => update("name", event.target.value)}
                  />
                )}
              </FormField>
              <div className="branding-studio__logo-row">
                <div className="branding-studio__logo-box">
                  {brand.logoUrl ? (
                    <img src={brand.logoUrl} alt="Current brand logo" />
                  ) : (
                    <span>Logo</span>
                  )}
                </div>
                <div className="branding-studio__logo-controls">
                  <FormField
                    label="Brand logo"
                    description={`PNG, JPEG or WebP, up to ${ORGANIZER_LOGO_MAX_BYTES / 1024} KiB.`}
                    error={errors.logoUrl}
                  >
                    {(field) => (
                      <Input
                        {...field}
                        type="file"
                        accept={ORGANIZER_LOGO_ACCEPT}
                        onChange={(event) => {
                          void uploadLogo(event.target.files?.[0]);
                          event.currentTarget.value = "";
                        }}
                      />
                    )}
                  </FormField>
                  {brand.logoUrl && (
                    <Button
                      variant="link"
                      size="small"
                      onClick={() => {
                        uploadVersion.current += 1;
                        setUploading(false);
                        update("logoUrl", null);
                      }}
                    >
                      Remove logo
                    </Button>
                  )}
                  {uploading && <span>Reading image…</span>}
                </div>
              </div>
            </section>
            <section
              className="branding-studio__section"
              aria-labelledby="brand-colors-title"
            >
              <div className="branding-studio__section-heading">
                <h2 id="brand-colors-title">Colors</h2>
              </div>
              <div className="branding-studio__colors">
                {colorFields.map(({ key, label }) => (
                  <FormField key={key} label={label} error={errors[key]}>
                    {(field) => (
                      <div className="branding-studio__color-control">
                        <Input
                          aria-label={`${label} color picker`}
                          type="color"
                          value={
                            /^#[\da-f]{6}$/i.test(brand[key])
                              ? brand[key]
                              : "#000000"
                          }
                          onChange={(event) => update(key, event.target.value)}
                        />
                        <Input
                          {...field}
                          value={brand[key]}
                          onChange={(event) => update(key, event.target.value)}
                          spellCheck={false}
                        />
                      </div>
                    )}
                  </FormField>
                ))}
              </div>
            </section>
            <section
              className="branding-studio__section"
              aria-labelledby="brand-details-title"
            >
              <div className="branding-studio__section-heading">
                <h2 id="brand-details-title">Business details</h2>
              </div>
              <div className="branding-studio__fields">
                <FormField
                  className="branding-studio__full"
                  label="Description"
                  error={errors.description}
                >
                  {(field) => (
                    <Textarea
                      {...field}
                      value={brand.description}
                      maxLength={ORGANIZER_BRAND_LIMITS.description}
                      onChange={(event) =>
                        update("description", event.target.value)
                      }
                    />
                  )}
                </FormField>
                <FormField label="Email" error={errors.email}>
                  {(field) => (
                    <Input
                      {...field}
                      type="email"
                      value={brand.email}
                      maxLength={ORGANIZER_BRAND_LIMITS.email}
                      onChange={(event) => update("email", event.target.value)}
                    />
                  )}
                </FormField>
                <FormField label="Phone" error={errors.phone}>
                  {(field) => (
                    <Input
                      {...field}
                      type="tel"
                      value={brand.phone}
                      maxLength={ORGANIZER_BRAND_LIMITS.phone}
                      onChange={(event) => update("phone", event.target.value)}
                    />
                  )}
                </FormField>
                <FormField
                  className="branding-studio__full"
                  label="Address"
                  error={errors.address}
                >
                  {(field) => (
                    <Input
                      {...field}
                      value={brand.address}
                      maxLength={ORGANIZER_BRAND_LIMITS.address}
                      onChange={(event) =>
                        update("address", event.target.value)
                      }
                    />
                  )}
                </FormField>
              </div>
            </section>
            <section
              className="branding-studio__section"
              aria-labelledby="brand-email-title"
            >
              <div className="branding-studio__section-heading">
                <h2 id="brand-email-title">Email template</h2>
              </div>
              <FormField label="Email subject" error={errors.emailSubject}>
                {(field) => (
                  <Input
                    {...field}
                    required
                    value={brand.emailSubject}
                    maxLength={ORGANIZER_BRAND_LIMITS.emailSubject}
                    onChange={(event) =>
                      update("emailSubject", event.target.value)
                    }
                  />
                )}
              </FormField>
              <FormField label="Email message" error={errors.emailMessage}>
                {(field) => (
                  <Textarea
                    {...field}
                    required
                    rows={6}
                    value={brand.emailMessage}
                    maxLength={ORGANIZER_BRAND_LIMITS.emailMessage}
                    onChange={(event) =>
                      update("emailMessage", event.target.value)
                    }
                  />
                )}
              </FormField>
            </section>
            <div className="branding-studio__actions">
              <Button type="submit" disabled={uploading}>
                Save branding
              </Button>
              <Button variant="secondary" onClick={reset}>
                Restore defaults
              </Button>
            </div>
            <p
              className="branding-studio__status"
              role="status"
              aria-live="polite"
            >
              {status}
            </p>
          </div>
          <aside
            className="branding-studio__preview"
            aria-label="Email template preview"
          >
            <div className="branding-studio__preview-heading">
              <h2>Email preview</h2>
            </div>
            <div className="branding-studio__email">
              <div
                className="branding-studio__email-top"
                style={{ backgroundColor: brand.primary }}
              />
              <div className="branding-studio__email-content">
                <div className="branding-studio__email-brand">
                  {brand.logoUrl && <img src={brand.logoUrl} alt="" />}
                  <strong>{brand.name || "Your brand"}</strong>
                </div>
                <div
                  className="branding-studio__email-rule"
                  style={{ backgroundColor: brand.secondary }}
                />
                {brand.emailSubject.trim() && <h3>{brand.emailSubject}</h3>}
                {brand.emailMessage.trim() && <p>{brand.emailMessage}</p>}
                {brand.description && <p>{brand.description}</p>}
                <span
                  className="branding-studio__email-cta"
                  style={{
                    backgroundColor: brand.primary,
                    color: organizerInk(brand.primary),
                  }}
                >
                  View your details
                </span>
                <p>
                  Warmly,
                  <br />
                  <strong>{brand.name || "Your brand"}</strong>
                </p>
              </div>
              <div
                className="branding-studio__email-footer"
                style={{ borderColor: brand.tertiary }}
              >
                {[brand.email, brand.phone, brand.address]
                  .filter(Boolean)
                  .join(" · ") || "Your contact details"}
              </div>
            </div>
            <p className="branding-studio__preview-note">
              A sample preview. No email will be sent.
            </p>
          </aside>
        </div>
      </form>
    </div>
  );
}
