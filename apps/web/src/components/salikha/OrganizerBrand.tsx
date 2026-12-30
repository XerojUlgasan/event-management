import { Brand } from "@event-management/ui";

export function OrganizerBrand({ slug, name }: { slug: string; name: string }) {
  return slug === "styled-by-amac" && name === "Styled by AMAC" ? (
    <Brand name={name} amacLogo />
  ) : (
    name
  );
}
