import {
  MAX_BUSINESS_SHORT_TEXT,
  MAX_BUSINESS_TEXT,
  type BusinessInformation,
} from "@event-management/contracts/business-information";
import { MAX_EMAIL_LENGTH } from "@event-management/contracts/limits/auth";

export type OrganizerSlug = string;

export type OrganizerBrand = {
  name: string;
  logoUrl: string | null;
  primary: string;
  secondary: string;
  tertiary: string;
  description: string;
  email: string;
  phone: string;
  address: string;
  emailSubject: string;
  emailMessage: string;
};

export type OrganizerBusinessDetails = Pick<
  OrganizerBrand,
  "description" | "email" | "phone" | "address"
>;

export function organizerBusinessDetails(
  information: BusinessInformation | null,
): Partial<OrganizerBusinessDetails> {
  if (!information) return {};

  return {
    ...(information.about.introduction
      ? { description: information.about.introduction }
      : {}),
    email: information.contact.email ?? "",
    phone: information.contact.phone ?? "",
    address: information.location.address ?? "",
  };
}

export { organizerSlugHeader as ORGANIZER_SLUG_HEADER } from "@event-management/contracts/organizers";

export const ORGANIZER_LOGO_ACCEPT = "image/png,image/jpeg,image/webp";
export const ORGANIZER_LOGO_MAX_BYTES = 512 * 1024;

export const ORGANIZER_BRAND_LIMITS = {
  name: MAX_BUSINESS_SHORT_TEXT,
  description: MAX_BUSINESS_TEXT,
  email: MAX_EMAIL_LENGTH,
  phone: MAX_BUSINESS_SHORT_TEXT,
  address: MAX_BUSINESS_TEXT,
  emailSubject: MAX_BUSINESS_SHORT_TEXT,
  emailMessage: MAX_BUSINESS_TEXT,
};

const storagePrefix = "gather:organizer-brand:";
const brandEvent = "gather:organizer-brand-changed";

const reserved = new Set([
  "about",
  "api",
  "app",
  "event-organizers",
  "images",
  "fonts",
  "login",
  "main",
  "packages",
  "pricing",
  "services",
  "showcases",
  "signup",
  "super-admin",
  "v1",
]);

const amacBrand: OrganizerBrand = {
  name: "Styled by AMAC",
  primary: "#3a3937",
  secondary: "#71645a",
  tertiary: "#e9ded4",
  description:
    "Plan celebrations, team gatherings, and milestone occasions with thoughtful styling and steady coordination.",
  logoUrl: null,
  email: "",
  phone: "",
  address: "",
  emailSubject: "Let’s create something memorable.",
  emailMessage:
    "Hello there,\n\nThank you for thinking of us for your special occasion. We look forward to bringing your vision to life.",
};

const lunaBrand: OrganizerBrand = {
  ...amacBrand,
  name: "Luna Events",
  primary: "#354c42",
  secondary: "#607363",
  tertiary: "#e4dfce",
  description:
    "Gather around a thoughtfully set table for intimate celebrations and memorable milestones.",
};

/** Checks the URL segment only. The organizer API resolves existence. */
export function isOrganizerSlug(slug: string): boolean {
  return (
    slug.length <= 63 &&
    /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(slug) &&
    !reserved.has(slug)
  );
}

export function organizerPath(
  slug: OrganizerSlug | undefined,
  path: `/${string}`,
) {
  return slug ? `/${slug}${path === "/" ? "" : path}` : path;
}

export function getDefaultOrganizerBrand(
  slug: OrganizerSlug,
  fallbackName?: string,
  details?: Partial<OrganizerBusinessDetails>,
): OrganizerBrand {
  if (slug === "luna") return { ...lunaBrand, ...details };

  if (slug === "amac") return { ...amacBrand, ...details };

  return {
    ...amacBrand,
    name: fallbackName || slug,
    description: "",
    ...details,
  };
}

function storageKey(slug: OrganizerSlug) {
  return `${storagePrefix}${slug}`;
}

export function getSavedOrganizerBrand(slug: OrganizerSlug): string | null {
  if (typeof window === "undefined") return null;

  try {
    return window.localStorage.getItem(storageKey(slug));
  } catch {
    return null;
  }
}

function validLogo(url: string) {
  return (
    url.length <= Math.ceil(ORGANIZER_LOGO_MAX_BYTES / 3) * 4 + 32 &&
    /^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/]+={0,2}$/.test(url)
  );
}

export function validateOrganizerBrand(brand: OrganizerBrand) {
  const errors: Partial<Record<keyof OrganizerBrand, string>> = {};

  if (!brand.name.trim()) errors.name = "Enter an organizer name.";

  if (!brand.emailSubject.trim())
    errors.emailSubject = "Enter an email subject.";

  if (!brand.emailMessage.trim())
    errors.emailMessage = "Enter an email message.";

  for (const [key, limit] of Object.entries(ORGANIZER_BRAND_LIMITS) as [
    keyof typeof ORGANIZER_BRAND_LIMITS,
    number,
  ][]) {
    if (brand[key].trim().length > limit)
      errors[key] = `Use ${limit} characters or fewer.`;
  }

  if (
    brand.email.trim() &&
    !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(brand.email.trim())
  )
    errors.email = "Enter a valid email address.";

  if (
    brand.phone.trim() &&
    !/^\+?[\d().\s-]*\d[\d().\s-]*$/.test(brand.phone.trim())
  )
    errors.phone = "Enter a valid phone number.";

  for (const key of ["primary", "secondary", "tertiary"] as const) {
    if (!/^#[\da-f]{6}$/i.test(brand[key]))
      errors[key] = "Enter a six-digit hex color, such as #3a3937.";
  }

  if (brand.logoUrl !== null && !validLogo(brand.logoUrl))
    errors.logoUrl = "Choose a valid PNG, JPEG, or WebP logo.";

  return errors;
}

export function parseOrganizerBrand(
  stored: string | null,
  slug: OrganizerSlug,
  fallbackName?: string,
  details?: Partial<OrganizerBusinessDetails>,
): OrganizerBrand {
  const defaults = getDefaultOrganizerBrand(slug, fallbackName, details);

  if (!stored) return defaults;

  try {
    const data: unknown = JSON.parse(stored);

    if (!data || typeof data !== "object") return defaults;

    const {
      name,
      logoUrl,
      primary,
      secondary,
      tertiary,
      description,
      email,
      phone,
      address,
      emailSubject,
      emailMessage,
    } = data as Partial<Record<keyof OrganizerBrand, unknown>>;

    if (
      typeof name !== "string" ||
      (logoUrl !== null && typeof logoUrl !== "string") ||
      typeof primary !== "string" ||
      typeof secondary !== "string" ||
      typeof tertiary !== "string" ||
      typeof description !== "string" ||
      typeof email !== "string" ||
      typeof phone !== "string" ||
      typeof address !== "string"
    )
      return defaults;

    const brand = {
      name,
      logoUrl,
      primary,
      secondary,
      tertiary,
      description,
      email,
      phone,
      address,
      emailSubject:
        typeof emailSubject === "string" ? emailSubject : defaults.emailSubject,
      emailMessage:
        typeof emailMessage === "string" ? emailMessage : defaults.emailMessage,
    };

    const {
      emailSubject: subjectError,
      emailMessage: messageError,
      ...brandErrors
    } = validateOrganizerBrand(brand);

    if (Object.keys(brandErrors).length === 0)
      return {
        ...brand,
        emailSubject: subjectError ? defaults.emailSubject : brand.emailSubject,
        emailMessage: messageError ? defaults.emailMessage : brand.emailMessage,
      };
  } catch {
    // A stale or malformed browser value falls back to the organizer defaults.
  }

  return defaults;
}

export function getOrganizerBrand(
  slug: OrganizerSlug,
  fallbackName?: string,
  details?: Partial<OrganizerBusinessDetails>,
) {
  return parseOrganizerBrand(
    getSavedOrganizerBrand(slug),
    slug,
    fallbackName,
    details,
  );
}

export function subscribeToOrganizerBrand(
  slug: OrganizerSlug,
  change: () => void,
) {
  const onStorage = (event: StorageEvent) => {
    if (event.key === storageKey(slug) || event.key === null) change();
  };

  const onBrand = (event: Event) => {
    if (event instanceof CustomEvent && event.detail === slug) change();
  };

  window.addEventListener("storage", onStorage);
  window.addEventListener(brandEvent, onBrand);

  return () => {
    window.removeEventListener("storage", onStorage);
    window.removeEventListener(brandEvent, onBrand);
  };
}

export function saveOrganizerBrand(slug: OrganizerSlug, brand: OrganizerBrand) {
  const error = Object.values(validateOrganizerBrand(brand))[0];

  if (error) throw new Error(error);

  const normalized = {
    ...brand,
    name: brand.name.trim(),
    description: brand.description.trim(),
    email: brand.email.trim(),
    phone: brand.phone.trim(),
    address: brand.address.trim(),
    emailSubject: brand.emailSubject.trim(),
    emailMessage: brand.emailMessage.trim(),
  };

  try {
    window.localStorage.setItem(storageKey(slug), JSON.stringify(normalized));
  } catch {
    throw new Error("Branding could not be saved in this browser.");
  }

  window.dispatchEvent(new CustomEvent(brandEvent, { detail: slug }));
}

export function resetOrganizerBrand(slug: OrganizerSlug) {
  try {
    window.localStorage.removeItem(storageKey(slug));
  } catch {
    throw new Error("Branding could not be reset in this browser.");
  }

  window.dispatchEvent(new CustomEvent(brandEvent, { detail: slug }));
}

export async function readOrganizerLogo(file: File): Promise<string> {
  if (!ORGANIZER_LOGO_ACCEPT.split(",").includes(file.type))
    throw new Error("Choose a PNG, JPEG, or WebP image.");

  if (!file.size || file.size > ORGANIZER_LOGO_MAX_BYTES)
    throw new Error("Choose an image of 512 KB or smaller.");

  const url = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const value = reader.result;

      if (typeof value === "string" && validLogo(value)) resolve(value);
      else reject(new Error("The logo could not be read."));
    };
    reader.onerror = () => reject(new Error("The logo could not be read."));
    reader.readAsDataURL(file);
  });

  const image = new Image();
  image.src = url;
  await image.decode().catch(() => {
    throw new Error("The logo is not a readable image.");
  });

  return url;
}

export function organizerInk(hexColor: string) {
  const rgb = [1, 3, 5].map((index) => {
    const value = parseInt(hexColor.slice(index, index + 2), 16) / 255;

    return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
  });

  const luminance = 0.2126 * rgb[0] + 0.7152 * rgb[1] + 0.0722 * rgb[2];

  return luminance > 0.179 ? "#000000" : "#ffffff";
}
